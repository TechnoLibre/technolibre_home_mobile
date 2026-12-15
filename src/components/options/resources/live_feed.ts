/**
 * A native live feed (sensors, GNSS) switched on and off from the page.
 *
 * `set(on)` records the wanted state and queues one reconciliation; the
 * queue runs one at a time, so a stop never overlaps the start in flight
 * and each reconciliation compares the LATEST wanted state with the actual
 * one. A burst of on/off/on therefore runs a single start, never a start
 * per switch: one listener at most.
 *
 * `start` resolves true once the feed runs; false (or a throw) leaves it
 * stopped with nothing to undo — `start` cleans up its own partial work —
 * and the next `set(true)` or `retry()` tries again. A `stop` that throws
 * still counts as stopped.
 */
export interface LiveFeedOps {
    start(): Promise<boolean>;
    stop(): Promise<void>;
}

export class LiveFeed {
    private wanted = false;
    private running = false;
    private queue: Promise<void> = Promise.resolve();

    constructor(private readonly ops: LiveFeedOps) {}

    /** True while the feed runs. */
    get active(): boolean {
        return this.running;
    }

    /** Wants the feed on or off; resolves once that state is reconciled. */
    set(on: boolean): Promise<void> {
        this.wanted = on;
        return this.enqueue();
    }

    /** Tries again a feed that is wanted but whose start failed. */
    retry(): Promise<void> {
        return this.enqueue();
    }

    private enqueue(): Promise<void> {
        this.queue = this.queue.then(() => this.reconcile());
        return this.queue;
    }

    private async reconcile(): Promise<void> {
        if (this.wanted === this.running) return;
        if (this.wanted) {
            try {
                this.running = await this.ops.start();
            } catch {
                this.running = false;
            }
        } else {
            this.running = false;
            try {
                await this.ops.stop();
            } catch {
                // stopped as far as the page can tell: nothing left to retry
            }
        }
    }
}
