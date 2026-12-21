import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @capacitor/geolocation has no vitest alias; map_component imports it.
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: {
        requestPermissions: vi.fn(),
        watchPosition: vi.fn(),
        clearWatch: vi.fn(async () => undefined),
    },
}));

/** The Capacitor App listeners the screen registered, by event name. */
const appListeners = vi.hoisted(() => new Map<string, () => void>());
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (name: string, fn: () => void) => {
            appListeners.set(name, fn);
            return { remove: vi.fn(async () => undefined) };
        }),
    },
}));

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Geolocation } from "@capacitor/geolocation";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { BackEntry } from "../components/chat/chatBackEntry";
import { FIX_STALE_MS, fixOf, MapComponent } from "../components/map/map_component";
import { Events } from "../constants/events";
import { CompassRoseComponent } from "../components/map/measures/compass_rose_component";
import { MapViewComponent } from "../components/map/map_view/map_view_component";
import { BUILTIN_PROFILES } from "../services/map/mapProfiles";

/** The page as the screen reads it: `hidden` is flipped by the tests. */
let doc: { hidden: boolean; addEventListener: any; removeEventListener: any };
/** The watch callback the screen registered last. */
let watchCb: ((pos: unknown) => void) | null;
/** The compass `heading` listener the screen registered last. */
let compassCb: ((e: unknown) => void) | null;
let compass: Record<string, any>;
let handle: { remove: any };

/** A Position as the plugin sends it; `coords` fields override the defaults. */
function position(coords: Record<string, unknown> = {}) {
    return {
        timestamp: Date.now(),
        coords: {
            latitude: 46.8,
            longitude: -71.2,
            accuracy: 5,
            altitude: 100,
            altitudeAccuracy: 3,
            speed: null,
            heading: null,
            course: null,
            ...coords,
        },
    };
}

/** A compass event pointing `deg` from magnetic north. */
function heading(deg: number) {
    return { magneticDeg: deg, accuracy: "high", accuracyRad: 0.1 };
}

/** Resolves once every pending promise callback has run. */
const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
};

function make() {
    const c = new (MapComponent as any)();
    c.env = {
        mapStore: {
            listProfiles: vi.fn(async () => BUILTIN_PROFILES.map((p) => ({ ...p }))),
            getActiveProfileId: vi.fn(async () => "walk"),
            setActiveProfileId: vi.fn(async () => undefined),
            getNorth: vi.fn(async () => "true"),
            getMeasuresCollapsed: vi.fn(async () => false),
            setMeasuresCollapsed: vi.fn(async () => undefined),
        },
    };
    c.state = {
        viewVersion: 0,
        styleError: false,
        position: null,
        follow: true,
        recorder: "idle",
        liveStats: "",
        tracks: [],
        selectedId: null,
        busy: false,
        message: "",
        locked: false,
        lockSettings: { enabled: true, releaseOnSleep: true },
        profiles: [],
        profileId: "walk",
        profilesOpen: false,
        northRequest: 0,
        north: "true",
        compassAccuracy: null,
        fixStale: false,
        measuresCollapsed: false,
    };
    return c;
}

/** Counts every assignment of `state[key]`. */
function countWrites(c: any, key: string): { count: number } {
    const counter = { count: 0 };
    let value = c.state[key];
    Object.defineProperty(c.state, key, {
        get: () => value,
        set: (v) => {
            counter.count++;
            value = v;
        },
    });
    return counter;
}

