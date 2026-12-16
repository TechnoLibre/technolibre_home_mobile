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

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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

    /** The figure holds no blue dot nor bare phone any more: a hand grips the phone. */
    const noDot = () => {
        expect(host.querySelector(".map-compass-component__dot")).toBeNull();
        expect(host.querySelector(".map-compass-component__phone")).toBeNull();
        expect(host.querySelector(".map-compass-component__guide circle:not(.map-compass-component__lens)")).toBeNull();
    };

    it("animates a hand that grips the phone and turns and tips at the wrist along the 8", async () => {
        await mountScreen();
        expect(guide().classList.contains("map-compass-component__guide--still")).toBe(false);
        const hand = host.querySelector<HTMLElement>(".map-compass-component__hand")!;
        expect(hand).not.toBeNull();
        expect(hand.classList.contains("map-compass-component__hand--moving")).toBe(true);
        // The wrist tips the hand, the hand turns inside it; the forearm stays outside both.
        const wrist = hand.parentElement!;
        expect(wrist.classList.contains("map-compass-component__wrist")).toBe(true);
        expect(wrist.closest(".map-compass-component__lane-y")).not.toBeNull();
        const forearm = host.querySelector(".map-compass-component__forearm")!;
        expect(forearm).not.toBeNull();
        expect(wrist.contains(forearm)).toBe(false);
        // Screen and thumb on the front.
        const face = (name: string) => hand.querySelector(`.map-compass-component__face--${name}`)!;
        expect(face("front").querySelector(".map-compass-component__screen")).not.toBeNull();
        expect(face("front").querySelector(".map-compass-component__thumb")).not.toBeNull();
        // The phone's back with its camera, under one outline of the back of the hand, its fingers parted by creases.
        expect(face("back").querySelector(".map-compass-component__body--back")).not.toBeNull();
        expect(face("back").querySelector(".map-compass-component__lens")).not.toBeNull();
        const back = face("back").querySelectorAll(".map-compass-component__skin");
        expect(back.length).toBe(1);
        expect(back[0].getAttribute("d")).toMatch(/^M16 60 [^Z]*(A3\.5 3\.5 0 0 1 [^A]*){4}Z$/);
        expect(face("back").querySelector(".map-compass-component__crease")!.getAttribute("d")).toMatch(/^M/);
        // The thin edge with its button, the hand in profile round it, and the top closing the box.
        expect(face("side").getAttribute("viewBox")).toBe("0 0 16 60");
        const edge = face("side").querySelector(".map-compass-component__body--edge")!;
        expect(Number(edge.getAttribute("width"))).toBeLessThanOrEqual(26 / 6);
        expect(face("side").querySelector(".map-compass-component__button")).not.toBeNull();
        const profile = face("side").querySelectorAll(".map-compass-component__skin");
        expect(profile.length).toBe(1);
        expect(profile[0].classList.contains("map-compass-component__profile")).toBe(true);
        expect(face("top").querySelector(".map-compass-component__body--edge")).not.toBeNull();
        expect(host.querySelector(".map-compass-component__arrows")).toBeNull();
        noDot();
    });

    it("draws the 8 still, the hand at its centre in a ring of arrows, under reduced motion", async () => {
        document.documentElement.dataset.reduceMotion = "true";
        await mountScreen();
        expect(guide().classList.contains("map-compass-component__guide--still")).toBe(true);
        expect(host.querySelector("[class*='--moving']")).toBeNull();
        expect(host.querySelector("animateMotion")).toBeNull();
        const hand = host.querySelector<HTMLElement>(".map-compass-component__hand")!;
        expect(hand).not.toBeNull();
        expect(hand.querySelector(".map-compass-component__face--front .map-compass-component__screen")).not.toBeNull();
        expect(host.querySelector(".map-compass-component__forearm")).not.toBeNull();
        expect(host.querySelector(".map-compass-component__arrows .map-compass-component__arrowhead")).not.toBeNull();
        expect(host.querySelector(".map-compass-component__arrow--back")).not.toBeNull();
        expect(host.querySelector(".map-compass-component__path")).not.toBeNull();
        noDot();
    });

    it("turns the hand about the forearm and tips it in phase with lane-y, still under reduced motion", () => {
        // Styles are not rendered in this suite: the rules are read from source.
        const scss = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "../components/map/compass/map_compass_component.scss"),
            "utf-8",
        );
        const keyframes = (name: string) => {
            const at = scss.indexOf(`@keyframes ${name} {`);
            expect(at, name).toBeGreaterThanOrEqual(0);
            return scss.slice(at, scss.indexOf("\n}", at));
        };
        expect(keyframes("mc-wrist")).toMatch(/rotateY\(0deg\)[\s\S]*rotateY\(180deg\)/);
        // Back at the loops' tops (lane-y's `from`), forward at their bottoms.
        expect(keyframes("mc-tilt")).toMatch(/from \{\s*transform: rotateX\(35deg\)[\s\S]*to \{\s*transform: rotateX\(-35deg\)/);
        expect(scss).toContain("animation: mc-lane-y 0.75s $mc-sine -1.125s infinite alternate;");
        expect(scss).toMatch(
            /&__wrist \{[^}]*transform-origin: 50% 100%;[^}]*animation: mc-tilt 0\.75s \$mc-sine -1\.125s infinite alternate;/,
        );
        expect(scss).toMatch(/&__guide--still &__wrist \{\s*animation: none;/);
        // The profile shows round edge-on only: mc-profile keeps the wrist's period and direction.
        expect(scss).toMatch(/&__profile \{\s*opacity: 0;/);
        expect(scss).toContain("animation: mc-profile 1.5s linear infinite alternate;");
        expect(keyframes("mc-profile")).toMatch(/39\.3% \{\s*opacity: 0;[\s\S]*55\.3% \{\s*opacity: 1;[\s\S]*60\.7%,/);
        const reduced = scss.slice(scss.indexOf("@media (prefers-reduced-motion: reduce)"));
        expect(reduced).toContain(".map-compass-component__wrist,");
        expect(reduced).toContain(".map-compass-component__hand,");
        expect(reduced).toContain(".map-compass-component__profile {");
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
