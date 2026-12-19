// Throwaway spike (branch spike/mobile_calls, never merged): the launch join
// and the invite answer stay on the bench_phone account.
import { beforeEach, describe, expect, it, vi } from "vitest";

const plugin = vi.hoisted(() => ({
  addListener: vi.fn(async () => ({ remove: async () => {} })),
  pendingJoin: vi.fn(async () => ({ channelId: 4 as number | null })),
  placeCall: vi.fn(async () => {}),
  end: vi.fn(async () => {}),
}));
vi.mock("../debug/spikeCallPlugin", () => ({ SpikeCallPlugin: plugin }));

import { CallSpike, benchSource, startCallSpike } from "../debug/callSpike";
import type { ChatSource } from "../services/chat/chatSources";

function source(configId: string, username: string): ChatSource {
  return { configId, label: configId, app: { username } as any, creds: {} as any };
}

function chat(sources: ChatSource[]) {
  return { rtcSink: null, sources: vi.fn(async () => sources) };
}

function spikeLines(log: ReturnType<typeof vi.spyOn>): any[] {
  return log.mock.calls
    .map((c) => String(c[0]))
    .filter((l) => l.startsWith("[spike] "))
    .map((l) => JSON.parse(l.slice(8)));
}

describe("call spike bench account", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    plugin.pendingJoin.mockResolvedValue({ channelId: 4 });
  });

  it("benchSource returns only the bench_phone source", () => {
    const other = source("real", "admin");
    const bench = source("bench", "bench_phone");
    expect(benchSource([other, bench])).toBe(bench);
    expect(benchSource([other])).toBeUndefined();
  });

  it("refuses the launch join without a bench source, never falling back", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const join = vi.spyOn(CallSpike.prototype, "join").mockResolvedValue();
    const navigate = vi.fn();
    await startCallSpike({} as any, chat([source("real", "admin")]), navigate);
    expect(join).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(plugin.placeCall).not.toHaveBeenCalled();
    const lines = spikeLines(log);
    expect(lines).toContainEqual(expect.objectContaining({ kind: "join_refused", reason: "no_bench_source" }));
    log.mockRestore();
    join.mockRestore();
  });

  it("joins the launch channel on the bench source even when listed second", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const join = vi.spyOn(CallSpike.prototype, "join").mockResolvedValue();
    const bench = source("bench", "bench_phone");
    await startCallSpike({} as any, chat([source("real", "admin"), bench]), vi.fn());
    expect(join).toHaveBeenCalledWith(bench, 4);
    log.mockRestore();
    join.mockRestore();
  });

  it("answers the last invite only on the selected account", async () => {
    const spike = new CallSpike({} as any);
    const join = vi.spyOn(spike, "join").mockResolvedValue();
    const bench = source("bench", "bench_phone");
    spike.lastInvite = { configId: "real", channelId: 4, sessionId: 9 };
    expect(await spike.answerLastInvite(bench)).toBe(false);
    expect(await spike.answerLastInvite(undefined)).toBe(false);
    expect(join).not.toHaveBeenCalled();
    spike.lastInvite = { configId: "bench", channelId: 5, sessionId: 9 };
    expect(await spike.answerLastInvite(bench)).toBe(true);
    expect(join).toHaveBeenCalledWith(bench, 5);
  });
});
