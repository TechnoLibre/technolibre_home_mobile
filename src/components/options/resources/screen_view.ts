/**
 * Pure helpers of the Réglages card of Options › Ressources › Écran: the
 * brightness as a percentage, the screen-off timeout in its unit, the
 * ambient light and the text size.
 */

/** A timeout this long or longer is Android's « never »: no phone offers a day. */
export const NEVER_TIMEOUT_MS = 86_400_000;

/** `value` of a 0..`max` scale as a whole percentage, 0 to 100. */
export function brightnessPct(value: number, max: number): number {
    if (!(max > 0)) return 0;
    return Math.min(100, Math.max(0, Math.round((value * 100) / max)));
}

export type TimeoutUnit = "s" | "min" | "h" | "never";

/** `n` with at most one decimal, a trailing zero dropped: 1.5 → "1.5", 2 → "2". */
function oneDecimal(n: number): string {
    return String(Number(n.toFixed(1)));
}

/** The screen-off timeout in its unit: seconds below a minute, minutes below an hour, then hours. */
export function timeoutParts(ms: number): { unit: TimeoutUnit; n: string } {
    if (ms >= NEVER_TIMEOUT_MS) return { unit: "never", n: "" };
    if (ms < 60_000) return { unit: "s", n: String(Math.round(ms / 1_000)) };
    if (ms < 3_600_000) return { unit: "min", n: oneDecimal(ms / 60_000) };
    return { unit: "h", n: oneDecimal(ms / 3_600_000) };
}

/** Lux with one decimal below 10, whole above: "3.5", "320". */
export function fmtLux(lux: number): string {
    return lux < 10 ? oneDecimal(lux) : String(Math.round(lux));
}

/** Android's text size factor as a percentage: 1.15 → 115. */
export function fontScalePct(scale: number): number {
    return Math.round(scale * 100);
}
