/**
 * The peer-to-peer mesh of one call: one RTCPeerConnection per remote
 * session, negotiated the way Odoo 18's web client does, so a web peer and
 * the app reach each other with no adaptation on either side. No DOM, no
 * network: the connections come from `createPc`, the messages leave by
 * `send` (the service batches them into notify_call_members), the clock is
 * `timers`, and what the mesh learns goes out through the `on*` callbacks.
 *
 * Negotiation, as Odoo does it:
 * - `offerTo` creates a connection and its negotiated data channel
 *   `"notifications"`; the browser's `negotiationneeded` then sends an
 *   offer that carries only that channel.
 * - The side that answers a received offer adds the three transceivers
 *   (audio, camera, screen) when the connection has none; its answer cannot
 *   carry them, so `negotiationneeded` makes it send its own offer, with the
 *   peer's sequence, which the first side answers.
 * - Every accepted offer, after setRemoteDescription and before
 *   createAnswer, puts the local track on each of the three transceivers
 *   (microphone on 0, no track on the two video ones: the mesh sends no
 *   video) and sets its direction.
 *
 * A peer is `up` once its ICE is connected and its `broadcast` arrived; a
 * peer that loses ICE, or is not connected ESTABLISH_MS (or its delay, if
 * longer) after an offer or an answer, is recovered: `disconnect`, a new
 * connection, a new offer with the same sequence. The delay doubles from
 * BACKOFF.startMs to BACKOFF.maxMs and resets once the peer is up again.
 */
import {
    acceptOffer,
    encodeMessage,
    hasPriority,
    infoPayload,
    type LocalMediaState,
    type P2pMessage,
    type Timers,
    TRANSCEIVER_KINDS,
    transceiverDirection,
} from "./callProtocol";

// Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
/**
 * The recovery delay of a peer: the first wait, and the ceiling it doubles
 * up to. Odoo starts at 2–3 s and grows by 1.5 with jitter; the mesh keeps
 * fixed values so a test pins them.
 */
export const BACKOFF = { startMs: 2_000, maxMs: 30_000 } as const;

/**
 * The shortest wait between an offer or an answer and the check that the
 * connection came up. Signalling crosses two notify_call_members batches,
 * two bus deliveries and a web peer whose background tab slows its timers,
 * then ICE runs; Odoo's first check comes 3 to 5.5 s after its answer. A
 * shorter one would send `disconnect` to a connection about to succeed.
 */
export const ESTABLISH_MS = 5_000;

/** What the mesh tells the service about one remote session's connection. */
export type PeerState = "connecting" | "up" | "recovering" | "closed";

/** The audio counters of one peer's connection, summed over its stats objects. */
export interface PeerStats {
    ice: RTCIceConnectionState;
    /** `inbound-rtp` audio `packetsReceived`. */
    inPackets: number;
    /** `inbound-rtp` audio `totalAudioEnergy`. */
    inEnergy: number;
    /** `outbound-rtp` audio `packetsSent`. */
    outPackets: number;
    /** `inbound-rtp` audio `packetsLost`. */
    lost: number;
}

/** What the mesh needs from the call around it. */
export interface MeshDeps {
    /** The own rtc session id. */
    selfId: number;
    channelId: number;
    iceServers: RTCIceServer[];
    createPc(c: RTCConfiguration): RTCPeerConnection;
    /** Sends one peer message to the sessions `targets` (through notify_call_members). */
    send(targets: number[], m: P2pMessage): void;
    /** The microphone track to send, until replaceAudio gives another one. */
    audioTrack(): MediaStreamTrack | null;
    /** The local state the data channel's `info` carries. */
    local(): LocalMediaState;
    /** The highest sequence the session `id` broadcast, undefined when it sent none. */
    knownSequence(id: number): number | undefined;
    /** The audio a remote session sends, on its transceiver 0. */
    onRemoteTrack(id: number, track: MediaStreamTrack): void;
    /** A peer's state changed; each state is reported once per change. */
    onPeerState(id: number, s: PeerState): void;
    onInfo(id: number, info: any): void;
    onBroadcast(id: number, sequence: number): void;
    timers: Timers;
}

