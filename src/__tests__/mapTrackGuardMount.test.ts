// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the Maps screen on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: {
        requestPermissions: vi.fn(),
        watchPosition: vi.fn(async () => "w1"),
        clearWatch: vi.fn(async () => undefined),
    },
}));
vi.mock("../plugins/mapTilesPlugin", () => ({ MapTiles: { getRoot: vi.fn() } }));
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
vi.mock("../plugins/trackRecorderPlugin", () => ({
    TrackRecorder: {
        addListener: vi.fn(),
        status: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        readJournal: vi.fn(),
        ackJournal: vi.fn(),
    },
}));
vi.mock("../services/map/trackExport", () => ({ shareTrackGpx: vi.fn() }));
vi.mock("../components/map/map_view/map_view_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class MapViewComponent extends Component {
        static template = xml`<div class="map-view-stub"/>`;
    }
    return { MapViewComponent };
});
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});

import { mount } from "@odoo/owl";
import { TrackRecorder } from "../plugins/trackRecorderPlugin";
import { MapComponent } from "../components/map/map_component";
import { HOLD_TO_CONFIRM_MS } from "../utils/holdGesture";
import { isBackBlocked } from "../js/backGuard";
import { t } from "../i18n";
import { Events } from "../constants/events";
import { shareTrackGpx } from "../services/map/trackExport";

const recorder = vi.mocked(TrackRecorder) as any;

let host: HTMLElement;
/** localStorage as the screen sees it. */
let store: Map<string, string>;
let app: { destroy(): void } | null;
/** The recorder's state, as status() reports it. */
let recState: "idle" | "recording" | "paused";
/** The stateChanged listener the screen registered. */
let stateListener: ((e: unknown) => void) | null;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** A pointer event as the WebView sends it, reduced to the fields the button reads. */
function pointer(type: string): Event {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(ev, { clientX: 10, clientY: 10, button: 0, pointerId: 1, isPrimary: true });
    return ev;
}

function env() {
    return {
        router: { getRouteParams: () => new Map() },
        mapStore: {
            getActiveSourceId: vi.fn(async () => "osm"),
            listSources: vi.fn(async () => {
                throw new Error("no sources");
            }),
        },
        noteService: { getNotes: vi.fn(async () => []), crud: { edit: vi.fn(async () => true) } },
        trackStore: { listPoints: vi.fn(async () => []), appendPoints: vi.fn(async () => undefined) },
        eventBus: { trigger: vi.fn() },
    };
}

/** Mounts the Maps screen, `notes` as getNotes answers; resolves to the env it was given. */
async function mountMap(notes: unknown[] = []): Promise<ReturnType<typeof env>> {
    const e = env();
    e.noteService.getNotes.mockResolvedValue(notes as never[]);
    const c: any = await mount(MapComponent as any, host, { props: {}, env: e } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    for (let i = 0; i < 4; i++) await flush();
    return e;
}

/** A pointer event at `clientX`, as the WebView sends it. */
function pointerAt(type: string, clientX: number): Event {
    const ev = pointer(type);
    Object.assign(ev, { clientX });
    return ev;
}

/** The lock button, found by its accessible name. */
function lockButton(): HTMLButtonElement | null {
    return [...host.querySelectorAll<HTMLButtonElement>("button")]
        .find((b) => b.getAttribute("aria-label") === t("map.lock")) ?? null;
}

/** The checkbox of the setting whose label reads `label`. */
function setting(label: string): HTMLInputElement {
    const l = [...host.querySelectorAll("label")].find((e) => e.textContent!.trim() === label);
    return l!.querySelector("input")!;
}

/** Locks the screen through its button. */
async function lock(): Promise<void> {
    lockButton()!.click();
    await flush();
}

/** Gives the track and the handle a width, as layout would. */
function stubLockLayout(): void {
    const rect = (width: number) => ({ left: 0, top: 0, right: width, bottom: 40, width, height: 40 }) as DOMRect;
    host.querySelector<HTMLElement>(".map-lock__track")!.getBoundingClientRect = () => rect(300);
    host.querySelector<HTMLElement>(".map-lock__handle")!.getBoundingClientRect = () => rect(60);
}

/** Drags the unlock handle from x = 0 to x = `dx`, then releases it. */
async function slide(dx: number): Promise<void> {
    const handle = host.querySelector<HTMLElement>(".map-lock__handle")!;
    handle.dispatchEvent(pointerAt("pointerdown", 0));
    handle.dispatchEvent(pointerAt("pointermove", dx));
    handle.dispatchEvent(pointerAt("pointerup", dx));
    await flush();
}

/** Turns `document.hidden` to `hidden` and fires visibilitychange. */
function setHidden(hidden: boolean): void {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
}

/** The button whose label reads `label`. */
function button(label: string): HTMLButtonElement | null {
    return [...host.querySelectorAll<HTMLButtonElement>("button")]
        .find((b) => b.textContent!.trim().endsWith(label)) ?? null;
}

beforeEach(() => {
    store = new Map([["app_lang", "fr"]]);
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
    });
    appListeners.clear();
    recState = "recording";
    stateListener = null;
    recorder.addListener.mockReset().mockImplementation(async (name: string, fn: (e: unknown) => void) => {
        if (name === "stateChanged") stateListener = fn;
        return { remove: vi.fn(async () => undefined) };
    });
    recorder.status.mockReset().mockImplementation(async () => (
        recState === "idle"
            ? { state: "idle", entryId: null, seq: 0, distanceM: 0 }
            : { state: recState, entryId: "e1", seq: 0, distanceM: 0 }
    ));
    recorder.stop.mockReset().mockImplementation(async () => {
        recState = "idle";
    });
    recorder.pause.mockReset().mockImplementation(async () => {
        recState = "paused";
    });
    recorder.resume.mockReset().mockImplementation(async () => {
        recState = "recording";
    });
    recorder.readJournal.mockReset().mockResolvedValue({ points: [] });
    recorder.ackJournal.mockReset().mockResolvedValue(undefined);
    vi.mocked(shareTrackGpx).mockReset().mockResolvedValue("shared");
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    vi.useRealTimers();
    app?.destroy();
    delete (document as { hidden?: boolean }).hidden;
    host.remove();
    vi.unstubAllGlobals();
});

