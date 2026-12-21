/**
 * A fake RTCPeerConnection for the call mesh tests, imported by the test
 * files that need it (not a global setup file). It keeps what the mesh
 * relies on and no more:
 * - descriptions are SDP text holding only `v=`, `o=`, `m=`, `a=mid:` and
 *   direction lines, the shape of the captured goldens; the `o=` line
 *   carries the fake's id, so the fake that applies a description learns
 *   which fake wrote it (`link`), and the two linked fakes carry each
 *   other's data channel messages;
 * - `setRemoteDescription` of an offer creates a `recvonly` transceiver,
 *   with a null sender track, for each media m-line no transceiver holds
 *   yet, and fires `track` for each m-line the remote side sends on;
 * - `negotiationneeded` is fired as a task (setImmediate), as browsers
 *   queue it, when the connection is `stable` and its data channel, one of
 *   its transceivers, or a transceiver's direction is not negotiated yet:
 *   once after `createDataChannel` on a fresh connection, and again when
 *   it returns to `stable` with a transceiver no m-line negotiates;
 * - ICE and data channels never move by themselves: a test sets them with
 *   `setIce` and `openChannel`;
 * - `log` records, in order, the calls whose order a test checks.
 * No implicit rollback: an offer applied in `have-local-offer` throws.
 */

type Direction = RTCRtpTransceiverDirection;
type Kind = "application" | "audio" | "video";

/** One m-line of a fake description; `direction` is null for the data channel's. */
export interface MLine {
    kind: Kind;
    mid: string;
    direction: Direction | null;
}

/** The origin id and the m-lines of an SDP text; lines other than `o=`, `m=`, `a=mid:` and a direction are skipped. */
export function parseSdp(sdp: string): { origin: number | null; mlines: MLine[] } {
    let origin: number | null = null;
    const mlines: MLine[] = [];
    for (const line of sdp.split(/\r?\n/)) {
        if (line.startsWith("o=")) {
            const id = Number(line.split(" ")[1]);
            origin = Number.isFinite(id) ? id : null;
        } else if (line.startsWith("m=")) {
            const kind = line.slice(2).split(" ")[0] as Kind;
            mlines.push({ kind, mid: String(mlines.length), direction: kind === "application" ? null : "sendrecv" });
        } else if (line.startsWith("a=mid:") && mlines.length) {
            mlines[mlines.length - 1].mid = line.slice(6);
        } else if (/^a=(sendrecv|sendonly|recvonly|inactive)$/.test(line) && mlines.length) {
            mlines[mlines.length - 1].direction = line.slice(2) as Direction;
        }
    }
    return { origin, mlines };
}

/** SDP text for the m-lines, with `origin` on the `o=` line. */
export function writeSdp(origin: number, mlines: MLine[]): string {
    let sdp = `v=0\r\no=- ${origin} 0 IN IP4 0.0.0.0\r\n`;
    for (const m of mlines) {
        sdp += m.kind === "application"
            ? `m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=mid:${m.mid}\r\n`
            : `m=${m.kind} 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:${m.mid}\r\na=${m.direction}\r\n`;
    }
    return sdp;
}

/** The kinds of a description's m-lines, in order; [] for none. */
export function mlinesOf(desc: { sdp?: string } | null | undefined): Kind[] {
    return desc?.sdp ? parseSdp(desc.sdp).mlines.map((m) => m.kind) : [];
}

/** The direction of each m-line of a description, null for the data channel's. */
export function directionsOf(desc: { sdp?: string } | null | undefined): (Direction | null)[] {
    return desc?.sdp ? parseSdp(desc.sdp).mlines.map((m) => m.direction) : [];
}

let trackIds = 0;

/** A media track: `stop()` ends it. */
export class FakeTrack {
    readonly id: string;
    readyState: "live" | "ended" = "live";
    enabled = true;

    constructor(readonly kind: "audio" | "video" = "audio", id?: string) {
        this.id = id ?? `${kind}-${++trackIds}`;
    }

    stop(): void {
        this.readyState = "ended";
    }
}

function sends(d: Direction | null): boolean {
    return d === "sendrecv" || d === "sendonly";
}

function receives(d: Direction | null): boolean {
    return d === "sendrecv" || d === "recvonly";
}

/** The answer's direction for a local transceiver facing a remote m-line. */
function answerDirection(remote: Direction | null, local: Direction): Direction {
    const send = sends(local) && receives(remote);
    const recv = receives(local) && sends(remote);
    return send && recv ? "sendrecv" : send ? "sendonly" : recv ? "recvonly" : "inactive";
}

