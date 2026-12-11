// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the list on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("sortablejs", () => ({ Sortable: { create: vi.fn(() => ({})) } }));
vi.mock("@capacitor/share", () => ({ Share: { share: vi.fn() } }));
const buildMock = vi.hoisted(() =>
    vi.fn(async (note: any) => ({ note, tags: [], odooUrls: [], media: [] })));
vi.mock("../services/share/noteShareSource", () => ({
    buildShareNote: buildMock,
    deviceShareSourceDeps: () => ({}),
}));

import { EventBus, mount } from "@odoo/owl";
import { NoteListComponent } from "../components/note_list/note_list_component";
import { Events } from "../constants/events";
import { LONG_PRESS_MS } from "../utils/longPress";

function stubStorage(lang = "fr") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

function pointer(type: string, x = 0, y = 0) {
    const ev = new Event(type, { bubbles: true }) as any;
    ev.clientX = x;
    ev.clientY = y;
    ev.button = 0;
    return ev;
}

const note = (id: string, title: string, pinned = false) => ({
    id, title, done: false, archived: false, pinned, tags: [], entries: [],
});

/** b is pinned, so the list shows b, then a and c. */
const NOTES = [note("a", "Alpha"), note("b", "Bravo", true), note("c", "Charlie")];

describe("NoteListComponent selection", () => {
    let apps: Array<{ destroy(): void }>;
    let navigations: string[];

    beforeEach(() => {
        stubStorage();
        buildMock.mockClear();
        apps = [];
        navigations = [];
        vi.spyOn(window.history, "back").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        for (const app of apps) app.destroy();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
        window.history.replaceState({}, "");
    });

    async function mounted() {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const eventBus = new EventBus();
        eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigations.push(ev.detail.url));
        const env = {
            eventBus,
            noteService: { getNotes: async () => NOTES.map((n) => ({ ...n })) },
            tagService: { getAllTags: async () => [] },
            databaseService: { getNoteSyncCounts: async () => ({}) },
        };
        const list: any = await mount(NoteListComponent as any, host, { props: {}, env } as any);
        apps.push({ destroy: () => list.__owl__.app.destroy() });
        await until(() => expect(host.querySelectorAll(".notes-item")).toHaveLength(3));
        return { host, list };
    }

    /** Owl renders on the next animation frame: waits until the DOM shows the change. */
    const until = (fn: () => void) => vi.waitFor(fn, { timeout: 5_000 });

    const item = (host: HTMLElement, id: string) =>
        host.querySelector<HTMLElement>(`.notes-item[data-id="${id}"]`)!;

    /** A press held LONG_PRESS_MS on el, then released, under fake timers. */
    function longPress(el: HTMLElement) {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        el.dispatchEvent(pointer("pointerdown", 5, 5));
        vi.advanceTimersByTime(LONG_PRESS_MS);
        el.dispatchEvent(pointer("pointerup", 5, 5));
        vi.useRealTimers();
    }

    it("long press selects; tap toggles while selecting", async () => {
        const { host, list } = await mounted();
        longPress(item(host, "a").querySelector<HTMLElement>(".notes-item__title")!);
        expect([...list.state.selection]).toEqual(["a"]);
        item(host, "a").click(); // the click that ends the long press
        await until(() => {
            expect(item(host, "a").classList.contains("notes-item--selected")).toBe(true);
            expect(host.querySelector(".notes__selection-count")!.textContent).toBe("1 sélectionnée(s)");
        });
        expect(host.querySelector(".notes__control__edit-mode")).toBeNull();

        item(host, "b").click();
        expect([...list.state.selection].sort()).toEqual(["a", "b"]);
        item(host, "a").click();
        expect([...list.state.selection]).toEqual(["b"]);
        await until(() => {
            expect(item(host, "a").classList.contains("notes-item--selected")).toBe(false);
            expect(item(host, "b").classList.contains("notes-item--selected")).toBe(true);
        });
        expect(item(host, "b").getAttribute("aria-pressed")).toBe("true");
        expect(item(host, "a").hasAttribute("aria-pressed")).toBe(false);
        expect(navigations).toEqual([]);

        // The last one unselected leaves the selection mode: a tap opens again
        item(host, "b").click();
        expect(list.state.selection.size).toBe(0);
        await until(() => expect(host.querySelector(".notes__control__edit-mode")).not.toBeNull());
        item(host, "c").click();
        expect(navigations).toEqual(["/note/c"]);
    });

    it("long press starting on the drag handle or in edit mode does nothing", async () => {
        const { host, list } = await mounted();
        longPress(item(host, "a").querySelector<HTMLElement>(".notes-item-handle-component")!);
        expect(list.state.selection.size).toBe(0);

        list.onToggleEditModeClick();
        longPress(item(host, "a").querySelector<HTMLElement>(".notes-item__title")!);
        expect(list.state.selection.size).toBe(0);
    });

    it("the click after a long press does not open the note", async () => {
        const { host, list } = await mounted();
        longPress(item(host, "c"));
        item(host, "c").click();
        expect(navigations).toEqual([]);
        expect([...list.state.selection]).toEqual(["c"]);
        // Only that click is swallowed: the next tap toggles
        item(host, "c").click();
        expect(list.state.selection.size).toBe(0);
    });

    it("Share builds the selected notes in the list's order and opens the sheet; Cancel ends the selection", async () => {
        const { host, list } = await mounted();
        longPress(item(host, "a"));
        item(host, "a").click();
        item(host, "b").click();
        await until(() => expect(host.querySelector(".notes__control__share-selected")).not.toBeNull());
        host.querySelector<HTMLElement>(".notes__control__share-selected")!.click();
        await until(() => expect(host.querySelectorAll(".note-share-sheet .note-share__note")).toHaveLength(2));
        expect(buildMock.mock.calls.map((c: any[]) => c[0].id)).toEqual(["b", "a"]);

        host.querySelector<HTMLElement>(".notes__control__cancel-selection")!.click();
        expect(list.state.selection.size).toBe(0);
        await until(() => expect(host.querySelector(".notes-item--selected")).toBeNull());
    });
});
