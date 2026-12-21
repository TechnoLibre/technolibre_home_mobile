import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// @capacitor/geolocation has no vitest alias; the entry view imports map_component, which uses it.
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: { requestPermissions: vi.fn(), watchPosition: vi.fn(), clearWatch: vi.fn() },
}));

import { formatPace, previewLineId, trackStatsLine } from "../components/note_entry/track/note_entry_track_component";
import { Events } from "../constants/events";
import {
    announceFinished,
    discardNoteTracks,
    discardTrack,
    ownTrack,
    reconcile,
    reconcileAtBoot,
    reconcileTracks,
} from "../services/map/trackReconcile";
import { TrackPoint } from "../services/map/trackStats";
import { Note, NoteEntry, NoteEntryTrackParams } from "../models/note";

const ENTRY_A = "aaaaaaaa-1111-4222-8333-444444444444";
const ENTRY_B = "bbbbbbbb-1111-4222-8333-444444444444";
const ENTRY_C = "cccccccc-1111-4222-8333-444444444444";
const STARTED_AT = 1_900_000;

const point = (seq: number, overrides: Partial<TrackPoint> = {}): TrackPoint => ({
    seq,
    t: 2_000_000 + seq * 2000,
    lat: 12 + seq * 0.0002,
    lon: 34 + seq * 0.0002,
    alt: null,
    acc: 4,
    speed: null,
    segment: 0,
    ...overrides,
});

const range = (from: number, to: number): TrackPoint[] =>
    Array.from({ length: to - from + 1 }, (_, i) => point(from + i));

const seqs = (points: TrackPoint[]): number[] => points.map((p) => p.seq);

const params = (overrides: Partial<NoteEntryTrackParams> = {}): NoteEntryTrackParams => ({
    name: "Trajet test",
    state: "recording",
    startedAt: STARTED_AT,
    endedAt: null,
    distanceM: 0,
    elapsedS: 0,
    movingS: 0,
    pointCount: 0,
    bbox: null,
    ...overrides,
});

const IDLE = { state: "idle" as const, entryId: null };

describe("reconcile", () => {
    it("appends the journal points not stored yet and acknowledges up to the highest", () => {
        const r = reconcile({
            entry: { id: ENTRY_A, ...params() },
            journal: [point(5), point(6)],
            stored: range(0, 5),
            recorder: IDLE,
        });
        expect(seqs(r.toAppend)).toEqual([6]);
        expect(r.ackUpTo).toBe(6);
        expect(r.params.pointCount).toBe(7);
        expect(r.params.distanceM).toBeGreaterThan(0);
        expect(r.params.bbox).not.toBeNull();
    });

    it("closes an entry at its last point when the recorder is idle", () => {
        const r = reconcile({
            entry: { id: ENTRY_A, ...params({ state: "recording" }) },
            journal: [point(5), point(6)],
            stored: range(0, 5),
            recorder: IDLE,
        });
        expect(r.params.state).toBe("done");
        expect(r.params.endedAt).toBe(point(6).t);
    });

    it("closes an entry when the recorder records another entry", () => {
        const r = reconcile({
            entry: { id: ENTRY_A, ...params({ state: "paused" }) },
            journal: [],
            stored: range(0, 3),
            recorder: { state: "recording", entryId: ENTRY_B },
        });
        expect(r.params.state).toBe("done");
        expect(r.params.endedAt).toBe(point(3).t);
        expect(r.ackUpTo).toBeNull();
        expect(r.toAppend).toEqual([]);
    });

    it("leaves the state of the entry the recorder is recording", () => {
        const r = reconcile({
            entry: { id: ENTRY_A, ...params({ state: "recording" }) },
            journal: [point(5), point(6)],
            stored: range(0, 5),
            recorder: { state: "recording", entryId: ENTRY_A },
        });
        expect(r.params.state).toBe("recording");
        expect(r.params.endedAt).toBeNull();
        expect(seqs(r.toAppend)).toEqual([6]);
    });

    it("closes an entry without any point at its start time", () => {
        const r = reconcile({
            entry: { id: ENTRY_A, ...params() },
            journal: [],
            stored: [],
            recorder: IDLE,
        });
        expect(r.params.state).toBe("done");
        expect(r.params.endedAt).toBe(STARTED_AT);
        expect(r.params.pointCount).toBe(0);
        expect(r.ackUpTo).toBeNull();
    });

    it("takes a seq repeated in the journal once, in seq order", () => {
        const r = reconcile({
            entry: { id: ENTRY_A, ...params() },
            journal: [point(4), point(3), point(4)],
            stored: range(0, 2),
            recorder: IDLE,
        });
        expect(seqs(r.toAppend)).toEqual([3, 4]);
        expect(r.ackUpTo).toBe(4);
    });

    it("keeps a done entry done with its end time", () => {
        const r = reconcile({
            entry: { id: ENTRY_A, ...params({ state: "done", endedAt: 2_500_000 }) },
            journal: [],
            stored: range(0, 2),
            recorder: IDLE,
        });
        expect(r.params.state).toBe("done");
        expect(r.params.endedAt).toBe(2_500_000);
    });
});

