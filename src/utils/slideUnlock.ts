/** Share of the travel a slide must cover to unlock. */
export const UNLOCK_RATIO = 0.95;

/**
 * Slide-to-unlock along one axis. `start` takes the pointer's x and the
 * distance the handle can travel; `move` turns the pointer's x into a
 * progress clamped to 0..1; `end` answers whether the slide reached
 * UNLOCK_RATIO. A tap, a slide back or a partial slide does not unlock, and
 * every `end` or `cancel` puts the handle back at 0.
 */
export class SlideUnlock {
    private origin: number | null = null;
    private travel = 0;
    private current = 0;

    /** How far the handle is along its travel, 0..1. */
    get progress(): number {
        return this.current;
    }

    /** Starts a slide at `x`; `travelPx` = track width − handle width. */
    start(x: number, travelPx: number): void {
        this.origin = x;
        this.travel = travelPx;
        this.current = 0;
    }

    /** The clamped progress at `x`; 0 when no slide runs or the travel is empty. */
    move(x: number): number {
        if (this.origin === null || this.travel <= 0) return 0;
        this.current = Math.min(1, Math.max(0, (x - this.origin) / this.travel));
        return this.current;
    }

    /** Ends the slide: true when it reached UNLOCK_RATIO. Progress returns to 0 either way. */
    end(): boolean {
        const unlocked = this.origin !== null && this.travel > 0 && this.current >= UNLOCK_RATIO;
        this.cancel();
        return unlocked;
    }

    /** Drops the slide: progress 0, nothing started. */
    cancel(): void {
        this.origin = null;
        this.travel = 0;
        this.current = 0;
    }
}