class FakeSender {
    track: FakeTrack | null = null;

    constructor(private readonly t: FakeTransceiver) {}

    async replaceTrack(track: FakeTrack | null): Promise<void> {
        const pc = this.t.pc;
        if (pc.replaceTrackError) throw pc.replaceTrackError;
        pc.log.push(`replaceTrack:${pc.indexOf(this.t)}:${track ? track.id : "null"}`);
        this.track = track;
    }
}

export class FakeTransceiver {
    readonly sender: FakeSender;
    readonly receiver: { track: FakeTrack | null } = { track: null };
    /** The local direction the last completed negotiation carried; null before. */
    negotiatedDirection: Direction | null = null;
    /** True once a `track` event fired for this transceiver. */
    trackFired = false;
    stopped = false;
    private dir: Direction;

    constructor(readonly pc: FakePeerConnection, readonly kind: "audio" | "video", direction: Direction) {
        this.dir = direction;
        this.sender = new FakeSender(this);
    }

    get direction(): Direction {
        return this.dir;
    }

    set direction(d: Direction) {
        this.pc.log.push(`direction:${this.pc.indexOf(this)}=${d}`);
        this.dir = d;
        this.pc.scheduleNegotiationCheck();
    }

    stop(): void {
        this.stopped = true;
    }
}

/** A negotiated data channel: `send` reaches the linked fake's channel when both are open. */
export class FakeDataChannel extends EventTarget {
    readyState: RTCDataChannelState = "connecting";
    /** Every text sent, in order. */
    readonly sent: string[] = [];

    constructor(readonly pc: FakePeerConnection, readonly label: string, readonly options: RTCDataChannelInit) {
        super();
    }

    send(data: string): void {
        if (this.readyState !== "open") throw new Error("InvalidStateError: data channel not open");
        this.sent.push(data);
        const remote = this.pc.link?.dc;
        if (remote && remote.readyState === "open") {
            queueMicrotask(() => {
                if (remote.readyState !== "open") return;
                remote.dispatchEvent(Object.assign(new Event("message"), { data }));
            });
        }
    }

    close(): void {
        this.readyState = "closed";
    }
}

/** A plain description, the shape `RTCSessionDescription.toJSON` gives. */
export interface FakeDescription {
    type: RTCSdpType;
    sdp: string;
}

export class FakePeerConnection extends EventTarget {
    signalingState: RTCSignalingState = "stable";
    iceConnectionState: RTCIceConnectionState = "new";
    connectionState: RTCPeerConnectionState = "new";
    localDescription: FakeDescription | null = null;
    remoteDescription: FakeDescription | null = null;
    dc: FakeDataChannel | null = null;
    /** The fake whose description this one applied last; null before. */
    link: FakePeerConnection | null = null;
    /** Calls in order: `addTransceiver:<kind>`, `created:<kind>`, `replaceTrack:<i>:<id>`, `direction:<i>=<d>`, `createOffer`, `createAnswer`, `setLocal:<type>`, `setRemote:<type>`, `rollback`, `addIceCandidate`, `close`. */
    readonly log: string[] = [];
    /** The candidates addIceCandidate received. */
    readonly candidates: unknown[] = [];
    /** What getStats returns, one row per stats object. */
    statsRows: Record<string, unknown>[] = [];
    /** When set, getStats rejects with it. */
    statsError: Error | null = null;
    /** When set, addIceCandidate rejects with it. */
    candidateError: Error | null = null;
    /** When set, replaceTrack rejects with it. */
    replaceTrackError: Error | null = null;
    closed = false;
    private readonly transceivers: FakeTransceiver[] = [];
    private dcNegotiated = false;
    private checkQueued = false;
    /** Set when negotiationneeded fired; cleared when the state leaves `stable`, so a return to it checks again. */
    private negotiationFired = false;

    constructor(readonly network: FakeNetwork, readonly id: number, readonly config: RTCConfiguration, readonly owner: string) {
        super();
    }

    indexOf(t: FakeTransceiver): number {
        return this.transceivers.indexOf(t);
    }

    createDataChannel(label: string, options: RTCDataChannelInit = {}): FakeDataChannel {
        this.dc = new FakeDataChannel(this, label, options);
        this.scheduleNegotiationCheck();
        return this.dc;
    }

