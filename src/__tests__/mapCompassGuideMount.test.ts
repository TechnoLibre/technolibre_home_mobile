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
        // The band of wrist tips with the hand but does not turn: in the wrist, outside the hand. Its sides carry
        // on the forearm's (x 3 at its top, 1 at y 19 of the forearm's box, 54 px down the holder: 16 - 2 (y - 54) / 19).
        const cuff = wrist.querySelector(".map-compass-component__cuff")!;
        expect(cuff.parentElement).toBe(wrist);
        expect(hand.contains(cuff)).toBe(false);
        expect(cuff.classList.contains("map-compass-component__cuff--moving")).toBe(true);
        const sides = cuff.querySelector(".map-compass-component__line")!.getAttribute("d")!;
        const [x1, y1, x2, y2] = sides.match(/^M([\d.]+) ([\d.]+) L([\d.]+) ([\d.]+)/)!.slice(1).map(Number);
        for (const [x, y] of [[x1, y1], [x2, y2]]) expect(x).toBeCloseTo(16 - (2 * (y - 54)) / 19, 1);
        // No line across the band's top nor its bottom: it runs on into the palm and the forearm.
        expect(sides.split("M").length - 1).toBe(2);
        // Screen and thumb on the front.
        const face = (name: string) => hand.querySelector(`.map-compass-component__face--${name}`)!;
        expect(face("front").querySelector(".map-compass-component__screen")).not.toBeNull();
        expect(face("front").querySelector(".map-compass-component__thumb")).not.toBeNull();
        // The phone's back with its camera, under one outline of the back of the hand, its fingers parted by creases.
        expect(face("back").querySelector(".map-compass-component__body--back")).not.toBeNull();
        expect(face("back").querySelector(".map-compass-component__lens")).not.toBeNull();
        const back = face("back").querySelectorAll(".map-compass-component__skin");
        expect(back.length).toBe(1);
        // Filled bare, outlined apart: the heel's outline is the one that fades as the hand turns.
        expect(back[0].classList.contains("map-compass-component__skin--bare")).toBe(true);
        expect(face("back").querySelectorAll(".map-compass-component__heel").length).toBe(1);
        expect(face("front").querySelectorAll(".map-compass-component__heel").length).toBe(1);
        const backD = back[0].getAttribute("d")!;
        const knuckles = Array.from(backD.matchAll(/A([\d.]+) [\d.]+ 0 0 1 ([\d.]+) ([\d.]+)/g));
        expect(backD).toMatch(/^M16 60 .*Z$/);
        expect(knuckles.length).toBe(4);
        // Each knuckle is a 7-unit arc between the fingers' rows: its bulge stays within the edge's outline (x 37.75).
        for (const [, r, x] of knuckles) {
            const bulge = Number(r) - Math.sqrt(Number(r) ** 2 - 3.5 ** 2);
            expect(Number(x) + bulge).toBeLessThanOrEqual(37.75);
        }
        const creases = face("back").querySelector(".map-compass-component__crease")!.getAttribute("d")!;
        expect(creases).toMatch(/^M/);
        expect(creases).not.toContain("q");
        // The thin edge with its button, the fingers across it, the hand in profile round it.
        expect(face("side").getAttribute("viewBox")).toBe("0 0 16 60");
        const edge = face("side").querySelector(".map-compass-component__body--edge")!;
        expect(Number(edge.getAttribute("width"))).toBeLessThanOrEqual(26 / 6);
        expect(face("side").querySelector(".map-compass-component__button")).not.toBeNull();
        expect(face("side").querySelectorAll(".map-compass-component__profile").length).toBe(1);
        // The profile's outline leaves its bottom open, where the palm runs on into the wrist.
        const profileLine = face("side").querySelector(".map-compass-component__profile .map-compass-component__line")!;
        expect(profileLine.getAttribute("d")).not.toMatch(/Z$/);
        // The fingers across the edge have a face of their own, in front of the edge's.
        expect(face("side").querySelector(".map-compass-component__side-finger")).toBeNull();
        const sideFingers = Array.from(face("fingers").querySelectorAll(".map-compass-component__side-finger"));
        expect(sideFingers.map((f) => f.getAttribute("y"))).toEqual(["21", "28", "35", "42"]);
        for (const f of sideFingers) {
            // Across the whole depth of the edge (x 6..10), not inside the profile.
            expect(Number(f.getAttribute("x"))).toBeLessThan(6);
            expect(Number(f.getAttribute("x")) + Number(f.getAttribute("width"))).toBeGreaterThan(10);
            expect(f.classList.contains("map-compass-component__profile")).toBe(false);
        }
        expect(face("front").querySelectorAll(".map-compass-component__front-finger").length).toBe(4);
        // The top spans only the straight part of the phone's top (x 16..32 of the hand's box), the corners join it.
        const lid = face("top").querySelector(".map-compass-component__body--lid")!;
        expect(Number(lid.getAttribute("width"))).toBeLessThanOrEqual(16);
        // As deep as the phone ($mc-depth, 4 px), filled bare, its long sides alone outlined: it reads as the
        // same band as the edge and the corners, not as a cap set on them.
        expect(lid.getAttribute("height")).toBe("4");
        expect(lid.classList.contains("map-compass-component__body--bare")).toBe(true);
        expect(face("top").querySelector(".map-compass-component__rim")!.getAttribute("d")).toBe("M0 0 H16 M0 4 H16");
        expect(hand.querySelectorAll("[class*='__face--corner-']").length).toBe(4);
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
        // The band of wrist stays, still, behind the palm that covers it face-on.
        expect(host.querySelector(".map-compass-component__cuff")).not.toBeNull();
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
        // The profile, the front and back faces and both sets of fingers switch on and off with the
        // wrist's period and direction, by visibility, never by opacity: no hand is ever half drawn.
        expect(scss).toMatch(/&__hand--moving &__face--front,\s*&__hand--moving &__face--back \{\s*animation: mc-faces /);
        for (const name of ["profile", "faces", "front-finger", "side-finger"]) {
            expect(scss).toContain(`animation: mc-${name} 1.5s linear infinite alternate;`);
            expect(keyframes(`mc-${name}`)).not.toContain("opacity");
        }
        expect(scss).toMatch(/&__profile \{\s*visibility: hidden;/);
        expect(scss).toMatch(/&__side-finger \{\s*visibility: hidden;/);
        /** Whether `name` is visible at share `p` (in %), as CSS interpolates visibility between its keyframes. */
        const visibleAt = (name: string) => {
            const stops: Array<[number, boolean]> = [];
            for (const m of keyframes(name).matchAll(/((?:[\d.]+%,?\s*)+)\{\s*visibility: (\w+);/g)) {
                for (const at of m[1].split(",")) stops.push([parseFloat(at), m[2] === "visible"]);
            }
            stops.sort((a, b) => a[0] - b[0]);
            return (p: number): boolean => {
                const k = stops.findIndex(([at]) => at >= p);
                const [at, v] = stops[k];
                // On a keyframe, its own value; between two, visible if either end is.
                return at === p ? v : v || stops[k - 1][1];
            };
        };
        const profile = visibleAt("mc-profile");
        const faces = visibleAt("mc-faces");
        const front = visibleAt("mc-front-finger");
        const side = visibleAt("mc-side-finger");
        // The eased angle passes 83° at 47.55 % and 97° at 52.45 % (cubic-bezier(0.37, 0, 0.63, 1)), 45° at 33.47 %.
        expect([47.55, 47.555, 52.445, 52.45].map(profile)).toEqual([false, true, true, false]);
        expect([47.545, 47.55, 52.45, 52.455].map(faces)).toEqual([true, false, false, true]);
        expect([33.465, 33.47].map(front)).toEqual([true, false]);
        expect([33.47, 33.475].map(side)).toEqual([false, true]);
        // Never two hands nor two sets of fingers; a hand everywhere but on the swaps' own instants.
        for (let i = 0; i <= 20000; i++) {
            const p = i / 200;
            expect(profile(p) && faces(p), `profile and faces at ${p}%`).toBe(false);
            expect(front(p) && side(p), `two sets of fingers at ${p}%`).toBe(false);
            if (i < 20000) expect(profile(p + 0.0025) || faces(p + 0.0025), `a hand at ${p + 0.0025}%`).toBe(true);
        }
        // The heels' outlines and the wrist band cross-fade, with the wrist's period and direction: the heels whole
        // below 50° (35.47 %) and past 130° (64.53 %), the band whole from 60° to 120° (39.29 % to 60.71 %).
        expect(scss).toContain("animation: mc-heel 1.5s linear infinite alternate;");
        expect(scss).toContain("animation: mc-cuff 1.5s linear infinite alternate;");
        /** The opacity of `name` at each of its keyframes, by share in %. */
        const opacities = (name: string) => {
            const at = new Map<number, number>();
            for (const m of keyframes(name).matchAll(/((?:[\d.]+%,?\s*)+)\{\s*opacity: ([\d.]+);/g)) {
                for (const p of m[1].split(",")) at.set(parseFloat(p), Number(m[2]));
            }
            return at;
        };
        const heel = opacities("mc-heel");
        const band = opacities("mc-cuff");
        expect([...heel.keys()]).toEqual([...band.keys()]);
        for (const [p, o] of heel) expect(o + band.get(p)!, `heel and band at ${p}%`).toBe(1);
        expect([0, 35.47, 39.29, 60.71, 64.53, 100].map((p) => heel.get(p))).toEqual([1, 1, 0, 0, 1, 1]);
        const reduced = scss.slice(scss.indexOf("@media (prefers-reduced-motion: reduce)"));
        expect(reduced).toContain(".map-compass-component__wrist,");
        expect(reduced).toContain(".map-compass-component__hand,");
        expect(reduced).toContain(".map-compass-component__profile,");
        expect(reduced).toContain(".map-compass-component__face--front,");
        expect(reduced).toContain(".map-compass-component__face--back,");
        expect(reduced).toContain(".map-compass-component__heel,");
        expect(reduced).toContain(".map-compass-component__cuff,");
        expect(reduced).toContain(".map-compass-component__front-finger,");
        expect(reduced).toContain(".map-compass-component__side-finger {");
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
