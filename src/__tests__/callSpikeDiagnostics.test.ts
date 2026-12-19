// Throwaway spike (branch spike/mobile_calls, never merged): the uplink
// fields of the `stats` line, the microphone track events and the page
// visibility lines.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const plugin = vi.hoisted(() => ({
  addListener: vi.fn(async () => ({ remove: async () => {} })),
  pendingJoin: vi.fn(async () => ({ channelId: null as number | null })),
  placeCall: vi.fn(async () => {}),
  end: vi.fn(async () => {}),
}));
vi.mock("../debug/spikeCallPlugin", () => ({ SpikeCallPlugin: plugin }));

import { CallSpike, watchVisibility } from "../debug/callSpike";
import type { ChatSource } from "../services/chat/chatSources";

function spikeLines(log: ReturnType<typeof vi.spyOn>): any[] {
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

const bench: ChatSource = {
  configId: "bench",
  label: "bench",
  app: { username: "bench_phone" } as any,
  creds: {} as any,
};

/** An rpc whose join_call answers with this session alone, and leave_call with nothing. */
const rpc = { callWithAuth: vi.fn(async () => ({ Rtc: { selfSession: 7 }, "discuss.channel": [] })) };

describe("call spike diagnostics", () => {
  let log: ReturnType<typeof vi.spyOn>;
  let mic: ReturnType<typeof fakeMic>;

  beforeEach(() => {
    vi.useFakeTimers();
    log = vi.spyOn(console, "log").mockImplementation(() => {});
    mic = fakeMic();
    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia: vi.fn(async () => ({ getAudioTracks: () => [mic] })) },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    log.mockRestore();
  });

  it("adds the media-source level and energy and the mic state to stats, keeping in/inE/out/lost", async () => {
    const spike = new CallSpike(rpc as any);
    await spike.join(bench, 4);
    const report = new Map<string, any>([
      ["i", { type: "inbound-rtp", kind: "audio", packetsReceived: 50, totalAudioEnergy: 0.5, packetsLost: 2 }],
      ["o", { type: "outbound-rtp", kind: "audio", packetsSent: 60 }],
      ["m", { type: "media-source", kind: "audio", audioLevel: 0.25, totalAudioEnergy: 1.5 }],
      ["v", { type: "media-source", kind: "video" }],
    ]);
    (spike as any).peers.set(9, { pc: { getStats: async () => report } });
    mic.muted = true;
    await vi.advanceTimersByTimeAsync(10000);
    const stats = spikeLines(log).filter((l) => l.kind === "stats");
    expect(stats.length).toBeGreaterThan(0);
    expect(stats.at(-1)).toMatchObject({
      in: 50, inE: 0.5, out: 60, lost: 2,
      srcLevel: 0.25, srcE: 1.5, outE: null,
      micMuted: true, micEnabled: true, micState: "live",
    });
    (spike as any).peers.clear();
    await spike.leave();
  });

  it("sums the inbound video framesDecoded over the peers, null when no report carries it", async () => {
    const spike = new CallSpike(rpc as any);
    await spike.join(bench, 4);
    const peers = (spike as any).peers as Map<number, any>;
    const audioOnly = new Map<string, any>([
      ["i", { type: "inbound-rtp", kind: "audio", packetsReceived: 5 }],
      ["v", { type: "inbound-rtp", kind: "video" }],
    ]);
    peers.set(8, { pc: { getStats: async () => audioOnly } });
    await vi.advanceTimersByTimeAsync(10000);
    expect(spikeLines(log).filter((l) => l.kind === "stats").at(-1)).toMatchObject({ in: 5, videoFramesDecoded: null });
    const a = new Map<string, any>([
      ["v", { type: "inbound-rtp", kind: "video", framesDecoded: 120 }],
      ["o", { type: "outbound-rtp", kind: "video", framesEncoded: 999 }],
    ]);
    const b = new Map<string, any>([["v", { type: "inbound-rtp", kind: "video", framesDecoded: 30 }]]);
    peers.set(8, { pc: { getStats: async () => a } });
    peers.set(9, { pc: { getStats: async () => b } });
    peers.set(10, { pc: { getStats: async () => { throw new Error("closed"); } } });
    await vi.advanceTimersByTimeAsync(10000);
    expect(spikeLines(log).filter((l) => l.kind === "stats").at(-1)).toMatchObject({ in: 0, videoFramesDecoded: 150 });
    peers.clear();
    await spike.leave();
  });

  it("sums the outbound energy when the browser reports it, null uplink fields without media-source", async () => {
    const spike = new CallSpike(rpc as any);
    await spike.join(bench, 4);
    const report = new Map<string, any>([
      ["o", { type: "outbound-rtp", kind: "audio", packetsSent: 3, totalAudioEnergy: 0.75 }],
    ]);
    (spike as any).peers.set(9, { pc: { getStats: async () => report } });
    await vi.advanceTimersByTimeAsync(10000);
    expect(spikeLines(log).filter((l) => l.kind === "stats").at(-1)).toMatchObject({
      out: 3, outE: 0.75, srcLevel: null, srcE: null,
    });
    (spike as any).peers.clear();
    await spike.leave();
  });

  it("reads the meter levels from getStats: highest media-source and inbound-rtp audio, logging nothing", async () => {
    const spike = new CallSpike(rpc as any);
    expect(await spike.audioLevels()).toEqual({ sent: null, received: null });
    const a = new Map<string, any>([
      ["m", { type: "media-source", kind: "audio", audioLevel: 0.12 }],
      ["i", { type: "inbound-rtp", kind: "audio", audioLevel: 0.03 }],
      ["v", { type: "inbound-rtp", kind: "video" }],
    ]);
    const b = new Map<string, any>([
      ["m", { type: "media-source", kind: "audio", audioLevel: 0.07 }],
      ["i", { type: "inbound-rtp", kind: "audio", audioLevel: 0.4 }],
    ]);
    const peers = (spike as any).peers as Map<number, any>;
    peers.set(8, { pc: { getStats: async () => a } });
    peers.set(9, { pc: { getStats: async () => b } });
    peers.set(10, { pc: { getStats: async () => { throw new Error("closed"); } } });
    const before = spikeLines(log).length;
    expect(await spike.audioLevels()).toEqual({ sent: 0.12, received: 0.4 });
    expect(spikeLines(log).length).toBe(before);
  });

  it("logs the microphone track's mute, unmute and ended events", async () => {
    const spike = new CallSpike(rpc as any);
    await spike.join(bench, 4);
    mic.dispatchEvent(new Event("mute"));
    mic.dispatchEvent(new Event("unmute"));
    mic.readyState = "ended";
    mic.dispatchEvent(new Event("ended"));
    const kinds = spikeLines(log).map((l) => l.kind);
    expect(kinds).toEqual(expect.arrayContaining(["track_mute", "track_unmute", "track_ended"]));
    expect(spikeLines(log).find((l) => l.kind === "track_ended")).toMatchObject({ state: "ended" });
    await spike.leave();
  });

  it("logs visibilitychange, pagehide and pageshow as visibility lines", () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const win = new EventTarget();
    watchVisibility(doc, win);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    win.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    doc.visibilityState = "visible";
    win.dispatchEvent(new Event("pageshow"));
    const lines = spikeLines(log).filter((l) => l.kind === "visibility");
    expect(lines).toEqual([
      expect.objectContaining({ state: "hidden", event: "visibilitychange" }),
      expect.objectContaining({ state: "hidden", event: "pagehide", persisted: true }),
      expect.objectContaining({ state: "visible", event: "pageshow", persisted: false }),
    ]);
  });
});
