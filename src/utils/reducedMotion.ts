/**
 * True when the system or the app's own setting (`data-reduce-motion` on
 * the root, see graphicPrefs) asks for reduced motion; false where neither
 * can be read.
 */
export function prefersStill(): boolean {
    const w = typeof window !== "undefined" ? window : undefined;
    if (w && typeof w.matchMedia === "function" && w.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return true;
    }
    const root = typeof document !== "undefined" ? document.documentElement : undefined;
    return root?.dataset?.reduceMotion === "true";
}
