import { describe, expect, it, vi } from "vitest";
import { EventBus } from "@odoo/owl";

import { NoteComponent } from "../components/note/note_component";
import { Events } from "../constants/events";
import type { Note, NoteEntry } from "../models/note";
import { mergeLocalEdit } from "../services/note/noteEditMerge";

const track = (id: string, name = "Tour"): NoteEntry => ({
    id, type: "track",
    params: { name, state: "done", startedAt: 1, endedAt: 2, distanceM: 1, elapsedS: 1, movingS: 1, pointCount: 3, bbox: null },
});
const text = (id: string): NoteEntry => ({ id, type: "text", params: { text: "x" } } as NoteEntry);
const note = (entries: NoteEntry[]): Note =>
    ({ id: "n1", title: "Visite", done: false, archived: false, pinned: false, tags: [], entries });

describe("A track moved out of the open note", () => {
    it("the note screen drops a track moved out of it, only from its own note", () => {
        const eventBus = new EventBus();
        const c = new (NoteComponent as any)();
        c.state = { noteId: "n1", note: note([track("e1"), text("t1")]), whereTarget: null };
        c.env = { eventBus, noteService: { markOpen: vi.fn(), markClosed: vi.fn() } };
        c.listenForEvents();
        eventBus.trigger(Events.TRACK_ENTRY_MOVED, { fromNoteId: "n9", toNoteId: "n2", entryId: "e1" });
        expect(c.state.note.entries.map((e: NoteEntry) => e.id)).toEqual(["e1", "t1"]);
        eventBus.trigger(Events.TRACK_ENTRY_MOVED, { fromNoteId: "n1", toNoteId: "n2", entryId: "e1" });
        expect(c.state.note.entries.map((e: NoteEntry) => e.id)).toEqual(["t1"]);
    });

    it("a save after the move keeps the track out, even renamed just before", () => {
        // since: the copy last saved; the screen then renamed the track, then dropped it on the move
        const since = note([track("e1", "Ancien"), text("t1")]);
        const mine = note([text("t1")]);
        const stored = note([text("t1")]);
        expect(mergeLocalEdit(since, mine, stored).entries.map((e) => e.id)).toEqual(["t1"]);
    });
});
