/**
 * Files of an offline zone: which tiles and style assets a download
 * fetches, and which tiles deleting a zone may remove.
 *
 * A zone downloads every tiled source of its MapSource's resolved style
 * (a "layer", named after the style source; a raster MapSource has one,
 * `raster`). Each layer's zoom range is the zone's range clamped to the
 * layer's own min and max zoom, since MapLibre overzooms from the layer's
 * max zoom and never asks for a tile outside its range. Tiles go to
 * `<sourceId>/tiles/<layer>/<z>/<x>/<y>` under the MapTiles root; style
 * assets to `<sourceId>/glyphs|sprite|style/...`.
 */

import type { DownloadLimits, MapSource } from "./mapSources";
import { isOfflineSourceName, isPlainSegment, spriteFileName } from "./mapStyle";
import type { MapZone, MapZonePart } from "./mapStore";
import { AVG_TILE_BYTES, countTiles, enumerateTiles, splitZone, TileId, tileRange, TileSpan } from "./tiles";
import type { Bbox } from "./trackStats";

/** One tiled source of a style. */
export interface TileLayer {
    name: string;
    kind: "vector" | "raster";
    urlTemplate: string;
    minZoom: number;
    maxZoom: number;
}

/** Path of the resolved style, relative to the source's directory. */
export const STYLE_ASSET_PATH = "style/style.json";

/** Glyph ranges stored per font stack: Latin and its extensions. */
const GLYPH_RANGES = ["0-255", "256-511"];

/** Font stack MapLibre uses for a symbol layer with text and no `text-font`. */
const DEFAULT_FONT_STACK = ["Open Sans Regular", "Arial Unicode MS Regular"];

const SPRITE_SUFFIXES = [".json", ".png", "@2x.json", "@2x.png"];

const INLINE_PREFIX = "data:application/json;charset=utf-8,";

/**
 * Every source of `style` with a non-empty `tiles` array and a name that
 * `isOfflineSourceName` accepts, in declaration order: `offlineStyle`
 * leaves the others on the network. A source without `maxzoom` takes the
 * MapSource's max zoom.
 */
export function tileLayers(style: object, source: MapSource): TileLayer[] {
    const out: TileLayer[] = [];
    for (const [name, src] of Object.entries<any>((style as any).sources ?? {})) {
        if (!src || !Array.isArray(src.tiles) || src.tiles.length === 0) continue;
        if (!isOfflineSourceName(name)) continue;
        out.push({
            name,
            kind: src.type === "vector" ? "vector" : "raster",
            urlTemplate: src.tiles[0],
            minZoom: typeof src.minzoom === "number" ? src.minzoom : 0,
            maxZoom: typeof src.maxzoom === "number" ? src.maxzoom : source.maxZoom,
        });
    }
    return out;
}

/** The zone range `minZ..maxZ` clamped into the layer's own range. */
function layerRange(layer: TileLayer, minZ: number, maxZ: number): { minZ: number; maxZ: number } {
    const clamp = (z: number) => Math.max(layer.minZoom, Math.min(layer.maxZoom, z));
    return { minZ: clamp(minZ), maxZ: clamp(maxZ) };
}

/** Tile count and estimated size of a zone over every layer. */
export function zoneEstimate(
    bbox: Bbox,
    minZ: number,
    maxZ: number,
    layers: TileLayer[],
): { tiles: number; bytes: number } {
    let tiles = 0;
    let bytes = 0;
    for (const layer of layers) {
        const r = layerRange(layer, minZ, maxZ);
        const n = countTiles(bbox, r.minZ, r.maxZ);
        tiles += n;
        bytes += n * AVG_TILE_BYTES[layer.kind];
    }
    return { tiles, bytes };
}

/**
 * Download parts of a zone: each layer's clamped range is split by
 * `splitZone`, so every part is one download of one layer within the
 * limits, and the parts of all layers together are the whole zone.
 */
