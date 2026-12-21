import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { EventBus } from "@odoo/owl";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { NoteService } from "../services/note/noteService";
import { NoteEntryTrackParams } from "../models/note";
import { addMapTables } from "../services/migrations/addMapTables";
import { TrackStore, summarize } from "../services/map/trackStore";
import { MapStore, MapZone } from "../services/map/mapStore";
import { TrackPoint, TrackStats } from "../services/map/trackStats";
import { BUILTIN_PROFILES } from "../services/map/mapProfiles";
import { DEFAULT_SOURCE_ID, MapSource, PRESET_SOURCES } from "../services/map/mapSources";

// ── Helpers ──────────────────────────────────────────────────────────────────

const point = (seq: number, overrides: Partial<TrackPoint> = {}): TrackPoint => ({
    seq,
    t: 1_000_000 + seq * 1000,
    lat: 10 + seq * 0.0001,
    lon: 20 + seq * 0.0001,
    alt: null,
    acc: 5,
    speed: null,
    segment: 0,
    ...overrides,
});

const customSource = (overrides: Partial<MapSource> = {}): MapSource => ({
    id: "custom-1",
    name: "Tuiles maison",
    kind: "raster",
    url: "https://tiles.example.org/{z}/{x}/{y}.png",
    attribution: "© Example",
    maxZoom: 16,
    download: { maxTiles: 20000, maxBytes: 500_000_000, maxParallel: 8 },
    preset: false,
    ...overrides,
});

const zone = (overrides: Partial<MapZone> = {}): MapZone => ({
    id: "zone-1",
    sourceId: "openfreemap",
    name: "Zone A",
    bbox: [20, 10, 20.1, 10.1],
    minZ: 0,
    maxZ: 12,
    parts: [
        { bbox: [20, 10, 20.1, 10.1], minZ: 0, maxZ: 12, tiles: 40, bytes: 1_200_000,
          layer: "openmaptiles", state: "pending", done: 0, failed: 0 },
    ],
    createdAt: "2026-01-02T03:04:05.000Z",
    ...overrides,
});

async function freshDb(): Promise<DatabaseService> {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    await addMapTables(db);
    return db;
}

// ── Migration ────────────────────────────────────────────────────────────────

describe("addMapTables", () => {
    it("creates track_points, map_sources and map_zones", async () => {
        SecureStoragePlugin._store.clear();
        const db = new DatabaseService();
        await db.initialize();
        await addMapTables(db);
        const names = async (table: string) =>
            (await db.getTableColumns(table)).map((c) => c.name);
        expect(await names("track_points")).toEqual(
            ["entry_id", "seq", "t", "lat", "lon", "alt", "acc", "speed", "segment"],
        );
        expect(await names("map_sources")).toEqual(["id", "json"]);
        expect(await names("map_zones")).toEqual(["id", "source_id", "json", "created_at"]);
    });
});

// ── TrackStore ───────────────────────────────────────────────────────────────

describe("TrackStore", () => {
    let store: TrackStore;

    beforeEach(async () => {
        store = new TrackStore(await freshDb());
    });

    it("stores each seq once and returns the number of new points", async () => {
        expect(await store.appendPoints("a", [point(0), point(1), point(2)])).toBe(3);
        expect(await store.appendPoints("a", [point(1), point(2), point(3), point(4)])).toBe(2);
        expect((await store.listPoints("a")).map((p) => p.seq)).toEqual([0, 1, 2, 3, 4]);
    });

    it("keeps the same seq apart for two entries", async () => {
        await store.appendPoints("a", [point(0)]);
        expect(await store.appendPoints("b", [point(0)])).toBe(1);
        expect(await store.listPoints("b")).toHaveLength(1);
    });

    it("returns 0 for an empty batch", async () => {
        expect(await store.appendPoints("a", [])).toBe(0);
    });

    it("lists points sorted by seq with their fields intact", async () => {
        await store.appendPoints("a", [
            point(2),
            point(0, { alt: 123.5, speed: 1.25, segment: 0 }),
            point(1, { segment: 1 }),
        ]);
        const pts = await store.listPoints("a");
        expect(pts.map((p) => p.seq)).toEqual([0, 1, 2]);
        expect(pts[0]).toEqual(point(0, { alt: 123.5, speed: 1.25, segment: 0 }));
        expect(pts[1].segment).toBe(1);
        expect(pts[2].alt).toBeNull();
    });

    it("stores a batch larger than one insert chunk", async () => {
        const many = Array.from({ length: 250 }, (_, i) => point(i));
        expect(await store.appendPoints("a", many)).toBe(250);
        expect(await store.lastSeq("a")).toBe(249);
    });

    it("lastSeq is -1 without points, else the highest seq", async () => {
        expect(await store.lastSeq("a")).toBe(-1);
        await store.appendPoints("a", [point(4), point(7), point(5)]);
        expect(await store.lastSeq("a")).toBe(7);
    });

    it("deletePoints removes the points of one entry", async () => {
        await store.appendPoints("a", [point(0), point(1)]);
        await store.appendPoints("b", [point(0)]);
        await store.deletePoints("a");
        expect(await store.listPoints("a")).toEqual([]);
        expect(await store.listPoints("b")).toHaveLength(1);
    });

    it("deletePointsNotIn removes only the points of other entries", async () => {
        await store.appendPoints("a", [point(0), point(1)]);
        await store.appendPoints("b", [point(0), point(1), point(2)]);
        expect(await store.deletePointsNotIn(["a"])).toBe(3);
        expect(await store.listPoints("a")).toHaveLength(2);
        expect(await store.listPoints("b")).toEqual([]);
    });

    it("deletePointsNotIn with no kept entry removes every point", async () => {
        await store.appendPoints("a", [point(0)]);
        await store.appendPoints("b", [point(0)]);
        expect(await store.deletePointsNotIn([])).toBe(2);
        expect(await store.listPoints("a")).toEqual([]);
    });
});

