/**
 * Map sources: the catalogue entry type, the built-in presets and the rules
 * a user-added source must satisfy.
 *
 * A vector source's `url` is a MapLibre style document; a raster source's
 * `url` is an XYZ tile template. `download` bounds offline downloads
 * (`null` forbids them).
 */

export interface DownloadLimits {
    maxTiles: number;
    maxBytes: number;
    maxParallel: number;
}

export interface MapSource {
    id: string;
    name: string;
    kind: "vector" | "raster";
    url: string;
    attribution: string;
    maxZoom: number;
    download: DownloadLimits | null;
    preset: boolean;
}

export type SourceError = "name" | "url_https" | "url_template" | "max_zoom" | "limits";

export const DEFAULT_SOURCE_ID = "openfreemap";

/** Limits given to a source the user adds. */
export const DEFAULT_CUSTOM_LIMITS: DownloadLimits = {
    maxTiles: 20000,
    maxBytes: 500_000_000,
    maxParallel: 8,
};

export const PRESET_SOURCES: MapSource[] = [
    {
        id: "openfreemap",
        name: "OpenFreeMap",
        kind: "vector",
        url: "https://tiles.openfreemap.org/styles/liberty",
        attribution: "© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors",
        maxZoom: 14,
        download: { maxTiles: 3000, maxBytes: 50_000_000, maxParallel: 4 },
        preset: true,
    },
    {
        id: "osm",
        name: "OpenStreetMap",
        kind: "raster",
        url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        attribution: "© OpenStreetMap contributors",
        maxZoom: 19,
        download: null,
        preset: true,
    },
];

/**
 * True when `after` serves other data than `before`: its `url` or its
 * `kind` differs. The tiles, style and zones stored under the source's id
 * then describe the old data and no longer match it.
 */
export function sourceDataChanged(before: MapSource, after: MapSource): boolean {
    return before.url !== after.url || before.kind !== after.kind;
}

const isPositiveInt =(n: number): boolean => Number.isInteger(n) && n > 0;

/** Checks a source; the first failing rule is reported. */
export function validateSource(s: MapSource): { ok: true } | { ok: false; error: SourceError } {
    if (!s.name || !s.name.trim()) return { ok: false, error: "name" };
    let parsed: URL;
    try {
        parsed = new URL(s.url);
    } catch {
        return { ok: false, error: "url_https" };
    }
    if (parsed.protocol !== "https:") return { ok: false, error: "url_https" };
    if (s.kind === "raster" && !["{z}", "{x}", "{y}"].every((k) => s.url.includes(k))) {
        return { ok: false, error: "url_template" };
    }
    if (!Number.isInteger(s.maxZoom) || s.maxZoom < 0 || s.maxZoom > 22) {
        return { ok: false, error: "max_zoom" };
    }
    if (s.download) {
        const d = s.download;
        if (![d.maxTiles, d.maxBytes, d.maxParallel].every(isPositiveInt)) {
            return { ok: false, error: "limits" };
        }
    }
    return { ok: true };
}
