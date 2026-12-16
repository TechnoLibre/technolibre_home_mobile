// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the calibration screen on the real Owl.
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});
vi.mock("@capacitor/app", () => ({
    App: { addListener: vi.fn(async () => ({ remove: vi.fn(async () => undefined) })) },
}));

import { mount } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { MapCompassComponent } from "../components/map/compass/map_compass_component";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";

let host: HTMLElement;
let apps: Array<{ destroy(): void }>;
/** The compass `heading` listener the screen registered. */
let compassCb: ((e: unknown) => void) | null;

/** Owl renders on the next animation frame; the compass start chains promises. */
const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
};

async function mountScreen() {
    const c: any = await mount(MapCompassComponent as any, host, { env: {} } as any);
    apps.push({ destroy: () => c.__owl__.app.destroy() });
    await flush();
    return c;
}

const steps = () => Array.from(host.querySelectorAll<HTMLElement>(".map-compass-component__steps li"));
const hint = () => host.querySelector<HTMLElement>(".map-compass-component__hint");
const guide = () => host.querySelector<HTMLElement>(".map-compass-component__guide")!;

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("app_lang", "fr");
    delete document.documentElement.dataset.reduceMotion;
    host = document.createElement("div");
    document.body.appendChild(host);
    apps = [];
    compassCb = null;
    __setPluginMock("Compass", {
        isAvailable: vi.fn(async () => ({ available: true })),
        start: vi.fn(async () => undefined),
        stop: vi.fn(async () => undefined),
        addListener: vi.fn(async (_name: string, cb: (e: unknown) => void) => {
            compassCb = cb;
            return { remove: vi.fn(async () => undefined) };
        }),
    });
});

afterEach(() => {
    for (const a of apps) a.destroy();
    host.remove();
    delete document.documentElement.dataset.reduceMotion;
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("MapCompassComponent guide", () => {
    for (const [lang, dict] of [["fr", fr], ["en", en]] as const) {
        it(`lists the three steps in order, then the note on metal (${lang})`, async () => {
            localStorage.setItem("app_lang", lang);
            await mountScreen();
            expect(steps().map((li) => li.textContent)).toEqual([
                dict["map.compass.step_hold"],
                dict["map.compass.step_draw"],
                dict["map.compass.step_until"].replace("{level}", dict["map.compass.accuracy_high"]),
            ]);
            expect(host.querySelector(".map-compass-component__steps")!.tagName).toBe("OL");
            expect(host.textContent).toContain(dict["map.compass.away"]);
        });
    }

    it("animates a phone along the 8", async () => {
        await mountScreen();
        expect(guide().classList.contains("map-compass-component__guide--still")).toBe(false);
        expect(host.querySelector(".map-compass-component__phone--moving")).not.toBeNull();
        expect(host.querySelector(".map-compass-component__arrows")).toBeNull();
    });

    it("draws the 8 still with rotation arrows under reduced motion", async () => {
        document.documentElement.dataset.reduceMotion = "true";
        await mountScreen();
        expect(guide().classList.contains("map-compass-component__guide--still")).toBe(true);
        expect(host.querySelector("[class*='--moving']")).toBeNull();
        expect(host.querySelector("animateMotion")).toBeNull();
        expect(host.querySelector(".map-compass-component__arrows")).not.toBeNull();
        expect(host.querySelector(".map-compass-component__path")).not.toBeNull();
    });

    it("shows the hint line while it is due, and removes it at high", async () => {
        const c = await mountScreen();
        expect(hint()).toBeNull();
        c.state.hint = true;
        await flush();
        expect(hint()!.textContent).toBe(fr["map.compass.hint"]);
        compassCb!({ magneticDeg: 0, accuracy: "high", accuracyRad: 0.1 });
        await flush();
        expect(hint()).toBeNull();
        expect(host.querySelector(".map-compass-component__done")!.textContent).toBe(fr["map.compass.done"]);
    });
});
