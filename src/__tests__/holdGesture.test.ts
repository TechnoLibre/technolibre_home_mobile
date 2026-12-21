import { describe, expect, it, vi, type Mock } from "vitest";

import { HOLD_TO_CONFIRM_MS, HoldGesture } from "../utils/holdGesture";

/** A timer pair that records what it is given and runs nothing until told to. */
function fakeTimers(): {
    timers: { fn: () => void; ms: number }[];
    setTimer: (fn: () => void, ms: number) => unknown;
    clearTimer: Mock<(handle: unknown) => void>;
} {
    const timers: { fn: () => void; ms: number }[] = [];
    return {
        timers,
        setTimer: (fn: () => void, ms: number): unknown => {
            timers.push({ fn, ms });
            return timers.length;
        },
        clearTimer: vi.fn<(handle: unknown) => void>(),
    };
}

describe("HoldGesture", () => {
    it("confirms once after holdMs", () => {
        const t = fakeTimers();
        const onConfirm = vi.fn();
        const onAbort = vi.fn();
        const g = new HoldGesture(onConfirm, onAbort, { setTimer: t.setTimer, clearTimer: t.clearTimer });
        g.start();
        expect(g.holding).toBe(true);
        t.timers[0].fn();
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(onAbort).not.toHaveBeenCalled();
        expect(g.holding).toBe(false);
        g.end();
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(onAbort).not.toHaveBeenCalled();
        expect(t.clearTimer).not.toHaveBeenCalled();
    });

    it("end before holdMs never confirms and aborts once", () => {
        const t = fakeTimers();
        const onConfirm = vi.fn();
        const onAbort = vi.fn();
        const g = new HoldGesture(onConfirm, onAbort, { setTimer: t.setTimer, clearTimer: t.clearTimer });
        g.start();
        g.end();
        expect(t.clearTimer).toHaveBeenCalledWith(1);
        expect(onAbort).toHaveBeenCalledTimes(1);
        expect(onConfirm).not.toHaveBeenCalled();
        expect(g.holding).toBe(false);
        g.end();
        expect(onAbort).toHaveBeenCalledTimes(1);
        expect(t.clearTimer).toHaveBeenCalledTimes(1);
    });

    it("a second start while holding is ignored", () => {
        const t = fakeTimers();
        const setTimer = vi.fn(t.setTimer);
        const g = new HoldGesture(vi.fn(), vi.fn(), { setTimer, clearTimer: t.clearTimer });
        g.start();
        g.start();
        expect(setTimer).toHaveBeenCalledTimes(1);
        expect(t.clearTimer).not.toHaveBeenCalled();
    });

    it("dispose clears the timer without abort", () => {
        const t = fakeTimers();
        const onConfirm = vi.fn();
        const onAbort = vi.fn();
        const g = new HoldGesture(onConfirm, onAbort, { setTimer: t.setTimer, clearTimer: t.clearTimer });
        g.start();
        g.dispose();
        expect(t.clearTimer).toHaveBeenCalledTimes(1);
        expect(t.clearTimer).toHaveBeenCalledWith(1);
        expect(onAbort).not.toHaveBeenCalled();
        expect(onConfirm).not.toHaveBeenCalled();
        expect(g.holding).toBe(false);
        g.dispose();
        expect(t.clearTimer).toHaveBeenCalledTimes(1);
    });

    it("default delay is HOLD_TO_CONFIRM_MS", () => {
        const t = fakeTimers();
        const g = new HoldGesture(vi.fn(), vi.fn(), { setTimer: t.setTimer, clearTimer: t.clearTimer });
        g.start();
        expect(t.timers[0].ms).toBe(1000);
        expect(HOLD_TO_CONFIRM_MS).toBe(1000);
        const custom = new HoldGesture(vi.fn(), vi.fn(), { holdMs: 250, setTimer: t.setTimer, clearTimer: t.clearTimer });
        custom.start();
        expect(t.timers[1].ms).toBe(250);
    });
});