export function zoneParts(
    bbox: Bbox,
    minZ: number,
    maxZ: number,
    layers: TileLayer[],
    limits: Pick<DownloadLimits, "maxTiles" | "maxBytes">,
): MapZonePart[] {
    const parts: MapZonePart[] = [];
    for (const layer of layers) {
        const r = layerRange(layer, minZ, maxZ);
        for (const p of splitZone(bbox, r.minZ, r.maxZ, limits, AVG_TILE_BYTES[layer.kind])) {
            parts.push({ ...p, layer: layer.name, state: "pending", done: 0, failed: 0 });
        }
    }
    return parts;
}

/** Most parts a zone may have: each part is one download the user starts. */
export const MAX_ZONE_PARTS = 50;

/** Estimate and parts of a zone being prepared; `parts` is null past the part cap. */
export interface ZonePlan {
    tiles: number;
    bytes: number;
    parts: MapZonePart[] | null;
}

/**
 * `zoneEstimate` and `zoneParts` together, with at most `maxParts` parts.
 * Each part holds at most `min(maxTiles, maxBytes / avgBytes)` tiles of a
 * layer (at least one), so tiles over that size give a lower bound on the
 * part count: past the cap the parts are never built, which keeps a world
 * view at high zoom (hundreds of thousands of parts) as cheap as the tile
 * count. Below the bound the parts are built and counted exactly.
 */
export function zonePlan(
    bbox: Bbox,
    minZ: number,
    maxZ: number,
    layers: TileLayer[],
    limits: Pick<DownloadLimits, "maxTiles" | "maxBytes">,
    maxParts: number = MAX_ZONE_PARTS,
): ZonePlan {
    let tiles = 0;
    let bytes = 0;
    let minParts = 0;
    for (const layer of layers) {
        const r = layerRange(layer, minZ, maxZ);
        const n = countTiles(bbox, r.minZ, r.maxZ);
        const avg = AVG_TILE_BYTES[layer.kind];
        const perPart = Math.max(1, Math.min(limits.maxTiles, Math.floor(limits.maxBytes / avg)));
        tiles += n;
        bytes += n * avg;
        minParts += Math.ceil(n / perPart);
    }
    if (minParts > maxParts) return { tiles, bytes, parts: null };
    const parts = zoneParts(bbox, minZ, maxZ, layers, limits);
    return { tiles, bytes, parts: parts.length > maxParts ? null : parts };
}

const inSpan = (t: TileId, r: TileSpan): boolean =>
    t.x >= r.xMin && t.x <= r.xMax && t.y >= r.yMin && t.y <= r.yMax;

/**
 * Tiles of `zone` (its bbox over `minZ..maxZ`) that no other zone of the
 * same source covers. Zones of other sources and `zone` itself, found by
 * id among `others`, are ignored.
 */
export function exclusiveTiles(zone: MapZone, others: MapZone[]): TileId[] {
    const rivals = others.filter((o) => o.sourceId === zone.sourceId && o.id !== zone.id);
    // Spans of each rival, per zoom, computed once.
    const spans = new Map<number, TileSpan[]>();
    const spansAt = (z: number): TileSpan[] => {
        let s = spans.get(z);
        if (!s) {
            s = rivals.filter((o) => z >= o.minZ && z <= o.maxZ).flatMap((o) => tileRange(o.bbox, z));
            spans.set(z, s);
        }
        return s;
    };
    return enumerateTiles(zone.bbox, zone.minZ, zone.maxZ)
        .filter((t) => !spansAt(t.z).some((r) => inSpan(t, r)));
}

/** `zone` restricted to the zoom range of its parts of `layer`, or null without any. */
function layerZone(zone: MapZone, layer: string): MapZone | null {
    const parts = zone.parts.filter((p) => p.layer === layer);
    if (!parts.length) return null;
    return {
        ...zone,
        minZ: Math.min(...parts.map((p) => p.minZ)),
        maxZ: Math.max(...parts.map((p) => p.maxZ)),
    };
}

/**
 * Tiles to delete with `zone`, one entry per layer of its parts in their
 * order: the `exclusiveTiles` of the zone's range for that layer against
 * the other zones' ranges for the same layer, so a tile another zone of
 * the source downloaded stays on disk.
 */
