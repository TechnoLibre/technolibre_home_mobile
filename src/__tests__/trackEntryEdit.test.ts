import { beforeEach, describe, expect, it, vi } from "vitest";

import { Events } from "../constants/events";
import type { Note, NoteEntryTrackParams } from "../models/note";
import { deleteTrackEntry, writeTrackParams } from "../services/map/trackEntryEdit";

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
