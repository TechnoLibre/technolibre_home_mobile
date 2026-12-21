import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKOFF, CallMesh, ESTABLISH_MS, type MeshDeps } from "../services/chat/call/callMesh";
import {
    decodeMessage,
    encodeMessage,
    type LocalMediaState,
    type P2pMessage,
    type Timers,
} from "../services/chat/call/callProtocol";
import {
    directionsOf,
    FakeNetwork,
    FakePeerConnection,
    FakeTrack,
    mlinesOf,
    settle,
    writeSdp,
} from "./setup/fakePeerConnection";

const FIXTURES = resolve(__dirname, "fixtures/call");

function fixture(name: string): any {
    return JSON.parse(readFileSync(resolve(FIXTURES, `${name}.json`), "utf-8"));
}

/** The channel of the captured goldens. */
const CH = 3;

/** Timers driven by hand: `tick()` runs what is due, in order. */
function manualTimers() {
    let now = 0;
    let next = 1;
    const due = new Map<number, { at: number; fn: () => void }>();
    const timers: Timers = {
        setTimeout: (fn, ms) => {
            const h = next++;
            due.set(h, { at: now + ms, fn });
            return h;
        },
        clearTimeout: (h) => {
            due.delete(h as number);
        },
        now: () => now,
    };
    function tick(ms: number) {
        const end = now + ms;
        for (;;) {
            const ready = [...due.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at);
            if (!ready.length) break;
            const [h, t] = ready[0];
            due.delete(h);
            now = t.at;
            t.fn();
        }
        now = end;
    }
    return { timers, tick, pending: () => due.size };
}

interface Sent {
    from: number;
    to: number;
    m: P2pMessage;
}

/**
 * The bus between the meshes of a test: what a mesh sends is logged and
 * queued as JSON text, as notify_call_members carries it; `pump()` hands
 * it to the target mesh, if any, until nothing is left to deliver.
 */
class Wire {
    readonly log: Sent[] = [];
    private readonly queue: { from: number; to: number; text: string }[] = [];
    readonly meshes = new Map<number, CallMesh>();

    sender(from: number) {
        return (targets: number[], m: P2pMessage) => {
            for (const to of targets) {
                this.log.push({ from, to, m });
                this.queue.push({ from, to, text: encodeMessage(m) });
            }
        };
    }

    async pump(): Promise<void> {
        for (let guard = 0; guard < 200; guard++) {
            await settle();
            const msg = this.queue.shift();
            if (!msg) {
                await settle();
                if (!this.queue.length) return;
                continue;
            }
            const mesh = this.meshes.get(msg.to);
            const m = decodeMessage(msg.text, CH);
            if (mesh && m) await mesh.onSignal(msg.from, m);
        }
        throw new Error("the wire never went quiet");
    }

    /** Messages from `from` to `to`, by event when given. */
    between(from: number, to: number, event?: string): P2pMessage[] {
        return this.log.filter((s) => s.from === from && s.to === to && (!event || s.m.event === event)).map((s) => s.m);
    }

    /** Drops what is queued, undelivered (a lost notify_call_members). */
    drop(): void {
        this.queue.length = 0;
    }
}

interface Side {
    mesh: CallMesh;
    id: number;
    owner: string;
    mic: { track: FakeTrack | null };
    local: LocalMediaState;
    states: [number, string][];
    tracks: [number, FakeTrack][];
    infos: [number, any][];
    broadcasts: [number, number][];
    seqs: Map<number, number>;
}

