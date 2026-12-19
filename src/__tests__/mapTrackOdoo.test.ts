import { describe, it, expect, afterEach, vi } from "vitest";
import {
    geoTrackValues, odooDatetime, sendableTracks, trackHold, trackHolds, trackSignature, trackTargets,
} from "../services/map/trackOdoo";
import { trackGeoJson } from "../services/map/trackSimplify";
import { Note, NoteEntry, NoteEntryTrackParams } from "../models/note";

const params = (overrides: Partial<NoteEntryTrackParams> = {}): NoteEntryTrackParams => ({
    name: "Matin",
    state: "done",
    startedAt: Date.UTC(2026, 0, 2, 3, 4, 5),
    endedAt: Date.UTC(2026, 0, 2, 4, 0, 0),
    distanceM: 1234.5,
    elapsedS: 3355,
    movingS: 3000,
    pointCount: 5,
    bbox: [0, 45, 0.01, 45.01],
    ...overrides,
});

const track = (id: string, overrides: Partial<NoteEntryTrackParams> = {}): NoteEntry => ({
    id,
    type: "track",
    params: params(overrides),
});

const note = (entries: NoteEntry[]): Note => ({
    id: "n1",
    title: "Note",
    done: false,
    archived: false,
    pinned: false,
    tags: [],
    entries,
});

const p = (overrides: Partial<NoteEntryTrackParams> = {}) => params(overrides);
const done = (id: string, overrides: Partial<NoteEntryTrackParams> = {}) => track(id, overrides);

const geometry = trackGeoJson([
    { seq: 1, t: 1, lat: 45, lon: 0, alt: null, acc: 5, speed: null, segment: 0 },
    { seq: 2, t: 2, lat: 45.001, lon: 0.001, alt: null, acc: 5, speed: null, segment: 0 },
], 5);

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("trackOdoo", () => {
    it("sends only finished tracks of two points or more", () => {
        const n = note([
            track("done5"),
            track("rec", { state: "recording" }),
            track("done1", { pointCount: 1 }),
            { id: "txt", type: "text", params: { text: "bonjour" } } as NoteEntry,
        ]);
        expect(sendableTracks(n).map((e) => e.id)).toEqual(["done5"]);
    });

    it("signs name, point count, end and distance, not the box", () => {
        const base = trackSignature(params());
        expect(trackSignature(params({ name: "Soir" }))).not.toBe(base);
        expect(trackSignature(params({ pointCount: 6 }))).not.toBe(base);
        expect(trackSignature(params({ bbox: [1, 46, 1.01, 46.01] }))).toBe(base);
    });

    it("formats an Odoo datetime in UTC", () => {
        expect(odooDatetime(Date.UTC(2026, 0, 2, 3, 4, 5))).toBe("2026-01-02 03:04:05");
    });

    it("builds exactly the ten geo.track values", () => {
        const values = geoTrackValues("e1", params({ endedAt: null }), geometry, 5);
        expect(Object.keys(values).sort()).toEqual([
            "name", "client_uuid", "geometry_lonlat", "distance_m", "elapsed_s",
            "moving_s", "started_at", "ended_at", "point_count", "simplify_m",
        ].sort());
        expect(values.client_uuid).toBe("e1");
        expect(values.simplify_m).toBe(5);
        expect(JSON.parse(values.geometry_lonlat as string).type).toBe("MultiLineString");
        expect(values.ended_at).toBe(false);
    });

    it("never sends a blank name", () => {
        const store = new Map([["app_lang", "fr"]]);
        vi.stubGlobal("localStorage", {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => void store.set(k, v),
            removeItem: (k: string) => void store.delete(k),
        });
        const values = geoTrackValues(
            "e1", params({ name: "  ", startedAt: Date.UTC(2026, 0, 2, 3, 4, 5) }), geometry, 5,
        );
        expect(values.name).toBe("Trajet 2026-01-02 03:04:05");
    });

    it("targets the note's live servers only: a note linked to none goes nowhere", () => {
        expect(trackTargets(["b", "x"], ["a", "b"], null)).toEqual(["b"]);
        expect(trackTargets([], ["a", "b"], null)).toEqual([]);
        expect(trackTargets([], ["a"], null)).toEqual([]);
        expect(trackTargets(["x"], [], null)).toEqual([]);
    });

    it("adds the server of « Synchroniser toutes les notes » once, while it is live", () => {
        expect(trackTargets([], ["a"], "a")).toEqual(["a"]);
        expect(trackTargets([], ["a", "b"], "b")).toEqual(["b"]);
        expect(trackTargets(["a"], ["a", "b"], "b")).toEqual(["a", "b"]);
        expect(trackTargets(["b", "b"], ["a", "b"], "b")).toEqual(["b"]);
        expect(trackTargets([], ["a"], "gone")).toEqual([]);
    });

    it("trackHold: remove wins, then keep, else null", () => {
        expect(trackHold(p({}))).toBeNull();
        expect(trackHold(p({ odooHold: "keep" }))).toBe("keep");
        expect(trackHold(p({ odooHold: "keep" }), "remove")).toBe("remove");
        expect(trackHold(p({}), "keep")).toBe("keep");
    });

    it("sendableTracks leaves a held track out", () => {
        expect(sendableTracks(note([done("a"), done("b", { odooHold: "keep" })])).map((e) => e.id)).toEqual(["a"]);
        expect(sendableTracks(note([done("a")]), "remove")).toEqual([]);
    });

    it("trackHolds maps each held track entry to its hold, the note's stop included", () => {
        const n1 = note([done("a"), done("b", { odooHold: "remove" })]);
        const n2 = { ...note([done("c"), done("d", { odooHold: "remove" })]), id: "n2" };
        const n3 = { ...note([done("e")]), id: "n3" };
        const holds = trackHolds([n1, n2, n3], new Map([["n2", "keep" as const]]));
        expect([...holds.entries()].sort()).toEqual([["b", "remove"], ["c", "keep"], ["d", "remove"]]);
    });
});