describe("Maps screen, Stop guard", () => {
    it("a short tap on Stop does not stop the recording", async () => {
        await mountMap();
        const stop = button(t("map.stop"));
        expect(stop).not.toBeNull();
        stop!.dispatchEvent(pointer("pointerdown"));
        stop!.dispatchEvent(pointer("pointerup"));
        stop!.click();
        await flush();
        expect(recorder.stop).not.toHaveBeenCalled();
        expect(button(t("map.pause"))).not.toBeNull();
        expect(button(t("map.record"))).toBeNull();
    });

    it("a 1 s hold on Stop stops", async () => {
        await mountMap();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        button(t("map.stop"))!.dispatchEvent(pointer("pointerdown"));
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(recorder.stop).toHaveBeenCalledTimes(1);
        vi.useRealTimers();
        for (let i = 0; i < 4; i++) await flush();
        expect(button(t("map.record"))).not.toBeNull();
    });

    it("released at 500 ms nothing stops", async () => {
        await mountMap();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const stop = button(t("map.stop"))!;
        stop.dispatchEvent(pointer("pointerdown"));
        vi.advanceTimersByTime(500);
        stop.dispatchEvent(pointer("pointerup"));
        stop.click();
        vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS);
        expect(recorder.stop).not.toHaveBeenCalled();
    });

    it("Pause stays a single tap", async () => {
        await mountMap();
        button(t("map.pause"))!.click();
        await flush();
        expect(recorder.pause).toHaveBeenCalledTimes(1);
    });
    it("a native stop announces the finished track", async () => {
        const env = await mountMap();
        stateListener!({ state: "idle", entryId: null });
        for (let i = 0; i < 4; i++) await flush();
        expect(env.eventBus.trigger).toHaveBeenCalledWith(Events.TRACK_FINISHED, { entryId: "e1" });
    });
});

