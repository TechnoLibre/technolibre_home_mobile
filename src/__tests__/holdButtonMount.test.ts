// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the button on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { Component, mount, useState, xml } from "@odoo/owl";
import { HOLD_HINT_MS, HoldButtonComponent } from "../components/hold_button/hold_button_component";
import { HOLD_TO_CONFIRM_MS } from "../utils/holdGesture";

let host: HTMLElement;
let apps: Array<{ destroy(): void }>;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** One Owl render under faked setTimeout: the frame, then the microtasks of the patch. */
async function frame(): Promise<void> {
    await new Promise((r) => requestAnimationFrame(r));
    for (let i = 0; i < 5; i++) await Promise.resolve();
}

/** A pointer event as the WebView sends it, reduced to the fields the button reads. */
function pointer(type: string, opts: { x?: number; y?: number; id?: number; button?: number } = {}): Event {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(ev, {
        clientX: opts.x ?? 10,
        clientY: opts.y ?? 10,
        button: opts.button ?? 0,
        pointerId: opts.id ?? 1,
        isPrimary: (opts.id ?? 1) === 1,
    });
    return ev;
}

function key(type: string, k: string, repeat = false): KeyboardEvent {
    return new KeyboardEvent(type, { key: k, repeat, bubbles: true, cancelable: true });
}

async function mountButton(props: Record<string, unknown> = {}) {
    const onConfirm = vi.fn();
    const c: any = await mount(HoldButtonComponent as any, host, {
        props: { label: "Arrêter", hint: "Maintenir pour arrêter", onConfirm, icon: "⏹", ...props },
        env: {},
    } as any);
    apps.push({ destroy: () => c.__owl__.app.destroy() });
    await flush();
    return { onConfirm, c };
}

