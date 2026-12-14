import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

// @capacitor/geolocation and @capacitor/app have no vitest alias; map_component imports them.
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

import { MapComponent } from "../components/map/map_component";
import { MapViewComponent } from "../components/map/map_view/map_view_component";
import { t } from "../i18n";
import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";
import { BUILTIN_PROFILES } from "../services/map/mapProfiles";

// ── Map view: interception ──────────────────────────────────────────────

type Pt = [number, number];

/** Targets of a touch on the map, and of one on the rest of the screen. */
const ON_MAP = { name: "canvas" };
const OFF_MAP = { name: "record bar" };

/** The map element the listeners sit on: it contains `ON_MAP` only. */
function fakeEl() {
    return { contains: (n: unknown) => n === ON_MAP };
}

/**
 * A TouchEvent as the view reads it, with spies on its two calls. Every
 * touch targets the map, except those whose identifier is in `off`.
 */
function touch(type: string, pts: Pt[], tMs: number, ids?: number[], off: number[] = []) {
    return {
        type,
        timeStamp: tMs,
        cancelable: true,
        touches: pts.map(([x, y], i) => {
            const id = ids ? ids[i] : i;
            return { identifier: id, clientX: x, clientY: y, target: off.includes(id) ? OFF_MAP : ON_MAP };
        }),
        stopPropagation: vi.fn(),
        preventDefault: vi.fn(),
    };
}

/** A map whose canvas container records the events dispatched on it. */
function fakeMap(pitch = 0) {
    const container = { dispatchEvent: vi.fn((_e: Event) => true) };
    const map = {
        pitch,
        container,
        getPitch: () => map.pitch,
        setPitch: vi.fn((p: number) => {
            map.pitch = p;
        }),
        getCanvasContainer: () => container,
    };
    return map;
}

function makeView(map = fakeMap()) {
    const c = new (MapViewComponent as any)();
    const onGesture = vi.fn();
    c.props = { follow: true, position: null, lines: [], onGesture };
    c.map = map;
    c.gestureEl = fakeEl();
    return { c, map, onGesture };
}

/** Sends the events in order; returns them, to inspect their spies. */
function send(c: any, events: ReturnType<typeof touch>[]) {
    for (const e of events) c.onTouch(e);
    return events;
}

const stopped = (e: ReturnType<typeof touch>) =>
    e.stopPropagation.mock.calls.length > 0 && e.preventDefault.mock.calls.length > 0;

/** Touchcancels the view sent to MapLibre's canvas container. */
const cancels = (map: ReturnType<typeof fakeMap>) =>
    map.container.dispatchEvent.mock.calls.filter(([e]) => e.type === "touchcancel");

const THREE: Pt[] = [[100, 300], [150, 300], [200, 300]];
const up = (pts: Pt[], dy: number): Pt[] => pts.map(([x, y]) => [x, y - dy]);
const right = (pts: Pt[], dx: number): Pt[] => pts.map(([x, y]) => [x + dx, y]);

