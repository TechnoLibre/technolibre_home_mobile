import { describe, expect, it } from "vitest";

import type { MapSource } from "../services/map/mapSources";
import type { MapZone } from "../services/map/mapStore";
import { rasterStyle } from "../services/map/mapStyle";
import { AVG_TILE_BYTES, countTiles, enumerateTiles, tileKey } from "../services/map/tiles";
import type { Bbox } from "../services/map/trackStats";
import {
    assetsPending,
    deletionPlan,
    exclusiveTiles,
    inlineText,
    MAX_ZONE_PARTS,
    tileLayers,
    vectorAssets,
    viewBbox,
    zoneEstimate,
    zoneParts,
    zonePlan,
} from "../services/map/zoneFiles";

const A: Bbox = [10, 46, 10.2, 46.2];
const B: Bbox = [10.1, 46.1, 10.3, 46.3];

const zone = (id: string, bbox: Bbox, overrides: Partial<MapZone> = {}): MapZone => ({
    id,
    sourceId: "src-a",
    name: id,
    bbox,
    minZ: 11,
    maxZ: 12,
    parts: [],
    createdAt: "2026-01-02T03:04:05.000Z",
    ...overrides,
});

const keys = (tiles: { z: number; x: number; y: number }[]) => new Set(tiles.map(tileKey));

describe("exclusiveTiles", () => {
    it("keeps the tiles shared with an overlapping zone of the same source out", () => {
        const a = zone("a", A);
        const b = zone("b", B);
        const all = keys(enumerateTiles(A, 11, 12));
        const shared = [...all].filter((k) => keys(enumerateTiles(B, 11, 12)).has(k));
        expect(shared.length).toBeGreaterThan(0);

        const own = keys(exclusiveTiles(a, [b]));
        for (const k of shared) expect(own.has(k)).toBe(false);
        expect(own.size).toBe(all.size - shared.length);
    });

    it("ignores zones of another source and the zone itself", () => {
        const a = zone("a", A);
        const other = zone("c", A, { sourceId: "src-b" });
        expect(exclusiveTiles(a, [other, a])).toHaveLength(countTiles(A, 11, 12));
    });

    it("keeps a tile whose zoom the other zone does not cover", () => {
        const a = zone("a", A);
        const b = zone("b", A, { minZ: 12, maxZ: 12 });
        expect(keys(exclusiveTiles(a, [b]))).toEqual(keys(enumerateTiles(A, 11, 11)));
    });
});

const STYLE = {
    version: 8,
    glyphs: "https://maps.example.org/fonts/{fontstack}/{range}.pbf",
    sprite: "https://maps.example.org/sprites/base",
    sources: {
        base: { type: "vector", tiles: ["https://maps.example.org/base/{z}/{x}/{y}.pbf"], maxzoom: 14 },
        relief: { type: "raster", tiles: ["https://maps.example.org/relief/{z}/{x}/{y}.png"], maxzoom: 6 },
        points: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    },
    layers: [
        { id: "bg", type: "background" },
        { id: "roads", type: "symbol", source: "base", layout: { "text-font": ["Sans Regular"] } },
        { id: "places", type: "symbol", source: "base", layout: { "text-font": ["Sans Bold", "Fallback"] } },
        { id: "water", type: "symbol", source: "base", layout: { "text-font": ["Sans Regular"] } },
    ],
};