function side(
    net: FakeNetwork,
    wire: Wire,
    timers: Timers,
    id: number,
    opts: { iceServers?: RTCIceServer[] } = {},
): Side {
    const owner = `s${id}`;
    const s = {
        id,
        owner,
        mic: { track: new FakeTrack("audio", `mic${id}`) as FakeTrack | null },
        local: { talking: false, cameraOn: false } as LocalMediaState,
        states: [] as [number, string][],
        tracks: [] as [number, FakeTrack][],
        infos: [] as [number, any][],
        broadcasts: [] as [number, number][],
        seqs: new Map<number, number>(),
    } as Side;
    const deps: MeshDeps = {
        selfId: id,
        channelId: CH,
        iceServers: opts.iceServers ?? [{ urls: ["stun:192.0.2.1:3478"] }],
        createPc: (c) => net.create(c, owner) as unknown as RTCPeerConnection,
        send: wire.sender(id),
        audioTrack: () => s.mic.track as unknown as MediaStreamTrack | null,
        local: () => s.local,
        knownSequence: (peer) => s.seqs.get(peer),
        onRemoteTrack: (peer, track) => s.tracks.push([peer, track as unknown as FakeTrack]),
        onPeerState: (peer, state) => s.states.push([peer, state]),
        onInfo: (peer, info) => s.infos.push([peer, info]),
        onBroadcast: (peer, sequence) => {
            s.broadcasts.push([peer, sequence]);
            if ((s.seqs.get(peer) ?? 0) < sequence) s.seqs.set(peer, sequence);
        },
        timers,
    };
    s.mesh = new CallMesh(deps);
    wire.meshes.set(id, s.mesh);
    return s;
}

/** Two meshes, 1 and 2, on one wire and one clock. */
function pair() {
    const net = new FakeNetwork();
    const wire = new Wire();
    const clock = manualTimers();
    const a = side(net, wire, clock.timers, 1);
    const b = side(net, wire, clock.timers, 2);
    return { net, wire, clock, a, b };
}

/** `a` offers to `b` with sequence 1, the signalling runs to its end, then ICE connects and the channels open. */
async function connected() {
    const p = pair();
    p.a.mesh.offerTo([2], 1);
    await p.wire.pump();
    const pcA = p.net.last("s1");
    pcA.setIce("connected");
    pcA.link!.setIce("connected");
    pcA.openChannel();
    await p.wire.pump();
    return { ...p, pcA, pcB: p.net.last("s2") };
}

function statesOf(s: Side, peer: number): string[] {
    return s.states.filter(([id]) => id === peer).map(([, st]) => st);
}

