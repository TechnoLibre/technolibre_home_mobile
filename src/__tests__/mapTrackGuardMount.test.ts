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
import { t } from "../i18n";

const recorder = vi.mocked(TrackRecorder) as any;

let host: HTMLElement;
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

async function mountMap(): Promise<void> {
    const c: any = await mount(MapComponent as any, host, { props: {}, env: env() } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    for (let i = 0; i < 4; i++) await flush();
}

/** The button whose label reads `label`. */
function button(label: string): HTMLButtonElement | null {
    return [...host.querySelectorAll<HTMLButtonElement>("button")]
        .find((b) => b.textContent!.trim().endsWith(label)) ?? null;
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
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
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    vi.useRealTimers();
    app?.destroy();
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
});
