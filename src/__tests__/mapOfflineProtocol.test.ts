import { describe, it, expect, vi } from "vitest";

import { createOfflineHandler } from "../services/map/offlineProtocol";

const ROOT = "/data/app/files/map_tiles";
const LOCAL = "https://localhost/_capacitor_file_";

const TEMPLATES: Record<string, string> = {
    "erplibre-tiles://src1/tiles/raster/": "https://tiles.example.org/{z}/{x}/{y}.png",
    "erplibre-tiles://src1/glyphs/": "https://fonts.example.org/{fontstack}/{range}.pbf",
    "erplibre-tiles://src1/sprite/sprite": "https://sprites.example.org/base/sprite",
};

const bytes = (...b: number[]) => new Uint8Array(b).buffer;

/**
 * A fetch whose local URLs answer from `files` (404 when absent) and whose
 * network URLs answer from `remote`.
 */
function fakeFetch(files: Record<string, ArrayBuffer>, remote: Record<string, ArrayBuffer> = {}) {
    return vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const table = url.startsWith(LOCAL) ? files : remote;
        const body = table[url];
        return body === undefined
            ? new Response(null, { status: 404 })
            : new Response(body, { status: 200 });
    });
}

function handler(fetchFn: ReturnType<typeof fakeFetch>) {
    return createOfflineHandler({
        root: ROOT,
        toUrl: (p) => LOCAL + p,
        fetchFn: fetchFn as unknown as typeof fetch,
        templates: TEMPLATES,
    });
}

const asArray = (b: unknown) => (b ? Array.from(new Uint8Array(b as ArrayBuffer)) : b);

const text = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