describe("callMesh", () => {
    it("offer carries only the data channel; the answerer adds audio, video, video in order", async () => {
        const { net, wire, a } = pair();
        wire.meshes.delete(2);
        a.mesh.offerTo([2], 1);
        await wire.pump();
        const offers = wire.between(1, 2, "offer");
        expect(offers).toHaveLength(1);
        expect(mlinesOf(offers[0].payload.sdp)).toEqual(["application"]);
        expect(offers[0].payload.sequence).toBe(1);
        const pcA = net.last("s1");
        expect(pcA.config.iceServers).toEqual([{ urls: ["stun:192.0.2.1:3478"] }]);
        expect(pcA.dc?.label).toBe("notifications");
        expect(pcA.dc?.options).toEqual({ negotiated: true, id: 1 });
        expect(pcA.getTransceivers()).toHaveLength(0);

        // The answerer, on the offer the capture recorded: session 5 offers on channel 3.
        const capture = fixture("peer_notification_offer").payload;
        const b = side(net, wire, manualTimers().timers, 6);
        const offer = decodeMessage(capture.notifications[0], CH)!;
        await b.mesh.onSignal(capture.sender, offer);
        const pcB = net.last("s6");
        expect(pcB.getTransceivers().map((t) => t.kind)).toEqual(["audio", "video", "video"]);
        expect(pcB.log.filter((l) => l.startsWith("addTransceiver"))).toEqual([
            "addTransceiver:audio", "addTransceiver:video", "addTransceiver:video",
        ]);
        const answers = wire.between(6, 5, "answer");
        expect(answers).toHaveLength(1);
        expect(answers[0].payload.sdp.type).toBe("answer");
        expect(mlinesOf(answers[0].payload.sdp)).toEqual(["application"]);
    });

    it("answerer re-offers after adding transceivers", async () => {
        const { wire, a, b } = pair();
        a.mesh.offerTo([2], 1);
        await wire.pump();
        const fromB = wire.between(2, 1);
        expect(fromB.map((m) => m.event)).toEqual(["answer", "offer"]);
        expect(fromB[1].payload.sequence).toBe(1);
        expect(mlinesOf(fromB[1].payload.sdp)).toEqual(["application", "audio", "video", "video"]);
        expect(wire.between(1, 2, "offer")).toHaveLength(1);
        expect(b.states).toEqual([[1, "connecting"]]);
        expect(a.states).toEqual([[2, "connecting"]]);
    });

    it("caller answers the 3-m-line renegotiation with its mic on transceiver 0, sendrecv", async () => {
        const { net, wire, a } = pair();
        a.mesh.offerTo([2], 1);
        await wire.pump();
        const pcA = net.last("s1");
        const pcB = net.last("s2");
        // The caller adds none: setRemoteDescription made all three.
        expect(pcA.log.filter((l) => l.startsWith("addTransceiver"))).toEqual([]);
        expect(pcA.log.filter((l) => l.startsWith("created"))).toEqual(["created:audio", "created:video", "created:video"]);
        const answerAt = pcA.log.indexOf("createAnswer");
        expect(answerAt).toBeGreaterThan(-1);
        for (const step of ["replaceTrack:0:mic1", "direction:0=sendrecv", "replaceTrack:1:null", "direction:1=recvonly", "replaceTrack:2:null", "direction:2=recvonly"]) {
            const at = pcA.log.indexOf(step);
            expect(at, step).toBeGreaterThan(-1);
            expect(at, step).toBeLessThan(answerAt);
        }
        expect(pcA.getTransceivers().map((t) => t.direction)).toEqual(["sendrecv", "recvonly", "recvonly"]);
        expect(pcA.getTransceivers()[0].sender.track?.id).toBe("mic1");
        const answer = wire.between(1, 2, "answer");
        expect(answer).toHaveLength(1);
        expect(mlinesOf(answer[0].payload.sdp)).toEqual(["application", "audio", "video", "video"]);
        expect(directionsOf(answer[0].payload.sdp)[1]).toBe("sendrecv");
        // Its answer reaches the answerer, whose transceiver 0 sends its own mic.
        expect(pcB.signalingState).toBe("stable");
        expect(pcB.remoteDescription?.type).toBe("answer");
        expect(pcB.getTransceivers()[0].direction).toBe("sendrecv");
        expect(pcB.getTransceivers()[0].sender.track?.id).toBe("mic2");
        expect(pcA.signalingState).toBe("stable");
    });

    it("every accepted offer updates the transceivers again", async () => {
        const { net, wire, a, b } = pair();
        a.mesh.offerTo([2], 1);
        await wire.pump();
        const pcA = net.last("s1");
        const firstAnswer = pcA.log.indexOf("createAnswer");
        a.mic.track = null;
        // The answerer stops sending: its direction change renegotiates on the same connection.
        await b.mesh.replaceAudio(null);
        await wire.pump();
        expect(wire.between(2, 1, "offer")).toHaveLength(2);
        const secondAnswer = pcA.log.lastIndexOf("createAnswer");
        expect(secondAnswer).toBeGreaterThan(firstAnswer);
        const again = pcA.log.slice(firstAnswer + 1, secondAnswer);
        expect(again).toEqual(expect.arrayContaining([
            "replaceTrack:0:null", "direction:0=recvonly",
            "replaceTrack:1:null", "direction:1=recvonly",
            "replaceTrack:2:null", "direction:2=recvonly",
        ]));
        expect(pcA.getTransceivers()[0].direction).toBe("recvonly");
        expect(net.of("s1")).toHaveLength(1);
    });

    it("data channel open sends info then broadcast with the peer sequence", async () => {
        const { pcA, pcB, a, b } = await connected();
        expect(pcA.dc!.sent).toEqual([
            JSON.stringify(fixture("datachannel_info").data),
            JSON.stringify(fixture("datachannel_broadcast").data),
        ]);
        expect(pcB.dc!.sent.map((t) => JSON.parse(t))).toEqual([
            { event: "info", channelId: CH, payload: fixture("datachannel_info").data.payload },
            { event: "broadcast", channelId: CH, payload: { sequence: 1 } },
        ]);
        expect(a.infos).toEqual([[2, fixture("datachannel_info").data.payload]]);
        expect(a.broadcasts).toEqual([[2, 1]]);
        expect(b.broadcasts).toEqual([[1, 1]]);
    });

    it("glare: the side whose remote id is greater rolls back and answers", async () => {
        const { net, wire, clock, a, b } = pair();
        a.mesh.offerTo([2], 1);
        b.mesh.offerTo([1], 1);
        await wire.pump();
        const pcA = net.last("s1");
        const pcB = net.last("s2");
        expect(net.of("s1")).toHaveLength(1);
        expect(net.of("s2")).toHaveLength(1);
        // 1 yields to 2: it rolls back its own offer and answers 2's.
        expect(pcA.log).toContain("rollback");
        expect(pcB.log).not.toContain("rollback");
        expect(wire.log.find((s) => s.m.event === "answer")).toMatchObject({ from: 1, to: 2 });
        // Then 1, now the answerer, renegotiates its transceivers and 2 answers.
        expect(pcA.getTransceivers().map((t) => t.direction)).toEqual(["sendrecv", "recvonly", "recvonly"]);
        expect(pcB.getTransceivers()[0].direction).toBe("sendrecv");
        expect([pcA.signalingState, pcB.signalingState]).toEqual(["stable", "stable"]);
        pcA.setIce("connected");
        pcB.setIce("connected");
        pcA.openChannel();
        await wire.pump();
        expect(statesOf(a, 2)).toEqual(["connecting", "up"]);
        expect(statesOf(b, 1)).toEqual(["connecting", "up"]);
        clock.tick(60_000);
        await wire.pump();
        expect(wire.log.filter((s) => s.m.event === "disconnect")).toEqual([]);
    });

    it("an offer with a lower sequence than known is ignored", async () => {
        const { net, wire, b } = pair();
        b.seqs.set(1, 5);
        const captured = decodeMessage(fixture("peer_notification_offer").payload.notifications[0], CH)!;
        const offer: P2pMessage = { ...captured, payload: { ...captured.payload, sequence: 3 } };
        await b.mesh.onSignal(1, offer);
        await wire.pump();
        expect(net.of("s2")).toHaveLength(0);
        expect(wire.log).toEqual([]);
        expect(b.states).toEqual([]);
        // The same sequence as known renegotiates: accepted.
        await b.mesh.onSignal(1, { ...offer, payload: { ...offer.payload, sequence: 5 } });
        expect(net.of("s2")).toHaveLength(1);
        expect(wire.between(2, 1, "answer")).toHaveLength(1);
    });

    it("up only after ICE connected AND broadcast", async () => {
        const { net, wire, clock, a } = pair();
        a.mesh.offerTo([2], 1);
        await wire.pump();
        const pcA = net.last("s1");
        const pcB = net.last("s2");
        pcA.setIce("connected");
        pcB.setIce("connected");
        await wire.pump();
        expect(statesOf(a, 2)).toEqual(["connecting"]);
        pcA.setIce("checking");
        pcA.openChannel();
        await wire.pump();
        expect(a.broadcasts).toEqual([[2, 1]]);
        expect(statesOf(a, 2)).toEqual(["connecting"]);
        pcA.setIce("connected");
        expect(statesOf(a, 2)).toEqual(["connecting", "up"]);
        // An up peer is left alone by the answer timeout.
        clock.tick(60_000);
        await wire.pump();
        expect(wire.between(1, 2, "disconnect")).toEqual([]);
        expect(net.of("s1")).toHaveLength(1);
    });

    it("ICE failed → disconnect sent, peer re-offered after 2 s, then 4 s on a second failure; reset after up", async () => {
        const { net, wire, clock, a, b, pcA } = await connected();
        expect(statesOf(a, 2)).toEqual(["connecting", "up"]);
        const offersBefore = wire.between(1, 2, "offer").length;

        pcA.setIce("failed");
        expect(statesOf(a, 2)).toEqual(["connecting", "up", "recovering"]);
        clock.tick(BACKOFF.startMs - 1);
        await settle();
        expect(wire.between(1, 2, "disconnect")).toHaveLength(0);
        wire.meshes.delete(2);
        clock.tick(1);
        await wire.pump();
        expect(wire.between(1, 2, "disconnect")).toHaveLength(1);
        expect(pcA.closed).toBe(true);
        expect(net.of("s1")).toHaveLength(2);
        const second = net.last("s1");
        const reoffers = wire.between(1, 2, "offer").slice(offersBefore);
        expect(reoffers).toHaveLength(1);
        expect(reoffers[0].payload.sequence).toBe(1);
        expect(mlinesOf(reoffers[0].payload.sdp)).toEqual(["application"]);

        // Second failure: 4 s.
        second.setIce("failed");
        clock.tick(2 * BACKOFF.startMs - 1);
        await settle();
        expect(wire.between(1, 2, "disconnect")).toHaveLength(1);
        clock.tick(1);
        await wire.pump();
        expect(wire.between(1, 2, "disconnect")).toHaveLength(2);
        expect(net.of("s1")).toHaveLength(3);
        expect(statesOf(a, 2)).toEqual(["connecting", "up", "recovering"]);

        // The peer comes back: it gets the disconnect the wire lost, then
        // the third connection's own recovery (8 s) offers again; once up,
        // the next failure waits 2 s again.
        wire.meshes.set(2, b.mesh);
        wire.drop();
        await b.mesh.onSignal(1, { event: "disconnect", channelId: CH, payload: undefined });
        clock.tick(4 * BACKOFF.startMs);
        await wire.pump();
        const fourth = net.last("s1");
        expect(net.of("s1")).toHaveLength(4);
        await wire.pump();
        fourth.setIce("connected");
        fourth.link!.setIce("connected");
        fourth.openChannel();
        await wire.pump();
        expect(statesOf(a, 2).at(-1)).toBe("up");
        const disconnects = wire.between(1, 2, "disconnect").length;
        fourth.setIce("failed");
        clock.tick(BACKOFF.startMs - 1);
        await settle();
        expect(wire.between(1, 2, "disconnect")).toHaveLength(disconnects);
        clock.tick(1);
        await wire.pump();
        expect(wire.between(1, 2, "disconnect")).toHaveLength(disconnects + 1);
    });

    it("answer timeout: not connected after the delay → recovery", async () => {
        const { net, wire, clock, a } = pair();
        wire.meshes.delete(2);
        a.mesh.offerTo([2], 1);
        await wire.pump();
        expect(net.of("s1")).toHaveLength(1);
        // A connection still being established is left alone past the 2 s backoff.
        expect(ESTABLISH_MS).toBeGreaterThan(BACKOFF.startMs);
        clock.tick(ESTABLISH_MS - 1);
        await wire.pump();
        expect(wire.between(1, 2, "disconnect")).toHaveLength(0);
        clock.tick(1);
        await wire.pump();
        expect(wire.between(1, 2).map((m) => m.event)).toEqual(["offer", "disconnect", "offer"]);
        expect(net.of("s1")[0].closed).toBe(true);
        expect(net.of("s1")).toHaveLength(2);
        expect(statesOf(a, 2)).toEqual(["connecting", "recovering"]);

        // The same check follows an answer: the answerer of the captured offer recovers too.
        const capture = fixture("peer_notification_offer").payload;
        const b = side(net, wire, clock.timers, 6);
        await b.mesh.onSignal(capture.sender, decodeMessage(capture.notifications[0], CH)!);
        await settle();
        const answered = wire.between(6, 5).map((m) => m.event);
        expect(answered).toEqual(["answer", "offer"]);
        clock.tick(ESTABLISH_MS - 1);
        await settle();
        expect(wire.between(6, 5).map((m) => m.event)).toEqual(answered);
        clock.tick(1);
        await settle();
        expect(wire.between(6, 5).map((m) => m.event)).toEqual([...answered, "disconnect", "offer"]);
        expect(net.of("s6")[0].closed).toBe(true);

        // An offer that already carries the three media m-lines gets an answer and no offer back: the answer alone sets the check.
        const sdp = writeSdp(999, [
            { kind: "application", mid: "0", direction: null },
            { kind: "audio", mid: "1", direction: "sendrecv" },
            { kind: "video", mid: "2", direction: "recvonly" },
            { kind: "video", mid: "3", direction: "recvonly" },
        ]);
        await b.mesh.onSignal(8, { event: "offer", channelId: CH, payload: { sdp: { type: "offer", sdp }, sequence: 1 } });
        await settle();
        expect(wire.between(6, 8).map((m) => m.event)).toEqual(["answer"]);
        clock.tick(ESTABLISH_MS);
        await settle();
        expect(wire.between(6, 8).map((m) => m.event)).toEqual(["answer", "disconnect", "offer"]);
    });

    it("an ICE failure during the establishment wait is checked at its own 2 s", async () => {
        const { net, wire, clock, a } = pair();
        wire.meshes.delete(2);
        a.mesh.offerTo([2], 1);
        await wire.pump();
        net.last("s1").setIce("failed");
        clock.tick(BACKOFF.startMs - 1);
        await settle();
        expect(wire.between(1, 2, "disconnect")).toHaveLength(0);
        clock.tick(1);
        await wire.pump();
        expect(wire.between(1, 2, "disconnect")).toHaveLength(1);
        expect(net.of("s1")).toHaveLength(2);
    });

    it("incoming disconnect closes without re-offer", async () => {
        const { net, wire, clock, b, pcB } = await connected();
        const sent = wire.log.length;
        await b.mesh.onSignal(1, { event: "disconnect", channelId: CH, payload: undefined });
        expect(pcB.closed).toBe(true);
        expect(statesOf(b, 1).at(-1)).toBe("closed");
        clock.tick(120_000);
        await wire.pump();
        expect(wire.log.slice(sent).filter((s) => s.from === 2)).toEqual([]);
        expect(net.of("s2")).toHaveLength(1);
    });

    it("remove closes and sends nothing", async () => {
        const { net, wire, clock, a, pcA } = await connected();
        const sent = wire.log.length;
        a.mesh.remove(2);
        expect(pcA.closed).toBe(true);
        expect(statesOf(a, 2).at(-1)).toBe("closed");
        clock.tick(120_000);
        await wire.pump();
        expect(wire.log.slice(sent).filter((s) => s.from === 1)).toEqual([]);
        expect(net.of("s1")).toHaveLength(1);
        expect(clock.pending()).toBe(0);
    });

    it("replaceAudio uses replaceTrack on transceiver 0, never addTransceiver", async () => {
        const { net, wire, a, pcA } = await connected();
        const before = pcA.log.length;
        const mic = new FakeTrack("audio", "mic1b");
        await a.mesh.replaceAudio(mic as unknown as MediaStreamTrack);
        expect(pcA.log.slice(before)).toEqual(["replaceTrack:0:mic1b", "direction:0=sendrecv"]);
        expect(pcA.getTransceivers()).toHaveLength(3);
        expect(pcA.getTransceivers()[0].sender.track).toBe(mic);
        // A peer still on its data-channel-only offer gets no transceiver; its next accepted offer takes the new track.
        a.mesh.offerTo([7], 2);
        await wire.pump();
        const pc7 = net.last("s1");
        await a.mesh.replaceAudio(null);
        expect(pc7.getTransceivers()).toHaveLength(0);
        expect(pc7.log.some((l) => l.startsWith("addTransceiver"))).toBe(false);
        expect(pcA.getTransceivers()[0].direction).toBe("recvonly");
    });

    it("stats sums inbound audio packets and energy per peer", async () => {
        const { net, wire, a } = pair();
        wire.meshes.delete(2);
        a.mesh.offerTo([2, 3], 1);
        await wire.pump();
        const [pc2, pc3] = net.of("s1");
        pc2.statsRows = [
            { id: "i1", type: "inbound-rtp", kind: "audio", packetsReceived: 10, totalAudioEnergy: 0.5, packetsLost: 1 },
            { id: "i2", type: "inbound-rtp", kind: "audio", packetsReceived: 5, totalAudioEnergy: 0.25, packetsLost: 2 },
            { id: "i3", type: "inbound-rtp", kind: "video", packetsReceived: 900, packetsLost: 9 },
            { id: "o1", type: "outbound-rtp", kind: "audio", packetsSent: 7 },
            { id: "o2", type: "outbound-rtp", kind: "video", packetsSent: 70 },
        ];
        pc2.setIce("checking");
        pc3.statsError = new Error("closed");
        const stats = await a.mesh.stats();
        expect([...stats.keys()]).toEqual([2]);
        expect(stats.get(2)).toEqual({ ice: "checking", inPackets: 15, inEnergy: 0.75, outPackets: 7, lost: 3 });
    });

    // -- beyond the plan's list ---------------------------------------------

    it("the remote audio of transceiver 0 reaches onRemoteTrack; video transceivers do not", async () => {
        const { a, b } = await connected();
        expect(a.tracks.map(([id, t]) => [id, t.kind])).toEqual([[2, "audio"]]);
        expect(b.tracks.map(([id, t]) => [id, t.kind])).toEqual([[1, "audio"]]);
    });

    it("sendInfo resends info on every open channel; info received reaches onInfo", async () => {
        const { pcA, a, b } = await connected();
        a.local = { muted: true, deaf: false, talking: true, cameraOn: false };
        a.mesh.sendInfo();
        await settle();
        expect(JSON.parse(pcA.dc!.sent.at(-1)!)).toEqual({
            event: "info",
            channelId: CH,
            payload: { isSelfMuted: true, isRaisingHand: false, isDeaf: false, isTalking: true, isCameraOn: false, isScreenSharingOn: false },
        });
        expect(b.infos.at(-1)).toEqual([1, JSON.parse(pcA.dc!.sent.at(-1)!).payload]);
    });

    it("local ICE candidates are sent; received ones are added, and a failed add recovers", async () => {
        const { wire, clock, pcA, pcB } = await connected();
        const candidate = fixture("peer_notification_ice").payload.notifications[0];
        const init = JSON.parse(candidate).payload.candidate;
        pcA.emitCandidate({ toJSON: () => init });
        pcA.emitCandidate(null);
        expect(wire.between(1, 2, "ice-candidate").map((m) => m.payload)).toEqual([{ candidate: init }]);
        await wire.pump();
        expect(pcB.candidates).toEqual([init]);

        pcB.setIce("checking");
        pcB.candidateError = new Error("bad candidate");
        await wire.meshes.get(2)!.onSignal(1, { event: "ice-candidate", channelId: CH, payload: { candidate: init } });
        clock.tick(BACKOFF.startMs);
        await settle();
        expect(wire.between(2, 1, "disconnect")).toHaveLength(1);
    });

    it("messages of another channel, and signals other than an offer for an unknown peer, are ignored", async () => {
        const { net, wire, b } = pair();
        const sdp = { type: "offer", sdp: "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=mid:0\r\n" };
        await b.mesh.onSignal(1, { event: "offer", channelId: CH + 1, payload: { sdp, sequence: 1 } });
        await b.mesh.onSignal(1, { event: "answer", channelId: CH, payload: { sdp: { ...sdp, type: "answer" } } });
        await b.mesh.onSignal(1, { event: "ice-candidate", channelId: CH, payload: { candidate: {} } });
        await b.mesh.onSignal(1, { event: "broadcast", channelId: CH, payload: { sequence: 4 } });
        await wire.pump();
        expect(net.of("s2")).toHaveLength(0);
        expect(wire.log).toEqual([]);
        expect(b.broadcasts).toEqual([]);
    });

    it("close stops every peer and timer; later signals and offers do nothing", async () => {
        const { net, wire, clock, a, pcA } = await connected();
        const sent = wire.log.length;
        a.mesh.close();
        expect(pcA.closed).toBe(true);
        expect(clock.pending()).toBe(0);
        a.mesh.offerTo([3], 2);
        await a.mesh.onSignal(2, { event: "disconnect", channelId: CH, payload: undefined });
        clock.tick(120_000);
        await wire.pump();
        expect(net.of("s1")).toHaveLength(1);
        expect(wire.log.slice(sent).filter((s) => s.from === 1)).toEqual([]);
    });
});