// ── summarize ────────────────────────────────────────────────────────────────

describe("summarize", () => {
    it("copies the statistics and the point count, keeps the rest", () => {
        const params: NoteEntryTrackParams = {
            name: "Trajet",
            state: "recording",
            startedAt: 1_000,
            endedAt: null,
            distanceM: 0,
            elapsedS: 0,
            movingS: 0,
            pointCount: 0,
            bbox: null,
        };
        const stats: TrackStats = {
            distanceM: 1234.5,
            elapsedS: 600,
            movingS: 540,
            avgSpeedMps: 2.29,
            paceSPerKm: 437,
            bbox: [20, 10, 20.01, 10.01],
            startedAt: 2_000,
            endedAt: 602_000,
        };
        const out = summarize(params, stats, 42);
        expect(out).toEqual({
            ...params,
            distanceM: 1234.5,
            elapsedS: 600,
            movingS: 540,
            pointCount: 42,
            bbox: [20, 10, 20.01, 10.01],
        });
        expect(out).not.toBe(params);
        expect(params.pointCount).toBe(0);
    });
});

// ── getNewTrackEntry ─────────────────────────────────────────────────────────

describe("noteService.entry.getNewTrackEntry", () => {
    afterEach(() => vi.useRealTimers());

    it("creates a recording track entry with zeroed statistics", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-01-02T03:04:05.000Z"));
        const svc = new NoteService(new EventBus(), await freshDb());
        const entry = svc.entry.getNewTrackEntry("Trajet du matin");
        expect(entry.type).toBe("track");
        expect(entry.id).toBeTruthy();
        expect(entry.params).toEqual({
            name: "Trajet du matin",
            state: "recording",
            startedAt: Date.parse("2026-01-02T03:04:05.000Z"),
            endedAt: null,
            distanceM: 0,
            elapsedS: 0,
            movingS: 0,
            pointCount: 0,
            bbox: null,
        });
    });
});

// ── MapStore ─────────────────────────────────────────────────────────────────

