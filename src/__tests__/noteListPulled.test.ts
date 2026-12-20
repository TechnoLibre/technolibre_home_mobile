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

import { EventBus, mount } from "@odoo/owl";
import { NoteListComponent } from "../components/note_list/note_list_component";
import { Events } from "../constants/events";

function stubStorage(lang = "fr") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

const note = (id: string, title: string, archived = false) => ({
    id, title, done: false, archived, pinned: false, tags: [], entries: [],
});

/** d is archived: the plain list shows a, b and c. */
const NOTES = [note("a", "Alpha"), note("b", "Bravo"), note("c", "Charlie"), note("d", "Delta", true)];

describe("NoteListComponent pulled notes", () => {
    let apps: Array<{ destroy(): void }>;
    let navigations: string[];
    /** What getPulledNoteIds resolves; tests change it before a reload. */
    let pulled: Set<string>;
    /** What getConflictNoteIds resolves. */
    let conflicts: Set<string>;

    beforeEach(() => {
        stubStorage();
        apps = [];
        navigations = [];
        pulled = new Set();
        conflicts = new Set();
    });

    afterEach(() => {
        for (const app of apps) app.destroy();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
        window.history.replaceState({}, "", "/");
    });

    /** Mounts the list; withBadges false gives a database without getPulledNoteIds. */
    async function mounted(count: number, withBadges = true) {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const eventBus = new EventBus();
        eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigations.push(ev.detail.url));
        const databaseService: any = { getNoteSyncCounts: vi.fn(async () => ({})) };
        if (withBadges) {
            databaseService.getPulledNoteIds = vi.fn(async () => new Set(pulled));
            databaseService.getConflictNoteIds = vi.fn(async () => new Set(conflicts));
        }
        const env = {
            eventBus,
            noteService: { getNotes: vi.fn(async () => NOTES.map((n) => ({ ...n }))) },
            tagService: { getAllTags: async () => [] },
            databaseService,
        };
        const list: any = await mount(NoteListComponent as any, host, { props: {}, env } as any);
        apps.push({ destroy: () => list.__owl__.app.destroy() });
        await until(() => expect(host.querySelectorAll(".notes-item")).toHaveLength(count));
        return { host, list, env, eventBus };
    }

    /** Owl renders on the next animation frame: waits until the DOM shows the change. */
    const until = (fn: () => void) => vi.waitFor(fn, { timeout: 5_000 });

    const item = (host: HTMLElement, id: string) =>
        host.querySelector<HTMLElement>(`.notes-item[data-id="${id}"]`)!;
    const badge = (host: HTMLElement, id: string) => item(host, id).querySelector(".notes-item__pulled-badge");

    it("badges a note changed by a sync until it is opened", async () => {
        pulled = new Set(["a"]);
        const { host, env, eventBus } = await mounted(3);
        await until(() => expect(badge(host, "a")).not.toBeNull());
        expect(badge(host, "a")!.textContent!.trim()).toBe("Mis à jour");
        expect(item(host, "a").getAttribute("aria-label")).toContain("mise à jour depuis Odoo, pas encore ouverte");
        expect(badge(host, "b")).toBeNull();
        expect(badge(host, "c")).toBeNull();
        expect(item(host, "b").getAttribute("aria-label")).not.toContain("mise à jour depuis Odoo");

        // Opened elsewhere: the next reload reads no badge left
        pulled = new Set();
        eventBus.trigger(Events.RELOAD_NOTES);
        await until(() => expect(badge(host, "a")).toBeNull());

        // A pull names c: the list reads the notes, the badges and the sync counts again
        env.noteService.getNotes.mockClear();
        env.databaseService.getNoteSyncCounts.mockClear();
        pulled = new Set(["c"]);
        eventBus.trigger(Events.NOTE_PULLED, { noteId: "c" });
        await until(() => expect(badge(host, "c")).not.toBeNull());
        expect(env.noteService.getNotes).toHaveBeenCalled();
        expect(env.databaseService.getNoteSyncCounts).toHaveBeenCalled();
    });

    it("/notes/updated lists the badged notes only, « Toutes les notes » goes back to /notes", async () => {
        window.history.replaceState({}, "", "/notes/updated");
        pulled = new Set(["c"]);
        const { host } = await mounted(1);
        expect(item(host, "c")).not.toBeNull();
        expect(host.querySelector(".notes-pulled-filter")!.textContent).toContain("Mises à jour depuis Odoo");
        const all = host.querySelector<HTMLElement>(".notes-pulled-filter__all")!;
        expect(all.textContent!.trim()).toBe("Toutes les notes");
        all.click();
        expect(navigations).toEqual(["/notes"]);
    });

    it("/notes/updated shows a badged note even when it is archived", async () => {
        window.history.replaceState({}, "", "/notes/updated");
        pulled = new Set(["a", "d"]);
        const { host } = await mounted(2);
        expect([...host.querySelectorAll<HTMLElement>(".notes-item")].map((el) => el.dataset.id).sort()).toEqual(["a", "d"]);
    });

    it("/notes/updated lists the notes in conflict first, « En conflit · Résoudre » opening the note's sheet", async () => {
        window.history.replaceState({}, "", "/notes/updated");
        pulled = new Set(["a", "c"]);
        // b is in conflict without a badge; c both
        conflicts = new Set(["b", "c"]);
        const { host } = await mounted(3);
        await until(() => expect([...host.querySelectorAll<HTMLElement>(".notes-item")].map((el) => el.dataset.id))
            .toEqual(["b", "c", "a"]));
        const mark = item(host, "b").querySelector(".notes-item__conflict")!;
        expect(mark.textContent).toContain("En conflit");
        expect(item(host, "b").getAttribute("aria-label")).toContain("en conflit avec Odoo");
        expect(item(host, "a").querySelector(".notes-item__conflict")).toBeNull();
        const resolveBtn = item(host, "b").querySelector<HTMLElement>(".notes-item__conflict-resolve")!;
        expect(resolveBtn.textContent!.trim()).toBe("Résoudre");
        resolveBtn.click();
        // The button's tap opens the sheet, not the note alone
        expect(navigations).toEqual(["/note/b?resolve=1"]);
    });

    it("the plain list shows no conflict mark: its cloud says it", async () => {
        conflicts = new Set(["a"]);
        const { host } = await mounted(3);
        await new Promise((r) => setTimeout(r, 20));
        expect(host.querySelector(".notes-item__conflict")).toBeNull();
    });

    it("the plain list shows no filter bar", async () => {
        const { host } = await mounted(3);
        expect(host.querySelector(".notes-pulled-filter")).toBeNull();
    });

    it("a list whose database cannot read the badges still shows its notes", async () => {
        const { host } = await mounted(3, false);
        expect(host.querySelectorAll(".notes-item__pulled-badge")).toHaveLength(0);
    });

    it("stops listening once destroyed", async () => {
        const { list, env, eventBus } = await mounted(3);
        list.__owl__.app.destroy();
        apps = [];
        env.noteService.getNotes.mockClear();
        eventBus.trigger(Events.RELOAD_NOTES);
        eventBus.trigger(Events.NOTE_PULLED, { noteId: "a" });
        await new Promise((r) => setTimeout(r, 20));
        expect(env.noteService.getNotes).not.toHaveBeenCalled();
    });
});
