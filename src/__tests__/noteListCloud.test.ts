// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the list on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("sortablejs", () => ({ Sortable: { create: vi.fn(() => ({})) } }));
vi.mock("@capacitor/share", () => ({ Share: { share: vi.fn() } }));
vi.mock("../services/share/noteShareSource", () => ({
    buildShareNote: vi.fn(),
    deviceShareSourceDeps: () => ({}),
}));
// The sheet's own services are not under test here: a stub shows which note it is open on
vi.mock("../components/note/sync_sheet/note_sync_sheet_component", async () => {
    const { Component, xml } = await import("../../node_modules/@odoo/owl/dist/owl.es.js");
    class NoteSyncSheetComponent extends Component {
        static template = xml`<div class="sheet-stub" t-att-data-note="props.noteId"/>`;
        static props = ["*"];
    }
    return { NoteSyncSheetComponent };
});

import { EventBus, mount } from "@odoo/owl";
import { NoteListComponent } from "../components/note_list/note_list_component";
import { cloudBadge } from "../components/note_list/item/note_list_item_component";
import { Events } from "../constants/events";

type Counts = Record<string, { synced: number; error: number; pending: number }>;

function stubStorage(lang = "fr") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

const note = (id: string, title: string) => ({
    id, title, done: false, archived: false, pinned: false, tags: [], entries: [],
});

const NOTES = [note("a", "Alpha"), note("b", "Bravo"), note("c", "Charlie")];

describe("cloudBadge", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("reads ✓, the count, ↑ or ! with its spoken text", () => {
        stubStorage("fr");
        expect(cloudBadge(0, 0)).toBeNull();
        expect(cloudBadge(0, 0, 0)).toBeNull();
        expect(cloudBadge(1, 0)).toEqual({ mark: "✓", error: false, label: "Synchronisée avec 1 serveur" });
        expect(cloudBadge(3, 0)).toEqual({ mark: "3", error: false, label: "Synchronisée avec 3 serveurs" });
        expect(cloudBadge(1, 2)).toEqual({
            mark: "!2", error: true, label: "2 erreur(s) de synchro, Synchronisée avec 1 serveur",
        });
        expect(cloudBadge(0, 1)!.label).toBe("1 erreur(s) de synchro");
        expect(cloudBadge(0, 0, 1)).toEqual({ mark: "↑", error: false, label: "En attente d'envoi vers 1 serveur(s)" });
        expect(cloudBadge(1, 0, 1)).toEqual({
            mark: "↑", error: false, label: "En attente d'envoi vers 1 serveur(s), Synchronisée avec 1 serveur",
        });
        expect(cloudBadge(1, 1, 1)!.label).toBe(
            "1 erreur(s) de synchro, Synchronisée avec 1 serveur, En attente d'envoi vers 1 serveur(s)",
        );
    });

    it("speaks English when the app does", () => {
        stubStorage("en");
        expect(cloudBadge(2, 0)!.label).toBe("Synced with 2 servers");
        expect(cloudBadge(0, 0, 2)!.label).toBe("Waiting to be sent to 2 server(s)");
    });
});

