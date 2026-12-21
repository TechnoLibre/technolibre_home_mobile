// Call probe (phase 0): several calls in one page session keep one stats
// timer, one ping loop and one first_audio per call, and nothing runs once
// the call is left, whatever overlaps a join (a second join, a leave, the
// server's ended echo).
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

const plugin = vi.hoisted(() => ({
  listeners: new Map<string, (r: any) => void>(),
  addListener: vi.fn(async (event: string, fn: (r: any) => void) => {
    plugin.listeners.set(event, fn);
    return { remove: async () => {} };
  }),
  pendingJoin: vi.fn(async () => ({ channelId: null as number | null })),
  placeCall: vi.fn(async () => {}),
  end: vi.fn(async () => {}),
}));
vi.mock("../call_probe/spikeCallPlugin", () => ({ SpikeCallPlugin: plugin }));

import { CallSpike, startCallSpike } from "../call_probe/callSpike";
import type { ChatSource } from "../services/chat/chatSources";

function spikeLines(log: MockInstance<typeof console.log>): any[] {
  return log.mock.calls
    .map((c) => String(c[0]))
    .filter((l) => l.startsWith("[spike] "))
    .map((l) => JSON.parse(l.slice(8)));
}

function fakeMic() {
  return Object.assign(new EventTarget(), {
    kind: "audio",
    muted: false,
    enabled: true,
    readyState: "live",
    stop: vi.fn(),
  });
}

/** A promise resolved from outside, for an await the test holds open. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const bench: ChatSource = {
  configId: "bench",
  label: "bench",
  app: { username: "bench_phone" } as any,
  creds: {} as any,
};

/** A peer whose getStats reports `packets` inbound audio packets. */
function statsPeer(packets: number) {
  return {
    pc: {
      getStats: async () => new Map<string, any>([
        ["i", { type: "inbound-rtp", kind: "audio", packetsReceived: packets, totalAudioEnergy: 0.1, packetsLost: 0 }],
      ]),
      close: () => {},
    },
    dc: { close: () => {} },
    audio: null,
  };
}