beforeEach(() => {
    doc = { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal("document", doc);
    watchCb = null;
    compassCb = null;
    vi.mocked(Geolocation.watchPosition).mockReset();
    vi.mocked(Geolocation.clearWatch).mockClear();
    vi.mocked(Geolocation.watchPosition).mockImplementation(async (_opts: any, cb: any) => {
        watchCb = cb;
        return "watch-1";
    });
    handle = { remove: vi.fn(async () => undefined) };
    compass = {
        isAvailable: vi.fn(async () => ({ available: true })),
        start: vi.fn(async () => undefined),
        stop: vi.fn(async () => undefined),
        declination: vi.fn(async () => ({ declinationDeg: 0 })),
        addListener: vi.fn(async (_name: string, cb: (e: unknown) => void) => {
            compassCb = cb;
            return handle;
        }),
    };
    __setPluginMock("Compass", compass);
    appListeners.clear();
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    __clearPluginMocks();
});
/** The profile `id` made active, with the three built-in profiles listed. */
function useProfile(c: any, id: string): void {
    c.state.profiles = BUILTIN_PROFILES.map((p) => ({ ...p }));
    c.state.profileId = id;
}

/** The value shown by the cell `id` of the banner; undefined when absent. */
function value(c: any, id: string): string | undefined {
    return c.measures().find((cell: any) => cell.id === id)?.value;
}

/** A compass event of the given accuracy. */
function accuracyEvent(accuracy: string) {
    return { magneticDeg: 10, accuracy, accuracyRad: 0.1 };
}

describe("Maps screen measures banner", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    it("lists the active profile's measures in its order", () => {
        const c = make();
        expect(c.measures()).toEqual([]);
        useProfile(c, "car");
        c.onFix(fixOf(position({ speed: 10, course: 90, altitude: 100, altitudeAccuracy: 3 }) as any));
        c.state.position = { ...c.state.position, heading: 90 };
        const cells = c.measures();
        expect(cells.map((cell: any) => cell.id)).toEqual(["speed", "heading", "altitude"]);
        expect(cells.map((cell: any) => cell.value)).toEqual(["36", "90°", "100"]);
    });

    it("shows — until a speed was seen, then 0 at a standstill", () => {
        const c = make();
        useProfile(c, "walk");
        c.onFix(fixOf(position({ speed: 0, course: null }) as any));
        expect(value(c, "speed")).toBe("—");
        c.onFix(fixOf(position({ speed: 5, course: 10 }) as any));
        expect(value(c, "speed")).toBe("18");
        c.onFix(fixOf(position({ speed: 0, course: null }) as any));
        expect(value(c, "speed")).toBe("0");
    });

    it("shows — once the fix is stale", () => {
        const c = make();
        useProfile(c, "walk");
        c.onFix(fixOf(position({ speed: 10, course: 90, altitude: 100 }) as any));
        expect(value(c, "speed")).toBe("36");
        expect(value(c, "altitude")).toBe("100");
        vi.advanceTimersByTime(FIX_STALE_MS - 1);
        expect(c.state.fixStale).toBe(false);
        vi.advanceTimersByTime(2);
        expect(c.state.fixStale).toBe(true);
        expect(value(c, "speed")).toBe("—");
        expect(value(c, "altitude")).toBe("—");
        c.onFix(fixOf(position({ speed: 10, course: 90, altitude: 100 }) as any));
        expect(c.state.fixStale).toBe(false);
        expect(value(c, "speed")).toBe("36");
    });

    it("restarts the stale delay at each fix and clears it at teardown", () => {
        const c = make();
        c.onFix(fixOf(position() as any));
        vi.advanceTimersByTime(FIX_STALE_MS - 1);
        c.onFix(fixOf(position() as any));
        vi.advanceTimersByTime(FIX_STALE_MS - 1);
        expect(c.state.fixStale).toBe(false);
        c.teardown();
        vi.advanceTimersByTime(FIX_STALE_MS * 2);
        expect(c.state.fixStale).toBe(false);
    });

    it("shows magnetic degrees when north is magnetic", () => {
        const c = make();
        useProfile(c, "walk");
        c.state.north = "magnetic";
        c.declinationDeg = -14;
        c.state.position = { lat: 0, lon: 0, acc: 5, heading: 10 };
        const cell = c.measures().find((m: any) => m.id === "heading");
        expect(cell.value).toBe("24°");
        expect(cell.cardinal).toBe("NE");
    });

    it("adds the trip measures while recording", () => {
        const c = make();
        useProfile(c, "walk");
        expect(c.measures().map((m: any) => m.id)).toEqual(["speed", "heading", "altitude"]);
        c.session = {
            stats: {
                distanceM: 1234,
                elapsedS: 65,
                movingS: 60,
                avgSpeedMps: 1.2,
                paceSPerKm: null,
                bbox: null,
                startedAt: null,
                endedAt: null,
            },
            points: [],
        };
        expect(value(c, "distance")).toBe("1.23");
        expect(value(c, "elapsed")).toBe("0:01:05");
    });

    it("writes the compass accuracy only when it changes", () => {
        const c = make();
        const writes = countWrites(c, "compassAccuracy");
        c.onCompass(accuracyEvent("high"));
        c.onCompass(accuracyEvent("high"));
        c.onCompass(accuracyEvent("low"));
        expect(writes.count).toBe(2);
        expect(c.state.compassAccuracy).toBe("low");
    });

    it("flags a weak compass only while it gives the heading", () => {
        const c = make();
        c.state.compassAccuracy = "low";
        expect(c.compassWeak()).toBe(false);
        c.smoother = { source: "compass", smoother: null };
        expect(c.compassWeak()).toBe(true);
        c.state.compassAccuracy = "high";
        expect(c.compassWeak()).toBe(false);
    });

    it("stores the banner folded", async () => {
        const c = make();
        c.onMeasuresToggle();
        expect(c.state.measuresCollapsed).toBe(true);
        expect(c.env.mapStore.setMeasuresCollapsed).toHaveBeenCalledWith(true);
        c.onMeasuresToggle();
        expect(c.state.measuresCollapsed).toBe(false);
        expect(c.env.mapStore.setMeasuresCollapsed).toHaveBeenLastCalledWith(false);
    });

    it("keeps the banner state when its write is refused", async () => {
        const c = make();
        c.env.mapStore.setMeasuresCollapsed = vi.fn(async () => {
            throw new Error("refused");
        });
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        c.onMeasuresToggle();
        await flush();
        expect(c.state.measuresCollapsed).toBe(true);
        expect(warn).toHaveBeenCalled();
    });

    it("reads the north and the folded banner", async () => {
        const c = make();
        c.env.mapStore.getNorth = vi.fn(async () => "magnetic");
        c.env.mapStore.getMeasuresCollapsed = vi.fn(async () => true);
        await c.loadMeasurePrefs();
        expect(c.state.north).toBe("magnetic");
        expect(c.state.measuresCollapsed).toBe(true);
    });

    it("a failed prefs read keeps the profiles", async () => {
        const c = make();
        c.env.mapStore.getMeasuresCollapsed = vi.fn(async () => {
            throw new Error("db closed");
        });
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await c.loadProfiles();
        await c.loadMeasurePrefs();
        expect(c.state.profiles).toHaveLength(3);
        expect(c.state.measuresCollapsed).toBe(false);
    });

    it("opens and closes the dashboard", () => {
        const c = make();
        c.state.dashboardOpen = false;
        c.state.profilesOpen = true;
        c.onDashboardOpen();
        expect(c.state.dashboardOpen).toBe(true);
        expect(c.state.profilesOpen).toBe(false);
        c.onDashboardClose();
        expect(c.state.dashboardOpen).toBe(false);
    });

    it("gives the dashboard a heading even when the profile lists none", () => {
        const c = make();
        expect(c.dashboardCells()).toEqual([]);
        c.state.profiles = [{ ...BUILTIN_PROFILES[0], measures: ["speed"] }];
        c.state.profileId = BUILTIN_PROFILES[0].id;
        c.state.position = { lat: 0, lon: 0, acc: 5, heading: 45 };
        expect(c.measures().map((m: any) => m.id)).toEqual(["speed"]);
        const heading = c.dashboardHeading();
        expect(heading.id).toBe("heading");
        expect(heading.value).toBe("45°");
        expect(heading.cardinal).toBe("NE");
        expect(c.dashboardCells().map((m: any) => m.id)).toEqual(["speed", "altitude"]);
    });

    it("shows altitude and every trip stat on the dashboard whatever the profile", () => {
        const c = make();
        useProfile(c, "bike");
        c.session = {
            stats: {
                distanceM: 1234,
                elapsedS: 65,
                movingS: 60,
                avgSpeedMps: 1.2,
                paceSPerKm: null,
                bbox: null,
                startedAt: null,
                endedAt: null,
            },
            points: [],
        };
        const ids = c.dashboardCells().map((m: any) => m.id);
        expect(ids).toEqual(["speed", "distance", "elapsed", "avgSpeed", "altitude", "moving", "maxSpeed"]);
        expect(ids).toContain("altitude");
        expect(ids).toContain("moving");
        expect(ids).toContain("maxSpeed");
        expect(ids).not.toContain("heading");
        expect(c.measures().map((m: any) => m.id)).toEqual(["speed", "heading", "distance", "elapsed", "avgSpeed"]);
    });

    it("freezes the position given to the map view while the dashboard is open", () => {
        const source = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "..", "components", "map", "map_component.ts"),
            "utf8",
        );
        const view = source.slice(source.indexOf("<MapViewComponent"), source.indexOf("onGesture.bind"));
        expect(view).toContain('position="viewPosition()"');
        expect(view).not.toContain('position="state.position"');

        const c = make();
        useProfile(c, "car");
        c.state.dashboardOpen = false;
        const before = { lat: 46.8, lon: -71.2, acc: 5, heading: 10 };
        c.state.position = before;
        expect(c.viewPosition()).toBe(before);
        c.onDashboardOpen();
        const seen = [c.viewPosition()];
        for (let i = 1; i <= 5; i++) {
            c.state.position = { lat: 46.8 + i / 1000, lon: -71.2, acc: 5, heading: 10 + 5 * i };
            seen.push(c.viewPosition());
        }
        expect(seen).toEqual([null, null, null, null, null, null]);
        // The dashboard still reads the live position.
        expect(c.dashboardHeading().value).toBe("35°");
        c.onDashboardClose();
        expect(c.viewPosition()).toBe(c.state.position);
    });

    it("the frozen position stops the camera, which catches up in one ease on close", () => {
        const map = { easeTo: vi.fn(), fitBounds: vi.fn(), resetNorth: vi.fn(), getZoom: () => 16, getBearing: () => 0 };
        const view = new (MapViewComponent as any)();
        const camera = { icon: "car", pitch: 60, align: "heading", followZoom: null };
        const lines = [{ id: "live", live: true, geojson: { type: "LineString", coordinates: [[-71.2, 46.8]] } }];
        view.props = { follow: true, camera, lines, position: { lat: 46.8, lon: -71.2, acc: 5, heading: 10 } };
        view.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledTimes(1);
        // Dashboard open: the screen gives the view no position.
        view.props = { ...view.props, position: null };
        for (let i = 0; i < 20; i++) view.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledTimes(1);
        expect(map.fitBounds).not.toHaveBeenCalled();
        // Dashboard closed: one ease to where the device is now.
        view.props = { ...view.props, position: { lat: 46.81, lon: -71.2, acc: 5, heading: 90 } };
        view.syncCamera(map);
        view.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledTimes(2);
        expect(map.easeTo.mock.calls[1][0]).toMatchObject({ center: [-71.2, 46.81], bearing: 90 });
    });

    it("calibrate leaves the dashboard entry before navigating", () => {
        const c = make();
        const leaveAll = vi.spyOn(BackEntry, "leaveAll").mockImplementation((then) => then());
        c.env.eventBus = { trigger: vi.fn() };
        c.onCalibrate();
        expect(leaveAll).toHaveBeenCalledTimes(1);
        expect(c.env.eventBus.trigger).toHaveBeenCalledWith(Events.ROUTER_NAVIGATION, { url: "/map/compass" });
        expect(leaveAll.mock.invocationCallOrder[0])
            .toBeLessThan(c.env.eventBus.trigger.mock.invocationCallOrder[0]);
    });

    it("turns the rose needle", () => {
        const rose = new (CompassRoseComponent as any)();
        rose.props = { deg: 90 };
        expect(rose.needleTransform()).toBe("rotate(90 50 50)");
        rose.props = { deg: null };
        expect(rose.needleTransform()).toBe("");
    });
});