const btn = () => host.querySelector<HTMLButtonElement>(".hold-button__btn")!;
const hint = () => host.querySelector<HTMLElement>(".hold-button__hint")!;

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
    vi.useRealTimers();
    for (const a of apps) a.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("HoldButtonComponent", () => {
    it("holding adds the holding class with --hold-ms, release removes it", async () => {
        const { onConfirm } = await mountButton();
        expect(btn().getAttribute("style")).toContain(`--hold-ms: ${HOLD_TO_CONFIRM_MS}ms`);
        expect(btn().classList.contains("hold-button__btn--holding")).toBe(false);
        btn().dispatchEvent(pointer("pointerdown"));
        await flush();
        expect(btn().classList.contains("hold-button__btn--holding")).toBe(true);
        btn().dispatchEvent(pointer("pointerup"));
        await flush();
        expect(btn().classList.contains("hold-button__btn--holding")).toBe(false);
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it("a 1 s hold confirms once and the release after it does nothing", async () => {
        const { onConfirm } = await mountButton();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown"));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS - 1);
        expect(onConfirm).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(onConfirm).toHaveBeenCalledTimes(1);
        btn().dispatchEvent(pointer("pointerup"));
        btn().click();
        expect(onConfirm).toHaveBeenCalledTimes(1);
        vi.useRealTimers();
        await flush();
        expect(hint().classList.contains("hold-button__hint--shown")).toBe(false);
        expect(btn().classList.contains("hold-button__btn--holding")).toBe(false);
    });

    it("an aborted hold shows the hint for 2 s", async () => {
        await mountButton();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown"));
        btn().dispatchEvent(pointer("pointerup"));
        await frame();
        expect(hint().classList.contains("hold-button__hint--shown")).toBe(true);
        expect(hint().textContent!.trim()).toBe("Maintenir pour arrêter");
        vi.advanceTimersByTime(HOLD_HINT_MS);
        await frame();
        expect(hint().classList.contains("hold-button__hint--shown")).toBe(false);
    });

    it("moving out of the button cancels the hold", async () => {
        const { onConfirm } = await mountButton();
        vi.spyOn(btn(), "getBoundingClientRect").mockReturnValue(
            { left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40, x: 0, y: 0 } as DOMRect,
        );
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown", { x: 50, y: 20 }));
        btn().dispatchEvent(pointer("pointermove", { x: 60, y: 30 }));
        btn().dispatchEvent(pointer("pointermove", { x: 50, y: 60 }));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it("pointercancel cancels the hold", async () => {
        const { onConfirm } = await mountButton();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown"));
        btn().dispatchEvent(pointer("pointercancel"));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it("leaving the button cancels the hold", async () => {
        const { onConfirm } = await mountButton();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown"));
        btn().dispatchEvent(pointer("pointerleave"));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it("another pointer's up does not end the hold", async () => {
        const { onConfirm } = await mountButton();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown", { id: 1 }));
        btn().dispatchEvent(pointer("pointerup", { id: 2 }));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it("a secondary button does not start a hold", async () => {
        const { onConfirm } = await mountButton();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown", { button: 2 }));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it("Enter held 1 s confirms, released early does not", async () => {
        const { onConfirm } = await mountButton();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(key("keydown", "Enter"));
        vi.advanceTimersByTime(500);
        btn().dispatchEvent(key("keyup", "Enter"));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).not.toHaveBeenCalled();
        btn().dispatchEvent(key("keydown", "Enter"));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it("Space keydown is default-prevented", async () => {
        await mountButton();
        const ev = key("keydown", " ");
        btn().dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(true);
        btn().dispatchEvent(key("keyup", " "));
    });

    it("a key repeat does not restart the timer", async () => {
        const { onConfirm } = await mountButton();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(key("keydown", "Enter"));
        vi.advanceTimersByTime(600);
        btn().dispatchEvent(key("keydown", "Enter", true));
        vi.advanceTimersByTime(400);
        expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it("blur ends a keyboard hold", async () => {
        const { onConfirm } = await mountButton();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(key("keydown", "Enter"));
        btn().dispatchEvent(new FocusEvent("blur"));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it("blur during a pointer hold does not end it", async () => {
        const { onConfirm } = await mountButton();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown"));
        btn().dispatchEvent(new FocusEvent("blur"));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).toHaveBeenCalledTimes(1);
        vi.useRealTimers();
        await flush();
        expect(hint().classList.contains("hold-button__hint--shown")).toBe(false);
    });

    it("touchstart on the button is default-prevented", async () => {
        await mountButton();
        const ev = new Event("touchstart", { bubbles: true, cancelable: true });
        btn().querySelector(".hold-button__label")!.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(true);
    });

    it("the touchstart listener sits on the button and is not passive", async () => {
        // Chromium makes a touchstart listener passive by default only on
        // window, document and body; a passive one could not cancel the long-press.
        const add = vi.spyOn(EventTarget.prototype, "addEventListener");
        await mountButton();
        const own = add.mock.calls.filter((c, i) => c[0] === "touchstart" && add.mock.contexts[i] === btn());
        expect(own).toHaveLength(1);
        const opts = own[0][2];
        expect(typeof opts === "object" && opts !== null ? opts.passive : undefined).not.toBe(true);
    });

    it("selectstart anywhere in the wrapper is default-prevented", async () => {
        await mountButton();
        for (const sel of [".hold-button__label", ".hold-button__desc", ".hold-button__hint"]) {
            const ev = new Event("selectstart", { bubbles: true, cancelable: true });
            host.querySelector(sel)!.dispatchEvent(ev);
            expect(ev.defaultPrevented, sel).toBe(true);
        }
    });

    it("pointerdown captures the pointer, and a capture that throws still holds", async () => {
        const { onConfirm } = await mountButton();
        const capture = vi.fn();
        (btn() as any).setPointerCapture = capture;
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown", { id: 1 }));
        expect(capture).toHaveBeenCalledWith(1);
        btn().dispatchEvent(pointer("pointerup", { id: 1 }));
        (btn() as any).setPointerCapture = () => {
            throw new DOMException("not active", "NotFoundError");
        };
        btn().dispatchEvent(pointer("pointerdown", { id: 1 }));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it("a selection that appears during a hold is cleared and the hold goes on", async () => {
        const { onConfirm } = await mountButton();
        const p = document.createElement("p");
        p.textContent = "12.3 km";
        host.appendChild(p);
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown"));
        document.getSelection()!.selectAllChildren(p);
        document.dispatchEvent(new Event("selectionchange"));
        expect(document.getSelection()!.rangeCount).toBe(0);
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it("outside a hold, a selection is left alone", async () => {
        await mountButton();
        const p = document.createElement("p");
        p.textContent = "12.3 km";
        host.appendChild(p);
        btn().dispatchEvent(pointer("pointerdown"));
        btn().dispatchEvent(pointer("pointerup"));
        document.getSelection()!.selectAllChildren(p);
        document.dispatchEvent(new Event("selectionchange"));
        expect(document.getSelection()!.rangeCount).toBe(1);
        document.getSelection()!.removeAllRanges();
    });

    it("unmount mid-hold removes the selection listener", async () => {
        await mountButton();
        const add = vi.spyOn(document, "addEventListener");
        const remove = vi.spyOn(document, "removeEventListener");
        btn().dispatchEvent(pointer("pointerdown"));
        const added = add.mock.calls.filter((c) => c[0] === "selectionchange");
        expect(added).toHaveLength(1);
        apps.pop()!.destroy();
        const removed = remove.mock.calls.filter((c) => c[0] === "selectionchange");
        expect(removed).toHaveLength(1);
        expect(removed[0][1]).toBe(added[0][1]);
    });

    it("a click alone confirms nothing and is stopped", async () => {
        const { onConfirm } = await mountButton();
        const outer = vi.fn();
        host.addEventListener("click", outer);
        btn().click();
        expect(onConfirm).not.toHaveBeenCalled();
        expect(outer).not.toHaveBeenCalled();
    });

    it("contextmenu is default-prevented", async () => {
        await mountButton();
        const ev = new Event("contextmenu", { bubbles: true, cancelable: true });
        btn().dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(true);
    });

    it("disabled ignores pointerdown", async () => {
        const { onConfirm } = await mountButton({ disabled: true });
        expect(btn().disabled).toBe(true);
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown"));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it("becoming disabled mid-hold cancels it", async () => {
        const onConfirm = vi.fn();
        class Wrapper extends Component {
            static components = { HoldButtonComponent };
            static template = xml`<HoldButtonComponent label="'Arrêter'" hint="'Maintenir pour arrêter'"
                disabled="state.disabled" onConfirm="props.onConfirm"/>`;
            state = useState({ disabled: false });
        }
        const w: any = await mount(Wrapper as any, host, { props: { onConfirm }, env: {} } as any);
        apps.push({ destroy: () => w.__owl__.app.destroy() });
        await flush();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown"));
        w.state.disabled = true;
        await frame();
        expect(btn().disabled).toBe(true);
        expect(btn().classList.contains("hold-button__btn--holding")).toBe(false);
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(onConfirm).not.toHaveBeenCalled();
        expect(hint().classList.contains("hold-button__hint--shown")).toBe(false);
    });

    it("unmount mid-hold confirms nothing", async () => {
        const { onConfirm } = await mountButton();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown"));
        apps.pop()!.destroy();
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS + HOLD_HINT_MS);
        expect(onConfirm).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("the accessible name is the label; the hint is its description", async () => {
        await mountButton();
        const b = btn();
        expect(b.textContent!.trim().endsWith("Arrêter")).toBe(true);
        expect(b.hasAttribute("aria-label")).toBe(false);
        expect(b.getAttribute("type")).toBe("button");
        const id = b.getAttribute("aria-describedby")!;
        expect(id).toMatch(/^hold-button-hint-\d+$/);
        const desc = document.getElementById(id)!;
        expect(desc.hidden).toBe(true);
        expect(desc.textContent!.trim()).toBe("Maintenir pour arrêter");
        expect(hint().getAttribute("role")).toBe("status");
        expect(hint().textContent).toBe("");
        expect(b.querySelector(".hold-button__fill")!.getAttribute("aria-hidden")).toBe("true");
        await mountButton();
        const ids = [...host.querySelectorAll(".hold-button__btn")].map((el) => el.getAttribute("aria-describedby"));
        expect(new Set(ids).size).toBe(2);
    });

    it("btnClass and holdMs reach the button", async () => {
        const { onConfirm } = await mountButton({ btnClass: "map-component__btn map-component__btn--stop", holdMs: 300 });
        expect(btn().classList.contains("map-component__btn--stop")).toBe(true);
        expect(btn().getAttribute("style")).toContain("--hold-ms: 300ms");
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        btn().dispatchEvent(pointer("pointerdown"));
        vi.advanceTimersByTime(300);
        expect(onConfirm).toHaveBeenCalledTimes(1);
    });
});