describe("createOfflineHandler", () => {
    it("serves a stored tile from its local URL", async () => {
        const f = fakeFetch({ [`${LOCAL}${ROOT}/src1/tiles/raster/3/4/5`]: bytes(1, 2, 3) });
        const res = await handler(f)({ url: "erplibre-tiles://src1/tiles/raster/3/4/5" });
        expect(asArray(res.data)).toEqual([1, 2, 3]);
        expect(f).toHaveBeenCalledTimes(1);
    });

    it("answers null for a stored empty tile, without the network", async () => {
        const f = fakeFetch({ [`${LOCAL}${ROOT}/src1/tiles/raster/3/4/5`]: bytes() });
        const res = await handler(f)({ url: "erplibre-tiles://src1/tiles/raster/3/4/5" });
        expect(res.data).toBeNull();
        expect(f).toHaveBeenCalledTimes(1);
    });

    it("fetches a missing tile from the original template with z/x/y filled", async () => {
        const f = fakeFetch({}, { "https://tiles.example.org/3/4/5.png": bytes(9) });
        const res = await handler(f)({ url: "erplibre-tiles://src1/tiles/raster/3/4/5" });
        expect(asArray(res.data)).toEqual([9]);
        expect(f.mock.calls.map((c) => String(c[0]))).toEqual([
            `${LOCAL}${ROOT}/src1/tiles/raster/3/4/5`,
            "https://tiles.example.org/3/4/5.png",
        ]);
    });

    it("falls back to the network when the local read throws", async () => {
        const f = vi.fn(async (input: RequestInfo | URL) => {
            if (String(input).startsWith(LOCAL)) throw new TypeError("Failed to fetch");
            return new Response(bytes(7), { status: 200 });
        });
        const res = await handler(f as any)({ url: "erplibre-tiles://src1/tiles/raster/3/4/5" });
        expect(asArray(res.data)).toEqual([7]);
    });

    it("maps a glyph range to its local file, then to the glyph template", async () => {
        const url = "erplibre-tiles://src1/glyphs/Invented Sans Bold/0-255.pbf";
        const local = fakeFetch({ [`${LOCAL}${ROOT}/src1/glyphs/Invented Sans Bold/0-255.pbf`]: bytes(4) });
        expect(asArray((await handler(local)({ url })).data)).toEqual([4]);

        const remote = fakeFetch({}, { "https://fonts.example.org/Invented Sans Bold/0-255.pbf": bytes(5) });
        expect(asArray((await handler(remote)({ url })).data)).toEqual([5]);
    });

    it("maps a sprite file to its local file, then to the sprite base plus suffix", async () => {
        const url = "erplibre-tiles://src1/sprite/sprite@2x.json";
        const local = fakeFetch({ [`${LOCAL}${ROOT}/src1/sprite/sprite@2x.json`]: bytes(6) });
        expect(asArray((await handler(local)({ url })).data)).toEqual([6]);

        const remote = fakeFetch({}, { "https://sprites.example.org/base/sprite@2x.json": bytes(8) });
        expect(asArray((await handler(remote)({ url })).data)).toEqual([8]);
    });

    it("answers null when the network has no such tile (404)", async () => {
        const f = fakeFetch({});
        const res = await handler(f)({ url: "erplibre-tiles://src1/tiles/raster/3/4/5" });
        expect(res.data).toBeNull();
    });

    it("rejects on any other network error status", async () => {
        const f = vi.fn(async (input: RequestInfo | URL) =>
            String(input).startsWith(LOCAL)
                ? new Response(null, { status: 404 })
                : new Response(null, { status: 503 }),
        );
        await expect(
            handler(f as any)({ url: "erplibre-tiles://src1/tiles/raster/3/4/5" }),
        ).rejects.toThrow("503");
    });

    it("rejects a missing file that has no template", async () => {
        const f = fakeFetch({});
        await expect(
            handler(f)({ url: "erplibre-tiles://other/tiles/raster/3/4/5" }),
        ).rejects.toThrow();
        expect(f).toHaveBeenCalledTimes(1);
    });

    it("rejects a path that climbs out of the root without reading it", async () => {
        const f = fakeFetch({});
        await expect(
            handler(f)({ url: "erplibre-tiles://src1/glyphs/../../secret/0-255.pbf" }),
        ).rejects.toThrow();
        expect(f).not.toHaveBeenCalled();
    });

    it("rejects a percent-encoded or otherwise disguised escape without reading it", async () => {
        const f = fakeFetch({});
        for (const rest of [
            "glyphs/%2e%2e/%2E%2E/shared_prefs/x/0-255.pbf",
            "glyphs/.%2e/x/0-255.pbf",
            "tiles/a%2F..%2F..%2Fdatabases/1/2/3",
            "tiles/a%5c..%5cdb/1/2/3",
            "glyphs/a\\..\\b/0-255.pbf",
            "glyphs/%252e%252e/0-255.pbf",
            "glyphs/./0-255.pbf",
            "tiles/raster/3/4/5?x=1",
            "tiles/raster/3/4/5#x",
            "glyphs/a%00b/0-255.pbf",
            "glyphs/%E0%A4%A/0-255.pbf",
        ]) {
            await expect(handler(f)({ url: `erplibre-tiles://src1/${rest}` }), rest).rejects.toThrow("invalid path");
        }
        expect(f).not.toHaveBeenCalled();
    });

    it("reads a font stack sent with percent-encoded spaces at its plain path", async () => {
        const f = fakeFetch({ [`${LOCAL}${ROOT}/src1/glyphs/Invented%20Sans/0-255.pbf`]: bytes(4) });
        const res = await handler(f)({ url: "erplibre-tiles://src1/glyphs/Invented%20Sans/0-255.pbf" });
        expect(asArray(res.data)).toEqual([4]);
    });

    describe("answers in the shape of the request type", () => {
        const SPRITE = '{"invented-icon":{"width":12,"height":12,"x":0,"y":0,"pixelRatio":2}}';
        const spriteJson = JSON.parse(SPRITE);
        const tile = "erplibre-tiles://src1/tiles/raster/3/4/5";
        const localTile = `${LOCAL}${ROOT}/src1/tiles/raster/3/4/5`;

        it("parses a stored sprite index for a json request", async () => {
            const url = "erplibre-tiles://src1/sprite/sprite@2x.json";
            const f = fakeFetch({ [`${LOCAL}${ROOT}/src1/sprite/sprite@2x.json`]: text(SPRITE) });
            const res = await handler(f)({ url, type: "json" });
            expect(res.data).toEqual(spriteJson);
        });

        it("parses a sprite index from the network for a json request", async () => {
            const url = "erplibre-tiles://src1/sprite/sprite.json";
            const f = fakeFetch({}, { "https://sprites.example.org/base/sprite.json": text(SPRITE) });
            const res = await handler(f)({ url, type: "json" });
            expect(res.data).toEqual(spriteJson);
        });

        it("keeps bytes for image and arrayBuffer requests", async () => {
            const f = fakeFetch({ [localTile]: bytes(1, 2) });
            expect(asArray((await handler(f)({ url: tile, type: "image" })).data)).toEqual([1, 2]);
            expect(asArray((await handler(f)({ url: tile, type: "arrayBuffer" })).data)).toEqual([1, 2]);
        });

        it("answers null for a stored empty file on an arrayBuffer request", async () => {
            const f = fakeFetch({ [localTile]: bytes() });
            expect((await handler(f)({ url: tile, type: "arrayBuffer" })).data).toBeNull();
        });

        it("rejects a stored empty file on an image request, without the network", async () => {
            const f = fakeFetch({ [localTile]: bytes() });
            await expect(handler(f)({ url: tile, type: "image" })).rejects.toThrow("no image");
            expect(f).toHaveBeenCalledTimes(1);
        });

        it("answers null for a network 404 on an arrayBuffer request", async () => {
            const f = fakeFetch({});
            expect((await handler(f)({ url: tile, type: "arrayBuffer" })).data).toBeNull();
        });

        it("rejects a network 204 or 404 on an image request", async () => {
            const missing = fakeFetch({});
            await expect(handler(missing)({ url: tile, type: "image" })).rejects.toThrow("no image");

            const empty = vi.fn(async (input: RequestInfo | URL) =>
                String(input).startsWith(LOCAL)
                    ? new Response(null, { status: 404 })
                    : new Response(null, { status: 204 }),
            );
            await expect(handler(empty as any)({ url: tile, type: "image" })).rejects.toThrow("no image");
        });
    });
});
