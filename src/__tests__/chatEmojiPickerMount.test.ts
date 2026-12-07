// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the picker on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { App, Component, mount, useState, xml } from "@odoo/owl";
import { ChatEmojiPickerComponent } from "../components/chat/chat_emoji_picker_component";
import { loadEmojiData } from "../services/chat/chatEmoji";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function stubStorage(lang = "en") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

/**
 * requestAnimationFrame as the picker calls it, held until the test runs
 * the frames: the sections drawn after the first follow the test's steps,
 * never the clock. Owl keeps the real one, captured when it loaded, so its
 * renders still land on their own.
 */
function holdFrames() {
    const queue = new Map<number, FrameRequestCallback>();
    let next = 1;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
        queue.set(next, cb);
        return next++;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
        queue.delete(id);
    });
    return {
        /** Runs the frames queued so far, once each. */
        step() {
            const now = [...queue.values()];
            queue.clear();
            for (const cb of now) cb(0);
        },
        /** Runs frames until none is queued. */
        all() {
            while (queue.size) this.step();
        },
    };
}

/** waitFor with a bound wide enough for a loaded machine; it returns as soon as the condition holds. */
const until = <T>(fn: () => T) => vi.waitFor(fn, { timeout: 10_000 });

describe("ChatEmojiPickerComponent mounted", { timeout: 30_000 }, () => {
    let frames: ReturnType<typeof holdFrames>;
    let back: MockInstance<() => void>;

    // The data chunk is imported once, before any timed wait: each mount then gets it from the same promise
    beforeAll(async () => {
        await loadEmojiData();
    }, 60_000);

    beforeEach(() => {
        frames = holdFrames();
        // jsdom's back is a traversal queued on timers: a picker disposed in one test would pop in the next
        back = vi.spyOn(window.history, "back").mockImplementation(() => {});
        window.history.replaceState(null, "");
    });

    async function mounted(lang = "en", keepStorage = false) {
        if (!keepStorage) stubStorage(lang);
        const host = document.createElement("div");
        document.body.appendChild(host);
        const props = { onPick: vi.fn(), onClose: vi.fn() };
        const component = await mount(ChatEmojiPickerComponent as any, host, { props, env: {} } as any);
        const app = { destroy: () => (component as any).__owl__.app.destroy() };
        return { host, props, app, component: component as any };
    }

    const tabs = (host: HTMLElement) => [...host.querySelectorAll(".chat-emoji__tab")].map((e) => e.textContent);
    const grids = (host: HTMLElement) => host.querySelectorAll(".chat-emoji__sections .chat-emoji__grid").length;

    /** Waits for the data, runs every held frame, then for the eight sections drawn. */
    async function drawn(host: HTMLElement) {
        await until(() => expect(host.querySelector(".chat-emoji__tab")).not.toBeNull());
        frames.all();
        await until(() => expect(grids(host)).toBe(8));
    }

    afterEach(() => {
        // A test stopped before its destroy leaves no picker listening to the next one's keys and popstates
        for (const app of [...App.apps]) app.destroy();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
    });

    it("first render draws one section; the others follow; labels are in the UI language", async () => {
        const { host, app } = await mounted("fr");
        await until(() => expect(host.querySelector(".chat-emoji__tab")).not.toBeNull());
        expect(grids(host)).toBe(1);
        expect(host.querySelector(".chat-emoji__close")!.getAttribute("aria-label")).toBe("Fermer les émojis");
        expect(host.querySelector(".chat-emoji__item")!.getAttribute("aria-label")).toBe("visage rieur");
        frames.step();
        await until(() => expect(grids(host)).toBe(2));
        frames.all();
        await until(() => expect(grids(host)).toBe(8));
        app.destroy();
    });

    it("a search shows the found emojis, clearing it redraws one section at once, not all", async () => {
        const { host, app } = await mounted("fr");
        await drawn(host);
        const input = host.querySelector<HTMLInputElement>(".chat-emoji__search")!;
        input.value = "rieur";
        input.dispatchEvent(new Event("input"));
        await until(() => expect(host.querySelector(".chat-emoji__sections")).toBeNull());
        expect([...host.querySelectorAll(".chat-emoji__item")].map((e) => e.textContent)).toContain("😀");
        input.value = "";
        input.dispatchEvent(new Event("input"));
        await until(() => expect(host.querySelector(".chat-emoji__sections")).not.toBeNull());
        expect(grids(host)).toBe(1);
        frames.all();
        await until(() => expect(grids(host)).toBe(8));
        app.destroy();
    });

    it("picks keep the sections in the order they had at open, as Odoo's recentSnapshot", async () => {
        const { host, component, app } = await mounted();
        await drawn(host);
        const before = tabs(host);
        const first = () => host.querySelector(".chat-emoji__sections .chat-emoji__item")!.textContent;
        const aimed = first();
        host.querySelector<HTMLElement>(".chat-emoji__sections .chat-emoji__item")!.click();
        // The thread re-renders the picker after a pick: the emoji under the finger stays the same
        await component.render();
        await new Promise((r) => setTimeout(r, 0));
        expect(tabs(host)).toEqual(before);
        expect(first()).toBe(aimed);
        host.querySelectorAll<HTMLElement>(".chat-emoji__sections .chat-emoji__item")[1].click();
        await component.render();
        await new Promise((r) => setTimeout(r, 0));
        expect(tabs(host)).toEqual(before);
        app.destroy();
        // Opened again, the most used come first
        const again = await mounted("en", true);
        await until(() => expect(tabs(again.host)[0]).toBe("🕘"));
        again.app.destroy();
    });

    it("a keystroke in the thread's composer does not render the picker again", async () => {
        stubStorage();
        const renders = vi.spyOn(ChatEmojiPickerComponent.prototype as any, "sections");
        // The thread's props, as its template passes them: class-field callbacks, no .bind
        class Host extends Component {
            static components = { ChatEmojiPickerComponent };
            static template = xml`<div><input t-att-value="state.text"/><ChatEmojiPickerComponent onPick="onEmojiPick" onClose="onEmojiClose"/></div>`;
            state = useState({ text: "" });
            onEmojiPick = (_c: string) => {};
            onEmojiClose = () => {};
        }
        const host = document.createElement("div");
        document.body.appendChild(host);
        const parent: any = await mount(Host, host, { env: {} } as any);
        await drawn(host);
        const before = renders.mock.calls.length;
        parent.state.text = "typed";
        await until(() => expect(host.querySelector("input")!.value).toBe("typed"));
        expect(renders.mock.calls.length).toBe(before);
        parent.__owl__.app.destroy();
        const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "components", "chat", "chat_thread_component.ts"), "utf8");
        const tag = source.slice(source.indexOf("<ChatEmojiPickerComponent"));
        expect(tag.slice(0, tag.indexOf("/>"))).toMatch(/onPick="onEmojiPick" onClose="onEmojiClose"/);
    });

    it("a tab draws every section", async () => {
        const { host, app } = await mounted();
        await until(() => expect(host.querySelector(".chat-emoji__tab")).not.toBeNull());
        const tabs = host.querySelectorAll<HTMLElement>(".chat-emoji__tab");
        tabs[tabs.length - 1].click();
        await until(() => expect(grids(host)).toBe(8));
        app.destroy();
    });

    it("Escape and ✕ go back over the picker's entry once; its popstate closes", async () => {
        const { host, props, app } = await mounted();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        host.querySelector<HTMLElement>(".chat-emoji__close")!.click();
        expect(back).toHaveBeenCalledTimes(1);
        expect(props.onClose).not.toHaveBeenCalled();
        // The browser lands on the entry under the picker's
        window.history.replaceState({}, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
        expect(props.onClose).toHaveBeenCalledTimes(1);
        app.destroy();
    });

    it("removed without a back (a send, a reaction picked), it goes back over its entry once", async () => {
        const { app } = await mounted();
        expect(window.history.state?.chatEmoji).toBe(true);
        expect(back).not.toHaveBeenCalled();
        app.destroy();
        expect(back).toHaveBeenCalledTimes(1);
    });

    it("a back from a sheet opened above it leaves it open", async () => {
        const { props, app } = await mounted();
        // A sheet above it goes back: the entry it lands on is the picker's own, mark included
        expect(window.history.state?.chatEmoji).toBe(true);
        window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
        expect(props.onClose).not.toHaveBeenCalled();
        window.history.replaceState({}, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
        expect(props.onClose).toHaveBeenCalledTimes(1);
        app.destroy();
    });

    it("leaves no spy on the prototype and no picker in the document", () => {
        expect(vi.isMockFunction((ChatEmojiPickerComponent.prototype as any).sections)).toBe(false);
        expect(document.querySelector(".chat-emoji")).toBeNull();
    });
});
