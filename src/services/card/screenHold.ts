// The screen held awake (and bright, unless asked not to) while a
// full-screen layer shows, and given back as it was. No Capacitor here:
// the port is KeepAwakePlugin.

/** The screen calls a hold drives (KeepAwakePlugin's API). */
export interface ScreenPort {
  isEnabled(): Promise<{ enabled: boolean }>;
  setEnabled(o: { enabled: boolean }): Promise<{ enabled: boolean }>;
  setBrightness(o: { level: number | null }): Promise<void>;
}

/**
 * hold() sets the brightness to its maximum and keeps the screen on;
 * release() gives the brightness back to the system and keep-awake its
 * state from before the hold, so a keep-awake already on stays on. With
 * `bright: false` (default true) neither ever calls setBrightness: the
 * screen stays at the brightness the system gives it.
 *
 * A hold cycle runs from the first hold() after a release (or from the
 * start) to the next release(): the keep-awake state is read once, at its
 * start, and a second hold() in the same cycle only applies the settings
 * again. A release() outside a cycle does nothing, so a release on pause
 * followed by one on close restores once. Calls run one after the other in
 * the order made, so a release asked while a hold is reading the state
 * runs after that hold.
 *
 * A port that rejects is logged (console.warn), never thrown. A keep-awake
 * state that cannot be read leaves keep-awake alone for the whole cycle:
 * the hold never turns on what the release could not turn back.
 */
export class ScreenHold {
  private queue: Promise<void> = Promise.resolve();
  private held = false;
  /** Keep-awake as it was at the start of the cycle; null when unknown. */
  private before: boolean | null = null;

  private readonly bright: boolean;

  constructor(private readonly port: ScreenPort, opts: { bright?: boolean } = {}) {
    this.bright = opts.bright ?? true;
  }

  hold(): Promise<void> {
    return this.run(async () => {
      if (!this.held) {
        this.held = true;
        this.before = (await this.attempt("isEnabled", () => this.port.isEnabled()))?.enabled ?? null;
      }
      if (this.before !== null) await this.attempt("setEnabled", () => this.port.setEnabled({ enabled: true }));
      if (this.bright) await this.attempt("setBrightness", () => this.port.setBrightness({ level: 1 }));
    });
  }

  release(): Promise<void> {
    return this.run(async () => {
      if (!this.held) return;
      this.held = false;
      const before = this.before;
      this.before = null;
      if (this.bright) await this.attempt("setBrightness", () => this.port.setBrightness({ level: null }));
      if (before !== null) await this.attempt("setEnabled", () => this.port.setEnabled({ enabled: before }));
    });
  }

  /** Queues a step after the earlier ones; a step that throws leaves the queue running. */
  private run(step: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(step).catch((error) => console.warn("[screen] step failed:", error));
    return this.queue;
  }

  /** The call's answer, or undefined when it rejects (logged). */
  private async attempt<T>(name: string, call: () => Promise<T>): Promise<T | undefined> {
    try {
      return await call();
    } catch (error) {
      console.warn(`[screen] ${name} failed:`, error);
      return undefined;
    }
  }
}