describe("Map view gesture interception", () => {
    it("listens to the four touch events in the capture phase, not passive", () => {
        const { c } = makeView();
        const el = { addEventListener: vi.fn() };
        c.attachGestures(el);
        const types = el.addEventListener.mock.calls.map(([type]) => type).sort();
        expect(types).toEqual(["touchcancel", "touchend", "touchmove", "touchstart"]);
        for (const [, fn, opts] of el.addEventListener.mock.calls) {
            expect(fn).toBe(c.onTouch);
            expect(opts).toEqual({ capture: true, passive: false });
        }
    });

    it("stops every event of a 3-finger drag and cancels MapLibre once", () => {
        const { c, map } = makeView();
        const events = send(c, [
            touch("touchstart", THREE, 0),
            touch("touchmove", up(THREE, 30), 50),
            touch("touchmove", up(THREE, 60), 100),
            touch("touchend", [], 150),
        ]);
        expect(events.every(stopped)).toBe(true);
        expect(cancels(map)).toHaveLength(1);
        expect(cancels(map)[0][0]).toHaveProperty("touches", []);
    });

    it("lets two fingers through until a third lands, then takes the touches", () => {
        const { c, map } = makeView();
        const [a, b, third, move] = send(c, [
            touch("touchstart", THREE.slice(0, 1), 0),
            touch("touchstart", THREE.slice(0, 2), 10),
            touch("touchstart", THREE, 20),
            touch("touchmove", up(THREE, 30), 60),
        ]);
        expect(stopped(a)).toBe(false);
        expect(stopped(b)).toBe(false);
        expect(stopped(third)).toBe(true);
        expect(stopped(move)).toBe(true);
        expect(cancels(map)).toHaveLength(1);
    });

    it("never touches one-finger events, so a double tap still zooms in", () => {
        const { c, map, onGesture } = makeView();
        const events = send(c, [
            touch("touchstart", [[100, 100]], 0),
            touch("touchend", [], 80),
            touch("touchstart", [[101, 101]], 200),
            touch("touchend", [], 280),
            touch("touchstart", [[100, 100]], 1000),
            touch("touchmove", [[160, 100]], 1050),
            touch("touchend", [], 1100),
        ]);
        expect(events.some(stopped)).toBe(false);
        expect(cancels(map)).toHaveLength(0);
        expect(onGesture).not.toHaveBeenCalled();
    });

    it("lets a 2-finger tap reach MapLibre, which zooms out: no cancel, the last touchend goes through", () => {
        const { c, map, onGesture } = makeView();
        const [s1, s2, wiggle, end1, end0] = send(c, [
            touch("touchstart", [[100, 100]], 0),
            touch("touchstart", [[100, 100], [200, 100]], 5),
            touch("touchmove", [[103, 100], [200, 102]], 40),
            touch("touchend", [[103, 100]], 90),
            touch("touchend", [], 100),
        ]);
        // MapLibre sees both fingers land, so a pinch can start.
        expect(stopped(s1)).toBe(false);
        expect(stopped(s2)).toBe(false);
        // A wiggle could still be the start of a 3-finger gesture.
        expect(stopped(wiggle)).toBe(true);
        expect(stopped(end1)).toBe(true);
        expect(stopped(end0)).toBe(false);
        expect(cancels(map)).toHaveLength(0);
        expect(onGesture).not.toHaveBeenCalled();
    });

    it("hands a pinch to MapLibre once it moves, up to the last finger up", () => {
        const { c, map, onGesture } = makeView();
        const [s1, s2, small, big, end0] = send(c, [
            touch("touchstart", [[100, 100]], 0),
            touch("touchstart", [[100, 100], [200, 100]], 5),
            touch("touchmove", [[98, 100], [202, 100]], 20),
            touch("touchmove", [[80, 100], [220, 100]], 60),
            touch("touchend", [], 400),
        ]);
        expect(stopped(s1)).toBe(false);
        expect(stopped(s2)).toBe(false);
        expect(stopped(small)).toBe(true);
        expect(stopped(big)).toBe(false);
        expect(stopped(end0)).toBe(false);
        expect(cancels(map)).toHaveLength(0);
        expect(onGesture).not.toHaveBeenCalled();
    });

    it("counts only the fingers on the map, not one resting elsewhere on the screen", () => {
        const { c, map, onGesture } = makeView();
        // Finger 7 rests on the record bar; its own touchstart and touchend
        // go to the bar, so the view only sees it listed in `touches`.
        const REST: Pt = [300, 700];
        const events = send(c, [
            touch("touchstart", [REST, [100, 100]], 0, [7, 0], [7]),
            touch("touchend", [REST], 80, [7], [7]),
        ]);
        expect(events.some(stopped)).toBe(false);
        expect(cancels(map)).toHaveLength(0);
        expect(onGesture).not.toHaveBeenCalled();
        // The map finger's touchend closed the session.
        expect(c.touchFingers).toBe(0);
        expect(c.touchHeld).toBe(false);
        expect(c.recognizer.claims()).toBe(false);
        // A 1-finger double tap next, the outside finger still resting,
        // goes through untouched.
        const tap = send(c, [
            touch("touchstart", [REST, [100, 100]], 300, [7, 1], [7]),
            touch("touchend", [REST], 360, [7], [7]),
            touch("touchstart", [REST, [101, 101]], 450, [7, 2], [7]),
            touch("touchend", [REST], 510, [7], [7]),
        ]);
        expect(tap.some(stopped)).toBe(false);
        expect(cancels(map)).toHaveLength(0);
        expect(onGesture).not.toHaveBeenCalled();
    });

    it("ignores its own touchcancel when it comes back through the capture phase", () => {
        const { c, map, onGesture } = makeView();
        map.container.dispatchEvent.mockImplementation((e: Event) => {
            c.onTouch(e);
            return true;
        });
        // A re-entered cancel would end the session before its tap.
        send(c, [touch("touchstart", THREE, 0), touch("touchend", [], 50)]);
        expect(onGesture).toHaveBeenCalledTimes(1);
        expect(onGesture).toHaveBeenCalledWith({ kind: "recenter" });
    });

    it("tilts the map live, up raising it, and reports the pitch", () => {
        const { c, map, onGesture } = makeView(fakeMap(10));
        send(c, [
            touch("touchstart", THREE, 0),
            touch("touchmove", up(THREE, 30), 50),
            touch("touchmove", up(THREE, 50), 100),
            touch("touchend", [], 150),
        ]);
        // 30 px then 20 px more, at 0.5° per px.
        expect(map.setPitch).toHaveBeenNthCalledWith(1, 25);
        expect(map.setPitch).toHaveBeenNthCalledWith(2, 35);
        expect(onGesture.mock.calls.map(([g]) => g)).toEqual([
            { kind: "tilt", phase: "move", pitch: 25 },
            { kind: "tilt", phase: "move", pitch: 35 },
            { kind: "tilt", phase: "end", pitch: 35 },
        ]);
    });

    it("keeps the tilt within 0 to 60", () => {
        const { c, map, onGesture } = makeView(fakeMap(50));
        send(c, [
            touch("touchstart", THREE, 0),
            touch("touchmove", up(THREE, 100), 50),
            touch("touchend", [], 100),
        ]);
        expect(map.setPitch).toHaveBeenCalledWith(60);
        expect(onGesture).toHaveBeenLastCalledWith({ kind: "tilt", phase: "end", pitch: 60 });

        const low = makeView(fakeMap(5));
        send(low.c, [
            touch("touchstart", THREE, 0),
            touch("touchmove", up(THREE, -100), 50),
            touch("touchend", [], 100),
        ]);
        expect(low.map.setPitch).toHaveBeenCalledWith(0);
    });

    it("withholds a sideways 3-finger drag and reports nothing", () => {
        const { c, map, onGesture } = makeView();
        const events = send(c, [
            touch("touchstart", THREE, 0),
            touch("touchmove", right(THREE, -40), 50),
            touch("touchmove", up(right(THREE, -40), 60), 100),
            touch("touchend", [], 150),
        ]);
        expect(events.every(stopped)).toBe(true);
        expect(cancels(map)).toHaveLength(1);
        expect(onGesture).not.toHaveBeenCalled();
        expect(map.setPitch).not.toHaveBeenCalled();
    });

    it("withholds a 2-finger wiggle before the third finger lands, so a tilt keeps follow", () => {
        const { c, map, onGesture } = makeView();
        const [, , wiggle] = send(c, [
            touch("touchstart", THREE.slice(0, 1), 0),
            touch("touchstart", THREE.slice(0, 2), 10),
            touch("touchmove", [[103, 300], [152, 301]], 30),
            touch("touchstart", THREE, 60),
            touch("touchmove", up(THREE, 30), 100),
            touch("touchend", [], 150),
        ]);
        expect(stopped(wiggle)).toBe(true);
        expect(cancels(map)).toHaveLength(1);
        expect(onGesture.mock.calls[0][0]).toMatchObject({ kind: "tilt", phase: "move" });
    });

    it("lets a 2-finger tap right after a 3-finger tilt reach MapLibre", () => {
        const { c, map, onGesture } = makeView();
        send(c, [
            touch("touchstart", THREE, 0),
            touch("touchmove", up(THREE, 30), 50),
            touch("touchend", [], 100),
        ]);
        const [, , end0] = send(c, [
            touch("touchstart", [[100, 100]], 1000),
            touch("touchstart", [[100, 100], [200, 100]], 1005),
            touch("touchend", [], 1080),
        ]);
        expect(stopped(end0)).toBe(false);
        expect(cancels(map)).toHaveLength(1);
        expect(c.touchHeld).toBe(false);
        expect(onGesture).not.toHaveBeenCalledWith({ kind: "recenter" });
    });

    it("recenters once for a 3-finger tap landed and lifted finger by finger, MapLibre cancelled", () => {
        const { c, map, onGesture } = makeView();
        const events = send(c, [
            touch("touchstart", THREE.slice(0, 1), 0),
            touch("touchstart", THREE.slice(0, 2), 10),
            touch("touchstart", THREE, 20),
            touch("touchend", THREE.slice(0, 2), 60),
            touch("touchend", THREE.slice(0, 1), 70),
            touch("touchend", [], 80),
        ]);
        expect(events.slice(2).every(stopped)).toBe(true);
        expect(cancels(map)).toHaveLength(1);
        expect(onGesture).toHaveBeenCalledTimes(1);
        expect(onGesture).toHaveBeenCalledWith({ kind: "recenter" });
    });

    it("reports a 3-finger tap as recenter", () => {
        const { c, onGesture } = makeView();
        send(c, [touch("touchstart", THREE, 0), touch("touchend", [], 100)]);
        expect(onGesture).toHaveBeenCalledWith({ kind: "recenter" });
    });
});

