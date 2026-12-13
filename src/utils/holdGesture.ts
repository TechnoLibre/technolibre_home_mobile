/** How long a press must be held before it confirms, in ms. */
export const HOLD_TO_CONFIRM_MS = 1000;

export interface HoldGestureOptions {
    holdMs?: number;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (handle: unknown) => void;
}

/**
 * A press that must be held to count: start() arms a timer of holdMs, which
 * calls onConfirm once it runs out; end() before that clears it and calls
 * onAbort, once per hold. dispose() drops a running hold silently, for an
 * owner that goes away or turns disabled. Only one hold runs at a time: a
 * start() while holding is ignored, so a key repeat does not re-arm it. The
 * timer is the sole source of the confirm; an animation shown alongside
 * never decides it.
 */
export class HoldGesture {
    private readonly holdMs: number;
    private readonly setTimer: (fn: () => void, ms: number) => unknown;
    private readonly clearTimer: (handle: unknown) => void;
    private timer: unknown = null;

    constructor(
        private readonly onConfirm: () => void,
        private readonly onAbort: () => void,
        opts: HoldGestureOptions = {},
    ) {
        this.holdMs = opts.holdMs ?? HOLD_TO_CONFIRM_MS;
        this.setTimer = opts.setTimer ?? ((fn: () => void, ms: number): unknown => setTimeout(fn, ms));
        this.clearTimer = opts.clearTimer ?? ((h: unknown): void => clearTimeout(h as ReturnType<typeof setTimeout>));
    }

    /** Whether a hold is running and has not confirmed yet. */
    get holding(): boolean {
        return this.timer !== null;
    }

    /** Starts a hold; does nothing while one runs. */
    start(): void {
        if (this.timer !== null) return;
        this.timer = this.setTimer(() => {
            this.timer = null;
            this.onConfirm();
        }, this.holdMs);
    }

    /** Ends a running hold before it confirmed: clears the timer, calls onAbort once. Idle: nothing. */
    end(): void {
        if (!this.stop()) return;
        this.onAbort();
    }

    /** Drops a running hold without onAbort (unmount, disable). */
    dispose(): void {
        this.stop();
    }

    /** Clears the running timer; tells whether there was one. */
    private stop(): boolean {
        if (this.timer === null) return false;
        this.clearTimer(this.timer);
        this.timer = null;
        return true;
    }
}