export function deletionPlan(zone: MapZone, others: MapZone[]): Array<{ dir: string; tiles: TileId[] }> {
    const layers = [...new Set(zone.parts.map((p) => p.layer))];
    return layers.map((layer) => {
        const own = layerZone(zone, layer)!;
        const rivals = others
            .map((o) => layerZone(o, layer))
            .filter((o): o is MapZone => o !== null);
        return { dir: `${zone.sourceId}/tiles/${layer}`, tiles: exclusiveTiles(own, rivals) };
    });
}

/** Font stacks (comma-joined) of every symbol layer of the style. */
function fontStacks(style: any): string[] {
    const stacks = new Set<string>();
    for (const layer of style.layers ?? []) {
        if (layer?.type !== "symbol") continue;
        const layout = layer.layout ?? {};
        let font = layout["text-font"];
        if (Array.isArray(font) && font[0] === "literal") font = font[1];
        if (font === undefined && layout["text-field"] !== undefined) font = DEFAULT_FONT_STACK;
        if (Array.isArray(font) && font.length && font.every((f: unknown) => typeof f === "string")) {
            stacks.add(font.join(","));
        }
    }
    return [...stacks];
}

/**
 * Assets a vector style needs offline, paths relative to the source's
 * directory: the style itself (inline, see `inlineText`) at
 * `STYLE_ASSET_PATH`, the four sprite files at `sprite/<name><suffix>`
 * (`<name>` from `spriteFileName`, as `offlineStyle` reads it), and the
 * `0-255` and `256-511` glyph ranges of every font stack used by a symbol
 * layer at `glyphs/<fontstack>/<range>.pbf`. Font names are percent-encoded
 * in the URL and kept raw in the path, as MapLibre asks for them; a stack
 * that is not a plain path segment is left out, since the protocol handler
 * refuses to read it.
 */
export function vectorAssets(style: object): Array<{ url: string; path: string }> {
    const s: any = style;
    const out: Array<{ url: string; path: string }> = [
        { url: INLINE_PREFIX + encodeURIComponent(JSON.stringify(style)), path: STYLE_ASSET_PATH },
    ];
    if (typeof s.sprite === "string") {
        const base = new URL(s.sprite);
        const name = spriteFileName(s.sprite);
        for (const suffix of SPRITE_SUFFIXES) {
            const url = new URL(base.toString());
            url.pathname += suffix;
            out.push({ url: url.toString(), path: `sprite/${name}${suffix}` });
        }
    }
    if (typeof s.glyphs === "string") {
        for (const stack of fontStacks(s).filter(isPlainSegment)) {
            const encoded = stack.split(",").map(encodeURIComponent).join(",");
            for (const range of GLYPH_RANGES) {
                out.push({
                    url: s.glyphs.replace("{fontstack}", encoded).replace("{range}", range),
                    path: `glyphs/${stack}/${range}.pbf`,
                });
            }
        }
    }
    return out;
}

/**
 * Whether the style files of `zone` still need a download: its source is a
 * vector one and no download of them was recorded on the zone, or the last
 * one left files missing. Independent of the parts, so a zone whose first
 * part never ran or finished without them still gets them.
 */
export function assetsPending(
    zone: Pick<MapZone, "assets">,
    source: Pick<MapSource, "kind"> | undefined,
): boolean {
    return source?.kind === "vector" && (zone.assets === undefined || zone.assets.failed > 0);
}

/** Text carried by an inline asset URL of `vectorAssets`, null for a network URL. */
export function inlineText(url: string): string | null {
    return url.startsWith(INLINE_PREFIX) ? decodeURIComponent(url.slice(INLINE_PREFIX.length)) : null;
}

/**
 * Bbox of a map view whose edges may lie beyond ±180: longitudes are
 * wrapped, so a view across the antimeridian gives west > east, and a view
 * spanning the whole world gives -180..180.
 */
export function viewBbox(west: number, south: number, east: number, north: number): Bbox {
    if (east - west >= 360) return [-180, south, 180, north];
    const w = ((((west + 180) % 360) + 360) % 360) - 180;
    const e = 180 - ((((180 - east) % 360) + 360) % 360);
    return [w, south, e, north];
}
