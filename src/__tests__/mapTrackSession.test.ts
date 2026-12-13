import { describe, it, expect, vi } from "vitest";

// @capacitor/geolocation has no vitest alias; map_component imports it.
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: {
        requestPermissions: vi.fn(),
        watchPosition: vi.fn(),
        clearWatch: vi.fn(),
    },
}));

import { TrackSession, drainJournal } from "../services/map/trackSession";
import { TrackPoint } from "../services/map/trackStats";
import { startRecording, TrackPermissionError } from "../components/map/map_component";
import { isTrackOwned } from "../services/map/trackReconcile";
import { Note, NoteEntry } from "../models/note";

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

const seqs = (points: TrackPoint[]): number[] => points.map((p) => p.seq);

describe("TrackSession", () => {
    it("returns only the seqs it has not seen", () => {
        const s = new TrackSession("entry-a", []);
        expect(seqs(s.ingest([point(0), point(1), point(2)]))).toEqual([0, 1, 2]);
        const before = s.stats.distanceM;

        expect(seqs(s.ingest([point(1), point(2), point(3)]))).toEqual([3]);
        expect(s.points).toHaveLength(4);
        expect(s.stats.distanceM).toBeGreaterThan(before);
    });

    it("counts the initial points as seen and keeps points in seq order", () => {
        const s = new TrackSession("entry-a", [point(2), point(0)]);
        expect(s.entryId).toBe("entry-a");
        expect(s.ingest([point(0), point(1), point(1)]).map((p) => p.seq)).toEqual([1]);
        expect(seqs(s.points)).toEqual([0, 1, 2]);
    });

    it("lists unseen points without taking them", () => {
        const s = new TrackSession("entry-a", [point(0)]);
        expect(seqs(s.unseen([point(0), point(1), point(1), point(2)]))).toEqual([1, 2]);
        expect(seqs(s.points)).toEqual([0]);
        expect(seqs(s.ingest([point(1)]))).toEqual([1]);
    });
});

describe("drainJournal", () => {
    function fakes(journal: TrackPoint[][]) {
        const stored: TrackPoint[] = [];
        const recorder = {
            readJournal: vi.fn(async () => ({ points: journal.shift() ?? [] })),
            ackJournal: vi.fn(async () => undefined),
        };
        const store = {
            appendPoints: vi.fn(async (_id: string, pts: TrackPoint[]) => {
                stored.push(...pts);
                return pts.length;
            }),
        };
        return { stored, recorder, store };
    }

    it("stores a point delivered live then drained from the journal once", async () => {
        const { stored, recorder, store } = fakes([[point(1)], [point(1), point(2), point(3)]]);
        const s = new TrackSession("entry-b", [point(0)]);

        const live = await drainJournal(s, [point(1)], { recorder, store });
        const resumed = await drainJournal(s, [], { recorder, store });

        expect(seqs(live)).toEqual([1]);
        expect(seqs(resumed)).toEqual([2, 3]);
        expect(seqs(stored)).toEqual([1, 2, 3]);
        expect(recorder.ackJournal).toHaveBeenNthCalledWith(1, { entryId: "entry-b", upToSeq: 1 });
        expect(recorder.ackJournal).toHaveBeenNthCalledWith(2, { entryId: "entry-b", upToSeq: 3 });
    });

    it("stores a point on the next drain after a failed write, then acknowledges it", async () => {
        const { stored, recorder, store } = fakes([[point(1)], [point(1)]]);
        store.appendPoints.mockRejectedValueOnce(new Error("database is locked"));
        const s = new TrackSession("entry-b", [point(0)]);

        await expect(drainJournal(s, [], { recorder, store })).rejects.toThrow("database is locked");
        expect(recorder.ackJournal).not.toHaveBeenCalled();
        expect(seqs(s.points)).toEqual([0]);

        expect(seqs(await drainJournal(s, [], { recorder, store }))).toEqual([1]);
        expect(seqs(stored)).toEqual([1]);
        expect(seqs(s.points)).toEqual([0, 1]);
        expect(recorder.ackJournal).toHaveBeenCalledTimes(1);
        expect(recorder.ackJournal).toHaveBeenCalledWith({ entryId: "entry-b", upToSeq: 1 });
        expect(store.appendPoints.mock.invocationCallOrder[1]).toBeLessThan(
            recorder.ackJournal.mock.invocationCallOrder[0],
        );
    });

    it("neither writes nor acknowledges when there is nothing", async () => {
        const { recorder, store } = fakes([[]]);
        const s = new TrackSession("entry-b", []);
        expect(await drainJournal(s, [], { recorder, store })).toEqual([]);
        expect(store.appendPoints).not.toHaveBeenCalled();
        expect(recorder.ackJournal).not.toHaveBeenCalled();
    });
});

