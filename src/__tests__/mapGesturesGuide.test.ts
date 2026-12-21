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

import { GUIDE_PREF_WAIT_MS, MapComponent } from "../components/map/map_component";
import { GesturesGuideComponent } from "../components/map/gestures_guide/gestures_guide_component";
import { prefersStill } from "../utils/reducedMotion";
import { GESTURE_CARDS, gestureArt } from "../components/map/gestures_guide/gestureCards";
import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

// ── Cards ────────────────────────────────────────────────────────────────

describe("Gesture cards", () => {
    it("lists the seven gestures in the guide's order, with distinct ids", () => {
        expect(GESTURE_CARDS.map((c) => c.id)).toEqual([
            "tilt", "recenter", "pan", "zoom", "rotate", "tilt2", "double_tap",
        ]);
        expect(new Set(GESTURE_CARDS.map((c) => c.id)).size).toBe(7);
    });

    it("says which gestures keep, leave or start follow", () => {
        const follow = Object.fromEntries(GESTURE_CARDS.map((c) => [c.id, c.follow]));
        expect(follow).toEqual({
            tilt: "keeps", recenter: "starts",
            pan: "leaves", zoom: "leaves", rotate: "leaves", tilt2: "leaves", double_tap: "leaves",
        });
    });

    it("resolves every key of the guide in French and in English", () => {
        const keys = [
            "map.gestures.help", "map.gestures.title", "map.gestures.counter", "map.gestures.previous",
            "map.gestures.next", "map.gestures.done", "map.gestures.close",
            "map.gestures.follow_keeps", "map.gestures.follow_leaves", "map.gestures.follow_starts",
        ];
        for (const c of GESTURE_CARDS) {
            keys.push(`map.gestures.${c.id}.title`, `map.gestures.${c.id}.how`);
            if (c.effect) keys.push(`map.gestures.${c.id}.effect`);
        }
        for (const key of keys) {
            expect(fr[key], key).toBeTruthy();
            expect(en[key], key).toBeTruthy();
        }
        // A card without a second line has no stray key either.
        for (const c of GESTURE_CARDS.filter((c) => !c.effect)) {
            expect(fr[`map.gestures.${c.id}.effect`]).toBeUndefined();
        }
    });

    it("draws one fingertip per touching finger, and no colour of its own", () => {
        for (const c of GESTURE_CARDS) {
            const svg = gestureArt(c);
            expect(svg.match(/class="gg-tip /g), c.id).toHaveLength(c.fingers);
            expect(svg, c.id).toContain(`gestures-guide__art--${c.motion}`);
            expect(svg, c.id).toContain('aria-hidden="true"');
            expect(svg, c.id).not.toMatch(/#[0-9a-f]{3,6}\b|fill="|stroke="/i);
        }
    });

    it("draws the motion: arrows for a slide, a ring for a tap, two rings for a double tap", () => {
        const art = (id: string) => gestureArt(GESTURE_CARDS.find((c) => c.id === id)!);
        expect(art("tilt").match(/gg-arrow-head/g)).toHaveLength(2);
        expect(art("recenter").match(/gg-ripple /g)).toHaveLength(1);
        expect(art("double_tap").match(/gg-ripple /g)).toHaveLength(2);
        expect(art("double_tap")).toContain("2×");
        expect(art("zoom")).toContain("gg-tip-thumb");
        expect(art("rotate")).toMatch(/gg-arrow" d="M[^"]*A/);
    });

    it("says on the zoom card that a 2-finger tap zooms out, in both languages", () => {
        expect(GESTURE_CARDS.find((c) => c.id === "zoom")!.effect).toBe(true);
        expect(fr["map.gestures.zoom.effect"]).toBe("Un toucher à 2 doigts dézoome d'un cran.");
        expect(en["map.gestures.zoom.effect"]).toBe("A 2-finger tap zooms out one step.");
    });

    it("keeps no key of a card that is gone", () => {
        const ids = new Set(GESTURE_CARDS.map((c) => c.id));
        for (const dict of [fr, en]) {
            const orphans = Object.keys(dict)
                .map((k) => /^map\.gestures\.(\w+)\.(title|how|effect)$/.exec(k))
                .filter((m): m is RegExpExecArray => m !== null && !ids.has(m[1]))
                .map((m) => m[0]);
            expect(orphans).toEqual([]);
        }
    });
});

// ── The guide ────────────────────────────────────────────────────────────

/** A button with a focus spy, as the trap reads it. */
const button = () => ({ focus: vi.fn() });

function makeGuide() {
    const c = new (GesturesGuideComponent as any)();
    const onClose = vi.fn();
    c.props = { onClose };
    c.setup();
    return { c, onClose };
}

const key = (k: string, shiftKey = false) => ({ key: k, shiftKey, preventDefault: vi.fn() });

describe("Gestures guide", () => {
    it("opens on the first card, counted « 1 of 7 »", () => {
        const { c } = makeGuide();
        expect(c.state.index).toBe(0);
        expect(c.card().id).toBe("tilt");
        expect(c.counter(0)).toBe(fr["map.gestures.counter"].replace("{n}", "1").replace("{total}", "7"));
        expect(c.isFirst()).toBe(true);
    });

    it("steps with Next and Previous without wrapping past the first or the last card", () => {
        const { c } = makeGuide();
        c.previous();
        expect(c.state.index).toBe(0);
        for (let i = 0; i < 12; i++) c.next();
        expect(c.state.index).toBe(6);
        expect(c.isLast()).toBe(true);
        c.previous();
        expect(c.state.index).toBe(5);
    });

    it("jumps to the card of a dot", () => {
        const { c } = makeGuide();
        c.go(3);
        expect(c.card().id).toBe("zoom");
        c.go(42);
        expect(c.state.index).toBe(6);
    });

    it("closes through onClose, and by Escape", () => {
        const { c, onClose } = makeGuide();
        c.close();
        expect(onClose).toHaveBeenCalledTimes(1);
        const esc = key("Escape");
        c.onKeydown(esc);
        expect(esc.preventDefault).toHaveBeenCalled();
        expect(onClose).toHaveBeenCalledTimes(2);
        c.onKeydown(key("Enter"));
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("moves the focus into the dialog", () => {
        const { c } = makeGuide();
        const dialog = { focus: vi.fn() };
        c.dialogRef = { el: dialog };
        c.focusIn();
        expect(dialog.focus).toHaveBeenCalled();
    });

    it("keeps Tab and Shift+Tab inside the dialog", () => {
        const { c } = makeGuide();
        const [first, middle, last] = [button(), button(), button()];
        const doc = { activeElement: last as unknown };
        c.dialogRef = { el: { querySelectorAll: () => [first, middle, last], ownerDocument: doc } };

        const tab = key("Tab");
        c.onKeydown(tab);
        expect(first.focus).toHaveBeenCalled();
        expect(tab.preventDefault).toHaveBeenCalled();

        doc.activeElement = first;
        c.onKeydown(key("Tab", true));
        expect(last.focus).toHaveBeenCalled();

        doc.activeElement = middle;
        const inside = key("Tab");
        c.onKeydown(inside);
        expect(inside.preventDefault).not.toHaveBeenCalled();

        // The dialog itself holds the focus after opening: Tab goes to its first button.
        doc.activeElement = c.dialogRef.el;
        first.focus.mockClear();
        c.onKeydown(key("Tab"));
        expect(first.focus).toHaveBeenCalled();
    });

    it("animates unless reduced motion is asked", () => {
        expect(makeGuide().c.state.still).toBe(false);
    });

    it("keeps the illustrations still when the system asks for reduced motion", () => {
        vi.stubGlobal("window", {
            matchMedia: (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }),
        });
        expect(prefersStill()).toBe(true);
        expect(makeGuide().c.state.still).toBe(true);
    });

    it("keeps them still when the app's own setting asks for it", () => {
        vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
        vi.stubGlobal("document", { documentElement: { dataset: { reduceMotion: "true" } } });
        expect(makeGuide().c.state.still).toBe(true);
    });
});

// ── Maps screen ──────────────────────────────────────────────────────────

const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
};

function makeScreen(seen: boolean | Error) {
    const c = new (MapComponent as any)();
    const mapStore = {
        getGesturesGuideSeen: vi.fn(async () => {
            if (seen instanceof Error) throw seen;
            return seen;
        }),
        setGesturesGuideSeen: vi.fn(async () => undefined),
    };
    c.env = { mapStore };
    c.state = { guideOpen: false, profilesOpen: false };
    const help = { focus: vi.fn() };
    c.helpRef = { el: help };
    return { c, mapStore, help };
}

describe("Maps screen gestures guide", () => {
    it("opens the guide the first time, without marking it seen yet", async () => {
        const { c, mapStore } = makeScreen(false);
        await c.loadGuideSeen();
        expect(c.state.guideOpen).toBe(true);
        expect(mapStore.setGesturesGuideSeen).not.toHaveBeenCalled();
    });

    it("marks it seen when it closes, and gives the focus back to « ? »", async () => {
        const { c, mapStore, help } = makeScreen(false);
        await c.loadGuideSeen();
        c.onGuideClose();
        await flush();
        expect(c.state.guideOpen).toBe(false);
        expect(mapStore.setGesturesGuideSeen).toHaveBeenCalledTimes(1);
        expect(help.focus).toHaveBeenCalled();
    });

    it("stays closed once seen; « ? » opens it and never resets the preference", async () => {
        const { c, mapStore } = makeScreen(true);
        await c.loadGuideSeen();
        expect(c.state.guideOpen).toBe(false);
        c.state.profilesOpen = true;
        c.onGuideOpen();
        expect(c.state.guideOpen).toBe(true);
        expect(c.state.profilesOpen).toBe(false);
        c.onGuideClose();
        await flush();
        expect(c.state.guideOpen).toBe(false);
        expect(mapStore.setGesturesGuideSeen).not.toHaveBeenCalled();
    });

    it("opens nothing by itself when the preference cannot be read", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const { c } = makeScreen(new Error("db closed"));
        await c.loadGuideSeen();
        expect(c.state.guideOpen).toBe(false);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it("renders after GUIDE_PREF_WAIT_MS at most, and opens the guide when a slow read answers", async () => {
        vi.useFakeTimers();
        let answer!: (seen: boolean) => void;
        const { c } = makeScreen(false);
        c.env.mapStore.getGesturesGuideSeen = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)));
        let ready = false;
        void c.waitGuideSeen().then(() => (ready = true));
        await vi.advanceTimersByTimeAsync(GUIDE_PREF_WAIT_MS);
        expect(ready).toBe(true);
        expect(c.state.guideOpen).toBe(false);
        answer(false);
        await flush();
        expect(c.state.guideOpen).toBe(true);
    });

    it("does not open the guide on a screen already gone", async () => {
        const { c } = makeScreen(false);
        c.destroyed = true;
        await c.loadGuideSeen();
        expect(c.state.guideOpen).toBe(false);
    });

    /** `teardown` removes its visibilitychange listener from `document`, which the node env lacks. */
    function stubDocument() {
        const doc = { removeEventListener: vi.fn() };
        vi.stubGlobal("document", doc);
        return doc;
    }

    it("marks it seen when the screen leaves with the guide open (Android back, a navigation)", async () => {
        const { c, mapStore } = makeScreen(false);
        await c.loadGuideSeen();
        expect(c.state.guideOpen).toBe(true);
        stubDocument();
        c.teardown();
        await flush();
        expect(mapStore.setGesturesGuideSeen).toHaveBeenCalledTimes(1);
        expect(c.destroyed).toBe(true);
    });

    it("writes once when the guide was closed before the screen left", async () => {
        const { c, mapStore } = makeScreen(false);
        await c.loadGuideSeen();
        c.onGuideClose();
        c.onGuideOpen();
        stubDocument();
        c.teardown();
        await flush();
        expect(mapStore.setGesturesGuideSeen).toHaveBeenCalledTimes(1);
    });

    it("writes nothing when the guide « ? » opened was already seen, or its read failed", async () => {
        const { c, mapStore } = makeScreen(true);
        await c.loadGuideSeen();
        c.onGuideOpen();
        stubDocument();
        c.teardown();
        await flush();
        expect(mapStore.setGesturesGuideSeen).not.toHaveBeenCalled();

        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const failed = makeScreen(new Error("db closed"));
        await failed.c.loadGuideSeen();
        failed.c.onGuideOpen();
        failed.c.teardown();
        await flush();
        expect(failed.mapStore.setGesturesGuideSeen).not.toHaveBeenCalled();
        warn.mockRestore();
    });

    it("writes nothing when the screen leaves before a slow read opened the guide", async () => {
        let answer!: (seen: boolean) => void;
        const { c, mapStore } = makeScreen(false);
        mapStore.getGesturesGuideSeen = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)));
        const read = c.loadGuideSeen();
        stubDocument();
        c.teardown();
        answer(false);
        await read;
        await flush();
        expect(c.state.guideOpen).toBe(false);
        expect(mapStore.setGesturesGuideSeen).not.toHaveBeenCalled();
    });

    it("still tears the screen down when the seen write is refused", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const { c, mapStore } = makeScreen(false);
        mapStore.setGesturesGuideSeen = vi.fn(async () => {
            throw new Error("db closed");
        });
        await c.loadGuideSeen();
        const doc = stubDocument();
        c.teardown();
        await flush();
        expect(doc.removeEventListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
        expect(c.destroyed).toBe(true);
        expect(mapStore.setGesturesGuideSeen).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith("[map] gestures guide not marked seen:", expect.any(Error));
        warn.mockRestore();
    });
});
