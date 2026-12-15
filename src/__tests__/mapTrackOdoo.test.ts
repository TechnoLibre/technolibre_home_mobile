import { describe, it, expect, afterEach, vi } from "vitest";
import {
    geoTrackValues, odooDatetime, sendableTracks, trackSignature, trackTargets,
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

    it("targets the note's servers, else the first one", () => {
        expect(trackTargets(["b", "x"], ["a", "b"])).toEqual(["b"]);
        expect(trackTargets([], ["a", "b"])).toEqual(["a"]);
        expect(trackTargets(["x"], [])).toEqual([]);
    });
});