// ── Maps screen: actions ────────────────────────────────────────────────

/** Resolves once every pending promise callback has run. */
const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
};

function makeScreen(follow = true) {
    const c = new (MapComponent as any)();
    const mapStore = {
        listProfiles: vi.fn(async () => BUILTIN_PROFILES.map((p) => ({ ...p }))),
        getActiveProfileId: vi.fn(async () => "walk"),
        setActiveProfileId: vi.fn(async () => undefined),
        saveProfileOverride: vi.fn(async () => undefined),
    };
    c.env = { mapStore };
    c.state = {
        follow,
        profiles: BUILTIN_PROFILES.map((p) => ({ ...p })),
        profileId: "walk",
        profilesOpen: false,
        northRequest: 0,
        tilt: null,
        toast: "",
    };
    return { c, mapStore };
}

afterEach(() => {
    vi.useRealTimers();
});

describe("Maps screen gestures", () => {
    it("tilts the active profile's camera live and saves the rounded tilt at the end", async () => {
        const { c, mapStore } = makeScreen();
        await c.onGesture({ kind: "tilt", phase: "move", pitch: 12.4 });
        expect(c.camera().pitch).toBe(12);
        expect(c.state.toast).toBe(t("map.gesture.tilt", { deg: 12 }));
        await c.onGesture({ kind: "tilt", phase: "move", pitch: 37.6 });
        expect(c.camera().pitch).toBe(38);
        expect(mapStore.saveProfileOverride).not.toHaveBeenCalled();

        await c.onGesture({ kind: "tilt", phase: "end", pitch: 37.6 });
        await flush();
        expect(mapStore.saveProfileOverride).toHaveBeenCalledTimes(1);
        expect(mapStore.saveProfileOverride).toHaveBeenCalledWith("walk", { pitch: 38 });
        expect(c.camera().pitch).toBe(38);
        expect(c.state.toast).toBe(t("map.gesture.tilt", { deg: 38 }));
        expect(c.state.follow).toBe(true);
    });

    it("tilts and saves while not following, and leaves follow off", async () => {
        const { c, mapStore } = makeScreen(false);
        await c.onGesture({ kind: "tilt", phase: "move", pitch: 20 });
        await c.onGesture({ kind: "tilt", phase: "end", pitch: 20 });
        await flush();
        expect(mapStore.saveProfileOverride).toHaveBeenCalledWith("walk", { pitch: 20 });
        expect(c.state.follow).toBe(false);
    });

    it("drops a live tilt when the profile changes", async () => {
        const { c } = makeScreen();
        await c.onGesture({ kind: "tilt", phase: "move", pitch: 40 });
        await c.onProfileChoose("bike");
        expect(c.camera().pitch).toBe(30);
    });

    it("recenters: follow on", async () => {
        const { c } = makeScreen(false);
        await c.onGesture({ kind: "recenter" });
        expect(c.state.follow).toBe(true);
        expect(c.state.toast).toBe(t("map.gesture.recenter"));
    });

    it("hides the toast after about a second", async () => {
        vi.useFakeTimers();
        const { c } = makeScreen();
        await c.onGesture({ kind: "recenter" });
        vi.advanceTimersByTime(900);
        expect(c.state.toast).toBe(t("map.gesture.recenter"));
        vi.advanceTimersByTime(200);
        expect(c.state.toast).toBe("");
    });

    it("has no profile step nor alignment toggle any more, nor their toasts", () => {
        expect((MapComponent.prototype as any).stepProfile).toBeUndefined();
        expect((MapComponent.prototype as any).toggleAlign).toBeUndefined();
        for (const key of ["map.gesture.align_north", "map.gesture.align_heading"]) {
            expect(fr[key], key).toBeUndefined();
            expect(en[key], key).toBeUndefined();
        }
        expect(fr["map.profile.align_north"]).toBe("Nord en haut");
    });
});