/** One remote session's connection. */
interface Peer {
    id: number;
    pc: RTCPeerConnection;
    dc: RTCDataChannel;
    /** The sequence of this connection: the one it was offered or answered with, kept across renegotiations and recoveries. */
    sequence: number;
    /** The wait before the next recovery of this peer. */
    delay: number;
    /** True between negotiationneeded and the offer's setLocalDescription. */
    buildingOffer: boolean;
    /** True while an answer is being built. */
    buildingAnswer: boolean;
    /** True once a `broadcast` arrived on this connection. */
    broadcast: boolean;
}

const INVALID_ICE: ReadonlySet<string> = new Set(["disconnected", "failed", "closed"]);

function iceOk(pc: RTCPeerConnection): boolean {
    return pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed";
}

/** A description as plain `{type, sdp}`, the JSON a web peer sends. */
function plain(d: RTCSessionDescription | RTCSessionDescriptionInit | null): RTCSessionDescriptionInit | null {
    return d ? { type: d.type, sdp: d.sdp } : null;
}

export class CallMesh {
    private readonly peers = new Map<number, Peer>();
    /** The pending recovery check of each session: its timer and when it is due. */
    private readonly recoverTimers = new Map<number, { h: unknown; at: number }>();
    /** The last state reported per session, so each change is reported once. */
    private readonly reported = new Map<number, PeerState>();
    /** Incoming signals, handled one at a time in arrival order. */
    private inbound: Promise<void> = Promise.resolve();
    /** The track replaceAudio set; undefined until then, when `audioTrack()` is used. */
    private audio: MediaStreamTrack | null | undefined = undefined;
    private closed = false;

    constructor(private readonly d: MeshDeps) {}

    /**
     * Opens a connection to each session of `ids` that has none, with
     * `sequence` (the joiner takes one sequence for all the sessions
     * present). The offer leaves on the connection's negotiationneeded.
     * The own session and known peers are skipped.
     */
    offerTo(ids: number[], sequence: number): void {
        if (this.closed) return;
        for (const id of ids) {
            if (id === this.d.selfId || this.peers.has(id)) continue;
            this.createPeer(id, sequence, BACKOFF.startMs, "connecting");
        }
    }

    /**
     * Handles one peer message from the session `sender` (from the bus or
     * the data channel). Messages are handled one at a time, in arrival
     * order; the promise settles once this one is handled. A message of
     * another channel, or other than an offer from a session without a
     * connection, is ignored.
     */
    onSignal(sender: number, m: P2pMessage): Promise<void> {
        const run = this.inbound.then(() => this.handle(sender, m));
        this.inbound = run.catch(() => {});
        return this.inbound;
    }

    /** Closes the session's connection and cancels its recovery; sends nothing. Reports `closed`. */
    remove(id: number): void {
        this.dropPeer(id);
    }

    /**
     * Puts `t` on transceiver 0 of every connection that has one, with the
     * matching direction; a connection still without transceivers takes it
     * at its next accepted offer. Never adds a transceiver.
     */
    async replaceAudio(t: MediaStreamTrack | null): Promise<void> {
        this.audio = t;
        await Promise.all([...this.peers.values()].map((peer) => this.updateTransceiver(peer, 0, t)));
    }

    /** Sends the current `info` on every open data channel. */
    sendInfo(): void {
        const text = encodeMessage({ event: "info", channelId: this.d.channelId, payload: infoPayload(this.d.local()) });
        for (const peer of this.peers.values()) {
            if (peer.dc.readyState !== "open") continue;
            try {
                peer.dc.send(text);
            } catch {
                // Closed between the check and the send: the next open sends info again.
            }
        }
    }