describe("vectorAssets", () => {
    const assets = vectorAssets(STYLE);
    const under = (dir: string) => assets.filter((a) => a.path.startsWith(`${dir}/`));

    it("lists 4 glyph ranges, 4 sprite files and 1 style for two font stacks", () => {
        expect(under("glyphs")).toHaveLength(4);
        expect(under("sprite")).toHaveLength(4);
        expect(under("style")).toHaveLength(1);
        expect(assets).toHaveLength(9);
    });

    it("places glyphs and sprites where the offline style reads them", () => {
        expect(assets).toContainEqual({
            url: "https://maps.example.org/fonts/Sans%20Bold,Fallback/256-511.pbf",
            path: "glyphs/Sans Bold,Fallback/256-511.pbf",
        });
        expect(assets).toContainEqual({
            url: "https://maps.example.org/sprites/base@2x.png",
            path: "sprite/base@2x.png",
        });
    });

    it("skips a font stack that is not a plain path segment", () => {
        const odd = {
            ...STYLE,
            layers: [
                { id: "a", type: "symbol", layout: { "text-font": ["%2e%2e/%2e%2e/shared_prefs/x"] } },
                { id: "b", type: "symbol", layout: { "text-font": ["../escape"] } },
                { id: "c", type: "symbol", layout: { "text-font": ["Sans Regular"] } },
            ],
        };
        expect(vectorAssets(odd).filter((a) => a.path.startsWith("glyphs/")).map((a) => a.path)).toEqual([
            "glyphs/Sans Regular/0-255.pbf",
            "glyphs/Sans Regular/256-511.pbf",
        ]);
    });

    it("stores the sprite under the name the offline style reads, without a query", () => {
        const sprites = vectorAssets({ ...STYLE, sprite: "https://maps.example.org/sprites/base?key=abc" })
            .filter((a) => a.path.startsWith("sprite/"));
        expect(sprites.map((a) => a.path)).toEqual([
            "sprite/base.json", "sprite/base.png", "sprite/base@2x.json", "sprite/base@2x.png",
        ]);
        expect(sprites[0].url).toBe("https://maps.example.org/sprites/base.json?key=abc");
    });

    it("carries the style itself inline, unchanged", () => {
        const [style] = under("style");
        expect(style.path).toBe("style/style.json");
        expect(JSON.parse(inlineText(style.url)!)).toEqual(STYLE);
        expect(inlineText("https://maps.example.org/a.json")).toBeNull();
    });
});

const VECTOR: MapSource = {
    id: "src-a",
    name: "Example vector",
    kind: "vector",
    url: "https://maps.example.org/style.json",
    attribution: "© Example",
    maxZoom: 14,
    download: { maxTiles: 50, maxBytes: 50_000_000, maxParallel: 2 },
    preset: false,
};

describe("tileLayers / zoneParts / zoneEstimate", () => {
    it("lists every tiled source of the style with its zoom limits", () => {
        expect(tileLayers(STYLE, VECTOR)).toEqual([
            { name: "base", kind: "vector", urlTemplate: "https://maps.example.org/base/{z}/{x}/{y}.pbf", minZoom: 0, maxZoom: 14 },
            { name: "relief", kind: "raster", urlTemplate: "https://maps.example.org/relief/{z}/{x}/{y}.png", minZoom: 0, maxZoom: 6 },
        ]);
    });

    it("leaves out a source whose name is not a plain file name", () => {
        const odd = { ...STYLE, sources: { ...STYLE.sources, "x/../y": STYLE.sources.relief } };
        expect(tileLayers(odd, VECTOR).map((l) => l.name)).toEqual(["base", "relief"]);
    });

    it("names the single source of a raster MapSource `raster`", () => {
        const raster = { ...VECTOR, kind: "raster" as const, url: "https://maps.example.org/{z}/{x}/{y}.png", maxZoom: 17 };
        expect(tileLayers(rasterStyle(raster), raster).map((l) => [l.name, l.maxZoom])).toEqual([["raster", 17]]);
    });

    it("clamps each layer to its max zoom and keeps every part within the limits", () => {
        const layers = tileLayers(STYLE, VECTOR);
        const parts = zoneParts(A, 10, 13, layers, VECTOR.download!);
        expect(parts.every((p) => p.tiles <= 50)).toBe(true);
        const relief = parts.filter((p) => p.layer === "relief");
        expect(relief.map((p) => [p.minZ, p.maxZ])).toEqual([[6, 6]]);
        const base = parts.filter((p) => p.layer === "base");
        expect(base.reduce((n, p) => n + p.tiles, 0)).toBe(countTiles(A, 10, 13));
        expect(parts.every((p) => p.state === "pending" && p.done === 0 && p.failed === 0)).toBe(true);

        const estimate = zoneEstimate(A, 10, 13, layers);
        expect(estimate.tiles).toBe(parts.reduce((n, p) => n + p.tiles, 0));
        expect(estimate.bytes).toBe(
            countTiles(A, 10, 13) * AVG_TILE_BYTES.vector + countTiles(A, 6, 6) * AVG_TILE_BYTES.raster,
        );
    });
});

