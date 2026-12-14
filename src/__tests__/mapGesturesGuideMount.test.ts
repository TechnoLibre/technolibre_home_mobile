// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the guide on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { mount } from "@odoo/owl";
import { GesturesGuideComponent } from "../components/map/gestures_guide/gestures_guide_component";
import { GESTURE_CARDS } from "../components/map/gestures_guide/gestureCards";
import { translations as fr } from "../i18n/fr";

let host: HTMLElement;
let apps: Array<{ destroy(): void }>;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function mountGuide() {
    const onClose = vi.fn();
    const c: any = await mount(GesturesGuideComponent as any, host, { props: { onClose }, env: {} } as any);
    apps.push({ destroy: () => c.__owl__.app.destroy() });
    await flush();
    return { c, onClose };
}

const box = () => host.querySelector<HTMLElement>(".gestures-guide__box")!;
const navButtons = () => Array.from(host.querySelectorAll<HTMLButtonElement>(".gestures-guide__nav button"));
const main = () => host.querySelector<HTMLButtonElement>(".gestures-guide__btn--main")!;
const previous = () => navButtons()[0];

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    apps = [];
});

afterEach(() => {
    for (const a of apps) a.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("GesturesGuideComponent mounted", () => {
    it("keeps one main button: Next becomes Done on the same element, which keeps the focus", async () => {
        const { c, onClose } = await mountGuide();
        c.go(GESTURE_CARDS.length - 2);
        await flush();
        const before = main();
        expect(before.textContent).toBe(fr["map.gestures.next"]);
        before.focus();
        before.click();
        await flush();
        expect(c.isLast()).toBe(true);
        expect(navButtons()).toHaveLength(2);
        expect(main()).toBe(before);
        expect(main().textContent).toBe(fr["map.gestures.done"]);
        expect(document.activeElement).toBe(before);
        expect(onClose).not.toHaveBeenCalled();
        main().click();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("leaves Previous focusable on the first card, marked aria-disabled, and steps nowhere", async () => {
        const { c } = await mountGuide();
        c.go(1);
        await flush();
        expect(previous().getAttribute("aria-disabled")).toBe("false");
        previous().focus();
        previous().click();
        await flush();
        expect(c.state.index).toBe(0);
        expect(previous().hasAttribute("disabled")).toBe(false);
        expect(previous().getAttribute("aria-disabled")).toBe("true");
        expect(document.activeElement).toBe(previous());
        previous().click();
        await flush();
        expect(c.state.index).toBe(0);
    });

    it("still closes by Escape from the focused button after reaching the last card", async () => {
        const { c, onClose } = await mountGuide();
        c.go(GESTURE_CARDS.length - 2);
        await flush();
        main().focus();
        main().click();
        await flush();
        expect(box().contains(document.activeElement)).toBe(true);
        document.activeElement!.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
