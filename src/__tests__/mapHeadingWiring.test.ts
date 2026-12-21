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

import { Geolocation } from "@capacitor/geolocation";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { FIX_STALE_MS, fixOf, MapComponent } from "../components/map/map_component";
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
    };
    return c;
}

/** Counts every assignment of `state.position`. */
function countPositionWrites(c: any): { count: number } {
    const counter = { count: 0 };
    let value = c.state.position;
    Object.defineProperty(c.state, "position", {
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

describe("fixOf", () => {
    it("fixOf keeps speed, course and altitude", () => {
        const fix = fixOf(position({ speed: 3, course: 90, altitude: 120 }) as any);
        expect(fix).toEqual({ lat: 46.8, lon: -71.2, acc: 5, speedMps: 3, courseDeg: 90, altitudeM: 120 });
    });

    it("fixOf treats Android's unknown speed and altitude as null", () => {
        const fix = fixOf(position({ speed: 0, course: null, altitudeAccuracy: null }) as any);
        expect(fix.speedMps).toBeNull();
        expect(fix.altitudeM).toBeNull();
    });

    it("fixOf keeps a zero speed that comes with a course", () => {
        expect(fixOf(position({ speed: 0, course: 45 }) as any).speedMps).toBe(0);
    });

    it("fixOf treats non-finite speed, course and altitude as null", () => {
        const fix = fixOf(position({ speed: NaN, course: Infinity, altitude: NaN }) as any);
        expect(fix.speedMps).toBeNull();
        expect(fix.courseDeg).toBeNull();
        expect(fix.altitudeM).toBeNull();
    });
});

describe("Maps screen heading", () => {
    it("asks fixes every second", async () => {
        const c = make();
        await c.startWatch();
        expect(Geolocation.watchPosition).toHaveBeenCalledWith(
            { enableHighAccuracy: true, interval: 1000, minimumUpdateInterval: 1000 },
            expect.any(Function),
        );
    });

    it("writes the heading at most every 100 ms", async () => {
        vi.useFakeTimers();
        const c = make();
        await c.startWatch();
        await c.startCompass();
        watchCb!(position());
        await flush();
        const writes = countPositionWrites(c);
        for (let i = 0; i < 50; i++) {
            if (i > 0) vi.advanceTimersByTime(20);
            compassCb!(heading(i));
        }
        expect(writes.count).toBeGreaterThan(0);
        expect(writes.count).toBeLessThanOrEqual(10);
        // The change held back at the end of the interval is written then.
        vi.advanceTimersByTime(100);
        expect(c.state.position.heading).toBeCloseTo(c.heading, 6);
    });

    it("does not rewrite the position for a heading that moved less than 1 degree", async () => {
        vi.useFakeTimers();
        const c = make();
        await c.startWatch();
        await c.startCompass();
        compassCb!(heading(10));
        watchCb!(position());
        await flush();
        const writes = countPositionWrites(c);
        for (let i = 0; i < 10; i++) {
            vi.advanceTimersByTime(200);
            compassCb!(heading(10.3));
        }
        expect(writes.count).toBe(0);
    });

    it("stops the compass when the page is hidden and restarts it when visible", async () => {
        const c = make();
        await c.startCompass();
        expect(compass.start).toHaveBeenCalledTimes(1);

        doc.hidden = true;
        c.visibilityChanged();
        expect(compass.stop).toHaveBeenCalledTimes(1);
        expect(handle.remove).toHaveBeenCalledTimes(1);

        doc.hidden = false;
        c.visibilityChanged();
        await flush();
        expect(compass.start).toHaveBeenCalledTimes(2);
        expect(compass.addListener).toHaveBeenCalledTimes(2);
    });

    it("never starts the compass when the page is hidden during isAvailable", async () => {
        let answer!: (v: { available: boolean }) => void;
        compass.isAvailable = vi.fn(() => new Promise((r) => (answer = r)));
        const c = make();
        const starting = c.startCompass();
        doc.hidden = true;
        answer({ available: true });
        await starting;
        expect(compass.start).not.toHaveBeenCalled();
        expect(compass.addListener).not.toHaveBeenCalled();

        doc.hidden = false;
        c.visibilityChanged();
        await flush();
        expect(compass.start).toHaveBeenCalledTimes(1);
    });

    it("stops the compass and removes its listener at teardown", async () => {
        const c = make();
        await c.startCompass();
        c.teardown();
        expect(compass.stop).toHaveBeenCalledTimes(1);
        expect(handle.remove).toHaveBeenCalledTimes(1);
    });

    it("uses the GPS course over the compass when moving", async () => {
        vi.useFakeTimers();
        const c = make();
        await c.startWatch();
        await c.startCompass();
        compassCb!(heading(10));
        watchCb!(position({ speed: 3, course: 90 }));
        await flush();
        for (let i = 1; i <= 50; i++) {
            vi.advanceTimersByTime(100);
            // The watch sends a fix every second.
            if (i % 10 === 0) watchCb!(position({ speed: 3, course: 90 }));
            compassCb!(heading(10));
        }
        vi.advanceTimersByTime(100);
        // Within the 1-degree step under which the shown heading is kept.
        expect(Math.abs(c.state.position.heading - 90)).toBeLessThan(1);
    });

    it("a GPS fix is stale after three fix intervals", () => {
        expect(FIX_STALE_MS).toBe(3000);
    });

    it("lets the compass take over from a stale GPS fix", async () => {
        vi.useFakeTimers();
        const c = make();
        await c.startWatch();
        await c.startCompass();
        watchCb!(position({ speed: 3, course: 90 }));
        await flush();
        expect(c.state.position.heading).toBeCloseTo(90, 6);
        vi.advanceTimersByTime(4000);
        for (let i = 0; i < 50; i++) {
            vi.advanceTimersByTime(100);
            compassCb!(heading(10));
        }
        vi.advanceTimersByTime(100);
        expect(Math.abs(c.state.position.heading - 10)).toBeLessThan(1);
    });

    it("forgets the GPS fix when the watch stops", async () => {
        vi.useFakeTimers();
        const c = make();
        await c.startWatch();
        await c.startCompass();
        watchCb!(position({ speed: 3, course: 90 }));
        await flush();
        doc.hidden = true;
        c.visibilityChanged();
        doc.hidden = false;
        c.visibilityChanged();
        await flush();
        expect(c.fix).toBeNull();
        // Well within FIX_STALE_MS of the fix: only the stop can drop it, so
        // the heading leaves the GPS course for the compass.
        for (let i = 0; i < 20; i++) {
            vi.advanceTimersByTime(100);
            compassCb!(heading(10));
        }
        vi.advanceTimersByTime(100);
        expect(c.state.position.heading).toBeLessThan(45);
    });

    it("turns the compass to true north with the declination", async () => {
        vi.useFakeTimers();
        compass.declination = vi.fn(async () => ({ declinationDeg: -14 }));
        const c = make();
        await c.startWatch();
        await c.startCompass();
        watchCb!(position());
        await flush();
        compassCb!(heading(10));
        vi.advanceTimersByTime(200);
        expect(c.state.position.heading).toBeCloseTo(356, 6);
    });

    it("never lets a non-finite course, compass or declination reach the heading", async () => {
        vi.useFakeTimers();
        compass.declination = vi.fn(async () => ({ declinationDeg: NaN }));
        const c = make();
        await c.startWatch();
        await c.startCompass();
        watchCb!(position({ speed: 3, course: NaN }));
        await flush();
        compassCb!(heading(NaN));
        compassCb!(heading(Infinity));
        expect(c.state.position.heading ?? null).toBeNull();

        compassCb!(heading(20));
        vi.advanceTimersByTime(200);
        expect(c.state.position.heading).toBeCloseTo(20, 6);
    });

    it("asks the declination on the first fix, then only after a move over 10 km", async () => {
        const c = make();
        await c.startWatch();
        await c.startCompass();
        watchCb!(position({ latitude: 46.8 }));
        watchCb!(position({ latitude: 46.85 })); // about 5.6 km north
        await flush();
        expect(compass.declination).toHaveBeenCalledTimes(1);
        expect(compass.declination).toHaveBeenCalledWith(
            expect.objectContaining({ lat: 46.8, lon: -71.2, alt: 100 }),
        );
        watchCb!(position({ latitude: 46.9 })); // about 11 km north of the first
        await flush();
        expect(compass.declination).toHaveBeenCalledTimes(2);
    });

    it("works from the GPS alone and warns once without a compass", async () => {
        compass.isAvailable = vi.fn(async () => ({ available: false }));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const c = make();
        await c.startWatch();
        await c.startCompass();
        await c.startCompass();
        expect(compass.start).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toMatch(/^\[map\]/);

        watchCb!(position({ speed: 3, course: 45 }));
        await flush();
        expect(c.state.position.heading).toBeCloseTo(45, 6);
        expect(compass.declination).not.toHaveBeenCalled();
    });

    it("works from the GPS alone when the compass refuses to start", async () => {
        compass.start = vi.fn(async () => {
            throw new Error("no_sensor");
        });
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const c = make();
        await c.startCompass();
        expect(handle.remove).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toMatch(/^\[map\]/);
    });
});

describe("Maps screen profiles and north", () => {
    it("loads the profiles and passes the active one's camera to the map", async () => {
        const c = make();
        c.env.mapStore.getActiveProfileId = vi.fn(async () => "car");
        await c.loadProfiles();
        expect(c.state.profiles.map((p: any) => p.id)).toEqual(["walk", "bike", "car"]);
        expect(c.state.profileId).toBe("car");
        expect(c.camera()).toEqual({ icon: "car", pitch: 60, align: "heading", followZoom: 17 });
    });

    it("choosing a profile stores it and closes the list", async () => {
        const c = make();
        await c.loadProfiles();
        c.state.follow = false;
        c.onProfilesToggle();
        expect(c.state.profilesOpen).toBe(true);
        await c.onProfileChoose("bike");
        expect(c.env.mapStore.setActiveProfileId).toHaveBeenCalledWith("bike");
        expect(c.state.profileId).toBe("bike");
        expect(c.state.profilesOpen).toBe(false);
        expect(c.state.follow).toBe(false);
    });

    it("asks the map to turn north", () => {
        const c = make();
        c.onNorth();
        c.onNorth();
        expect(c.state.northRequest).toBe(2);
    });

    it("turns the north glyph without writing the reactive state", () => {
        const c = make();
        const needle = { style: { transform: "" } };
        c.needleRef = { el: needle };
        let writes = 0;
        c.state = new Proxy(c.state, {
            set(target, key, value) {
                writes++;
                return Reflect.set(target, key, value);
            },
        });
        const frame = { bbox: [0, 0, 1, 1], zoom: 15, bearing: 30.2, pitch: 0 };
        c.onMove(frame);
        expect(needle.style.transform).toBe("rotate(-30deg)");
        c.onMove({ ...frame, bearing: 29.8 });
        c.onMove({ ...frame, bearing: 45 });
        expect(needle.style.transform).toBe("rotate(-45deg)");
        expect(writes).toBe(0);
        expect("bearing" in c.state).toBe(false);
    });

    it("turns the north glyph the short way across 180 degrees", () => {
        const c = make();
        const needle = { style: { transform: "" } };
        c.needleRef = { el: needle };
        const frame = { bbox: [0, 0, 1, 1], zoom: 15, bearing: 170, pitch: 0 };
        c.onMove(frame);
        expect(needle.style.transform).toBe("rotate(-170deg)");
        // Bearing 170 to -170 is 20 degrees: the glyph goes on to -190, not back to 170.
        c.onMove({ ...frame, bearing: -170 });
        expect(needle.style.transform).toBe("rotate(-190deg)");
        c.onMove({ ...frame, bearing: 179 });
        expect(needle.style.transform).toBe("rotate(-179deg)");
        c.onMove({ ...frame, bearing: -179 });
        expect(needle.style.transform).toBe("rotate(-181deg)");
    });

    it("encodes each profile icon once", () => {
        const c = make();
        const encode = vi.spyOn(globalThis, "encodeURIComponent");
        const first = c.iconSrc("car");
        expect(c.iconSrc("car")).toBe(first);
        expect(first.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
        expect(encode.mock.calls.length).toBeLessThanOrEqual(1);
    });
});

describe("Maps screen App pause and resume", () => {
    it("registers one pause and one resume listener", async () => {
        const c = make();
        await c.listenAppPause();
        expect([...appListeners.keys()].sort()).toEqual(["pause", "resume"]);
    });

    it("the App pause stops the watch and the compass, the resume restarts them", async () => {
        const c = make();
        await c.listenAppPause();
        await c.startWatch();
        await c.startCompass();

        appListeners.get("pause")!();
        expect(Geolocation.clearWatch).toHaveBeenCalledWith({ id: "watch-1" });
        expect(compass.stop).toHaveBeenCalledTimes(1);
        expect(handle.remove).toHaveBeenCalledTimes(1);

        appListeners.get("resume")!();
        await flush();
        expect(Geolocation.watchPosition).toHaveBeenCalledTimes(2);
        expect(compass.start).toHaveBeenCalledTimes(2);
    });

    it("the App resume restarts nothing while the page is hidden or after teardown", async () => {
        const c = make();
        await c.listenAppPause();
        await c.startWatch();
        await c.startCompass();
        appListeners.get("pause")!();
        doc.hidden = true;
        appListeners.get("resume")!();
        await flush();
        expect(Geolocation.watchPosition).toHaveBeenCalledTimes(1);
        expect(compass.start).toHaveBeenCalledTimes(1);

        doc.hidden = false;
        c.teardown();
        appListeners.get("resume")!();
        await flush();
        expect(Geolocation.watchPosition).toHaveBeenCalledTimes(1);
        expect(compass.start).toHaveBeenCalledTimes(1);
    });

    it("a watch that starts while the App is paused is cleared", async () => {
        let answer!: (id: string) => void;
        vi.mocked(Geolocation.watchPosition).mockImplementation(
            (_opts: any, cb: any) => new Promise((r) => {
                watchCb = cb;
                answer = r;
            }),
        );
        const c = make();
        await c.listenAppPause();
        const starting = c.startWatch();
        appListeners.get("pause")!();
        answer("watch-2");
        await starting;
        expect(Geolocation.clearWatch).toHaveBeenCalledWith({ id: "watch-2" });
        expect(c.watchId).toBeNull();
    });

    it("the App pause and a hidden page together stop each once", async () => {
        const c = make();
        await c.listenAppPause();
        await c.startWatch();
        await c.startCompass();
        appListeners.get("pause")!();
        doc.hidden = true;
        c.visibilityChanged();
        expect(Geolocation.clearWatch).toHaveBeenCalledTimes(1);
        expect(compass.stop).toHaveBeenCalledTimes(1);

        doc.hidden = false;
        c.visibilityChanged();
        appListeners.get("resume")!();
        await flush();
        expect(Geolocation.watchPosition).toHaveBeenCalledTimes(2);
        expect(compass.start).toHaveBeenCalledTimes(2);
    });
});