describe("Maps screen, screen lock", () => {
    it("the lock button shows only while recording or paused", async () => {
        await mountMap();
        expect(lockButton()).not.toBeNull();
        button(t("map.pause"))!.click();
        for (let i = 0; i < 2; i++) await flush();
        expect(button(t("map.resume"))).not.toBeNull();
        expect(lockButton()).not.toBeNull();
        stateListener!({ state: "idle", entryId: null });
        await flush();
        expect(lockButton()).toBeNull();
    });

    it("no lock button while idle", async () => {
        recState = "idle";
        await mountMap();
        expect(button(t("map.record"))).not.toBeNull();
        expect(lockButton()).toBeNull();
    });

    it("locking covers the screen and blocks back", async () => {
        await mountMap();
        expect(isBackBlocked()).toBe(false);
        await lock();
        expect(host.querySelector(".map-lock")).not.toBeNull();
        expect(isBackBlocked()).toBe(true);
        expect(lockButton()).toBeNull();
        expect(host.querySelector(".map-lock__handle")!.getAttribute("aria-label")).toBe(t("map.unlock_slide"));
    });

    it("the overlay swallows a press", async () => {
        await mountMap();
        await lock();
        const overlay = host.querySelector(".map-lock")!;
        for (const type of ["pointerdown", "pointerup", "click", "contextmenu", "touchstart"]) {
            const ev = pointer(type);
            const parent = vi.fn();
            overlay.parentElement!.addEventListener(type, parent);
            overlay.dispatchEvent(ev);
            expect(ev.defaultPrevented, type).toBe(true);
            expect(parent, type).not.toHaveBeenCalled();
        }
    });

    it("a partial slide keeps the lock, a full slide removes it", async () => {
        await mountMap();
        await lock();
        stubLockLayout();
        await slide(100);
        expect(host.querySelector(".map-lock")).not.toBeNull();
        expect(isBackBlocked()).toBe(true);
        await slide(240 * 0.9);
        expect(host.querySelector(".map-lock")).not.toBeNull();
        await slide(240);
        expect(host.querySelector(".map-lock")).toBeNull();
        expect(isBackBlocked()).toBe(false);
        expect(lockButton()).not.toBeNull();
        expect(recorder.stop).not.toHaveBeenCalled();
    });

    it("a cancelled slide keeps the lock", async () => {
        await mountMap();
        await lock();
        stubLockLayout();
        const handle = host.querySelector<HTMLElement>(".map-lock__handle")!;
        handle.dispatchEvent(pointerAt("pointerdown", 0));
        handle.dispatchEvent(pointerAt("pointermove", 240));
        handle.dispatchEvent(pointerAt("pointercancel", 240));
        handle.dispatchEvent(pointerAt("pointerup", 240));
        await flush();
        expect(host.querySelector(".map-lock")).not.toBeNull();
    });

    it("a lost pointer capture puts the handle back", async () => {
        await mountMap();
        await lock();
        stubLockLayout();
        const handle = host.querySelector<HTMLElement>(".map-lock__handle")!;
        handle.dispatchEvent(pointerAt("pointerdown", 0));
        handle.dispatchEvent(pointerAt("pointermove", 240));
        handle.dispatchEvent(pointerAt("lostpointercapture", 240));
        handle.dispatchEvent(pointerAt("pointerup", 240));
        await flush();
        expect(host.querySelector(".map-lock")).not.toBeNull();
        await slide(240);
        expect(host.querySelector(".map-lock")).toBeNull();
    });

    it("a new primary pointer takes over a slide whose end never came; a second finger does not", async () => {
        await mountMap();
        await lock();
        stubLockLayout();
        const handle = host.querySelector<HTMLElement>(".map-lock__handle")!;
        const second = (type: string, x: number) => Object.assign(pointerAt(type, x), { pointerId: 2, isPrimary: false });
        handle.dispatchEvent(pointerAt("pointerdown", 0));
        handle.dispatchEvent(second("pointerdown", 0));
        handle.dispatchEvent(second("pointermove", 240));
        handle.dispatchEvent(second("pointerup", 240));
        await flush();
        expect(host.querySelector(".map-lock")).not.toBeNull();
        // pointer 1 lifted off the handle without a pointerup: pointer 3 is primary.
        const next = (type: string, x: number) => Object.assign(pointerAt(type, x), { pointerId: 3 });
        handle.dispatchEvent(next("pointerdown", 0));
        handle.dispatchEvent(next("pointermove", 240));
        handle.dispatchEvent(next("pointerup", 240));
        await flush();
        expect(host.querySelector(".map-lock")).toBeNull();
    });

    it("a native stop removes the lock and frees back", async () => {
        await mountMap();
        await lock();
        stateListener!({ state: "idle", entryId: null });
        await flush();
        expect(host.querySelector(".map-lock")).toBeNull();
        expect(isBackBlocked()).toBe(false);
    });

    it("leaving the screen locked frees back", async () => {
        await mountMap();
        await lock();
        app!.destroy();
        app = null;
        expect(isBackBlocked()).toBe(false);
    });

    it("the screen going to sleep releases the lock", async () => {
        await mountMap();
        await lock();
        setHidden(true);
        await flush();
        expect(host.querySelector(".map-lock")).toBeNull();
        expect(isBackBlocked()).toBe(false);
        setHidden(false);
        await flush();
        expect(host.querySelector(".map-lock")).toBeNull();
    });

    it("the App pause event releases the lock", async () => {
        await mountMap();
        await lock();
        appListeners.get("pause")!();
        await flush();
        expect(host.querySelector(".map-lock")).toBeNull();
        expect(isBackBlocked()).toBe(false);
    });

    it("with release on sleep off, the lock survives sleep but not a stop", async () => {
        store.set("map.lock.releaseOnSleep", "false");
        await mountMap();
        await lock();
        setHidden(true);
        appListeners.get("pause")!();
        await flush();
        setHidden(false);
        await flush();
        expect(host.querySelector(".map-lock")).not.toBeNull();
        expect(isBackBlocked()).toBe(true);
        stateListener!({ state: "idle", entryId: null });
        await flush();
        expect(host.querySelector(".map-lock")).toBeNull();
        expect(isBackBlocked()).toBe(false);
    });

    it("a stop missed while hidden drops the lock once the screen is visible", async () => {
        store.set("map.lock.releaseOnSleep", "false");
        await mountMap();
        await lock();
        setHidden(true);
        await flush();
        recState = "idle";
        setHidden(false);
        await flush();
        await flush();
        expect(host.querySelector(".map-lock")).toBeNull();
        expect(isBackBlocked()).toBe(false);
    });

    it("with the lock turned off, no lock button and no overlay", async () => {
        store.set("map.lock.enabled", "false");
        await mountMap();
        expect(button(t("map.pause"))).not.toBeNull();
        expect(lockButton()).toBeNull();
        expect(host.querySelector(".map-lock")).toBeNull();
    });

    it("the two settings are on by default and stored when changed", async () => {
        await mountMap();
        const enabled = setting(t("map.lock_enabled"));
        const onSleep = setting(t("map.lock_release_on_sleep"));
        expect(enabled.checked).toBe(true);
        expect(onSleep.checked).toBe(true);

        onSleep.checked = false;
        onSleep.dispatchEvent(new Event("change", { bubbles: true }));
        await flush();
        expect(store.get("map.lock.releaseOnSleep")).toBe("false");

        enabled.checked = false;
        enabled.dispatchEvent(new Event("change", { bubbles: true }));
        await flush();
        expect(store.get("map.lock.enabled")).toBe("false");
        expect(lockButton()).toBeNull();

        enabled.checked = true;
        enabled.dispatchEvent(new Event("change", { bubbles: true }));
        await flush();
        expect(store.get("map.lock.enabled")).toBe("true");
        expect(lockButton()).not.toBeNull();
    });

    it("the settings show while idle too", async () => {
        recState = "idle";
        await mountMap();
        expect(setting(t("map.lock_enabled"))).toBeTruthy();
        expect(setting(t("map.lock_release_on_sleep"))).toBeTruthy();
    });
});

