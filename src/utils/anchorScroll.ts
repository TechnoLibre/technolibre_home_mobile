import { onMounted, onWillUnmount } from "@odoo/owl";
import { prefersStill } from "./reducedMotion";

/**
 * How long a page follows its anchor at most: the target may appear, or
 * move as slow reads above it answer, until then. The user's first input
 * ends the following sooner.
 */
export const ANCHOR_WAIT_MS = 10_000;

/** How long the target keeps its highlight class. */
export const ANCHOR_FLASH_MS = 2_000;

/** Events by which the user takes the scroll over: the page stops following the target. */
const USER_INPUT = ["pointerdown", "touchstart", "wheel", "keydown"] as const;

export interface AnchorOptions {
    /** Class set on the target for `flashMs`. */
    flashClass: string;
    /** The id of an element placed while the target is missing: its section, say, before its rows render. */
    fallbackId?: string;
    /** False to jump at once: a return to a place the user left. Smooth by default. */
    smooth?: boolean;
    waitMs?: number;
    flashMs?: number;
}

/** The nearest ancestor of `el` that scrolls vertically; the document's scroller without one. */
function scrollerOf(el: HTMLElement): Element {
    for (let p = el.parentElement; p; p = p.parentElement) {
        const overflow = getComputedStyle(p).overflowY;
        if (overflow === "auto" || overflow === "scroll") return p;
    }
    return document.scrollingElement ?? document.documentElement;
}

/** Where `el` sits in its scroller's content: unchanged by scrolling, changed by what renders above it. */
function contentTop(el: HTMLElement): number {
    const scroller = scrollerOf(el);
    return el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
}

/**
 * Brings the element `id="<id>"` inside `root` to the top of its scroller,
 * once it exists, and keeps it there while the content above it renders.
 * While it is missing, the element `fallbackId` stands in for it, so the
 * page opens on the right section even when the target never renders.
 *
 * The first look runs on the second animation frame, after Owl's first
 * renders; then a MutationObserver on `root` looks again at each change
 * until `waitMs`. The element placed scrolls into view (smooth, or instant
 * under reduced motion) when it appears, and again whenever its place in
 * the scroller's content moves, a read above it having added rows (at
 * once when `smooth` is false). The
 * first element placed gets `flashClass` for `flashMs`, a tabindex of -1
 * unless it has one, and the focus without a second scroll, so a screen
 * reader reads it; the target, appearing after its fallback, takes the
 * class and the focus over. A pointer, touch, wheel or key event ends the
 * following: the user's own scroll is never undone. Past `waitMs` it ends
 * too, silently, the target found or not.
 *
 * Returns the cleanup: it cancels the frames, the observer, the listeners
 * and both timers, and takes the class off.
 */
export function followAnchor(root: HTMLElement, id: string, options: AnchorOptions): () => void {
    const waitMs = options.waitMs ?? ANCHOR_WAIT_MS;
    const flashMs = options.flashMs ?? ANCHOR_FLASH_MS;
    // The element placed last, and the one holding the class and the focus
    let target: HTMLElement | null = null;
    let marked: HTMLElement | null = null;
    let lastTop = 0;
    let frame = 0;
    let observer: MutationObserver | null = null;
    let flashTimer: ReturnType<typeof setTimeout> | null = null;

    const find = (key: string): HTMLElement | null => {
        const el = document.getElementById(key);
        return el && root.contains(el) ? el : null;
    };

    const mark = (el: HTMLElement): void => {
        marked?.classList.remove(options.flashClass);
        if (flashTimer !== null) clearTimeout(flashTimer);
        marked = el;
        el.classList.add(options.flashClass);
        flashTimer = setTimeout(() => {
            flashTimer = null;
            el.classList.remove(options.flashClass);
        }, flashMs);
        if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
        el.focus({ preventScroll: true });
    };

    const place = (): void => {
        const found = find(id);
        const el = found ?? (options.fallbackId ? find(options.fallbackId) : null);
        if (!el) return;
        const top = contentTop(el);
        if (el === target && Math.abs(top - lastTop) < 1) return;
        target = el;
        lastTop = top;
        const still = options.smooth === false || prefersStill();
        el.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
        if (el !== marked && (marked === null || found)) mark(el);
    };

    const stopFollowing = (): void => {
        observer?.disconnect();
        observer = null;
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        clearTimeout(waitTimer);
        for (const type of USER_INPUT) document.removeEventListener(type, stopFollowing, true);
    };

    const waitTimer = setTimeout(stopFollowing, waitMs);
    for (const type of USER_INPUT) document.addEventListener(type, stopFollowing, { capture: true, passive: true });
    frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
            frame = 0;
            place();
            observer = new MutationObserver(place);
            observer.observe(root, { childList: true, subtree: true, characterData: true });
        });
    });

    return () => {
        stopFollowing();
        if (flashTimer !== null) clearTimeout(flashTimer);
        flashTimer = null;
        marked?.classList.remove(options.flashClass);
    };
}

export interface AnchorScrollOptions extends Omit<AnchorOptions, "fallbackId"> {
    /** By followed id, the fallbackId given to followAnchor. */
    fallbacks?: Readonly<Partial<Record<string, string>>>;
}

/**
 * Wires followAnchor to a component: at mount, a location hash naming one
 * of `ids` is followed inside the element `root()` returns; any other hash,
 * or none, does nothing. A followed hash is taken off the current history
 * entry, its path and query kept: a Back that lands on that entry later
 * opens the page without jumping again. The following ends at unmount at
 * the latest. Call from a component's setup().
 */
export function useAnchorScroll(ids: readonly string[], root: () => HTMLElement | null, options: AnchorScrollOptions): void {
    let cleanup: (() => void) | null = null;
    onMounted(() => {
        if (typeof window === "undefined") return;
        const id = window.location.hash.replace(/^#/, "");
        const el = root();
        if (!el || !ids.includes(id)) return;
        history.replaceState(history.state, "", window.location.pathname + window.location.search);
        const { fallbacks, ...rest } = options;
        cleanup = followAnchor(el, id, { ...rest, fallbackId: fallbacks?.[id] });
    });
    onWillUnmount(() => {
        cleanup?.();
        cleanup = null;
    });
}