function trackEntry(id: string, p: Partial<NoteEntryTrackParams> = {}): NoteEntry {
    return { id, type: "track", params: params(p) };
}

function note(id: string, entries: NoteEntry[]): Note {
    return { id, title: "", done: false, archived: false, pinned: false, tags: [], entries };
}

function fakes(opts: {
    notes: Note[];
    journals?: Record<string, TrackPoint[]>;
    stored?: Record<string, TrackPoint[]>;
    status?: { state: "idle" | "recording" | "paused"; entryId: string | null };
}) {
    const journals = { ...(opts.journals ?? {}) };
    const stored: Record<string, TrackPoint[]> = { ...(opts.stored ?? {}) };
    const edits: Note[] = [];
    const recorder = {
        status: vi.fn(async () => ({ ...(opts.status ?? IDLE), seq: 0, distanceM: 0 })),
        stop: vi.fn(async () => undefined),
        readJournal: vi.fn(async ({ entryId }: { entryId: string }) => ({ points: journals[entryId] ?? [] })),
        ackJournal: vi.fn(async ({ entryId, upToSeq }: { entryId: string; upToSeq: number }) => {
            journals[entryId] = (journals[entryId] ?? []).filter((p) => p.seq > upToSeq);
        }),
    };
    const store = {
        listPoints: vi.fn(async (entryId: string) => [...(stored[entryId] ?? [])]),
        appendPoints: vi.fn(async (entryId: string, pts: TrackPoint[]) => {
            stored[entryId] = [...(stored[entryId] ?? []), ...pts];
            return pts.length;
        }),
        deletePoints: vi.fn(async (entryId: string) => {
            delete stored[entryId];
        }),
        deletePointsNotIn: vi.fn(async (ids: string[]) => {
            for (const id of Object.keys(stored)) if (!ids.includes(id)) delete stored[id];
            return 0;
        }),
    };
    const notes = {
        getNotes: vi.fn(async () => opts.notes),
        crud: {
            edit: vi.fn(async (_id: string, n: Note) => {
                edits.push(n);
                return true;
            }),
        },
    };
    return { recorder, store, notes, journals, stored, edits };
}

