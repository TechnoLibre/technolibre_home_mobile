import { describe, expect, it } from "vitest";
import {
    DEFAULT_CUSTOM_LIMITS,
    DEFAULT_SOURCE_ID,
    PRESET_SOURCES,
    sourceDataChanged,
    validateSource,
    type MapSource,
} from "../services/map/mapSources";
import {
    OFFLINE_SCHEME,
    offlineStyle,
    rasterStyle,
    resolveVectorStyle,
} from "../services/map/mapStyle";

const custom = (over: Partial<MapSource> = {}): MapSource => ({
    id: "c1",
    name: "Mine",
    kind: "raster",
    url: "https://example.org/{z}/{x}/{y}.png",
    attribution: "x",
    maxZoom: 18,
    download: { ...DEFAULT_CUSTOM_LIMITS },
    preset: false,
    ...over,
});

describe("presets", () => {
    it("validate and expose the documented limits", () => {
        for (const s of PRESET_SOURCES) {
            expect(validateSource(s)).toEqual({ ok: true });
        }
        const ofm = PRESET_SOURCES.find((s) => s.id === DEFAULT_SOURCE_ID)!;
        expect(ofm.kind).toBe("vector");
        expect(ofm.url).toBe("https://tiles.openfreemap.org/styles/liberty");
        expect(ofm.maxZoom).toBe(14);
        expect(ofm.download).toEqual({
            maxTiles: 3000,
            maxBytes: 50_000_000,
            maxParallel: 4,
        });
        const osm = PRESET_SOURCES.find((s) => s.id === "osm")!;
        expect(osm.kind).toBe("raster");
        expect(osm.maxZoom).toBe(19);
        expect(osm.download).toBeNull();
        expect(DEFAULT_CUSTOM_LIMITS).toEqual({
            maxTiles: 20000,
            maxBytes: 500_000_000,
            maxParallel: 8,
        });
    });
});

describe("validateSource", () => {
    it("rejects http", () => {
        expect(validateSource(custom({ url: "http://example.org/{z}/{x}/{y}" }))).toEqual({
            ok: false,
            error: "url_https",
        });
    });
    it("rejects a raster template without {y}", () => {
        expect(validateSource(custom({ url: "https://example.org/{z}/{x}.png" }))).toEqual({
            ok: false,
            error: "url_template",
        });
    });
    it("does not require a template for a vector style URL", () => {
        expect(
            validateSource(custom({ kind: "vector", url: "https://example.org/style.json" })),
        ).toEqual({ ok: true });
    });
    it("rejects an empty name, a bad zoom and bad limits", () => {
        expect(validateSource(custom({ name: "  " }))).toEqual({ ok: false, error: "name" });
        expect(validateSource(custom({ maxZoom: 23 }))).toEqual({ ok: false, error: "max_zoom" });
        expect(validateSource(custom({ maxZoom: -1 }))).toEqual({ ok: false, error: "max_zoom" });
        expect(
            validateSource(custom({ download: { maxTiles: 0, maxBytes: 5, maxParallel: 1 } })),
        ).toEqual({ ok: false, error: "limits" });
        expect(
            validateSource(custom({ download: { maxTiles: 1.5, maxBytes: 5, maxParallel: 1 } })),
        ).toEqual({ ok: false, error: "limits" });
    });
    it("rejects a malformed URL", () => {
        expect(validateSource(custom({ url: "not a url" }))).toEqual({
            ok: false,
            error: "url_https",
        });
    });
});

describe("rasterStyle", () => {
    it("builds a v8 style with one raster source and layer", () => {
        const osm = PRESET_SOURCES.find((s) => s.id === "osm")!;
        const st: any = rasterStyle(osm);
        expect(st.version).toBe(8);
        const srcs = Object.values(st.sources) as any[];
        expect(srcs).toHaveLength(1);
        expect(srcs[0].type).toBe("raster");
        expect(srcs[0].tiles[0]).toBe("https://tile.openstreetmap.org/{z}/{x}/{y}.png");
        expect(srcs[0].tileSize).toBe(256);
        expect(srcs[0].maxzoom).toBe(19);
        expect(st.sources.raster).toBeDefined();
        expect(st.layers).toHaveLength(1);
        expect(st.layers[0].type).toBe("raster");
        expect(st.layers[0].source).toBe("raster");
    });
});