describe("Map view north lock", () => {
    it("drops the north lock when the profile's alignment changes", () => {
        const map = { resetNorth: vi.fn() };
        const c = new (MapViewComponent as any)();
        const CAR = { icon: "car", pitch: 60, align: "heading", followZoom: null };
        c.props = { follow: true, camera: CAR, northRequest: 0 };
        c.syncNorth(map);
        c.props = { ...c.props, northRequest: 1 };
        c.syncNorth(map);
        expect(c.northLocked).toBe(true);
        c.props = { ...c.props, camera: { ...CAR, align: "north" } };
        c.syncNorth(map);
        expect(c.northLocked).toBe(false);
    });
});

describe("Maps screen follow button", () => {
    const source = readFileSync(
        resolve(dirname(fileURLToPath(import.meta.url)), "..", "components", "map", "map_component.ts"),
        "utf8",
    );
    const float = source.slice(source.indexOf('<div class="map-component__float">'), source.indexOf('<p t-if="state.message"'));

    it("has no recenter button: ◎ alone stands for follow in the float column", () => {
        expect(float).toContain('t-on-click="onFollowToggle">◎</button>');
        expect(float).not.toContain("⌖");
        expect(source).not.toContain("'map.recenter'");
        expect((MapComponent.prototype as any).onRecenter).toBeUndefined();
    });

    it("turns follow back on from ◎ when it is off", () => {
        const { c } = makeScreen(false);
        c.onFollowToggle();
        expect(c.state.follow).toBe(true);
    });

    it("drops the recenter button's label in both languages, keeps the 3-finger tap's", () => {
        expect(fr["map.recenter"]).toBeUndefined();
        expect(en["map.recenter"]).toBeUndefined();
        expect(fr["map.gesture.recenter"]).toBe("Recentrée");
        expect(en["map.gestures.recenter.title"]).toBe("Recenter");
    });
});
