/**
 * MapLibre style construction: raster styles, vector style resolution and
 * the offline rewrite.
 *
 * Offline layout under the tile root, keyed by the style's own source names
 * (a raster MapSource's single style source is named `raster`):
 *   tiles   <sourceId>/tiles/<styleSourceName>/<z>/<x>/<y>
 *   glyphs  <sourceId>/glyphs/<fontstack>/<range>.pbf
 *   sprite  <sourceId>/sprite/<file>
 *
 * Every name that becomes a path segment is checked here, since the style
 * comes from a server or a user: a style source name must match
 * `[A-Za-z0-9_-]+` to be stored, a font stack must be a plain segment
 * (`isPlainSegment`), and the sprite file takes the sprite URL's last path
 * segment only when it is a plain name, `sprite` otherwise.
 */

import type { MapSource } from "./mapSources";

export const OFFLINE_SCHEME = "erplibre-tiles";

/** Name of the single style source of a raster MapSource. */
const RASTER_SOURCE_NAME = "raster";

const SOURCE_NAME = /^[A-Za-z0-9_-]+$/;

/** Sprite file name used when the sprite URL's own name is not plain. */
const DEFAULT_SPRITE_FILE = "sprite";

/** A style source name the offline layout stores: letters, digits, '_' and '-'. */
export function isOfflineSourceName(name: string): boolean {
    return SOURCE_NAME.test(name);
}

/**
 * A path segment, already percent-decoded, that names one file or
 * directory under its parent and nothing else: not empty, not `.` or `..`,
 * no `/`, `\`, `%` (a second decoding layer), `?`, `#` or control
 * character.
 */
export function isPlainSegment(segment: string): boolean {
    return segment !== "" && segment !== "." && segment !== ".."
        && !/[\/\\%?#\u0000-\u001f\u007f]/.test(segment);
}

/**
 * Local file name of a sprite: the last segment of the URL's path, without
 * the query, when it matches `[A-Za-z0-9_-][A-Za-z0-9_.-]*`; `sprite`
 * otherwise. The local name never reaches the network, which appends the
 * sprite suffixes to the original URL.
 */
export function spriteFileName(spriteUrl: string): string {
    let name = "";
    try {
        name = new URL(spriteUrl).pathname.split("/").pop() ?? "";
    } catch {
        return DEFAULT_SPRITE_FILE;
    }
    return /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(name) ? name : DEFAULT_SPRITE_FILE;
}

/** A MapLibre style v8 with one raster source and one raster layer. */
export function rasterStyle(s: MapSource): object {
    return {
        version: 8,
        sources: {
            [RASTER_SOURCE_NAME]: {
                type: "raster",
                tiles: [s.url],
                tileSize: 256,
                maxzoom: s.maxZoom,
                attribution: s.attribution,
            },
        },
        layers: [{ id: RASTER_SOURCE_NAME, type: "raster", source: RASTER_SOURCE_NAME }],
    };
}

/**
 * A MapLibre style v8 holding one plain background layer and nothing to
 * fetch: no source, no glyphs, no sprite. It stands in for a vector style
 * that neither the network nor an offline zone can give, so the view still
 * draws the position and the tracks. A new object on each call.
 */
export function fallbackStyle(): object {
    return {
        version: 8,
        sources: {},
        layers: [{ id: "fallback-background", type: "background", paint: { "background-color": "#e6e2d8" } }],
    };
}

/**
 * Fetches a vector style and inlines each vector source's TileJSON: `url`
 * is replaced by `tiles`, `minzoom`, `maxzoom` and `attribution`, so tile
 * URLs are known without a further request.
 */
export async function resolveVectorStyle(
    styleUrl: string,
    fetchJson: (url: string) => Promise<any>,
): Promise<object> {
    const style = await fetchJson(styleUrl);
    const sources: Record<string, any> = {};
    for (const [name, src] of Object.entries<any>(style.sources ?? {})) {
        if (src && src.type === "vector" && typeof src.url === "string") {
            const { url, ...rest } = src;
            const tj = await fetchJson(url);
            const merged: Record<string, any> = { ...rest, tiles: tj.tiles };
            for (const k of ["minzoom", "maxzoom", "attribution"]) {
                if (tj[k] !== undefined) merged[k] = tj[k];
            }
            sources[name] = merged;
        } else {
            sources[name] = src;
        }
    }
    return { ...style, sources };
}

/**
 * Rewrites tile, glyph and sprite URLs to `erplibre-tiles://<sourceId>/...`
 * on a copy of the style. A source whose name fails `isOfflineSourceName`
 * keeps its network URLs. `templates` maps each rewritten prefix (tile and
 * glyph prefixes end with `/`; the sprite key is the full sprite base) to
 * the original URL, so the protocol handler can fall back to the network.
 */
export function offlineStyle(
    style: object,
    sourceId: string,
): { style: object; templates: Record<string, string> } {
    const out: any = JSON.parse(JSON.stringify(style));
    const templates: Record<string, string> = {};
    const root = `${OFFLINE_SCHEME}://${sourceId}`;

    for (const [name, src] of Object.entries<any>(out.sources ?? {})) {
        if (!src || !Array.isArray(src.tiles) || src.tiles.length === 0) continue;
        if (!isOfflineSourceName(name)) continue;
        const prefix = `${root}/tiles/${name}/`;
        templates[prefix] = src.tiles[0];
        src.tiles = [`${prefix}{z}/{x}/{y}`];
    }
    if (typeof out.glyphs === "string") {
        const prefix = `${root}/glyphs/`;
        templates[prefix] = out.glyphs;
        out.glyphs = `${prefix}{fontstack}/{range}.pbf`;
    }
    if (typeof out.sprite === "string") {
        const file = spriteFileName(out.sprite);
        const rewritten = `${root}/sprite/${file}`;
        templates[rewritten] = out.sprite;
        out.sprite = rewritten;
    }
    return { style: out, templates };
}
