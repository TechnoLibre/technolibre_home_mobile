/**
 * Handler of the `erplibre-tiles://` protocol registered with MapLibre:
 * stored files first, the network second.
 *
 * `erplibre-tiles://<sourceId>/<kind>/<rest>` reads `<root>/<sourceId>/
 * <kind>/<rest>` through `toUrl` (`Capacitor.convertFileSrc` in the app);
 * a path with a segment that is not plain once decoded is refused unread.
 * A stored empty file stands for a tile the server does not have (HTTP
 * 204/404 at download time), and so does a network 204/404. A file missing
 * from disk is fetched from the original URL, rebuilt from the
 * `templates` that `offlineStyle` returns: tile templates get `{z}`, `{x}`,
 * `{y}`, glyph templates `{fontstack}` and `{range}`, and a sprite base
 * gets the suffix MapLibre appended (`.json`, `@2x.png`...).
 *
 * MapLibre hands a protocol's response to its caller unchanged, so the
 * answer follows `req.type`:
 * - `json` (sprite index): the parsed object, read with `for...in`;
 * - `image` (raster tile, sprite sheet): bytes, and an error when there are
 *   none, because MapLibre settles an image request with no data neither
 *   way and the tile stays loading;
 * - anything else (`arrayBuffer`): bytes or `null`, which MapLibre turns
 *   into an empty vector tile or glyph range.
 */

import { isPlainSegment, OFFLINE_SCHEME } from "./mapStyle";

export interface OfflineHandlerDeps {
    /** Absolute path of the tile root on the device. */
    root: string;
    /** Turns an absolute device path into a URL the WebView can fetch. */
    toUrl: (path: string) => string;
    fetchFn: typeof fetch;
    /**
     * Rewritten prefix → original URL, as `offlineStyle` returns it. Read
     * at each request, so templates of styles loaded later are seen too.
     */
    templates: Record<string, string>;
}

/** The part of MapLibre's `RequestParameters` the handler reads. */
export interface OfflineRequest {
    url: string;
    /** `arrayBuffer`, `json`, `image`, `string`; absent counts as `arrayBuffer`. */
    type?: string;
}

export type OfflineHandler = (req: OfflineRequest) => Promise<{ data: unknown }>;

const SCHEME_PREFIX = `${OFFLINE_SCHEME}://`;

/**
 * Whether every `/`-separated segment of `relative`, percent-decoded once,
 * is a plain segment (`isPlainSegment`). The local server behind `toUrl`
 * decodes the path once before it opens the file, so the decoded form is
 * the one that names the file: `%2e%2e` or `a%2F..` would climb out of the
 * root otherwise. A segment that cannot be decoded fails. With no `..`,
 * `.` or separator left in any segment, `<root>/<relative>` stays under
 * `<root>/`.
 */
function isPlainRelative(relative: string): boolean {
    return relative.split("/").every((seg) => {
        try {
            return isPlainSegment(decodeURIComponent(seg));
        } catch {
            return false;
        }
    });
}

/** Builds the original URL of `url` from the longest matching template key. */
function originalUrl(url: string, templates: Record<string, string>): string | null {
    let key = "";
    for (const k of Object.keys(templates)) {
        if (url.startsWith(k) && k.length > key.length) key = k;
    }
    if (!key) return null;
    const template = templates[key];
    const suffix = url.slice(key.length);
    const kind = key.slice(SCHEME_PREFIX.length).split("/")[1];

    if (kind === "tiles") {
        const [z, x, y] = suffix.split("/");
        return template.replace("{z}", z).replace("{x}", x).replace("{y}", y);
    }
    if (kind === "glyphs") {
        const slash = suffix.lastIndexOf("/");
        const fontstack = suffix.slice(0, slash);
        const range = suffix.slice(slash + 1).replace(/\.pbf$/, "");
        return template.replace("{fontstack}", fontstack).replace("{range}", range);
    }
    // Sprite: the suffix goes at the end of the path, before any query.
    const parsed = new URL(template);
    parsed.pathname += suffix;
    return parsed.toString();
}

async function readLocal(deps: OfflineHandlerDeps, path: string): Promise<ArrayBuffer | undefined> {
    try {
        const res = await deps.fetchFn(deps.toUrl(path));
        return res.ok ? await res.arrayBuffer() : undefined;
    } catch {
        return undefined;
    }
}

/** Shapes bytes, or their absence (`null`), into what a `type` request expects. */
function answer(url: string, type: string | undefined, buf: ArrayBuffer | null): { data: unknown } {
    if (buf === null) {
        if (type === "image") throw new Error(`offline: no image for ${url}`);
        return { data: null };
    }
    if (type === "json") return { data: JSON.parse(new TextDecoder().decode(buf)) };
    return { data: buf };
}

export function createOfflineHandler(deps: OfflineHandlerDeps): OfflineHandler {
    return async ({ url, type }) => {
        if (!url.startsWith(SCHEME_PREFIX)) throw new Error(`offline: not ${OFFLINE_SCHEME}: ${url}`);
        const relative = url.slice(SCHEME_PREFIX.length);
        if (!isPlainRelative(relative)) throw new Error(`offline: invalid path: ${url}`);

        const stored = await readLocal(deps, `${deps.root}/${relative}`);
        if (stored !== undefined) return answer(url, type, stored.byteLength === 0 ? null : stored);

        const remote = originalUrl(url, deps.templates);
        if (!remote) throw new Error(`offline: no template for ${url}`);
        const res = await deps.fetchFn(remote);
        if (res.status === 204 || res.status === 404) return answer(url, type, null);
        if (!res.ok) throw new Error(`offline: HTTP ${res.status} for ${remote}`);
        return answer(url, type, await res.arrayBuffer());
    };
}