describe("resolveVectorStyle", () => {
    it("inlines TileJSON tiles and drops the url", async () => {
        const calls: string[] = [];
        const fetchJson = async (url: string) => {
            calls.push(url);
            if (url === "https://example.org/style") {
                return {
                    version: 8,
                    sources: {
                        openmaptiles: {
                            type: "vector",
                            url: "https://example.org/planet",
                        },
                        img: { type: "raster", tiles: ["https://example.org/r/{z}/{x}/{y}.png"] },
                    },
                    layers: [],
                };
            }
            return {
                tiles: ["https://example.org/t/{z}/{x}/{y}.pbf"],
                minzoom: 0,
                maxzoom: 14,
                attribution: "attr",
            };
        };
        const st: any = await resolveVectorStyle("https://example.org/style", fetchJson);
        const s = st.sources.openmaptiles;
        expect(s.url).toBeUndefined();
        expect(s.tiles).toEqual(["https://example.org/t/{z}/{x}/{y}.pbf"]);
        expect(s.maxzoom).toBe(14);
        expect(s.minzoom).toBe(0);
        expect(s.attribution).toBe("attr");
        expect(st.sources.img.tiles).toHaveLength(1);
        expect(calls).toEqual(["https://example.org/style", "https://example.org/planet"]);
    });
});

describe("offlineStyle", () => {
    const base = () => ({
        version: 8,
        glyphs: "https://example.org/fonts/{fontstack}/{range}.pbf",
        sprite: "https://example.org/sprites/liberty",
        sources: {
            openmaptiles: {
                type: "vector",
                tiles: ["https://example.org/t/{z}/{x}/{y}.pbf"],
                maxzoom: 14,
            },
        },
        layers: [],
    });

    it("rewrites tiles, glyphs and sprite and maps them back", () => {
        const input = base();
        const { style, templates } = offlineStyle(input, "ofm") as any;
        expect(OFFLINE_SCHEME).toBe("erplibre-tiles");
        expect(style.sources.openmaptiles.tiles).toEqual([
            "erplibre-tiles://ofm/tiles/openmaptiles/{z}/{x}/{y}",
        ]);
        expect(style.glyphs).toBe("erplibre-tiles://ofm/glyphs/{fontstack}/{range}.pbf");
        expect(style.sprite).toBe("erplibre-tiles://ofm/sprite/liberty");
        expect(templates).toEqual({
            "erplibre-tiles://ofm/tiles/openmaptiles/": "https://example.org/t/{z}/{x}/{y}.pbf",
            "erplibre-tiles://ofm/glyphs/": "https://example.org/fonts/{fontstack}/{range}.pbf",
            "erplibre-tiles://ofm/sprite/liberty": "https://example.org/sprites/liberty",
        });
        // The input is left untouched.
        expect(input.sources.openmaptiles.tiles[0]).toBe("https://example.org/t/{z}/{x}/{y}.pbf");
    });

    it("leaves on the network a style source whose name is not a plain file name", () => {
        const input: any = base();
        input.sources["a/../../databases"] = { type: "vector", tiles: ["https://example.org/x/{z}/{x}/{y}.pbf"] };
        input.sources["b?c#d"] = { type: "raster", tiles: ["https://example.org/y/{z}/{x}/{y}.png"] };
        const { style, templates } = offlineStyle(input, "ofm") as any;
        expect(style.sources["a/../../databases"].tiles).toEqual(["https://example.org/x/{z}/{x}/{y}.pbf"]);
        expect(style.sources["b?c#d"].tiles).toEqual(["https://example.org/y/{z}/{x}/{y}.png"]);
        expect(Object.keys(templates).filter((k) => k.includes("/tiles/"))).toEqual([
            "erplibre-tiles://ofm/tiles/openmaptiles/",
        ]);
    });

    it("names the sprite file from the URL path, `sprite` when that name is not plain", () => {
        const withQuery: any = { ...base(), sprite: "https://example.org/sprites/liberty?key=abc" };
        expect((offlineStyle(withQuery, "ofm").style as any).sprite).toBe("erplibre-tiles://ofm/sprite/liberty");
        const odd: any = { ...base(), sprite: "https://example.org/sprites/%2e%2e" };
        const { style, templates } = offlineStyle(odd, "ofm") as any;
        expect(style.sprite).toBe("erplibre-tiles://ofm/sprite/sprite");
        expect(templates["erplibre-tiles://ofm/sprite/sprite"]).toBe("https://example.org/sprites/%2e%2e");
    });

    it("names a raster source's tiles after its style source", () => {
        const osm = PRESET_SOURCES.find((s) => s.id === "osm")!;
        const { style, templates } = offlineStyle(rasterStyle(osm), "osm") as any;
        expect(style.sources.raster.tiles[0]).toBe("erplibre-tiles://osm/tiles/raster/{z}/{x}/{y}");
        expect(style.glyphs).toBeUndefined();
        expect(style.sprite).toBeUndefined();
        expect(templates["erplibre-tiles://osm/tiles/raster/"]).toBe(
            "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        );
    });
});

describe("sourceDataChanged", () => {
    it("is true for a new url or kind, false for name, attribution, zoom or limits", () => {
        const before = custom();
        expect(sourceDataChanged(before, custom({ url: "https://example.org/other/{z}/{x}/{y}.png" }))).toBe(true);
        expect(sourceDataChanged(before, custom({ kind: "vector" }))).toBe(true);
        expect(sourceDataChanged(before, custom({
            name: "Renamed",
            attribution: "y",
            maxZoom: 12,
            download: null,
        }))).toBe(false);
    });
});
