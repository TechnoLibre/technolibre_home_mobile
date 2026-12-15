import { describe, it, expect, vi } from "vitest";
import { LiveFeed } from "../components/options/resources/live_feed";

/** A feed whose start and stop resolve when the test lets them. */
function gatedOps() {
    const calls: string[] = [];
    let release: (() => void) | null = null;
    const gate = () => new Promise<void>((r) => { release = r; });
    const ops = {
        start: vi.fn(async () => { calls.push("start"); await gate(); return true; }),
        stop: vi.fn(async () => { calls.push("stop"); await gate(); }),
    };
    return { ops, calls, open: () => { const r = release; release = null; r?.(); } };
}

/** Lets every pending promise callback run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("LiveFeed", () => {
    it("starts once when switched on and stops once when switched off", async () => {
        const ops = { start: vi.fn(async () => true), stop: vi.fn(async () => undefined) };
        const feed = new LiveFeed(ops);
        await feed.set(true);
        await feed.set(true);
        expect(ops.start).toHaveBeenCalledTimes(1);
        expect(feed.active).toBe(true);
        await feed.set(false);
        await feed.set(false);
        expect(ops.stop).toHaveBeenCalledTimes(1);
        expect(feed.active).toBe(false);
    });

    it("never runs start and stop at the same time", async () => {
        const { ops, calls, open } = gatedOps();
        const feed = new LiveFeed(ops);
        const a = feed.set(true);
        await settle();
        const b = feed.set(false);
        await settle();
        // stop waits for the start in flight
        expect(calls).toEqual(["start"]);
        open();
        await settle();
        expect(calls).toEqual(["start", "stop"]);
        open();
        await Promise.all([a, b]);
        expect(feed.active).toBe(false);
    });

    it("rapid on/off/on ends started once, with no stop in between", async () => {
        const ops = { start: vi.fn(async () => true), stop: vi.fn(async () => undefined) };
        const feed = new LiveFeed(ops);
        await Promise.all([feed.set(true), feed.set(false), feed.set(true)]);
        expect(ops.start).toHaveBeenCalledTimes(1);
        expect(ops.stop).not.toHaveBeenCalled();
        expect(feed.active).toBe(true);
    });

    it("a start that fails leaves it stopped, and the next switch-on retries", async () => {
        const start = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        const ops = { start, stop: vi.fn(async () => undefined) };
        const feed = new LiveFeed(ops);
        await feed.set(true);
        expect(feed.active).toBe(false);
        await feed.set(false);
        expect(ops.stop).not.toHaveBeenCalled();
        await feed.set(true);
        expect(start).toHaveBeenCalledTimes(2);
        expect(feed.active).toBe(true);
    });

    it("retry() starts again a feed that is wanted but failed", async () => {
        const start = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        const feed = new LiveFeed({ start, stop: vi.fn(async () => undefined) });
        await feed.set(true);
        await feed.retry();
        expect(start).toHaveBeenCalledTimes(2);
        expect(feed.active).toBe(true);
    });

    it("a throwing start or stop does not break the chain", async () => {
        const start = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(true);
        const stop = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined);
        const feed = new LiveFeed({ start, stop });
        await feed.set(true);
        expect(feed.active).toBe(false);
        await feed.set(false);
        await feed.set(true);
        expect(feed.active).toBe(true);
        await feed.set(false);
        // a failed stop still counts as stopped: nothing is left to stop
        expect(feed.active).toBe(false);
        expect(stop).toHaveBeenCalledTimes(1);
    });
});