describe("NoteListComponent cloud", () => {
    let apps: Array<{ destroy(): void }>;
    let navigations: string[];
    /** What getNoteSyncCounts resolves; each test sets it before mounting. */
    let counts: Counts;

    beforeEach(() => {
        stubStorage();
        apps = [];
        navigations = [];
        counts = {};
    });

    afterEach(() => {
        for (const app of apps) app.destroy();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
        window.history.replaceState({}, "", "/");
    });

    async function mounted() {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const eventBus = new EventBus();
        eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigations.push(ev.detail.url));
        const databaseService: any = {
            getNoteSyncCounts: vi.fn(async () => counts),
            getPulledNoteIds: vi.fn(async () => new Set<string>()),
        };
        const env = {
            eventBus,
            noteService: { getNotes: vi.fn(async () => NOTES.map((n) => ({ ...n }))) },
            tagService: { getAllTags: async () => [] },
            databaseService,
        };
        const list: any = await mount(NoteListComponent as any, host, { props: {}, env } as any);
        apps.push({ destroy: () => list.__owl__.app.destroy() });
        await until(() => expect(host.querySelectorAll(".notes-item")).toHaveLength(NOTES.length));
        return { host, list, env };
    }

    /** Owl renders on the next animation frame: waits until the DOM shows the change. */
    const until = (fn: () => void) => vi.waitFor(fn, { timeout: 5_000 });

    const item = (host: HTMLElement, id: string) =>
        host.querySelector<HTMLElement>(`.notes-item[data-id="${id}"]`)!;
    const cloud = (host: HTMLElement, id: string) =>
        item(host, id).querySelector<HTMLButtonElement>(".notes-item__sync-badge");

    it("draws the cloud inline in the theme colour, without an image", async () => {
        counts = { a: { synced: 1, error: 0, pending: 0 } };
        const { host } = await mounted();
        await until(() => expect(cloud(host, "a")).not.toBeNull());
        const badge = cloud(host, "a")!;
        expect(badge.tagName).toBe("BUTTON");
        expect(badge.getAttribute("aria-label")).toBe("Synchronisée avec 1 serveur");
        expect(badge.querySelector("svg path")!.getAttribute("fill")).toBe("currentColor");
        const mark = badge.querySelector(".notes-item__cloud-mark")!;
        expect(mark.textContent!.trim()).toBe("✓");
        expect(mark.getAttribute("aria-hidden")).toBe("true");
        expect(badge.querySelector("img")).toBeNull();
        expect(cloud(host, "b")).toBeNull();
        expect(cloud(host, "c")).toBeNull();
    });

    it("an error turns the cloud red with ! and its count", async () => {
        counts = { a: { synced: 0, error: 2, pending: 0 } };
        const { host } = await mounted();
        await until(() => expect(cloud(host, "a")).not.toBeNull());
        expect(cloud(host, "a")!.classList.contains("notes-item__sync-badge--error")).toBe(true);
        expect(cloud(host, "a")!.querySelector(".notes-item__cloud-mark")!.textContent!.trim()).toBe("!2");
    });

    it("a pending note keeps its cloud, marked ↑", async () => {
        counts = { a: { synced: 0, error: 0, pending: 1 } };
        const { host } = await mounted();
        await until(() => expect(cloud(host, "a")).not.toBeNull());
        const badge = cloud(host, "a")!;
        expect(badge.classList.contains("notes-item__sync-badge--error")).toBe(false);
        expect(badge.querySelector(".notes-item__cloud-mark")!.textContent!.trim()).toBe("↑");
        expect(badge.getAttribute("aria-label")).toBe("En attente d'envoi vers 1 serveur(s)");
    });

    it("a tap on the cloud opens the note's sync sheet, not the note", async () => {
        counts = { a: { synced: 1, error: 0, pending: 0 } };
        const { host } = await mounted();
        await until(() => expect(cloud(host, "a")).not.toBeNull());
        cloud(host, "a")!.click();
        await until(() => expect(host.querySelector(".sheet-stub")).not.toBeNull());
        expect(host.querySelector(".sheet-stub")!.getAttribute("data-note")).toBe("a");
        expect(navigations).toEqual([]);
    });

    it("closing the sheet reads the counts again", async () => {
        counts = { a: { synced: 1, error: 0, pending: 0 } };
        const { host, list, env } = await mounted();
        await until(() => expect(cloud(host, "a")).not.toBeNull());
        cloud(host, "a")!.click();
        await until(() => expect(host.querySelector(".sheet-stub")).not.toBeNull());
        const before = env.databaseService.getNoteSyncCounts.mock.calls.length;
        await list.onSyncSheetChanged();
        list.closeSyncSheet();
        expect(env.databaseService.getNoteSyncCounts.mock.calls.length).toBe(before + 1);
        await until(() => expect(host.querySelector(".sheet-stub")).toBeNull());
    });

    it("in selection mode a tap on the cloud selects the note", async () => {
        counts = { a: { synced: 1, error: 0, pending: 0 } };
        const { host, list } = await mounted();
        await until(() => expect(cloud(host, "a")).not.toBeNull());
        list.toggleSelected("b");
        cloud(host, "a")!.click();
        expect(list.state.selection.has("a")).toBe(true);
        await until(() => expect(item(host, "a").classList.contains("notes-item--selected")).toBe(true));
        expect(host.querySelector(".sheet-stub")).toBeNull();
        expect(navigations).toEqual([]);
    });
});
