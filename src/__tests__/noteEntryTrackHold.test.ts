// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the track entry on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: { requestPermissions: vi.fn(), watchPosition: vi.fn(), clearWatch: vi.fn() },
}));
vi.mock("../plugins/mapTilesPlugin", () => ({ MapTiles: { getRoot: vi.fn() } }));
vi.mock("../plugins/trackRecorderPlugin", () => ({
    TrackRecorder: {
        addListener: vi.fn(),
        status: vi.fn(),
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

import { mount } from "@odoo/owl";
import { TrackRecorder } from "../plugins/trackRecorderPlugin";
import { NoteEntryTrackComponent } from "../components/note_entry/track/note_entry_track_component";
import type { NoteEntryTrackParams } from "../models/note";
import { HOLD_TO_CONFIRM_MS } from "../utils/holdGesture";
import { t } from "../i18n";
import { Events } from "../constants/events";
import { shareTrackGpx } from "../services/map/trackExport";

const recorder = vi.mocked(TrackRecorder) as any;

let host: HTMLElement;
let app: { destroy(): void } | null;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** A pointer event as the WebView sends it, reduced to the fields the button reads. */
function pointer(type: string): Event {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(ev, { clientX: 10, clientY: 10, button: 0, pointerId: 1, isPrimary: true });
    return ev;
}

const PARAMS: NoteEntryTrackParams = {
    name: "Trace",
    state: "recording",
    startedAt: 0,
    endedAt: null,
    distanceM: 0,
    elapsedS: 0,
    movingS: 0,
    pointCount: 0,
    bbox: null,
};

async function mountEntry(params: NoteEntryTrackParams = PARAMS): Promise<{ outer: ReturnType<typeof vi.fn>; env: { eventBus: { trigger: ReturnType<typeof vi.fn> } } }> {
    const env = {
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
    const outer = vi.fn();
    host.addEventListener("click", outer);
    const c: any = await mount(NoteEntryTrackComponent as any, host, { props: { id: "e1", params }, env } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    for (let i = 0; i < 3; i++) await flush();
    return { outer, env };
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
    recorder.addListener.mockReset().mockResolvedValue({ remove: vi.fn(async () => undefined) });
    recorder.status.mockReset().mockResolvedValue({ state: "recording", entryId: "e1", seq: 0, distanceM: 0 });
    recorder.stop.mockReset().mockResolvedValue(undefined);
    recorder.pause.mockReset().mockResolvedValue(undefined);
    recorder.resume.mockReset().mockResolvedValue(undefined);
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
    host.remove();
    vi.unstubAllGlobals();
});

describe("Track entry, Stop guard", () => {
    it("a short tap on Stop reaches nothing", async () => {
        const { outer } = await mountEntry();
        const stop = button(t("map.stop"));
        expect(stop).not.toBeNull();
        stop!.dispatchEvent(pointer("pointerdown"));
        stop!.dispatchEvent(pointer("pointerup"));
        stop!.click();
        await flush();
        expect(recorder.status).not.toHaveBeenCalled();
        expect(recorder.stop).not.toHaveBeenCalled();
        expect(outer).not.toHaveBeenCalled();
    });

    it("a 1 s hold stops this entry", async () => {
        await mountEntry();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        button(t("map.stop"))!.dispatchEvent(pointer("pointerdown"));
        await vi.advanceTimersByTimeAsync(HOLD_TO_CONFIRM_MS);
        expect(recorder.status).toHaveBeenCalledTimes(1);
        expect(recorder.stop).toHaveBeenCalledTimes(1);
    });

    it("a confirmed Stop announces the finished track", async () => {
        const { env } = await mountEntry();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        button(t("map.stop"))!.dispatchEvent(pointer("pointerdown"));
        await vi.advanceTimersByTimeAsync(HOLD_TO_CONFIRM_MS);
        vi.useRealTimers();
        for (let i = 0; i < 3; i++) await flush();
        expect(recorder.stop).toHaveBeenCalledTimes(1);
        expect(env.eventBus.trigger).toHaveBeenCalledWith(Events.TRACK_FINISHED, { entryId: "e1" });
    });

    it("Pause stays a single tap", async () => {
        await mountEntry();
        button(t("map.pause"))!.click();
        await flush();
        expect(recorder.pause).toHaveBeenCalledTimes(1);
    });
});

describe("Track entry, GPX export", () => {
    const gpx = () => host.querySelector<HTMLButtonElement>(".note-entry-track__gpx");

    it("a finished track offers Exporter en GPX", async () => {
        const { env } = await mountEntry({ ...PARAMS, state: "done", endedAt: 1 });
        expect(gpx()).not.toBeNull();
        expect(gpx()!.textContent!.trim()).toBe("Exporter en GPX");
        gpx()!.click();
        await flush();
        expect(shareTrackGpx).toHaveBeenCalledWith("e1", "Trace", (env as any).trackStore);
        expect(host.querySelector(".note-entry-track__message")).toBeNull();
    });

    it("a track still recording offers no export", async () => {
        await mountEntry();
        expect(gpx()).toBeNull();
    });

    it("a track with no point says so", async () => {
        vi.mocked(shareTrackGpx).mockResolvedValue("empty");
        await mountEntry({ ...PARAMS, state: "done", endedAt: 1 });
        gpx()!.click();
        await flush();
        await flush();
        expect(host.querySelector(".note-entry-track__message")!.textContent).toBe("Aucun point enregistré.");
    });
});
