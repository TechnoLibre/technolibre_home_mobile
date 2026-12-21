// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANCHOR_FLASH_MS, ANCHOR_WAIT_MS, followAnchor } from "../utils/anchorScroll";

const FLASH = "is-flashing";

let root: HTMLElement;
let scrolled: Array<{ el: Element; options: ScrollIntoViewOptions }>;
let stop: (() => void) | null;

/** Lets the MutationObserver callbacks run: they are microtasks. */
const observed = async () => { await Promise.resolve(); await Promise.resolve(); };

/** Two animation frames and a little more. */
const frames = () => vi.advanceTimersByTime(50);

/** An element `id="<id>"` whose top in the viewport is `top()`. */
function target(id: string, top: () => number = () => 0): HTMLElement {
    const el = document.createElement("div");
    el.id = id;
    el.getBoundingClientRect = () => ({ top: top() }) as DOMRect;
    return el;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: Element, options?: boolean | ScrollIntoViewOptions) {
        scrolled.push({ el: this, options: options as ScrollIntoViewOptions });
    };
    root = document.createElement("div");
    document.body.appendChild(root);
    stop = null;
});

afterEach(() => {
    stop?.();
    root.remove();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe("followAnchor", () => {
    it("waits two frames, then scrolls to a target already there, marks and focuses it", () => {
        const el = target("a");
        root.appendChild(el);
        stop = followAnchor(root, "a", { flashClass: FLASH });
        vi.advanceTimersByTime(16);
        expect(scrolled).toHaveLength(0);
        frames();
        expect(scrolled).toEqual([{ el, options: { behavior: "smooth", block: "start" } }]);
        expect(el.classList.contains(FLASH)).toBe(true);
        expect(el.getAttribute("tabindex")).toBe("-1");
        expect(document.activeElement).toBe(el);
        vi.advanceTimersByTime(ANCHOR_FLASH_MS);
        expect(el.classList.contains(FLASH)).toBe(false);
    });

    it("scrolls once the target renders late", async () => {
        stop = followAnchor(root, "late", { flashClass: FLASH });
        frames();
        root.appendChild(document.createElement("p"));
        await observed();
        expect(scrolled).toHaveLength(0);
        const el = target("late");
        root.appendChild(el);
        await observed();
        expect(scrolled.map((s) => s.el)).toEqual([el]);
        expect(document.activeElement).toBe(el);
    });

    it("scrolls again when content above moves the target, until the user scrolls", async () => {
        let top = 100;
        const el = target("moving", () => top);
        root.appendChild(el);
        stop = followAnchor(root, "moving", { flashClass: FLASH });
        frames();
        expect(scrolled).toHaveLength(1);

        root.appendChild(document.createElement("p"));
        await observed();
        expect(scrolled).toHaveLength(1);

        top = 300;
        root.prepend(document.createElement("p"));
        await observed();
        expect(scrolled).toHaveLength(2);

        document.dispatchEvent(new Event("pointerdown"));
        top = 500;
        root.prepend(document.createElement("p"));
        await observed();
        expect(scrolled).toHaveLength(2);
    });

    it("gives up silently after the wait", async () => {
        stop = followAnchor(root, "never", { flashClass: FLASH });
        frames();
        vi.advanceTimersByTime(ANCHOR_WAIT_MS);
        root.appendChild(target("never"));
        await observed();
        expect(scrolled).toHaveLength(0);
    });

    it("ignores an element of that id outside its root", async () => {
        const outside = target("out");
        document.body.appendChild(outside);
        stop = followAnchor(root, "out", { flashClass: FLASH });
        frames();
        expect(scrolled).toHaveLength(0);
        outside.remove();
    });

    it("the cleanup stops the frames, the observer and the highlight", async () => {
        const early = followAnchor(root, "x", { flashClass: FLASH });
        early();
        frames();
        root.appendChild(target("x"));
        await observed();
        expect(scrolled).toHaveLength(0);

        stop = followAnchor(root, "x", { flashClass: FLASH });
        frames();
        const el = document.getElementById("x")!;
        expect(el.classList.contains(FLASH)).toBe(true);
        stop();
        stop = null;
        expect(el.classList.contains(FLASH)).toBe(false);
        root.prepend(document.createElement("p"));
        await observed();
        expect(scrolled).toHaveLength(1);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("follows past the first seconds: a read that answers late still re-places the target", async () => {
        let top = 100;
        const el = target("slow", () => top);
        root.appendChild(el);
        stop = followAnchor(root, "slow", { flashClass: FLASH });
        frames();
        vi.advanceTimersByTime(5_000);
        top = 400;
        root.prepend(document.createElement("p"));
        await observed();
        expect(scrolled).toHaveLength(2);
        expect(ANCHOR_WAIT_MS).toBeGreaterThan(5_000);
    });

    it("places the fallback while the target is missing, then hands the mark to the target", async () => {
        const section = target("section", () => 0);
        root.appendChild(section);
        stop = followAnchor(root, "row", { flashClass: FLASH, fallbackId: "section" });
        frames();
        expect(scrolled.map((s) => s.el)).toEqual([section]);
        expect(section.classList.contains(FLASH)).toBe(true);
        expect(document.activeElement).toBe(section);

        const row = target("row", () => 200);
        section.appendChild(row);
        await observed();
        expect(scrolled.map((s) => s.el)).toEqual([section, row]);
        expect(section.classList.contains(FLASH)).toBe(false);
        expect(row.classList.contains(FLASH)).toBe(true);
        expect(document.activeElement).toBe(row);
        vi.advanceTimersByTime(ANCHOR_FLASH_MS);
        expect(row.classList.contains(FLASH)).toBe(false);
    });

    it("stays on the fallback when the target never renders", async () => {
        const section = target("section");
        root.appendChild(section);
        stop = followAnchor(root, "row", { flashClass: FLASH, fallbackId: "section" });
        frames();
        vi.advanceTimersByTime(ANCHOR_WAIT_MS);
        expect(scrolled.map((s) => s.el)).toEqual([section]);
        expect(document.activeElement).toBe(section);
    });

    it("jumps at once when smooth is false, motion allowed", () => {
        const el = target("back");
        root.appendChild(el);
        stop = followAnchor(root, "back", { flashClass: FLASH, smooth: false });
        frames();
        expect(scrolled[0].options).toEqual({ behavior: "auto", block: "start" });
    });

    it("jumps without smooth scrolling under reduced motion, and keeps a tabindex of its own", () => {
        vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }));
        const el = target("still");
        el.setAttribute("tabindex", "0");
        root.appendChild(el);
        stop = followAnchor(root, "still", { flashClass: FLASH });
        frames();
        expect(scrolled[0].options).toEqual({ behavior: "auto", block: "start" });
        expect(el.getAttribute("tabindex")).toBe("0");
    });
});
