import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

// @capacitor/geolocation has no vitest alias; map_component imports it.
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: {
        requestPermissions: vi.fn(),
        watchPosition: vi.fn(),
        clearWatch: vi.fn(async () => undefined),
    },
}));
vi.mock("@capacitor/app", () => ({
    App: { addListener: vi.fn(async () => ({ remove: vi.fn(async () => undefined) })) },
}));

import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
    activeMap,
    forgetSourceStyle,
    MapComponent,
    STYLE_FETCH_TIMEOUT_MS,
} from "../components/map/map_component";
import { MapZonesComponent } from "../components/map/zones/map_zones_component";
import { NoteEntryTrackComponent } from "../components/note_entry/track/note_entry_track_component";
import { PRESET_SOURCES } from "../services/map/mapSources";
import { fallbackStyle } from "../services/map/mapStyle";
import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";

const STYLE_URL = PRESET_SOURCES.find((s) => s.id === "openfreemap")!.url;
const STORED_STYLE_URL = "/tiles/openfreemap/style/style.json";
const REAL_STYLE = { version: 8, sources: {}, layers: [] };
const STORED_STYLE = { version: 8, sources: {}, layers: [{ id: "stored", type: "background" }] };

/** A map store whose active source is `activeId`, among the presets. */
function fakeMapStore(activeId = "openfreemap") {
    return {
        getActiveSourceId: vi.fn(async () => activeId),
        listSources: vi.fn(async () => PRESET_SOURCES.map((s) => ({ ...s }))),
        listZones: vi.fn(async () => []),
    };
}

/** A fetch that rejects every request as a device without network does. */
const offlineFetch = () => vi.fn(async () => {
    throw new TypeError("Failed to fetch");
});

/** A fetch that answers `body` to every request. */
const answering = (body: object) => vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => JSON.parse(JSON.stringify(body)),
}));

