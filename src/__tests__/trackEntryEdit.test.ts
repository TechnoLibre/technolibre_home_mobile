import { beforeEach, describe, expect, it, vi } from "vitest";

import { Events } from "../constants/events";
import type { Note, NoteEntryTrackParams } from "../models/note";
import { deleteTrackEntry, moveTrackEntry, writeTrackParams } from "../services/map/trackEntryEdit";

const PARAMS: NoteEntryTrackParams = {
    name: "Tour", state: "done", startedAt: 1000, endedAt: 2000,
    distanceM: 1200, elapsedS: 600, movingS: 500, pointCount: 3, bbox: null,
};

/** The calls the deps saw, in order. */
let order: string[];
let notes: Note[];
let deps: any;

beforeEach(() => {
    order = [];
    notes = [{
        id: "n1", title: "Visite", done: false, archived: false, pinned: false, tags: [],
        entries: [{ id: "e1", type: "track", params: { ...PARAMS } }],
    }];
    deps = {
        notes: {
            getNotes: vi.fn(async () => notes),
            crud: { edit: vi.fn(async () => { order.push("edit"); return true; }) },
        },
        bus: { trigger: vi.fn() },
        recorder: {
            status: vi.fn(async () => { order.push("status"); return { state: "idle", entryId: null, seq: 0, distanceM: 0 }; }),
            stop: vi.fn(async () => { order.push("stop"); }),
            readJournal: vi.fn(async () => { order.push("readJournal"); return { points: [] }; }),
            ackJournal: vi.fn(async () => { order.push("ackJournal"); }),
        },
        store: { deletePoints: vi.fn(async () => { order.push("deletePoints"); }) },
    };
});

describe("writeTrackParams", () => {
    it("writeTrackParams edits the stored note and tells an open note through SET_TRACK_PARAMS", async () => {
        const params = await writeTrackParams(deps, "n1", "e1", { name: "Nouveau" });
        expect(params).toEqual({ ...PARAMS, name: "Nouveau" });
        expect(deps.notes.crud.edit).toHaveBeenCalledWith("n1", expect.objectContaining({ entries: [expect.objectContaining({ params: expect.objectContaining({ name: "Nouveau" }) })] }));
        expect(deps.bus.trigger).toHaveBeenCalledWith(Events.SET_TRACK_PARAMS, { noteId: "n1", entryId: "e1", params });
    });

    it("writeTrackParams of a removed entry writes nothing and answers null", async () => {
        notes[0].entries = [];
        expect(await writeTrackParams(deps, "n1", "e1", { name: "Nouveau" })).toBeNull();
        expect(await writeTrackParams(deps, "n2", "e1", { name: "Nouveau" })).toBeNull();
        expect(deps.notes.crud.edit).not.toHaveBeenCalled();
        expect(deps.bus.trigger).not.toHaveBeenCalled();
    });

    it("an entry of another type is not a track: nothing is written", async () => {
        notes[0].entries = [{ id: "e1", type: "text", params: { text: "x" } } as any];
        expect(await writeTrackParams(deps, "n1", "e1", { name: "Nouveau" })).toBeNull();
        expect(deps.notes.crud.edit).not.toHaveBeenCalled();
    });

    it("an undefined value drops the key: clearing odooHold leaves no odooHold", async () => {
        notes[0].entries[0].params = { ...PARAMS, odooHold: "keep" };
        const params = await writeTrackParams(deps, "n1", "e1", { odooHold: undefined });
        expect(params).toEqual(PARAMS);
        expect("odooHold" in params!).toBe(false);
    });

    it("a refused edit tells nobody and answers null", async () => {
        deps.notes.crud.edit.mockResolvedValue(false);
        expect(await writeTrackParams(deps, "n1", "e1", { name: "Nouveau" })).toBeNull();
        expect(deps.bus.trigger).not.toHaveBeenCalled();
    });

    it("the other entries of the note are written unchanged", async () => {
        const text = { id: "t1", type: "text", params: { text: "x" } } as any;
        notes[0].entries.unshift(text);
        await writeTrackParams(deps, "n1", "e1", { odooHold: "keep" });
        const written = deps.notes.crud.edit.mock.calls[0][1] as Note;
        expect(written.entries[0]).toBe(text);
        expect((written.entries[1].params as NoteEntryTrackParams).odooHold).toBe("keep");
    });
});

describe("deleteTrackEntry", () => {
    it("deleteTrackEntry removes the entry, then discards its points", async () => {
        expect(await deleteTrackEntry(deps, "n1", "e1")).toBe(true);
        expect(order).toEqual(["edit", "status", "readJournal", "deletePoints"]);
        expect(deps.notes.crud.edit).toHaveBeenCalledWith("n1", expect.objectContaining({ entries: [] }));
        expect(deps.store.deletePoints).toHaveBeenCalledWith("e1");
    });

    it("an entry no note holds deletes nothing", async () => {
        expect(await deleteTrackEntry(deps, "n1", "e9")).toBe(false);
        expect(order).toEqual([]);
    });

    it("a refused edit keeps the points", async () => {
        deps.notes.crud.edit.mockImplementation(async () => { order.push("edit"); return false; });
        expect(await deleteTrackEntry(deps, "n1", "e1")).toBe(false);
        expect(order).toEqual(["edit"]);
    });
});