describe("zonePlan", () => {
    const layers = tileLayers(STYLE, VECTOR);

    it("matches zoneEstimate and zoneParts below the part cap", () => {
        const plan = zonePlan(A, 10, 13, layers, VECTOR.download!);
        const parts = zoneParts(A, 10, 13, layers, VECTOR.download!);
        expect(parts.length).toBeLessThanOrEqual(MAX_ZONE_PARTS);
        expect(plan.parts).toEqual(parts);
        const estimate = zoneEstimate(A, 10, 13, layers);
        expect([plan.tiles, plan.bytes]).toEqual([estimate.tiles, estimate.bytes]);
    });

    it("refuses one part past the cap, counted exactly", () => {
        const count = zoneParts(A, 10, 13, layers, VECTOR.download!).length;
        expect(zonePlan(A, 10, 13, layers, VECTOR.download!, count).parts).toHaveLength(count);
        expect(zonePlan(A, 10, 13, layers, VECTOR.download!, count - 1).parts).toBeNull();
    });

    it("refuses a world view at max zoom without building its parts", () => {
        // A default-limit world zone at zooms 0..14 is about 350k parts.
        const world: Bbox = [-180, -85, 180, 85];
        const limits = { maxTiles: 3000, maxBytes: 50_000_000 };
        const started = Date.now();
        const plan = zonePlan(world, 0, 14, layers, limits);
        expect(plan.parts).toBeNull();
        expect(plan.tiles).toBe(zoneEstimate(world, 0, 14, layers).tiles);
        expect(plan.tiles).toBeGreaterThan(250_000_000);
        expect(Date.now() - started).toBeLessThan(1000);
    });
});

describe("deletionPlan", () => {
    it("deletes, per layer, only the tiles no other zone of the source downloaded", () => {
        const layers = tileLayers(STYLE, VECTOR);
        const limits = { maxTiles: 100_000, maxBytes: 1e12 };
        const a = zone("a", A, { minZ: 11, maxZ: 12, parts: zoneParts(A, 11, 12, layers, limits) });
        const b = zone("b", B, { minZ: 11, maxZ: 12, parts: zoneParts(B, 11, 12, layers, limits) });
        const plan = deletionPlan(a, [b]);

        expect(plan.map((p) => p.dir)).toEqual(["src-a/tiles/base", "src-a/tiles/relief"]);
        expect(keys(plan[0].tiles)).toEqual(keys(exclusiveTiles(a, [b])));
        // At zoom 6 both zones fall in the same relief tile, which stays.
        expect(plan[1].tiles).toEqual([]);
        expect(deletionPlan(a, [])[1].tiles).toEqual(enumerateTiles(A, 6, 6));
    });
});

describe("viewBbox", () => {
    it("keeps a plain view as it is", () => {
        expect(viewBbox(10, 45, 11, 46)).toEqual([10, 45, 11, 46]);
    });
    it("wraps a view crossing the antimeridian into west > east", () => {
        expect(viewBbox(170, -5, 190, 5)).toEqual([170, -5, -170, 5]);
    });
    it("covers the world when the view spans 360 degrees or more", () => {
        expect(viewBbox(-300, -80, 300, 80)).toEqual([-180, -80, 180, 80]);
    });
    it("keeps an east edge on the antimeridian at 180", () => {
        expect(viewBbox(170, 0, 180, 5)).toEqual([170, 0, 180, 5]);
    });
});

describe("assetsPending", () => {
    const A: Bbox = [1, 2, 3, 4];
    const vector = { kind: "vector" as const };

    it("is true for a vector zone whose style files were never stored, whatever its parts", () => {
        const z = zone("z", A, {
            parts: [{ bbox: A, minZ: 1, maxZ: 1, tiles: 4, bytes: 1, layer: "relief", state: "done", done: 4, failed: 0 }],
        });
        expect(assetsPending(z, vector)).toBe(true);
    });

    it("is true while some style files failed, false once all are stored", () => {
        expect(assetsPending(zone("z", A, { assets: { failed: 2 } }), vector)).toBe(true);
        expect(assetsPending(zone("z", A, { assets: { failed: 0 } }), vector)).toBe(false);
    });

    it("is false for a raster source, which has no style files, and a deleted source", () => {
        expect(assetsPending(zone("z", A), { kind: "raster" })).toBe(false);
        expect(assetsPending(zone("z", A), undefined)).toBe(false);
    });
});
