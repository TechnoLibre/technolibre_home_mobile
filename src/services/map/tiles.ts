/**
 * Pure Web Mercator tile math and zone splitting.
 *
 * Tiles follow the XYZ scheme: at zoom z the world is a 2^z by 2^z grid,
 * x grows eastward from the antimeridian, y grows southward from the
 * northern Mercator limit. A bbox whose west edge is greater than its east
 * edge crosses the antimeridian and is handled as two ranges.
 */

import type { Bbox } from "./trackStats";

export interface TileId {
    z: number;
    x: number;
    y: number;
}

export interface TileSpan {
    xMin: number;
    xMax: number;
    yMin: number;
    yMax: number;
}

/** Latitude beyond which the Web Mercator projection is undefined. */
export const MAX_LAT = 85.0511287798;

/** Typical stored size of one tile, by source kind. */
export const AVG_TILE_BYTES = { vector: 30_000, raster: 20_000 };

export interface ZonePart {
    bbox: Bbox;
    minZ: number;
    maxZ: number;
    tiles: number;
    bytes: number;
}

const rawX = (lon: number, z: number): number =>
    Math.floor(((lon + 180) / 360) * 2 ** z);

const rawY = (lat: number, z: number): number => {
    const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
    const rad = (clamped * Math.PI) / 180;
    const merc = Math.log(Math.tan(rad) + 1 / Math.cos(rad));
    return Math.floor(((1 - merc / Math.PI) / 2) * 2 ** z);
};

const clampIndex = (v: number, z: number): number =>
    Math.max(0, Math.min(2 ** z - 1, v));

/** Tile holding a point; latitude is clamped and longitude wrapped. */
export function lonLatToTile(
    lon: number,
    lat: number,
    z: number,
): { x: number; y: number } {
    const n = 2 ** z;
    const x = ((rawX(lon, z) % n) + n) % n;
    return { x, y: clampIndex(rawY(lat, z), z) };
}

/** Tile spans covering a bbox at one zoom: two when it crosses the antimeridian. */
export function tileRange(bbox: Bbox, z: number): TileSpan[] {
    const [w, s, e, n] = bbox;
    const yMin = clampIndex(rawY(n, z), z);
    const yMax = clampIndex(rawY(s, z), z);
    const xw = clampIndex(rawX(w, z), z);
    const xe = clampIndex(rawX(e, z), z);
    if (w > e) {
        return [
            { xMin: xw, xMax: 2 ** z - 1, yMin, yMax },
            { xMin: 0, xMax: xe, yMin, yMax },
        ];
    }
    return [{ xMin: xw, xMax: xe, yMin, yMax }];
}

const spanCount = (r: TileSpan): number =>
    (r.xMax - r.xMin + 1) * (r.yMax - r.yMin + 1);

export function countTiles(bbox: Bbox, minZ: number, maxZ: number): number {
    let total = 0;
    for (let z = minZ; z <= maxZ; z++) {
        for (const r of tileRange(bbox, z)) total += spanCount(r);
    }
    return total;
}

export function enumerateTiles(
    bbox: Bbox,
    minZ: number,
    maxZ: number,
): TileId[] {
    const out: TileId[] = [];
    for (let z = minZ; z <= maxZ; z++) {
        for (const r of tileRange(bbox, z)) {
            for (let x = r.xMin; x <= r.xMax; x++) {
                for (let y = r.yMin; y <= r.yMax; y++) out.push({ z, x, y });
            }
        }
    }
    return out;
}

export const tileKey = (t: TileId): string => `${t.z}/${t.x}/${t.y}`;

const centerLon = (x: number, z: number): number =>
    ((x + 0.5) / 2 ** z) * 360 - 180;

const centerLat = (y: number, z: number): number => {
    const merc = Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z);
    return (Math.atan(Math.sinh(merc)) * 180) / Math.PI;
};

/**
 * Bbox that maps back to exactly the given span: its corners sit on the
 * centres of the edge tiles, so no neighbouring tile is picked up.
 */
function spanBbox(r: TileSpan, z: number): Bbox {
    return [
        centerLon(r.xMin, z),
        centerLat(r.yMax, z),
        centerLon(r.xMax, z),
        centerLat(r.yMin, z),
    ];
}

/** Halves a span along its longer side until each piece fits the limits. */
function splitSpan(
    r: TileSpan,
    z: number,
    fits: (tiles: number) => boolean,
    out: ZonePart[],
    avgBytes: number,
): void {
    const tiles = spanCount(r);
    if (fits(tiles) || tiles === 1) {
        out.push({
            bbox: spanBbox(r, z),
            minZ: z,
            maxZ: z,
            tiles,
            bytes: tiles * avgBytes,
        });
        return;
    }
    const wide = r.xMax - r.xMin >= r.yMax - r.yMin;
    if (wide) {
        const mid = Math.floor((r.xMin + r.xMax) / 2);
        splitSpan({ ...r, xMax: mid }, z, fits, out, avgBytes);
        splitSpan({ ...r, xMin: mid + 1 }, z, fits, out, avgBytes);
    } else {
        const mid = Math.floor((r.yMin + r.yMax) / 2);
        splitSpan({ ...r, yMax: mid }, z, fits, out, avgBytes);
        splitSpan({ ...r, yMin: mid + 1 }, z, fits, out, avgBytes);
    }
}

/**
 * Cuts a zone into parts that each respect the limits. Consecutive zooms are
 * grouped while their running total fits; a single zoom over the limits is
 * split into tile-aligned halves, recursively. Parts never overlap and
 * together cover every tile of the zone exactly once.
 */
export function splitZone(
    bbox: Bbox,
    minZ: number,
    maxZ: number,
    limits: { maxTiles: number; maxBytes: number },
    avgBytes: number,
): ZonePart[] {
    const fits = (tiles: number): boolean =>
        tiles <= limits.maxTiles && tiles * avgBytes <= limits.maxBytes;
    const parts: ZonePart[] = [];
    let groupStart = minZ;
    let groupTiles = 0;
    const flush = (endZ: number): void => {
        if (endZ >= groupStart) {
            parts.push({
                bbox,
                minZ: groupStart,
                maxZ: endZ,
                tiles: groupTiles,
                bytes: groupTiles * avgBytes,
            });
        }
    };
    for (let z = minZ; z <= maxZ; z++) {
        const spans = tileRange(bbox, z);
        const zTiles = spans.reduce((a, r) => a + spanCount(r), 0);
        if (!fits(zTiles)) {
            flush(z - 1);
            for (const r of spans) splitSpan(r, z, fits, parts, avgBytes);
            groupStart = z + 1;
            groupTiles = 0;
        } else if (fits(groupTiles + zTiles)) {
            groupTiles += zTiles;
        } else {
            flush(z - 1);
            groupStart = z;
            groupTiles = zTiles;
        }
    }
    flush(maxZ);
    return parts;
}
