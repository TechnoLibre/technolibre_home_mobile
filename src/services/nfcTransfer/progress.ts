/**
 * Progress figures of a transfer screen: the rate over a sliding window of
 * byte counts, the time left at that rate, and the bar's percentage. Pure:
 * the caller passes the clock and the translation function.
 */

/** The span of samples the rate is measured over, in milliseconds. */
export const RATE_WINDOW_MS = 3000;
/** Below this span between the first and last sample, the rate is not shown. */
const MIN_SPAN_MS = 500;

export interface RateSample {
    /** Milliseconds, on the caller's clock. */
    at: number;
    /** Bytes received or sent so far. */
    done: number;
}

/**
 * `samples` with `s` appended and every sample older than RATE_WINDOW_MS
 * before `s` dropped. A count below the last one (a new session, or a
 * resume that counts again) starts the window over with `s` alone.
 * Returns a new array; `samples` is not changed.
 */
export function pushSample(samples: readonly RateSample[], s: RateSample): RateSample[] {
    const last = samples[samples.length - 1];
    if (last && s.done < last.done) return [s];
    return [...samples.filter((x) => x.at >= s.at - RATE_WINDOW_MS), s];
}

/**
 * Bytes per second between the first and last samples still inside the
 * window at `now`; null with fewer than 2 of them or a span under 500 ms.
 */
export function rate(samples: readonly RateSample[], now: number): number | null {
    const inside = samples.filter((x) => x.at >= now - RATE_WINDOW_MS && x.at <= now);
    if (inside.length < 2) return null;
    const first = inside[0];
    const last = inside[inside.length - 1];
    const span = last.at - first.at;
    if (span < MIN_SPAN_MS) return null;
    return ((last.done - first.done) * 1000) / span;
}

/** Whole seconds left at `bytesPerSecond`, rounded up; 0 once done, null without a positive rate. */
export function etaSeconds(done: number, total: number, bytesPerSecond: number | null): number | null {
    if (done >= total) return 0;
    if (bytesPerSecond === null || bytesPerSecond <= 0) return null;
    return Math.ceil((total - done) / bytesPerSecond);
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

const two = (n: number): string => String(n).padStart(2, "0");

/**
 * « 12 s » below a minute, « 3 min 05 s » below an hour, « 1 h 05 min »
 * from there, through the keys nfc_transfer.eta_seconds, _minutes, _hours.
 */
export function formatEta(seconds: number, t: Translate): string {
    const s = Math.max(0, Math.ceil(seconds));
    if (s < 60) return t("nfc_transfer.eta_seconds", { s });
    if (s < 3600) return t("nfc_transfer.eta_minutes", { m: Math.floor(s / 60), s: two(s % 60) });
    return t("nfc_transfer.eta_hours", { h: Math.floor(s / 3600), m: two(Math.floor((s % 3600) / 60)) });
}

/** 0..100, rounded down, so 100 shows only when `done` reaches `total`; 0 for a total not known. */
export function percent(done: number, total: number): number {
    if (total <= 0) return 0;
    if (done >= total) return 100;
    return Math.max(0, Math.min(99, Math.floor((done * 100) / total)));
}