    addTransceiver(kind: "audio" | "video"): FakeTransceiver {
        if (this.closed) throw new Error("InvalidStateError: closed");
        this.log.push(`addTransceiver:${kind}`);
        const t = new FakeTransceiver(this, kind, "sendrecv");
        this.transceivers.push(t);
        this.scheduleNegotiationCheck();
        return t;
    }

    getTransceivers(): FakeTransceiver[] {
        return [...this.transceivers];
    }

    getSenders(): FakeSender[] {
        return this.transceivers.map((t) => t.sender);
    }

    async createOffer(): Promise<FakeDescription> {
        if (this.closed) throw new Error("InvalidStateError: closed");
        this.log.push("createOffer");
        const mlines: MLine[] = [];
        if (this.dc) mlines.push({ kind: "application", mid: "0", direction: null });
        for (const t of this.transceivers) {
            mlines.push({ kind: t.kind, mid: String(mlines.length), direction: t.direction });
        }
        return { type: "offer", sdp: writeSdp(this.id, mlines) };
    }

    async createAnswer(): Promise<FakeDescription> {
        if (this.signalingState !== "have-remote-offer") throw new Error("InvalidStateError: no remote offer");
        this.log.push("createAnswer");
        let media = 0;
        const mlines = parseSdp(this.remoteDescription!.sdp).mlines.map((m): MLine => {
            if (m.kind === "application") return { ...m };
            const t = this.transceivers[media++];
            return { kind: m.kind, mid: m.mid, direction: t ? answerDirection(m.direction, t.direction) : "inactive" };
        });
        return { type: "answer", sdp: writeSdp(this.id, mlines) };
    }

    async setLocalDescription(desc: { type: RTCSdpType; sdp?: string }): Promise<void> {
        if (this.closed) throw new Error("InvalidStateError: closed");
        if (desc.type === "rollback") {
            if (this.signalingState !== "have-local-offer") throw new Error("InvalidStateError: nothing to roll back");
            this.log.push("rollback");
            this.localDescription = null;
            this.setSignaling("stable");
            return;
        }
        this.log.push(`setLocal:${desc.type}`);
        if (desc.type === "offer") {
            if (this.signalingState !== "stable") throw new Error("InvalidStateError: offer outside stable");
            this.localDescription = { type: "offer", sdp: desc.sdp! };
            this.setSignaling("have-local-offer");
        } else if (desc.type === "answer") {
            if (this.signalingState !== "have-remote-offer") throw new Error("InvalidStateError: no remote offer");
            this.localDescription = { type: "answer", sdp: desc.sdp! };
            this.markNegotiated(desc.sdp!);
            this.setSignaling("stable");
        }
    }

    async setRemoteDescription(desc: { type: RTCSdpType; sdp?: string }): Promise<void> {
        if (this.closed) throw new Error("InvalidStateError: closed");
        this.log.push(`setRemote:${desc.type}`);
        const { origin, mlines } = parseSdp(desc.sdp ?? "");
        const other = origin === null ? undefined : this.network.get(origin);
        if (other && other !== this) {
            this.link = other;
            other.link = this;
        }
        if (desc.type === "offer") {
            if (this.signalingState !== "stable") throw new Error("InvalidStateError: offer outside stable");
            this.remoteDescription = { type: "offer", sdp: desc.sdp! };
            let media = 0;
            for (const m of mlines) {
                if (m.kind === "application") continue;
                if (media >= this.transceivers.length) {
                    this.log.push(`created:${m.kind}`);
                    this.transceivers.push(new FakeTransceiver(this, m.kind as "audio" | "video", "recvonly"));
                }
                media++;
            }
            this.setSignaling("have-remote-offer");
        } else if (desc.type === "answer") {
            if (this.signalingState !== "have-local-offer") throw new Error("InvalidStateError: no local offer");
            this.remoteDescription = { type: "answer", sdp: desc.sdp! };
            this.markNegotiated(this.localDescription!.sdp, mlines);
            this.setSignaling("stable");
        }
        this.fireTracks(mlines);
    }

    async addIceCandidate(candidate: unknown): Promise<void> {
        if (this.closed) throw new Error("InvalidStateError: closed");
        if (this.candidateError) throw this.candidateError;
        if (!this.remoteDescription) throw new Error("InvalidStateError: no remote description");
        this.log.push("addIceCandidate");
        this.candidates.push(candidate);
    }

    async getStats(): Promise<Map<string, Record<string, unknown>>> {
        if (this.statsError) throw this.statsError;
        return new Map(this.statsRows.map((r, i) => [String(r.id ?? i), r]));
    }