describe("startRecording", () => {
    function deps(location = "granted", display = "granted") {
        const notes: Note[] = [];
        const noteService = {
            getNewId: () => "11111111-2222-4333-8444-555555555555",
            getNewNote: (id?: string): Note => ({
                id: id || "",
                title: "",
                done: false,
                archived: false,
                pinned: false,
                tags: [],
                entries: [],
            }),
            entry: {
                getNewTrackEntry: (name: string): NoteEntry => ({
                    id: "66666666-7777-4888-8999-000000000000",
                    type: "track",
                    params: {
                        name,
                        state: "recording",
                        startedAt: 0,
                        endedAt: null,
                        distanceM: 0,
                        elapsedS: 0,
                        movingS: 0,
                        pointCount: 0,
                        bbox: null,
                    },
                }),
            },
            crud: {
                add: vi.fn(async (n: Note) => {
                    notes.push(n);
                    return true;
                }),
                delete: vi.fn(async () => true),
            },
        };
        return {
            notes,
            noteService,
            geolocation: { requestPermissions: vi.fn(async () => ({ location })) },
            notifications: { requestPermissions: vi.fn(async () => ({ display })) },
            recorder: { start: vi.fn(async () => undefined) },
            now: new Date(2026, 0, 2, 3, 4),
        };
    }

    it("creates a note holding one track entry, then starts the recorder on it", async () => {
        const d = deps();
        const entryId = await startRecording(d as any);

        expect(entryId).toBe("66666666-7777-4888-8999-000000000000");
        expect(d.notes).toHaveLength(1);
        const note = d.notes[0];
        expect(note.id).toBe("11111111-2222-4333-8444-555555555555");
        expect(note.title).toMatch(/^Trajet /);
        expect(note.entries).toHaveLength(1);
        expect(note.entries[0].type).toBe("track");
        expect((note.entries[0].params as any).name).toBe(note.title);
        expect(d.recorder.start).toHaveBeenCalledWith({ entryId });
    });

    it("owns the entry from before the note is saved until the recorder has started", async () => {
        const d = deps();
        const entryId = "66666666-7777-4888-8999-000000000000";
        const owned: boolean[] = [];
        d.noteService.crud.add.mockImplementationOnce(async (n: Note) => {
            owned.push(isTrackOwned(entryId));
            d.notes.push(n);
            return true;
        });
        d.recorder.start.mockImplementationOnce(async () => {
            owned.push(isTrackOwned(entryId));
        });

        await startRecording(d as any);

        expect(owned).toEqual([true, true]);
        expect(isTrackOwned(entryId)).toBe(false);
    });

    it("lets the entry go when the recorder does not start", async () => {
        const d = deps();
        d.recorder.start.mockRejectedValueOnce(new Error("already_recording"));
        await expect(startRecording(d as any)).rejects.toThrow("already_recording");
        expect(isTrackOwned("66666666-7777-4888-8999-000000000000")).toBe(false);
    });

    it("refuses without location permission and creates nothing", async () => {
        const d = deps("denied");
        await expect(startRecording(d as any)).rejects.toBeInstanceOf(TrackPermissionError);
        expect(d.notes).toHaveLength(0);
        expect(d.recorder.start).not.toHaveBeenCalled();
    });

    it("refuses without notification permission", async () => {
        const d = deps("granted", "denied");
        await expect(startRecording(d as any)).rejects.toBeInstanceOf(TrackPermissionError);
        expect(d.recorder.start).not.toHaveBeenCalled();
    });

    it("deletes the note again when the recorder does not start", async () => {
        const d = deps();
        d.recorder.start.mockRejectedValueOnce(new Error("already_recording"));
        await expect(startRecording(d as any)).rejects.toThrow("already_recording");
        expect(d.noteService.crud.delete).toHaveBeenCalledWith("11111111-2222-4333-8444-555555555555");
    });
});