describe("reconcileTracks", () => {
    it("stores the journal, acknowledges it and closes the entry of a killed recording", async () => {
        const f = fakes({
            notes: [note("note-1", [trackEntry(ENTRY_A)])],
            journals: { [ENTRY_A]: [point(5), point(6)] },
            stored: { [ENTRY_A]: range(0, 5) },
        });

        const changes = await reconcileTracks(f);

        expect(seqs(f.stored[ENTRY_A])).toEqual([0, 1, 2, 3, 4, 5, 6]);
        expect(f.recorder.ackJournal).toHaveBeenCalledWith({ entryId: ENTRY_A, upToSeq: 6 });
        expect(f.store.appendPoints.mock.invocationCallOrder[0]).toBeLessThan(
            f.recorder.ackJournal.mock.invocationCallOrder[0],
        );
        expect(changes).toHaveLength(1);
        expect(changes[0].entryId).toBe(ENTRY_A);
        expect(changes[0].params.state).toBe("done");
        expect(f.edits).toHaveLength(1);
        expect((f.edits[0].entries[0].params as NoteEntryTrackParams).pointCount).toBe(7);
    });

    it("skips done entries and the entry a live session owns", async () => {
        const f = fakes({
            notes: [note("note-1", [
                trackEntry(ENTRY_A, { state: "done", endedAt: 2_500_000 }),
                trackEntry(ENTRY_B),
            ])],
            journals: { [ENTRY_B]: [point(0)] },
            status: { state: "recording", entryId: ENTRY_B },
        });
        const release = ownTrack(ENTRY_B);

        try {
            expect(await reconcileTracks(f)).toEqual([]);
        } finally {
            release();
        }
        expect(f.recorder.readJournal).not.toHaveBeenCalled();
        expect(f.edits).toEqual([]);
    });

    it("drains the entry still recording when no session owns it, keeping its state", async () => {
        const f = fakes({
            notes: [note("note-1", [trackEntry(ENTRY_B, { pointCount: 3 })])],
            journals: { [ENTRY_B]: [point(2), point(3), point(4)] },
            stored: { [ENTRY_B]: range(0, 2) },
            status: { state: "recording", entryId: ENTRY_B },
        });
        const release = ownTrack(ENTRY_B);
        release();
        release();

        const changes = await reconcileTracks(f);

        expect(seqs(f.stored[ENTRY_B])).toEqual([0, 1, 2, 3, 4]);
        expect(f.recorder.ackJournal).toHaveBeenCalledWith({ entryId: ENTRY_B, upToSeq: 4 });
        expect(f.journals[ENTRY_B]).toEqual([]);
        expect(changes).toHaveLength(1);
        expect(changes[0].params.state).toBe("recording");
        expect(changes[0].params.endedAt).toBeNull();
        expect(changes[0].params.pointCount).toBe(5);
        expect(changes[0].params.distanceM).toBeGreaterThan(0);
    });

    it("runs one reconciliation at a time", async () => {
        const f = fakes({ notes: [note("note-1", [trackEntry(ENTRY_A)])] });
        let open!: () => void;
        const gate = new Promise<void>((resolve) => (open = resolve));
        f.notes.getNotes.mockImplementationOnce(async () => {
            await gate;
            return [];
        });

        const first = reconcileTracks(f);
        const second = reconcileTracks(f);
        await Promise.resolve();
        await Promise.resolve();
        expect(f.notes.getNotes).toHaveBeenCalledTimes(1);
        open();

        expect(await first).toEqual([]);
        expect((await second).map((c) => c.entryId)).toEqual([ENTRY_A]);
        expect(f.notes.getNotes).toHaveBeenCalledTimes(2);
    });

    it("keeps open a fresh entry whose recorder starts while the run reads the notes", async () => {
        // The entry is saved, owned, before the recorder starts; the run
        // sees it once the start has settled and the owner let go.
        const f = fakes({ notes: [note("note-1", [trackEntry(ENTRY_A)])] });
        let state: { state: "idle" | "recording"; entryId: string | null } = IDLE;
        f.recorder.status.mockImplementation(async () => ({ ...state, seq: 0, distanceM: 0 }));
        const release = ownTrack(ENTRY_A);
        f.notes.getNotes.mockImplementationOnce(async () => {
            state = { state: "recording", entryId: ENTRY_A };
            release();
            return [note("note-1", [trackEntry(ENTRY_A)])];
        });

        expect(await reconcileTracks(f)).toEqual([]);
        expect(f.edits).toEqual([]);
    });

    it("skips a fresh entry still owned while its recorder starts", async () => {
        const f = fakes({ notes: [note("note-1", [trackEntry(ENTRY_A)])] });
        const release = ownTrack(ENTRY_A);
        try {
            expect(await reconcileTracks(f)).toEqual([]);
        } finally {
            release();
        }
        expect(f.recorder.readJournal).not.toHaveBeenCalled();
        expect(f.edits).toEqual([]);
    });

    it("reports no change for a note whose edit fails", async () => {
        const f = fakes({
            notes: [note("note-1", [trackEntry(ENTRY_A)]), note("note-2", [trackEntry(ENTRY_C)])],
        });
        f.notes.crud.edit.mockRejectedValueOnce(new Error("disk full"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

        const changes = await reconcileTracks(f);

        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
        expect(changes.map((c) => c.entryId)).toEqual([ENTRY_C]);
        expect(f.edits.map((n) => n.id)).toEqual(["note-2"]);
    });

    it("reconciles only the entry asked for", async () => {
        const f = fakes({
            notes: [note("note-1", [trackEntry(ENTRY_A)]), note("note-2", [trackEntry(ENTRY_C)])],
        });

        const changes = await reconcileTracks(f, { entryId: ENTRY_C });

        expect(changes.map((c) => c.entryId)).toEqual([ENTRY_C]);
        expect(f.recorder.readJournal).toHaveBeenCalledTimes(1);
        expect(f.edits.map((n) => n.id)).toEqual(["note-2"]);
    });

    it("neither acknowledges nor edits the note when the write fails", async () => {
        const f = fakes({
            notes: [note("note-1", [trackEntry(ENTRY_A)])],
            journals: { [ENTRY_A]: [point(0)] },
        });
        f.store.appendPoints.mockRejectedValueOnce(new Error("database is locked"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

        expect(await reconcileTracks(f)).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
        expect(f.recorder.ackJournal).not.toHaveBeenCalled();
        expect(f.edits).toEqual([]);
        expect(seqs(f.journals[ENTRY_A])).toEqual([0]);
    });
});

describe("discardTrack", () => {
    it("stops the recorder on the entry, drops its journal, then its points", async () => {
        const f = fakes({
            notes: [],
            journals: { [ENTRY_A]: [point(3), point(4)] },
            stored: { [ENTRY_A]: range(0, 2) },
            status: { state: "paused", entryId: ENTRY_A },
        });

        await discardTrack(ENTRY_A, f);

        expect(f.recorder.stop).toHaveBeenCalledTimes(1);
        expect(f.recorder.ackJournal).toHaveBeenCalledWith({ entryId: ENTRY_A, upToSeq: 4 });
        expect(f.store.deletePoints).toHaveBeenCalledWith(ENTRY_A);
        expect(f.stored[ENTRY_A]).toBeUndefined();
    });

    it("leaves the recorder alone when it records another entry", async () => {
        const f = fakes({
            notes: [],
            journals: { [ENTRY_A]: [point(7)] },
            status: { state: "recording", entryId: ENTRY_B },
        });

        await discardTrack(ENTRY_A, f);

        expect(f.recorder.stop).not.toHaveBeenCalled();
        expect(f.recorder.ackJournal).toHaveBeenCalledWith({ entryId: ENTRY_A, upToSeq: 7 });
        expect(f.store.deletePoints).toHaveBeenCalledWith(ENTRY_A);
    });
});

describe("discardNoteTracks", () => {
    it("discards every track entry of the note and only those", async () => {
        const f = fakes({
            notes: [],
            journals: { [ENTRY_A]: [point(1)], [ENTRY_B]: [point(8)] },
            stored: { [ENTRY_A]: range(0, 1), [ENTRY_B]: range(0, 8), [ENTRY_C]: range(0, 2) },
            status: { state: "recording", entryId: ENTRY_B },
        });
        const n = note("note-1", [
            trackEntry(ENTRY_A, { state: "done", endedAt: 2_500_000 }),
            { id: "text-entry", type: "text", params: { text: "texte test", readonly: false } },
            trackEntry(ENTRY_B),
        ]);

        await discardNoteTracks(n, f);

        expect(f.recorder.stop).toHaveBeenCalledTimes(1);
        expect(f.journals[ENTRY_A]).toEqual([]);
        expect(f.journals[ENTRY_B]).toEqual([]);
        expect(Object.keys(f.stored)).toEqual([ENTRY_C]);
    });
});

describe("reconcileAtBoot", () => {
    it("stops and discards a recording whose entry no longer exists", async () => {
        const f = fakes({
            notes: [note("note-1", [trackEntry(ENTRY_A)])],
            journals: { [ENTRY_A]: [point(0)], [ENTRY_B]: [point(4), point(5)] },
            stored: { [ENTRY_B]: range(0, 3), [ENTRY_C]: range(0, 1) },
            status: { state: "recording", entryId: ENTRY_B },
        });

        const changes = await reconcileAtBoot(f);

        expect(f.recorder.stop).toHaveBeenCalledTimes(1);
        expect(f.recorder.ackJournal).toHaveBeenCalledWith({ entryId: ENTRY_B, upToSeq: 5 });
        expect(f.journals[ENTRY_B]).toEqual([]);
        expect(f.store.deletePointsNotIn).toHaveBeenCalledWith([ENTRY_A]);
        expect(Object.keys(f.stored)).toEqual([ENTRY_A]);
        expect(changes.map((c) => c.entryId)).toEqual([ENTRY_A]);
        expect(f.notes.getNotes).toHaveBeenCalledTimes(1);
    });

    it("leaves a recording whose entry exists running", async () => {
        const f = fakes({
            notes: [note("note-1", [trackEntry(ENTRY_A)])],
            journals: { [ENTRY_A]: [point(0), point(1)] },
            status: { state: "paused", entryId: ENTRY_A },
        });

        const changes = await reconcileAtBoot(f);

        expect(f.recorder.stop).not.toHaveBeenCalled();
        expect(changes[0].params.state).toBe("recording");
        expect(changes[0].params.pointCount).toBe(2);
    });
});

describe("announceFinished", () => {
    it("announces each entry closed as done, and no other", () => {
        const bus = { trigger: vi.fn() };

        announceFinished([
            { noteId: "note-1", entryId: ENTRY_A, params: params({ state: "done" }) },
            { noteId: "note-1", entryId: ENTRY_B, params: params({ state: "recording" }) },
            { noteId: "note-2", entryId: ENTRY_C, params: params({ state: "done" }) },
        ], bus);

        expect(bus.trigger.mock.calls).toEqual([
            [Events.TRACK_FINISHED, { entryId: ENTRY_A }],
            [Events.TRACK_FINISHED, { entryId: ENTRY_C }],
        ]);
    });

    it("the app announces the entries its startup pass closes, as on each resume", () => {
        const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
        const app = readFileSync(resolve(root, "src", "js", "app.ts"), "utf8");
        expect(app).toMatch(/announceFinished\(await reconcileAtBoot\(trackDeps\), eventBus\)/);
        expect(app).toMatch(/announceFinished\(changes, eventBus\)/);
    });
});

describe("track entry stats", () => {
    it("gives the pace in minutes per kilometre over moving time", () => {
        expect(formatPace(330, 1000)).toBe("5:30");
        expect(formatPace(1500, 2500)).toBe("10:00");
        expect(formatPace(60, 0)).toBe("–");
    });

    it("gives the preview line a new id when the track grows", () => {
        expect(previewLineId(ENTRY_A, 4)).not.toBe(previewLineId(ENTRY_A, 9));
        expect(previewLineId(ENTRY_A, 4)).toBe(previewLineId(ENTRY_A, 4));
    });

    it("lists distance, elapsed, moving time and pace", () => {
        const line = trackStatsLine(params({ distanceM: 2500, elapsedS: 1800, movingS: 1500 }));
        expect(line).toContain("2.50");
        expect(line).toContain("0:30:00");
        expect(line).toContain("0:25:00");
        expect(line).toContain("10:00");
    });
});
