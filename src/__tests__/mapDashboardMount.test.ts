// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the dashboard on the real Owl.
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
// @capacitor/app has no alias in vitest.config.ts: the listeners are kept by event.
const app = vi.hoisted(() => ({ listeners: new Map<string, () => void>() }));
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (event: string, fn: () => void) => {
            app.listeners.set(event, fn);
            return { remove: async () => { app.listeners.delete(event); } };
        }),
    },
}));

import { App as OwlApp, mount } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { MapDashboardComponent } from "../components/map/dashboard/map_dashboard_component";
import { translations as fr } from "../i18n/fr";
import { measureCells } from "../services/map/measures";
import type { MeasureInput } from "../services/map/measures";

/** Owl renders on the next animation frame; the plugin calls chain promises. */
const flush = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
};

const INPUT: MeasureInput = {
    speedMps: 10,
    headingDeg: 90,
    altitudeM: 120,
    trip: {
        stats: {
            distanceM: 1234,
            elapsedS: 65,
            movingS: 60,
            avgSpeedMps: 1.2,
            paceSPerKm: null,
            bbox: null,
            startedAt: null,
            endedAt: null,
        } as any,
        maxSpeedMps: 12,
    },
};

let host: HTMLElement;
/** Every KeepAwakePlugin call, in order. */
let awake: string[];
/** What isEnabled answers: the keep-awake switch as the phone has it. */
let enabled: boolean;

async function mountDashboard() {
    const onClose = vi.fn();
    const props = {
        title: "Auto",
        heading: measureCells(["heading"], INPUT)[0],
        cells: measureCells(["speed", "altitude", "distance", "elapsed", "moving", "avgSpeed", "maxSpeed"], INPUT),
        compassWeak: false,
        onClose,
    };
    const c: any = await mount(MapDashboardComponent as any, host, { props, env: {} } as any);
    await flush();
    return { c, onClose, props };
}

const root = () => host.querySelector<HTMLElement>(".map-dashboard")!;

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("app_lang", "fr");
    host = document.createElement("div");
    document.body.appendChild(host);
    app.listeners.clear();
    awake = [];
    enabled = false;
    __setPluginMock("KeepAwakePlugin", {
        isEnabled: async () => { awake.push("isEnabled"); return { enabled }; },
        setEnabled: async (o: { enabled: boolean }) => { awake.push(`setEnabled(${o.enabled})`); enabled = o.enabled; return o; },
        setBrightness: async (o: { level: number | null }) => { awake.push(`setBrightness(${o.level})`); },
    });
    // jsdom's back is a traversal queued on timers: here it lands as one popstate on the screen's entry.
    window.history.replaceState(null, "");
    vi.spyOn(window.history, "back").mockImplementation(() => {
        setTimeout(() => window.dispatchEvent(new PopStateEvent("popstate", { state: null })), 0);
    });
});

afterEach(() => {
    for (const a of [...OwlApp.apps]) a.destroy();
    __clearPluginMocks();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
});

describe("MapDashboardComponent mounted", () => {
    it("keeps the screen on without touching the brightness", async () => {
        await mountDashboard();
        expect(awake).toContain("setEnabled(true)");
        expect(awake.some((call) => call.startsWith("setBrightness"))).toBe(false);
        expect(window.history.state?.mapDashboard).toBe(true);
    });

    it("gives the screen back when it closes", async () => {
        const { c } = await mountDashboard();
        expect(awake).toEqual(["isEnabled", "setEnabled(true)"]);
        c.__owl__.app.destroy();
        await flush();
        expect(awake[awake.length - 1]).toBe("setEnabled(false)");
        expect(awake.some((call) => call.startsWith("setBrightness"))).toBe(false);
    });

    it("releases on pause and holds again on resume", async () => {
        await mountDashboard();
        awake.length = 0;
        app.listeners.get("pause")!();
        await flush();
        expect(awake).toEqual(["setEnabled(false)"]);
        app.listeners.get("resume")!();
        await flush();
        expect(awake).toEqual(["setEnabled(false)", "isEnabled", "setEnabled(true)"]);
    });

    it("back closes it", async () => {
        const { onClose } = await mountDashboard();
        window.history.back();
        await flush();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("Escape and ✕ close it", async () => {
        const first = await mountDashboard();
        root().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await flush();
        expect(first.onClose).toHaveBeenCalledTimes(1);
        first.c.__owl__.app.destroy();
        host.innerHTML = "";

        const second = await mountDashboard();
        host.querySelector<HTMLButtonElement>(".map-dashboard__close")!.click();
        await flush();
        expect(second.onClose).toHaveBeenCalledTimes(1);
    });

    it("shows the large rose and every measure but the heading", async () => {
        const { props } = await mountDashboard();
        const dialog = root();
        expect(dialog.getAttribute("role")).toBe("dialog");
        expect(dialog.getAttribute("aria-modal")).toBe("true");
        const title = host.querySelector<HTMLElement>(`#${dialog.getAttribute("aria-labelledby")}`)!;
        expect(title.textContent).toBe(fr["map.dashboard.title"]);
        expect(document.activeElement).toBe(dialog);
        expect(host.querySelector(".map-dashboard__close")!.getAttribute("aria-label"))
            .toBe(fr["map.dashboard.close"]);
        expect(host.querySelector(".map-dashboard__profile")!.textContent).toBe("Auto");
        expect(host.querySelector(".compass-rose--large")).not.toBeNull();
        expect(host.querySelectorAll(".map-dashboard__cell")).toHaveLength(props.cells.length);
        expect(host.querySelector(".map-dashboard__heading")!.textContent).toContain("90°");
        expect(host.querySelector(".map-dashboard__heading")!.textContent).toContain(fr["map.cardinal.E"]);
    });
});