    close(): void {
        if (this.closed) return;
        this.log.push("close");
        this.closed = true;
        this.signalingState = "closed";
        this.iceConnectionState = "closed";
        this.connectionState = "closed";
        this.dc?.close();
        for (const t of this.transceivers) t.stop();
    }

    // -- test controls -----------------------------------------------------

    /** Moves ICE (and the connection state that follows it) and fires both change events. */
    setIce(state: RTCIceConnectionState): void {
        this.iceConnectionState = state;
        this.connectionState = state === "completed" ? "connected"
            : state === "checking" ? "connecting"
                : state as RTCPeerConnectionState;
        this.dispatchEvent(new Event("iceconnectionstatechange"));
        this.dispatchEvent(new Event("connectionstatechange"));
    }

    /** Opens this fake's data channel and the linked fake's, then fires `open` on both. */
    openChannel(): void {
        const ends = [this.dc, this.link?.dc].filter((d): d is FakeDataChannel => !!d && d.readyState !== "closed");
        for (const d of ends) d.readyState = "open";
        for (const d of ends) d.dispatchEvent(new Event("open"));
    }

    /** Fires `icecandidate` with this candidate (null: end of candidates). */
    emitCandidate(candidate: unknown): void {
        this.dispatchEvent(Object.assign(new Event("icecandidate"), { candidate }));
    }

    // -- internals -----------------------------------------------------------

    /** Queues one negotiation check as a task; calls made before it runs share it. */
    scheduleNegotiationCheck(): void {
        if (this.checkQueued) return;
        this.checkQueued = true;
        setImmediate(() => {
            this.checkQueued = false;
            if (this.closed || this.signalingState !== "stable" || this.negotiationFired) return;
            if (!this.needsNegotiation()) return;
            this.negotiationFired = true;
            this.dispatchEvent(new Event("negotiationneeded"));
        });
    }

    private needsNegotiation(): boolean {
        if (this.dc && !this.dcNegotiated) return true;
        return this.transceivers.some((t) => t.negotiatedDirection !== t.direction);
    }

    private setSignaling(state: RTCSignalingState): void {
        this.signalingState = state;
        if (state !== "stable") {
            this.negotiationFired = false;
            return;
        }
        this.scheduleNegotiationCheck();
    }

    /** Records what a completed offer/answer negotiated: the data channel and the media m-lines it holds. */
    private markNegotiated(sdp: string, answer?: MLine[]): void {
        const lines = answer ?? parseSdp(sdp).mlines;
        if (lines.some((m) => m.kind === "application")) this.dcNegotiated = true;
        const media = lines.filter((m) => m.kind !== "application").length;
        this.transceivers.forEach((t, i) => {
            if (i < media) t.negotiatedDirection = t.direction;
        });
    }

    /** Fires `track` for each media m-line the remote side sends on, once per transceiver. */
    private fireTracks(mlines: MLine[]): void {
        let media = 0;
        for (const m of mlines) {
            if (m.kind === "application") continue;
            const t = this.transceivers[media++];
            if (!t || t.trackFired || !sends(m.direction)) continue;
            t.trackFired = true;
            const track = new FakeTrack(m.kind as "audio" | "video");
            t.receiver.track = track;
            this.dispatchEvent(Object.assign(new Event("track"), { track, transceiver: t, streams: [] }));
        }
    }
}

/** The fakes of one test, by id, so a description finds the fake that wrote it. */
export class FakeNetwork {
    readonly all: FakePeerConnection[] = [];
    private next = 100;

    create(config: RTCConfiguration, owner: string): FakePeerConnection {
        const pc = new FakePeerConnection(this, this.next++, config, owner);
        this.all.push(pc);
        return pc;
    }

    get(id: number): FakePeerConnection | undefined {
        return this.all.find((pc) => pc.id === id);
    }

    /** The fakes `owner` created, oldest first. */
    of(owner: string): FakePeerConnection[] {
        return this.all.filter((pc) => pc.owner === owner);
    }

    /** The latest fake `owner` created. */
    last(owner: string): FakePeerConnection {
        const list = this.of(owner);
        if (!list.length) throw new Error(`no peer connection for ${owner}`);
        return list[list.length - 1];
    }
}

/** Waits until the queued tasks (negotiationneeded) and their microtasks have run. */
export async function settle(rounds = 3): Promise<void> {
    for (let i = 0; i < rounds; i++) await new Promise<void>((r) => setImmediate(r));
}