describe("MapStore", () => {
    let store: MapStore;

    beforeEach(async () => {
        store = new MapStore(await freshDb());
    });

    it("merges a stored override", async () => {
        await store.saveProfileOverride("car", { pitch: 45 });
        await store.saveProfileOverride("car", { icon: "truck" });
        const car = (await store.listProfiles()).find((p) => p.id === "car")!;
        expect(car).toMatchObject({ pitch: 45, icon: "truck", align: "heading" });
    });

    it("keeps defaults when the override is corrupt", async () => {
        const db = await freshDb();
        await db.setUserGraphicPref("map.profile_override.car", "{");
        const car = (await new MapStore(db).listProfiles()).find((p) => p.id === "car")!;
        expect(car.pitch).toBe(60);
    });

    it("resets a profile", async () => {
        await store.saveProfileOverride("bike", { pitch: 10 });
        await store.resetProfile("bike");
        const bike = (await store.listProfiles()).find((p) => p.id === "bike")!;
        expect(bike.pitch).toBe(30);
    });

    it("does not share the built-in measures with a listed profile", async () => {
        const before = [...BUILTIN_PROFILES[2].measures];
        const car = (await store.listProfiles()).find((p) => p.id === "car")!;
        car.measures.push("moving");
        car.measures.sort();
        expect(BUILTIN_PROFILES[2].measures).toEqual(before);
        const again = (await store.listProfiles()).find((p) => p.id === "car")!;
        expect(again.measures).toEqual(before);
    });

    it("refuses an unknown profile id", async () => {
        await expect(store.saveProfileOverride("boat" as any, {})).rejects.toThrow();
    });

    it("defaults the track simplification to 5 m", async () => {
        expect(await store.getTrackSimplifyM()).toBe(5);
    });

    it("keeps a chosen simplification", async () => {
        await store.setTrackSimplifyM(15);
        expect(await store.getTrackSimplifyM()).toBe(15);
    });

    it("falls back to 5 m for a stored value outside the choices", async () => {
        const db = await freshDb();
        await db.setUserGraphicPref("map.track_simplify_m", "7");
        expect(await new MapStore(db).getTrackSimplifyM()).toBe(5);
    });

    it("refuses to store a value outside the choices", async () => {
        await expect(store.setTrackSimplifyM(7)).rejects.toThrow();
    });

    it("sends tracks to Odoo by default and keeps the switch off", async () => {
        const db = await freshDb();
        const s = new MapStore(db);
        expect(await s.getTrackUploadEnabled()).toBe(true);
        await s.setTrackUploadEnabled(false);
        expect(await s.getTrackUploadEnabled()).toBe(false);
        await db.setUserGraphicPref("map.track_upload", "");
        expect(await s.getTrackUploadEnabled()).toBe(true);
    });

    it("falls back to walk for an unknown active profile", async () => {
        expect(await store.getActiveProfileId()).toBe("walk");
        await store.setActiveProfileId("car");
        expect(await store.getActiveProfileId()).toBe("car");
        await store.setActiveProfileId("nope");
        expect(await store.getActiveProfileId()).toBe("walk");
    });

    it("reads magnetic north, true otherwise", async () => {
        expect(await store.getNorth()).toBe("true");
        await store.setNorth("magnetic");
        expect(await store.getNorth()).toBe("magnetic");
        await store.setNorth("true");
        expect(await store.getNorth()).toBe("true");
    });

    it("reads the gestures guide unseen until it is marked seen", async () => {
        expect(await store.getGesturesGuideSeen()).toBe(false);
        await store.setGesturesGuideSeen();
        expect(await store.getGesturesGuideSeen()).toBe(true);
    });

    it('reads the banner folded only from "true"', async () => {
        const db = await freshDb();
        const s = new MapStore(db);
        expect(await s.getMeasuresCollapsed()).toBe(false);
        await db.setUserGraphicPref("map.measures_collapsed", "true");
        expect(await s.getMeasuresCollapsed()).toBe(true);
        await db.setUserGraphicPref("map.measures_collapsed", "yes");
        expect(await s.getMeasuresCollapsed()).toBe(false);
        await s.setMeasuresCollapsed(true);
        expect(await s.getMeasuresCollapsed()).toBe(true);
        await s.setMeasuresCollapsed(false);
        expect(await s.getMeasuresCollapsed()).toBe(false);
    });

    it("lists the presets when no custom source exists", async () => {
        expect(await store.listSources()).toEqual(PRESET_SOURCES);
    });

    it("lists the presets first, then a saved custom source", async () => {
        await store.saveSource(customSource());
        const ids = (await store.listSources()).map((s) => s.id);
        expect(ids).toEqual([...PRESET_SOURCES.map((s) => s.id), "custom-1"]);
        expect((await store.listSources())[PRESET_SOURCES.length]).toEqual(customSource());
    });

    it("replaces a custom source saved again under the same id", async () => {
        await store.saveSource(customSource());
        await store.saveSource(customSource({ name: "Renommée" }));
        const custom = (await store.listSources()).filter((s) => !s.preset);
        expect(custom).toHaveLength(1);
        expect(custom[0].name).toBe("Renommée");
    });

    it("refuses to save a source under a preset id", async () => {
        await expect(store.saveSource(customSource({ id: DEFAULT_SOURCE_ID }))).rejects.toThrow();
        expect(await store.listSources()).toEqual(PRESET_SOURCES);
    });

    it("refuses to save a source flagged as preset", async () => {
        await expect(store.saveSource(customSource({ preset: true }))).rejects.toThrow();
    });

    it("deletes a custom source", async () => {
        await store.saveSource(customSource());
        await store.deleteSource("custom-1");
        expect(await store.listSources()).toEqual(PRESET_SOURCES);
    });

    it("defaults the active source and persists the chosen one", async () => {
        expect(await store.getActiveSourceId()).toBe(DEFAULT_SOURCE_ID);
        await store.setActiveSourceId("osm");
        expect(await store.getActiveSourceId()).toBe("osm");
    });

    it("saves, lists, filters and deletes zones", async () => {
        await store.saveZone(zone());
        await store.saveZone(zone({ id: "zone-2", sourceId: "custom-1", createdAt: "2026-01-03T00:00:00.000Z" }));
        expect(await store.listZones()).toEqual([
            zone(),
            zone({ id: "zone-2", sourceId: "custom-1", createdAt: "2026-01-03T00:00:00.000Z" }),
        ]);
        expect((await store.listZones("custom-1")).map((z) => z.id)).toEqual(["zone-2"]);
        await store.deleteZone("zone-1");
        expect((await store.listZones()).map((z) => z.id)).toEqual(["zone-2"]);
    });

    it("updates a zone saved again under the same id", async () => {
        await store.saveZone(zone());
        const updated = zone();
        updated.parts[0] = { ...updated.parts[0], state: "done", done: 40 };
        await store.saveZone(updated);
        const zones = await store.listZones();
        expect(zones).toHaveLength(1);
        expect(zones[0].parts[0]).toMatchObject({ state: "done", done: 40 });
    });
});