    /** The audio counters of each connection; a connection whose getStats rejects is left out. */
    async stats(): Promise<Map<number, PeerStats>> {
        const out = new Map<number, PeerStats>();
        for (const peer of [...this.peers.values()]) {
            let report: RTCStatsReport;
            try {
                report = await peer.pc.getStats();
            } catch {
                continue;
            }
            const s: PeerStats = { ice: peer.pc.iceConnectionState, inPackets: 0, inEnergy: 0, outPackets: 0, lost: 0 };
            report.forEach((row: any) => {
                if (row?.kind !== "audio") return;
                if (row.type === "inbound-rtp") {
                    s.inPackets += row.packetsReceived ?? 0;
                    s.inEnergy += row.totalAudioEnergy ?? 0;
                    s.lost += row.packetsLost ?? 0;
                } else if (row.type === "outbound-rtp") {
                    s.outPackets += row.packetsSent ?? 0;
                }
            });
            out.set(peer.id, s);
        }
        return out;
    }

    /** Closes every connection and timer, sends nothing; the mesh then ignores every call. */
    close(): void {
        this.closed = true;
        for (const t of this.recoverTimers.values()) this.d.timers.clearTimeout(t.h);
        this.recoverTimers.clear();
        for (const peer of this.peers.values()) closePeer(peer);
        this.peers.clear();
        this.reported.clear();
    }

    // -- incoming ------------------------------------------------------------

    private async handle(sender: number, m: P2pMessage): Promise<void> {
        if (this.closed || m.channelId !== this.d.channelId) return;
        const peer = this.peers.get(sender);
        if (m.event === "offer") return this.handleOffer(sender, m.payload);
        if (!peer) return;
        switch (m.event) {
            case "answer":
                return this.handleAnswer(peer, m.payload);
            case "ice-candidate":
                if (INVALID_ICE.has(peer.pc.iceConnectionState)) return;
                try {
                    await peer.pc.addIceCandidate(m.payload?.candidate);
                } catch {
                    this.recover(sender);
                }
                return;
            case "disconnect":
                this.dropPeer(sender);
                return;
            case "info":
                this.d.onInfo(sender, m.payload);
                return;
            case "broadcast": {
                const sequence = m.payload?.sequence;
                if (typeof sequence === "number" && Number.isFinite(sequence)) this.d.onBroadcast(sender, sequence);
                peer.broadcast = true;
                this.maybeUp(peer);
                return;
            }
        }
    }

    // Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
    /**
     * An offer: accepted when its sequence is at least the sender's known
     * one; a session without a connection gets one with that sequence. On
     * a collision, the side whose remote has priority rolls its own offer
     * back; the other side ignores the remote offer and keeps its own,
     * which the remote answers. Then setRemoteDescription, the
     * transceivers, the answer, and the answer timeout.
     */
    private async handleOffer(sender: number, payload: any): Promise<void> {
        const sequence = payload?.sequence;
        if (typeof sequence !== "number" || !acceptOffer(sequence, this.d.knownSequence(sender))) return;
        const peer = this.peers.get(sender) ?? this.createPeer(sender, sequence, BACKOFF.startMs, "connecting");
        const pc = peer.pc;
        if (INVALID_ICE.has(pc.iceConnectionState) || pc.signalingState === "have-remote-offer") return;
        const stable = pc.signalingState === "stable" || peer.buildingAnswer;
        if (!stable || peer.buildingOffer) {
            if (!hasPriority(this.d.selfId, sender)) return;
            if (pc.signalingState === "have-local-offer") {
                try {
                    await pc.setLocalDescription({ type: "rollback" });
                } catch {
                    this.recover(sender);
                    return;
                }
            }
        }
        try {
            await pc.setRemoteDescription(payload.sdp);
        } catch {
            this.recover(sender);
            return;
        }
        if (!this.isLive(peer)) return;
        if (pc.getTransceivers().length === 0) {
            for (const kind of TRANSCEIVER_KINDS) pc.addTransceiver(kind);
        }
        for (let i = 0; i < TRANSCEIVER_KINDS.length; i++) {
            await this.updateTransceiver(peer, i, i === 0 ? this.audioTrack() : null);
        }
        peer.buildingAnswer = true;
        try {
            await pc.setLocalDescription(await pc.createAnswer());
        } catch {
            peer.buildingAnswer = false;
            this.recover(sender);
            return;
        }
        peer.buildingAnswer = false;
        if (!this.isLive(peer)) return;
        this.d.send([sender], { event: "answer", channelId: this.d.channelId, payload: { sdp: plain(pc.localDescription) } });
        this.recover(sender, ESTABLISH_MS);
    }

    // Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
    /** An answer: applied only while the connection waits for one; a failure recovers. */
    private async handleAnswer(peer: Peer, payload: any): Promise<void> {
        const pc = peer.pc;
        if (INVALID_ICE.has(pc.iceConnectionState)) return;
        if (pc.signalingState === "stable" || pc.signalingState === "have-remote-offer") return;
        try {
            await pc.setRemoteDescription(payload?.sdp);
        } catch {
            this.recover(peer.id);
        }
    }

    // -- peers ---------------------------------------------------------------

    // Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
    /**
     * A new connection for the session `id`, replacing any it had (closed
     * without a report). Its listeners act only while it is the session's
     * current connection.
     */
    private createPeer(id: number, sequence: number, delay: number, state: PeerState): Peer {
        const old = this.peers.get(id);
        if (old) {
            this.peers.delete(id);
            closePeer(old);
        }
        this.cancelRecovery(id);
        const pc = this.d.createPc({ iceServers: this.d.iceServers });
        const dc = pc.createDataChannel("notifications", { negotiated: true, id: 1 });
        const peer: Peer = { id, pc, dc, sequence, delay, buildingOffer: false, buildingAnswer: false, broadcast: false };
        this.peers.set(id, peer);
        this.report(id, state);

        pc.addEventListener("icecandidate", (ev: RTCPeerConnectionIceEvent) => {
            const c: any = ev.candidate;
            if (!c || !this.isLive(peer)) return;
            const candidate = typeof c.toJSON === "function" ? c.toJSON() : c;
            this.d.send([id], { event: "ice-candidate", channelId: this.d.channelId, payload: { candidate } });
        });
        const onState = () => this.onConnectionState(peer);
        pc.addEventListener("iceconnectionstatechange", onState);
        pc.addEventListener("connectionstatechange", onState);
        pc.addEventListener("negotiationneeded", () => void this.sendOffer(peer));
        pc.addEventListener("track", (ev: RTCTrackEvent) => {
            if (!this.isLive(peer)) return;
            if (pc.getTransceivers().indexOf(ev.transceiver) !== 0) return;
            this.d.onRemoteTrack(id, ev.track);
        });
        dc.addEventListener("open", () => {
            if (!this.isLive(peer) || dc.readyState !== "open") return;
            const channelId = this.d.channelId;
            dc.send(encodeMessage({ event: "info", channelId, payload: infoPayload(this.d.local()) }));
            dc.send(encodeMessage({ event: "broadcast", channelId, payload: { sequence: peer.sequence } }));
        });
        dc.addEventListener("message", (ev: MessageEvent) => {
            if (!this.isLive(peer)) return;
            let m: any;
            try {
                m = JSON.parse(String(ev.data));
            } catch {
                return;
            }
            if (m && typeof m.event === "string" && m.channelId === this.d.channelId) {
                void this.onSignal(id, { event: m.event, channelId: m.channelId, payload: m.payload });
            }
        });
        return peer;
    }

    // Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
    /**
     * negotiationneeded: an offer with the connection's sequence, then the
     * answer timeout. An offer that comes back while a remote offer is
     * being answered is dropped; the connection asks again once stable.
     */
    private async sendOffer(peer: Peer): Promise<void> {
        if (!this.isLive(peer)) return;
        const pc = peer.pc;
        peer.buildingOffer = true;
        try {
            const offer = await pc.createOffer();
            if (pc.signalingState !== "stable" || !this.isLive(peer)) {
                peer.buildingOffer = false;
                return;
            }
            await pc.setLocalDescription(offer);
        } catch {
            peer.buildingOffer = false;
            this.recover(peer.id);
            return;
        }
        peer.buildingOffer = false;
        if (!this.isLive(peer)) return;
        this.d.send([peer.id], {
            event: "offer",
            channelId: this.d.channelId,
            payload: { sdp: plain(pc.localDescription), sequence: peer.sequence },
        });
        // Also catches an offer the batcher lost: Odoo checks only after an answer.
        this.recover(peer.id, ESTABLISH_MS);
    }

    // Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
    /** Odoo's _updateRemote: the track on transceiver `index`, then the direction it calls for; a failure recovers. */
    private async updateTransceiver(peer: Peer, index: number, track: MediaStreamTrack | null): Promise<void> {
        const transceiver = peer.pc.getTransceivers()[index];
        if (!transceiver) return;
        try {
            await transceiver.sender.replaceTrack(track);
            transceiver.direction = transceiverDirection(true, !!track);
        } catch {
            this.recover(peer.id);
        }
    }

    /** ICE or connection state of a peer moved: up, recovering, or dropped when closed by the browser. */
    private onConnectionState(peer: Peer): void {
        if (!this.isLive(peer)) return;
        const pc = peer.pc;
        if (pc.iceConnectionState === "closed" || pc.connectionState === "closed") {
            this.dropPeer(peer.id);
            return;
        }
        if (iceOk(pc)) {
            this.maybeUp(peer);
            return;
        }
        if (INVALID_ICE.has(pc.iceConnectionState) || pc.connectionState === "failed" || pc.connectionState === "disconnected") {
            this.report(peer.id, "recovering");
            this.recover(peer.id);
        }
    }

    /** `up` once ICE is connected and the broadcast arrived: the delay resets and a pending check is cancelled. */
    private maybeUp(peer: Peer): void {
        if (!this.isLive(peer) || !peer.broadcast || !iceOk(peer.pc)) return;
        peer.delay = BACKOFF.startMs;
        this.cancelRecovery(peer.id);
        this.report(peer.id, "up");
    }

    // Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
    /**
     * Schedules a check of the session's connection after its delay, or
     * `atLeast` when longer; a pending check stays when it is due no later,
     * so a failure during the establishment wait is checked at its own,
     * shorter delay. Then, unless the connection is connected or gone:
     * `disconnect` to the session, and a new connection with the same
     * sequence and a doubled delay, which offers again.
     */
    private recover(id: number, atLeast = 0): void {
        if (this.closed) return;
        const peer = this.peers.get(id);
        if (!peer) return;
        const wait = Math.max(peer.delay, atLeast);
        const at = this.d.timers.now() + wait;
        const pending = this.recoverTimers.get(id);
        if (pending && pending.at <= at) return;
        this.cancelRecovery(id);
        const h = this.d.timers.setTimeout(() => {
            this.recoverTimers.delete(id);
            const current = this.peers.get(id);
            if (this.closed || !current) return;
            if (iceOk(current.pc) && current.pc.connectionState === "connected") return;
            this.d.send([id], { event: "disconnect", channelId: this.d.channelId, payload: undefined });
            const delay = Math.min(current.delay * 2, BACKOFF.maxMs);
            this.createPeer(id, current.sequence, delay, "recovering");
        }, wait);
        this.recoverTimers.set(id, { h, at });
    }

    private cancelRecovery(id: number): void {
        const pending = this.recoverTimers.get(id);
        if (!pending) return;
        this.d.timers.clearTimeout(pending.h);
        this.recoverTimers.delete(id);
    }

    /** Closes the session's connection, cancels its recovery and reports `closed`. */
    private dropPeer(id: number): void {
        this.cancelRecovery(id);
        const peer = this.peers.get(id);
        if (!peer) return;
        this.peers.delete(id);
        closePeer(peer);
        this.report(id, "closed");
        this.reported.delete(id);
    }

    private report(id: number, state: PeerState): void {
        if (this.reported.get(id) === state) return;
        this.reported.set(id, state);
        this.d.onPeerState(id, state);
    }

    private isLive(peer: Peer): boolean {
        return !this.closed && this.peers.get(peer.id) === peer;
    }

    private audioTrack(): MediaStreamTrack | null {
        return this.audio !== undefined ? this.audio : this.d.audioTrack();
    }
}

function closePeer(peer: Peer): void {
    try {
        peer.dc.close();
    } catch {
        // Already closed.
    }
    try {
        peer.pc.close();
    } catch {
        // Already closed.
    }
}