describe("Maps screen, GPX export", () => {
    const track = (id: string, name: string, state: string) => ({
        id,
        type: "track",
        params: {
            name, state, startedAt: 1000, endedAt: state === "done" ? 2000 : null,
            distanceM: 0, elapsedS: 0, movingS: 0, pointCount: 2, bbox: null,
        },
    });

    it("each finished track of the list offers GPX", async () => {
        const note = {
            id: "n1", title: "Visite", done: false, archived: false, pinned: false, tags: [],
            entries: [track("t-done", "Tour", "done"), track("e1", "Live", "recording")],
        };
        const env = await mountMap([note]);
        const buttons = host.querySelectorAll<HTMLButtonElement>(".map-component__track-gpx");
        expect(buttons).toHaveLength(1);
        expect(buttons[0].textContent!.trim()).toBe("GPX");
        expect(buttons[0].getAttribute("aria-label")).toBe("Exporter en GPX : Tour");
        buttons[0].click();
        await flush();
        expect(shareTrackGpx).toHaveBeenCalledWith("t-done", "Tour", env.trackStore);
    });

    it("a second tap while the chooser is open shares nothing more", async () => {
        let finish!: (outcome: "shared") => void;
        vi.mocked(shareTrackGpx).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
        const note = {
            id: "n1", title: "Visite", done: false, archived: false, pinned: false, tags: [],
            entries: [track("t-done", "Tour", "done")],
        };
        await mountMap([note]);
        const gpx = () => host.querySelector<HTMLButtonElement>(".map-component__track-gpx")!;

        gpx().click();
        await flush();
        expect(gpx().disabled).toBe(true);
        gpx().dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await flush();
        expect(shareTrackGpx).toHaveBeenCalledTimes(1);

        finish("shared");
        await flush();
        expect(gpx().disabled).toBe(false);
        expect(host.textContent).not.toContain("Le fichier GPX n'a pu être partagé");
    });
});
