import { describe, expect, it } from "vitest";
import {
    AVG_TILE_BYTES,
    countTiles,
    enumerateTiles,
    lonLatToTile,
    splitZone,
    tileKey,
    tileRange,
} from "../services/map/tiles";
import type { Bbox } from "../services/map/trackStats";

describe("lonLatToTile", () => {
    it("maps the origin at zoom 1", () => {
        expect(lonLatToTile(0, 0, 1)).toEqual({ x: 1, y: 1 });
    });
    it("maps the top-left corner at zoom 0", () => {
        expect(lonLatToTile(-180, 85.0511, 0)).toEqual({ x: 0, y: 0 });
    });
    it("clamps latitude beyond the Mercator limit", () => {
        expect(lonLatToTile(10, 89, 5).y).toBe(0);
        expect(lonLatToTile(10, -89, 5).y).toBe(31);
    });
    it("wraps longitude", () => {
        expect(lonLatToTile(180, 0, 3).x).toBe(0);
        expect(lonLatToTile(190, 0, 3).x).toBe(lonLatToTile(-170, 0, 3).x);
    });
});

describe("tileRange / countTiles / enumerateTiles", () => {
    it("counts what it enumerates", () => {
        const bbox: Bbox = [-1, -1, 1, 1];
        const list = enumerateTiles(bbox, 0, 2);
        expect(countTiles(bbox, 0, 2)).toBe(list.length);
        expect(new Set(list.map(tileKey)).size).toBe(list.length);
    });
    it("returns two ranges across the antimeridian", () => {
        expect(tileRange([179, -1, -179, 1], 4)).toHaveLength(2);
        expect(tileRange([-1, -1, 1, 1], 4)).toHaveLength(1);
    });
    it("counts an antimeridian bbox as its two halves", () => {
        const whole = countTiles([179, -1, -179, 1], 4, 4);
        const parts =
            countTiles([179, -1, 180, 1], 4, 4) +
            countTiles([-180, -1, -179, 1], 4, 4);
        expect(whole).toBe(parts);
    });
    it("stays finite near the poles", () => {
        expect(countTiles([-10, 80, 10, 90], 0, 6)).toBeGreaterThan(0);
        expect(countTiles([-10, -90, 10, -80], 0, 6)).toBeGreaterThan(0);
    });
    it("formats a tile key", () => {
        expect(tileKey({ z: 3, x: 4, y: 5 })).toBe("3/4/5");
    });
});

describe("splitZone", () => {
    const limits = { maxTiles: 3000, maxBytes: 50_000_000 };
    const keys = (parts: ReturnType<typeof splitZone>): string[] =>
        parts.flatMap((p) =>
            enumerateTiles(p.bbox, p.minZ, p.maxZ).map(tileKey),
        );

    it("keeps a zone within limits as one part", () => {
        const parts = splitZone(
            [-1, -1, 1, 1],
            0,
            5,
            limits,
            AVG_TILE_BYTES.vector,
        );
        expect(parts).toHaveLength(1);
        expect(parts[0].minZ).toBe(0);
        expect(parts[0].maxZ).toBe(5);
        expect(parts[0].tiles).toBe(countTiles([-1, -1, 1, 1], 0, 5));
    });

    it("splits an oversized single zoom into non-overlapping parts", () => {
        const bbox: Bbox = [0, 0, 2.2, 1.9];
        const total = countTiles(bbox, 14, 14);
        expect(total).toBeGreaterThan(8000);
        const parts = splitZone(bbox, 14, 14, limits, AVG_TILE_BYTES.vector);
        expect(parts.length).toBeGreaterThan(1);
        for (const p of parts) {
            expect(p.tiles).toBeLessThanOrEqual(3000);
            expect(p.bytes).toBeLessThanOrEqual(50_000_000);
            expect(p.tiles).toBe(countTiles(p.bbox, p.minZ, p.maxZ));
        }
        const got = keys(parts);
        expect(new Set(got).size).toBe(got.length);
        expect(new Set(got)).toEqual(
            new Set(enumerateTiles(bbox, 14, 14).map(tileKey)),
        );
    });

    it("groups consecutive zooms and splits only the heavy one", () => {
        const bbox: Bbox = [0, 0, 2.2, 1.9];
        const parts = splitZone(bbox, 10, 14, limits, AVG_TILE_BYTES.vector);
        const got = keys(parts);
        expect(new Set(got).size).toBe(got.length);
        expect(new Set(got)).toEqual(
            new Set(enumerateTiles(bbox, 10, 14).map(tileKey)),
        );
        for (const p of parts) expect(p.tiles).toBeLessThanOrEqual(3000);
    });

    it("honours the byte limit", () => {
        const parts = splitZone(
            [0, 0, 1, 1],
            12,
            12,
            { maxTiles: 100000, maxBytes: 200_000 },
            20_000,
        );
        expect(parts.length).toBeGreaterThan(1);
        for (const p of parts) expect(p.bytes).toBeLessThanOrEqual(200_000);
    });

    it("splits across the antimeridian without gaps", () => {
        const bbox: Bbox = [178, -2, -178, 2];
        const parts = splitZone(
            bbox,
            12,
            12,
            { maxTiles: 500, maxBytes: 50_000_000 },
            20_000,
        );
        const got = keys(parts);
        expect(parts.length).toBeGreaterThan(1);
        expect(new Set(got).size).toBe(got.length);
        expect(new Set(got)).toEqual(
            new Set(enumerateTiles(bbox, 12, 12).map(tileKey)),
        );
    });
});
