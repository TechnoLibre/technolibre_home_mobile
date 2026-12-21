// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the note screen on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("sortablejs", () => ({ Sortable: { create: vi.fn(() => ({})) } }));

import { EventBus, mount, reactive, xml } from "@odoo/owl";
import { Events } from "../constants/events";
import type { Note, NoteEntry } from "../models/note";
import { NoteComponent } from "../components/note/note_component";
import { NoteContentComponent } from "../components/note/content/note_content_component";

const text = (id: string, value: string): NoteEntry => ({ id, type: "text", params: { text: value, readonly: false } });

const note = (entries: NoteEntry[]): Note => ({
    id: "n1", title: "Plan", done: false, archived: false, pinned: false, tags: [], entries,
});

const FOUR = () => [text("e1", "One"), text("e2", "Two"), text("e3", "Three"), text("e4", "Maman")];
const PULLED = () => [text("e4", "Maman"), text("e1", "One"), text("e2", "Two"), text("e3", "Three")];

/** Owl renders on the next animation frame; the note's loads are promises. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** The note screen with an empty template: its wiring only, without the children it renders. */
class BareNoteComponent extends NoteComponent {
    static template = xml`<div/>`;
    static components = {};
}

let host: HTMLElement;
let destroy: (() => void) | null;

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    destroy = null;
});

afterEach(() => {
    destroy?.();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("a note open while a pull moves its entries", () => {
    it("takes the pulled order, and its next save sends that order", async () => {
        vi.spyOn(NoteComponent.prototype as any, "loadSyncStatus").mockResolvedValue(undefined);
        const eventBus = new EventBus();
        let stored = note(FOUR());
        const editSince = vi.fn(async (_id: string, current: Note) => {
            const copy = JSON.parse(JSON.stringify(current));
            return { mine: copy, saved: copy };
        });
        const env = {
            eventBus,
            router: { getRouteParams: () => new Map([["id", "n1"]]) },
            noteService: {
                getNewNote: () => note([]),
                getMatch: async () => JSON.parse(JSON.stringify(stored)),
                getNotes: async () => [stored],
                isValidId: () => true,
                markOpen: vi.fn(),
                markClosed: vi.fn(),
                crud: { editSince },
            },
            databaseService: {
                getNoteById: async () => JSON.parse(JSON.stringify(stored)),
                getNoteSyncInfo: async () => ({ syncStatus: "local", syncConfigId: null }),
                getNoteLinks: async () => [],
            },
        };
        const screen: any = await mount(BareNoteComponent as any, host, { env } as any);
        destroy = () => screen.__owl__.app.destroy();
        await flush();

        stored = note(PULLED());
        eventBus.trigger(Events.NOTE_PULLED, { noteId: "n1" });
        await flush();
        expect(screen.state.note.entries.map((e: NoteEntry) => e.id)).toEqual(["e4", "e1", "e2", "e3"]);

        await screen.saveNoteData();
        expect(editSince.mock.calls[0][1].entries.map((e: NoteEntry) => e.id)).toEqual(["e4", "e1", "e2", "e3"]);
    });

    it("the note's content shows its entries in the new order", async () => {
        const state = reactive({ note: note(FOUR()) });
        const props = { note: state.note, files: {}, editMode: true, saveNoteData: () => {}, addText: () => {}, deleteEntry: () => {} };
        const content: any = await mount(NoteContentComponent as any, host, { props, env: { eventBus: new EventBus() } } as any);
        destroy = () => content.__owl__.app.destroy();
        await flush();
        const order = () => [...host.querySelectorAll<HTMLElement>(".note-entry-component[data-id]")].map((e) => e.dataset.id);
        expect(order()).toEqual(["e1", "e2", "e3", "e4"]);

        state.note.entries = PULLED();
        await flush();
        expect(order()).toEqual(["e4", "e1", "e2", "e3"]);
    });
});