describe("moveTrackEntry", () => {
    let log: string[];
    let move: any;

    beforeEach(() => {
        log = [];
        notes.push({
            id: "n2", title: "Chantier", done: false, archived: false, pinned: false, tags: [],
            entries: [{ id: "t1", type: "text", params: { text: "x" } } as any],
        });
        const ids = (n: Note) => n.entries.map((e) => e.id).join(",");
        move = {
            notes: {
                getNotes: vi.fn(async () => notes),
                crud: {
                    edit: vi.fn(async (id: string, n: Note) => {
                        log.push(`edit ${id} [${ids(n)}]`);
                        notes = notes.map((x) => (x.id === id ? n : x));
                        return true;
                    }),
                    add: vi.fn(async (n: Note) => { log.push(`add ${n.id} [${ids(n)}]`); notes = [...notes, n]; return true; }),
                    delete: vi.fn(async (id: string) => { log.push(`delete ${id}`); notes = notes.filter((x) => x.id !== id); return true; }),
                },
            },
            bus: { trigger: vi.fn() },
            tracks: { releaseQueuedUploads: vi.fn(async () => 0) },
        };
    });

    it("adds the entry at the end of the other note, then drops it from its note", async () => {
        expect(await moveTrackEntry(move, "n1", "n2", "e1")).toBe("moved");
        expect(log).toEqual(["edit n2 [t1,e1]", "edit n1 []"]);
        expect(notes.find((n) => n.id === "n2")!.entries[1]).toEqual({ id: "e1", type: "track", params: PARAMS });
        expect(move.bus.trigger.mock.calls).toEqual([
            [Events.TRACK_ENTRY_MOVED, { fromNoteId: "n1", toNoteId: "n2", entryId: "e1" }],
            [Events.RELOAD_NOTES],
        ]);
        expect(move.tracks.releaseQueuedUploads).toHaveBeenCalledWith("e1");
    });

    it("a new note is created empty, then gains the entry", async () => {
        const to = { id: "n3", title: "Tour", date: "2026-01-02T00:00:00.000Z" };
        expect(await moveTrackEntry(move, "n1", to, "e1")).toBe("moved");
        expect(log).toEqual(["add n3 []", "edit n3 [e1]", "edit n1 []"]);
        expect(move.notes.crud.add).toHaveBeenCalledWith({
            id: "n3", title: "Tour", date: "2026-01-02T00:00:00.000Z",
            done: false, archived: false, pinned: false, tags: [], entries: [],
        });
    });

    it("refused on the old note: the target gets its entries back, nothing announced", async () => {
        move.notes.crud.edit.mockImplementation(async (id: string, n: Note) => {
            log.push(`edit ${id} [${n.entries.map((e) => e.id).join(",")}]`);
            if (id === "n1") return false;
            notes = notes.map((x) => (x.id === id ? n : x));
            return true;
        });
        expect(await moveTrackEntry(move, "n1", "n2", "e1")).toBe("refused");
        expect(log).toEqual(["edit n2 [t1,e1]", "edit n1 []", "edit n2 [t1]"]);
        expect(move.bus.trigger).not.toHaveBeenCalled();
        expect(move.tracks.releaseQueuedUploads).not.toHaveBeenCalled();
    });

    it("old note stored, then an error: the target keeps the track", async () => {
        move.notes.crud.edit.mockImplementation(async (id: string, n: Note) => {
            log.push(`edit ${id} [${n.entries.map((e) => e.id).join(",")}]`);
            notes = notes.map((x) => (x.id === id ? n : x));
            if (id === "n1") throw new Error("stored, then its follow-up failed");
            return true;
        });
        expect(await moveTrackEntry(move, "n1", "n2", "e1")).toBe("moved");
        // Undoing the target would leave the track in no note at all
        expect(log).toEqual(["edit n2 [t1,e1]", "edit n1 []"]);
        expect(notes.find((n) => n.id === "n2")!.entries.map((e) => e.id)).toEqual(["t1", "e1"]);
        expect(move.bus.trigger.mock.calls).toEqual([
            [Events.TRACK_ENTRY_MOVED, { fromNoteId: "n1", toNoteId: "n2", entryId: "e1" }],
            [Events.RELOAD_NOTES],
        ]);
        expect(move.tracks.releaseQueuedUploads).toHaveBeenCalledWith("e1");
    });

    it("old note not stored, with an error: the target gets its entries back", async () => {
        move.notes.crud.edit.mockImplementation(async (id: string, n: Note) => {
            log.push(`edit ${id} [${n.entries.map((e) => e.id).join(",")}]`);
            if (id === "n1") throw new Error("not stored");
            notes = notes.map((x) => (x.id === id ? n : x));
            return true;
        });
        expect(await moveTrackEntry(move, "n1", "n2", "e1")).toBe("refused");
        expect(log).toEqual(["edit n2 [t1,e1]", "edit n1 []", "edit n2 [t1]"]);
        expect(move.bus.trigger).not.toHaveBeenCalled();
    });

    it("refused with a new note: emptied first, then deleted", async () => {
        move.notes.crud.edit.mockImplementation(async (id: string, n: Note) => {
            log.push(`edit ${id} [${n.entries.map((e) => e.id).join(",")}]`);
            if (id === "n1") return false;
            notes = notes.map((x) => (x.id === id ? n : x));
            return true;
        });
        const to = { id: "n3", title: "Tour", date: "2026-01-02T00:00:00.000Z" };
        expect(await moveTrackEntry(move, "n1", to, "e1")).toBe("refused");
        // Emptied before the delete: its before-delete hooks never see the track
        expect(log).toEqual(["add n3 []", "edit n3 [e1]", "edit n1 []", "edit n3 []", "delete n3"]);
    });

    it("refused with a new note that cannot be emptied: kept, holding the track", async () => {
        move.notes.crud.edit.mockImplementation(async (id: string, n: Note) => {
            log.push(`edit ${id} [${n.entries.map((e) => e.id).join(",")}]`);
            if (id === "n1") return false;
            if (id === "n3" && n.entries.length === 0) return false;
            notes = notes.map((x) => (x.id === id ? n : x));
            return true;
        });
        const to = { id: "n3", title: "Tour", date: "2026-01-02T00:00:00.000Z" };
        expect(await moveTrackEntry(move, "n1", to, "e1")).toBe("refused");
        // Deleting it would run the before-delete hooks on the track
        expect(log).toEqual(["add n3 []", "edit n3 [e1]", "edit n1 []", "edit n3 []"]);
        expect(move.notes.crud.delete).not.toHaveBeenCalled();
        expect(notes.find((n) => n.id === "n3")!.entries.map((e) => e.id)).toEqual(["e1"]);
    });

    it("a new note stored by an edit that then fails: emptied before it is deleted", async () => {
        move.notes.crud.edit.mockImplementation(async (id: string, n: Note) => {
            log.push(`edit ${id} [${n.entries.map((e) => e.id).join(",")}]`);
            notes = notes.map((x) => (x.id === id ? n : x));
            if (n.entries.length) throw new Error("stored, then its follow-up failed");
            return true;
        });
        const to = { id: "n3", title: "Tour", date: "2026-01-02T00:00:00.000Z" };
        expect(await moveTrackEntry(move, "n1", to, "e1")).toBe("refused");
        expect(log).toEqual(["add n3 []", "edit n3 [e1]", "edit n3 []", "delete n3"]);
    });

    it("a new note stored by a failed edit, then not emptied: kept", async () => {
        move.notes.crud.edit.mockImplementation(async (id: string, n: Note) => {
            log.push(`edit ${id} [${n.entries.map((e) => e.id).join(",")}]`);
            if (!n.entries.length) return false;
            notes = notes.map((x) => (x.id === id ? n : x));
            throw new Error("stored, then its follow-up failed");
        });
        const to = { id: "n3", title: "Tour", date: "2026-01-02T00:00:00.000Z" };
        expect(await moveTrackEntry(move, "n1", to, "e1")).toBe("refused");
        expect(log).toEqual(["add n3 []", "edit n3 [e1]", "edit n3 []"]);
        expect(move.notes.crud.delete).not.toHaveBeenCalled();
    });

    it("a new note refused outright is deleted without a write", async () => {
        move.notes.crud.edit.mockImplementation(async (id: string, n: Note) => {
            log.push(`edit ${id} [${n.entries.map((e) => e.id).join(",")}]`);
            return false;
        });
        const to = { id: "n3", title: "Tour", date: "2026-01-02T00:00:00.000Z" };
        expect(await moveTrackEntry(move, "n1", to, "e1")).toBe("refused");
        expect(log).toEqual(["add n3 []", "edit n3 [e1]", "delete n3"]);
    });

    it("a recording track, a missing note or the same note: nothing is written", async () => {
        expect(await moveTrackEntry(move, "n1", "n9", "e1")).toBe("gone");
        expect(await moveTrackEntry(move, "n1", "n1", "e1")).toBe("same_note");
        expect(await moveTrackEntry(move, "n1", "n2", "e9")).toBe("gone");
        notes[0].entries[0].params = { ...PARAMS, state: "recording" };
        expect(await moveTrackEntry(move, "n1", "n2", "e1")).toBe("recording");
        expect(log).toEqual([]);
    });
});