describe("call spike lifecycle", () => {
  let log: MockInstance<typeof console.log>;
  let mics: ReturnType<typeof fakeMic>[];
  let getUserMedia: ReturnType<typeof vi.fn>;
  /** Paths the spike posted, in order. */
  let paths: string[];
  let rpc: any;
  let spike: CallSpike;
  let session: number;

  beforeEach(() => {
    vi.useFakeTimers();
    log = vi.spyOn(console, "log").mockImplementation(() => {});
    mics = [];
    getUserMedia = vi.fn(async () => {
      const mic = fakeMic();
      mics.push(mic);
      return { getAudioTracks: () => [mic] };
    });
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    paths = [];
    session = 6;
    // Each join_call gives a new self session, alone in the channel.
    rpc = {
      callWithAuth: vi.fn(async (_creds: unknown, fn: (sid: string) => Promise<unknown>) => fn("sid")),
      jsonRoute: vi.fn(async (_url: unknown, _sid: unknown, path: string) => {
        paths.push(path);
        return path.endsWith("/join_call") ? { Rtc: { selfSession: ++session }, "discuss.channel": [] } : {};
      }),
    };
    spike = new CallSpike(rpc);
  });

  afterEach(async () => {
    await spike.leave();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    log.mockRestore();
  });

  const kinds = (from: number, kind: string) => spikeLines(log).slice(from).filter((l) => l.kind === kind);

  /** Puts one peer with inbound audio in the call, as the bus would. */
  const addPeer = (packets = 100) => (spike as any).peers.set(9, statsPeer(packets));

  it("keeps one stats timer, one ping loop and one first_audio per call over four calls, nothing after leave", async () => {
    for (let n = 0; n < 4; n++) {
      const from = spikeLines(log).length;
      await spike.join(bench, 4);
      addPeer();
      await vi.advanceTimersByTimeAsync(30000);
      expect(kinds(from, "stats")).toHaveLength(3);
      expect(kinds(from, "ping")).toHaveLength(1);
      expect(kinds(from, "first_audio")).toHaveLength(1);
      await spike.leave();
    }
    const after = spikeLines(log).length;
    addPeer();
    await vi.advanceTimersByTimeAsync(60000);
    expect(spikeLines(log).slice(after)).toEqual([]);
  });

  it("makes a second join of the same call while the first is joining a no-op", async () => {
    const from = spikeLines(log).length;
    await Promise.all([spike.join(bench, 4), spike.join(bench, 4)]);
    expect(paths.filter((p) => p.endsWith("/join_call"))).toHaveLength(1);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    addPeer();
    await vi.advanceTimersByTimeAsync(30000);
    expect(kinds(from, "stats")).toHaveLength(3);
    expect(kinds(from, "ping")).toHaveLength(1);
    expect(kinds(from, "first_audio")).toHaveLength(1);
    await spike.leave();
    const after = spikeLines(log).length;
    addPeer();
    await vi.advanceTimersByTimeAsync(60000);
    expect(spikeLines(log).slice(after)).toEqual([]);
  });

  it("joins a call asked for during another join once the first is left, with one timer set and every mic stopped", async () => {
    const from = spikeLines(log).length;
    await Promise.all([spike.join(bench, 4), spike.join(bench, 5)]);
    expect(spike.channelId).toBe(5);
    // Every server session but the live one is left, every microphone but the live one stopped.
    const joins = paths.filter((p) => p.endsWith("/join_call")).length;
    expect(paths.filter((p) => p.endsWith("/leave_call"))).toHaveLength(joins - 1);
    for (const m of mics.slice(0, -1)) expect(m.stop).toHaveBeenCalled();
    expect(mics.at(-1)!.stop).not.toHaveBeenCalled();
    addPeer();
    await vi.advanceTimersByTimeAsync(30000);
    expect(kinds(from, "stats")).toHaveLength(3);
    expect(kinds(from, "ping")).toHaveLength(1);
    expect(kinds(from, "first_audio")).toHaveLength(1);
    await spike.leave();
    expect(mics.at(-1)!.stop).toHaveBeenCalled();
    const after = spikeLines(log).length;
    await vi.advanceTimersByTimeAsync(60000);
    expect(spikeLines(log).slice(after)).toEqual([]);
  });

  it("starts nothing when the call is left while the microphone is still being asked", async () => {
    const media = deferred<any>();
    getUserMedia.mockImplementationOnce(() => media.promise);
    const from = spikeLines(log).length;
    const joining = spike.join(bench, 4);
    await vi.advanceTimersByTimeAsync(0);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    const leaving = spike.leave();
    const mic = fakeMic();
    media.resolve({ getAudioTracks: () => [mic] });
    await Promise.all([joining, leaving]);
    expect(spike.status).toBe("idle");
    expect(spike.channelId).toBeNull();
    expect(mic.stop).toHaveBeenCalled();
    addPeer();
    await vi.advanceTimersByTimeAsync(60000);
    expect(kinds(from, "stats")).toEqual([]);
    expect(kinds(from, "ping")).toEqual([]);
    expect(kinds(from, "first_audio")).toEqual([]);
  });

  it("leaves the server session a join made after the call was left during join_call", async () => {
    const answer = deferred<any>();
    rpc.jsonRoute.mockImplementationOnce(async (_u: unknown, _s: unknown, path: string) => {
      paths.push(path);
      return answer.promise;
    });
    const from = spikeLines(log).length;
    const joining = spike.join(bench, 4);
    await vi.advanceTimersByTimeAsync(0);
    const leaving = spike.leave();
    answer.resolve({ Rtc: { selfSession: 40 }, "discuss.channel": [] });
    await Promise.all([joining, leaving]);
    expect(paths).toEqual(["/mail/rtc/channel/join_call", "/mail/rtc/channel/leave_call"]);
    expect(spike.status).toBe("idle");
    await vi.advanceTimersByTimeAsync(60000);
    expect(kinds(from, "stats")).toEqual([]);
    expect(kinds(from, "ping")).toEqual([]);
  });

  it("starts nothing when Telecom ends the call during the boot join", async () => {
    const media = deferred<any>();
    getUserMedia.mockImplementationOnce(() => media.promise);
    plugin.pendingJoin.mockResolvedValueOnce({ channelId: 4 });
    const chat = { rtcSink: null, sources: vi.fn(async () => [bench]) };
    const from = spikeLines(log).length;
    const booting = startCallSpike(rpc, chat, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    const { callSpike } = await import("../call_probe/callSpike");
    spike = callSpike!;
    plugin.listeners.get("ended")!({ cause: "outgoing_failed" });
    media.resolve({ getAudioTracks: () => [fakeMic()] });
    await booting;
    await vi.advanceTimersByTimeAsync(0);
    expect(spike.status).toBe("idle");
    addPeer();
    await vi.advanceTimersByTimeAsync(60000);
    expect(kinds(from, "stats")).toEqual([]);
    expect(kinds(from, "first_audio")).toEqual([]);
  });

  it("posts one leave_call when the server's ended echo of our own leave arrives during it", async () => {
    await spike.join(bench, 4);
    const self = spike.selfId;
    const reply = deferred<any>();
    rpc.jsonRoute.mockImplementationOnce(async (_u: unknown, _s: unknown, path: string) => {
      paths.push(path);
      return reply.promise;
    });
    const leaving = spike.leave();
    spike.onBus("bench", "discuss.channel.rtc.session/ended", { sessionId: self });
    reply.resolve({});
    await leaving;
    await vi.advanceTimersByTimeAsync(0);
    expect(paths.filter((p) => p.endsWith("/leave_call"))).toHaveLength(1);
    expect(spikeLines(log).filter((l) => l.kind === "left")).toHaveLength(1);
  });

  /**
   * Holds the next leave_call open, runs `request`, waits until that
   * leave_call is posted, then brings the server's ended echo of the
   * session being left before the reply: the call `request` asked for
   * must still be joined.
   */
  const echoDuringLeave = async (request: () => Promise<void>) => {
    await spike.join(bench, 4);
    const self = spike.selfId;
    plugin.end.mockClear();
    const reply = deferred<any>();
    rpc.jsonRoute.mockImplementationOnce(async (_u: unknown, _s: unknown, path: string) => {
      paths.push(path);
      return reply.promise;
    });
    const from = spikeLines(log).length;
    const requested = request();
    await vi.advanceTimersByTimeAsync(0);
    expect(paths.at(-1)).toBe("/mail/rtc/channel/leave_call");
    spike.onBus("bench", "discuss.channel.rtc.session/ended", { sessionId: self });
    reply.resolve({});
    await requested;
    await vi.advanceTimersByTimeAsync(0);
    expect(spike.status).toBe("in call");
    expect(spike.selfId).not.toBe(self);
    expect(plugin.end).not.toHaveBeenCalled();
    expect(paths.filter((p) => p.endsWith("/leave_call"))).toHaveLength(1);
    const journal = spikeLines(log).slice(from).map((l) => l.kind)
      .filter((k) => ["join_start", "joined", "left", "ended_by_server"].includes(k));
    expect(journal).toEqual(["left", "join_start", "joined"]);
  };

  it("keeps a join asked right after leave when our own leave's ended echo arrives during leave_call", async () => {
    await echoDuringLeave(async () => {
      const leaving = spike.leave();
      await Promise.all([leaving, spike.join(bench, 4)]);
    });
    expect(spike.channelId).toBe(4);
  });

  it("keeps the new call of a call switch when the old session's ended echo arrives during its leave_call", async () => {
    await echoDuringLeave(() => spike.join(bench, 5));
    expect(spike.channelId).toBe(5);
  });

  it("ends the call on the server's ended for the live session, then a new call runs one timer set", async () => {
    await spike.join(bench, 4);
    spike.onBus("bench", "discuss.channel.rtc.session/ended", { sessionId: spike.selfId });
    await vi.advanceTimersByTimeAsync(0);
    expect(spike.status).toBe("idle");
    expect(plugin.end).toHaveBeenCalled();
    const from = spikeLines(log).length;
    await spike.join(bench, 4);
    addPeer();
    await vi.advanceTimersByTimeAsync(30000);
    expect(kinds(from, "stats")).toHaveLength(3);
    expect(kinds(from, "ping")).toHaveLength(1);
    expect(kinds(from, "first_audio")).toHaveLength(1);
  });

  it("ignores another account's ended for a session id equal to its own", async () => {
    await spike.join(bench, 4);
    plugin.end.mockClear();
    const from = spikeLines(log).length;
    spike.onBus("other", "discuss.channel.rtc.session/ended", { sessionId: spike.selfId });
    await vi.advanceTimersByTimeAsync(0);
    expect(spike.status).toBe("in call");
    expect(plugin.end).not.toHaveBeenCalled();
    expect(kinds(from, "ended_by_server")).toEqual([]);
    expect(paths.filter((p) => p.endsWith("/leave_call"))).toEqual([]);
  });

  it("ignores another account's sfu_hot_swap, leaves on its own account's", async () => {
    await spike.join(bench, 4);
    plugin.end.mockClear();
    const from = spikeLines(log).length;
    spike.onBus("other", "discuss.channel.rtc.session/sfu_hot_swap", {});
    await vi.advanceTimersByTimeAsync(0);
    expect(spike.status).toBe("in call");
    expect(plugin.end).not.toHaveBeenCalled();
    expect(kinds(from, "sfu_refused")).toEqual([]);
    spike.onBus("bench", "discuss.channel.rtc.session/sfu_hot_swap", {});
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds(from, "sfu_refused")).toHaveLength(1);
    expect(spike.status).toBe("idle");
    expect(plugin.end).toHaveBeenCalled();
  });

  it("logs first_audio once when slow getStats polls overlap", async () => {
    await spike.join(bench, 4);
    const from = spikeLines(log).length;
    (spike as any).peers.set(9, {
      pc: {
        getStats: () => new Promise((r) => setTimeout(() => r(new Map([
          ["i", { type: "inbound-rtp", kind: "audio", packetsReceived: 5 }],
        ])), 1000)),
        close: () => {},
      },
      dc: { close: () => {} },
      audio: null,
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(kinds(from, "first_audio")).toHaveLength(1);
  });

  it("drops a stats line whose getStats lands after leave", async () => {
    await spike.join(bench, 4);
    const stats = deferred<any>();
    (spike as any).peers.set(9, { pc: { getStats: () => stats.promise, close: () => {} }, dc: { close: () => {} }, audio: null });
    await vi.advanceTimersByTimeAsync(10000);
    const from = spikeLines(log).length;
    await spike.leave();
    stats.resolve(new Map([["i", { type: "inbound-rtp", kind: "audio", packetsReceived: 5 }]]));
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds(from, "stats")).toEqual([]);
    expect(kinds(from, "first_audio")).toEqual([]);
  });

  it("pauses and detaches a peer's previous audio element when a new audio track replaces it, and on close", async () => {
    await spike.join(bench, 4);
    const created: any[] = [];
    vi.stubGlobal("Audio", class {
      autoplay = false;
      srcObject: unknown = null;
      pause = vi.fn();
      play = vi.fn(async () => {});
      constructor() {
        created.push(this);
      }
    });
    vi.stubGlobal("MediaStream", class {
      constructor(public tracks: unknown[]) {}
    });
    const handlers = new Map<string, (e: any) => void>();
    const pc = {
      addEventListener: (t: string, fn: (e: any) => void) => handlers.set(t, fn),
      createDataChannel: () => ({ addEventListener: () => {}, close: () => {} }),
      getTransceivers: () => [],
      close: () => {},
    };
    vi.stubGlobal("RTCPeerConnection", class {
      constructor() {
        return pc;
      }
    });
    (spike as any).createPeer(9, 1);
    handlers.get("track")!({ track: { kind: "audio" }, transceiver: {} });
    handlers.get("track")!({ track: { kind: "audio" }, transceiver: {} });
    expect(created).toHaveLength(2);
    expect(created[0].pause).toHaveBeenCalled();
    expect(created[0].srcObject).toBeNull();
    (spike as any).closePeer(9);
    expect(created[1].pause).toHaveBeenCalled();
    expect(created[1].srcObject).toBeNull();
    handlers.get("track")!({ track: { kind: "audio" }, transceiver: {} });
    expect(created).toHaveLength(2);
  });
});
