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
import { HIGHLIGHT_MS, highlightParam, NoteListComponent } from "../components/note_list/note_list_component";

function stubStorage(lang = "fr") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

const note = (id: string, title: string, pinned = false) => ({
    id, title, done: false, archived: false, pinned, tags: [], entries: [],
});

/** a and b are shown by default; c is archived. */
const NOTES = [note("a", "Alpha"), note("b", "Bravo"), { ...note("c", "Charlie"), archived: true }];

describe("highlightParam", () => {
    it("highlightParam reads the highlight query", () => {
        expect(highlightParam("?highlight=a%20b")).toBe("a b");
        expect(highlightParam("?highlight=")).toBeNull();
        expect(highlightParam("")).toBeNull();
    });
});

describe("NoteListComponent highlight", () => {
    let apps: Array<{ destroy(): void }>;

    beforeEach(() => {
        stubStorage();
        apps = [];
        (Element.prototype as any).scrollIntoView = vi.fn();
    });

    afterEach(() => {
        for (const app of apps) app.destroy();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        delete (Element.prototype as any).scrollIntoView;
        document.body.innerHTML = "";
        window.history.replaceState({}, "", "/");
    });

    /**
     * Mounts the list on url; Owl renders on the next animation frame.
     * getNotes replaces the note read, which otherwise resolves before the mount.
     */
    async function mounted(url: string, getNotes = async () => NOTES.map((n) => ({ ...n }))) {
        window.history.pushState({}, "", url);
        const host = document.createElement("div");
        document.body.appendChild(host);
        const env = {
            eventBus: new EventBus(),
            noteService: { getNotes },
            tagService: { getAllTags: async () => [] },
            databaseService: { getNoteSyncCounts: async () => ({}) },
        };
        const list: any = await mount(NoteListComponent as any, host, { props: {}, env } as any);
        apps.push({ destroy: () => list.__owl__.app.destroy() });
        return { host, list };
    }

    const until = (fn: () => void) => vi.waitFor(fn, { timeout: 5_000 });

    it("scrolls to the note named in the URL, marks it, then drops the mark", async () => {
        const { host } = await mounted("/notes?highlight=b");
        await until(() => expect(host.querySelector(".notes-item--highlight")).not.toBeNull());
        const item = host.querySelector<HTMLElement>(".notes-item--highlight")!;
        expect(item.dataset.id).toBe("b");
        expect(item.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
        expect(window.location.pathname + window.location.search).toBe("/notes");
        await vi.waitFor(() => expect(host.querySelector(".notes-item--highlight")).toBeNull(),
            { timeout: HIGHLIGHT_MS + 3_000 });
    }, HIGHLIGHT_MS + 10_000);

    it("notes read after the mount are revealed by the render that shows them", async () => {
        // On a device the note read lands after the first render: only onPatched reveals then
        let resolveNotes!: (notes: typeof NOTES) => void;
        const read = new Promise<typeof NOTES>((r) => { resolveNotes = r; });
        const { host } = await mounted("/notes?highlight=b", () => read);
        expect(host.querySelectorAll(".notes-item").length).toBe(0);
        resolveNotes(NOTES.map((n) => ({ ...n })));
        await until(() => expect(host.querySelector(".notes-item--highlight")?.getAttribute("data-id")).toBe("b"));
        const item = host.querySelector<HTMLElement>(".notes-item--highlight")!;
        expect(item.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
        expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it("an archived note switches the list to archived notes and is highlighted", async () => {
        const { host, list } = await mounted("/notes?highlight=c");
        await until(() => expect(host.querySelector(".notes-item--highlight")?.getAttribute("data-id")).toBe("c"));
        expect(list.state.showArchivedNotes).toBe(true);
        expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it("an unknown id or no query highlights nothing and scrolls nowhere", async () => {
        for (const url of ["/notes?highlight=zzz", "/notes"]) {
            const { host, list } = await mounted(url);
            await until(() => expect(host.querySelectorAll(".notes-item").length).toBe(2));
            expect(host.querySelector(".notes-item--highlight")).toBeNull();
            expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
            expect(list.state.showArchivedNotes).toBe(false);
            expect(list.state.highlightId).toBeNull();
            document.body.innerHTML = "";
        }
    });
});