beforeEach(() => {
    forgetSourceStyle("openfreemap");
    forgetSourceStyle("osm");
    __setPluginMock("MapTiles", {
        getRoot: async () => ({ path: "/tiles" }),
        addListener: async () => ({ remove: async () => undefined }),
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    __clearPluginMocks();
});

describe("activeMap", () => {
    it("without network nor stored style, resolves the plain fallback", async () => {
        vi.stubGlobal("fetch", offlineFetch());
        const map = await activeMap(fakeMapStore());
        expect(map.fallback).toBe(true);
        expect(map.source.id).toBe("openfreemap");
        expect(map.style).toEqual(fallbackStyle());
    });

    it("a fallback is not kept: the next call with network gets the real style", async () => {
        vi.stubGlobal("fetch", offlineFetch());
        expect((await activeMap(fakeMapStore())).fallback).toBe(true);
        vi.stubGlobal("fetch", answering(REAL_STYLE));
        const map = await activeMap(fakeMapStore());
        expect(map.fallback).toBe(false);
        expect(map.style).toEqual(REAL_STYLE);
    });

    it("a stalled network falls back to the stored style after the timeout", async () => {
        vi.useFakeTimers();
        const fetch = vi.fn((url: string, init?: RequestInit) => {
            if (url === STORED_STYLE_URL) {
                return Promise.resolve({ ok: true, status: 200, json: async () => STORED_STYLE });
            }
            return new Promise((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
            });
        });
        vi.stubGlobal("fetch", fetch);
        let settled: { style: object; fallback: boolean } | null = null;
        const pending = activeMap(fakeMapStore()).then((m) => {
            settled = m;
        });
        await vi.advanceTimersByTimeAsync(STYLE_FETCH_TIMEOUT_MS - 1);
        expect(settled).toBeNull();
        await vi.advanceTimersByTimeAsync(1);
        await pending;
        expect(settled!.fallback).toBe(false);
        expect(settled!.style).toEqual(STORED_STYLE);
        expect(fetch.mock.calls.map((c) => c[0])).toEqual([STYLE_URL, STORED_STYLE_URL]);
    });

    it("the raster source never falls back", async () => {
        const fetch = offlineFetch();
        vi.stubGlobal("fetch", fetch);
        const map = await activeMap(fakeMapStore("osm"));
        expect(map.fallback).toBe(false);
        expect(map.source.id).toBe("osm");
        expect(fetch).not.toHaveBeenCalled();
    });

    it("the fallback has a background layer and nothing to fetch", () => {
        const style: any = fallbackStyle();
        expect(style).toEqual({
            version: 8,
            sources: {},
            layers: [{ id: "fallback-background", type: "background", paint: { "background-color": "#e6e2d8" } }],
        });
        expect(style.glyphs).toBeUndefined();
        expect(style.sprite).toBeUndefined();
        expect(fallbackStyle()).not.toBe(style);
    });
});

describe("Maps screen", () => {
    function makeScreen() {
        const c = new (MapComponent as any)();
        c.env = { mapStore: fakeMapStore() };
        c.state = { viewVersion: 0, styleError: false, basemapMissing: false };
        c.destroyed = false;
        return c;
    }

    it("keeps its view on a fallback and shows the banner", async () => {
        const c = makeScreen();
        vi.stubGlobal("fetch", offlineFetch());
        await c.loadSource();
        expect(c.state.basemapMissing).toBe(true);
        expect(c.state.styleError).toBe(false);
        expect(c.hasView()).toBe(true);
        expect(c.state.viewVersion).toBeGreaterThan(0);

        vi.stubGlobal("fetch", answering(REAL_STYLE));
        await c.loadSource();
        expect(c.state.basemapMissing).toBe(false);
        expect(c.style).toEqual(REAL_STYLE);
    });

    it("the template shows the banner over the mounted view, outside the style error branch", () => {
        const source = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "..", "components", "map", "map_component.ts"),
            "utf8",
        );
        const banner = '<p t-if="state.basemapMissing" class="map-component__banner" role="status" t-esc="t(\'map.basemap_offline\')"/>';
        expect(source).toContain(banner);
        const errorLine = source.split("\n").find((l) => l.includes('t-elif="state.styleError"'))!;
        expect(errorLine).not.toContain("basemap");
        // The banner follows the view / error / loading chain, so it is its own element.
        expect(source.indexOf(banner)).toBeGreaterThan(source.indexOf(errorLine));
        expect(source.indexOf(banner)).toBeLessThan(source.indexOf('<div class="map-component__float">'));
    });

    it("names the offline basemap in both languages", () => {
        expect(fr["map.basemap_offline"]).toBe(
            "Fond de carte indisponible hors ligne : la position et les traces restent affichées.",
        );
        expect(en["map.basemap_offline"]).toBe("Basemap unavailable offline: the position and tracks are still shown.");
        expect(fr["map.source.download_none"]).toBe("En ligne seulement : aucune zone hors ligne");
        expect(en["map.source.download_none"]).toBe("Online only: no offline zone");
    });
});

describe("zones screen", () => {
    it("refuses a fallback: a zone cannot be planned without the source's tile layers", async () => {
        const c = new (MapZonesComponent as any)();
        c.env = { mapStore: fakeMapStore() };
        c.state = {
            viewVersion: 0,
            styleError: false,
            frame: null,
            minZ: 0,
            maxZ: 0,
            minTouched: false,
            plan: null,
            name: "",
            zones: [],
            sourceNames: {},
            running: {},
            assetsRunning: {},
            message: "",
        };
        vi.stubGlobal("fetch", offlineFetch());
        await c.init();
        expect(c.state.styleError).toBe(true);
        expect(c.hasView()).toBe(false);
    });
});

describe("track preview", () => {
    it("draws on the fallback", async () => {
        const p0 = { seq: 0, t: 0, lat: 46.8, lon: -71.2, alt: null, acc: 5, speed: null, segment: 0 };
        const p1 = { ...p0, seq: 1, t: 1000, lat: 46.801 };
        const c = new (NoteEntryTrackComponent as any)();
        c.props = {
            id: "e1",
            params: {
                name: "Trace",
                state: "done",
                startedAt: 0,
                endedAt: 1000,
                distanceM: 111,
                elapsedS: 1,
                movingS: 1,
                pointCount: 2,
                bbox: null,
            },
        };
        c.env = { mapStore: fakeMapStore(), trackStore: { listPoints: async () => [p0, p1] } };
        c.state = { viewVersion: 0, loading: true, busy: false, message: "" };
        vi.stubGlobal("fetch", offlineFetch());
        await c.load();
        expect(c.hasPreview()).toBe(true);
        expect(c.style).toEqual(fallbackStyle());
    });
});
