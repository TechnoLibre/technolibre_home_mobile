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
import { compile } from "sass";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mount } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { MapCompassComponent, RAIL, RAIL_WIDTH, figureEight } from "../components/map/compass/map_compass_component";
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
        // The holder rides the 8 drawn on the stage: its rail is the component's, centred on the holder's centre.
        const holder = wrist.parentElement!;
        expect(holder.classList.contains("map-compass-component__holder--moving")).toBe(true);
        expect(holder.contains(forearm)).toBe(true);
        expect(holder.getAttribute("style")).toBe(RAIL);
        expect(RAIL).toMatch(/^--mc-rail: path\('M24 30 C[^']*'\)$/);
        // The band of wrist tips with the hand but does not turn: in a wrist of its own, before the hand's, so it is
        // drawn behind every face of the hand. Its sides carry on the forearm's (x 3 at its top, 1 at y 19 of the
        // forearm's box, 54 px down the holder: 16 - 2 (y - 54) / 19).
        const cuff = holder.querySelector(".map-compass-component__cuff")!;
        const band = cuff.parentElement!;
        expect(band.classList.contains("map-compass-component__wrist")).toBe(true);
        expect(band.classList.contains("map-compass-component__wrist--band")).toBe(true);
        expect(band.parentElement).toBe(holder);
        expect(band.nextElementSibling).toBe(wrist);
        expect(band.children.length).toBe(1);
        expect(hand.contains(cuff)).toBe(false);
        expect(cuff.classList.contains("map-compass-component__cuff--moving")).toBe(true);
        const sides = cuff.querySelector(".map-compass-component__line")!.getAttribute("d")!;
        const [x1, y1, x2, y2] = sides.match(/^M([\d.]+) ([\d.]+) L([\d.]+) ([\d.]+)/)!.slice(1).map(Number);
        for (const [x, y] of [[x1, y1], [x2, y2]]) expect(x).toBeCloseTo(16 - (2 * (y - 54)) / 19, 1);
        // No line across the band's top nor its bottom: it runs on into the palm and the forearm.
        expect(sides.split("M").length - 1).toBe(2);
        // Its nape runs the same sides 1.5 units higher, under the little finger, with no line across its top.
        const nape = cuff.querySelector(".map-compass-component__nape")!;
        const napeSides = nape.querySelector(".map-compass-component__line")!.getAttribute("d")!;
        const ends = Array.from(napeSides.matchAll(/([\d.]+) ([\d.]+)/g), (m) => [Number(m[1]), Number(m[2])]);
        expect(ends.length).toBe(4);
        // Each on a side's line, the right side the left one mirrored about the axis (x 24).
        for (const [x, y] of ends) expect(Math.min(x, 48 - x)).toBeCloseTo(16 - (2 * (y - 54)) / 19, 1);
        expect(Math.min(...ends.map(([, y]) => y))).toBe(47.5);
        expect(napeSides.split("M").length - 1).toBe(2);
        // Screen and thumb on the front.
        const face = (name: string) => hand.querySelector(`.map-compass-component__face--${name}`)!;
        expect(face("front").querySelector(".map-compass-component__screen")).not.toBeNull();
        expect(face("front").querySelector(".map-compass-component__thumb")).not.toBeNull();
        // The phone's back with its camera, under one outline of the back of the hand, its fingers parted by creases.
        expect(face("back").querySelector(".map-compass-component__body--back")).not.toBeNull();
        expect(face("back").querySelector(".map-compass-component__lens")).not.toBeNull();
        const back = Array.from(face("back").querySelectorAll(".map-compass-component__skin")).filter(
            (e) => !e.closest(".map-compass-component__cover"),
        );
        expect(back.length).toBe(1);
        // Filled bare, outlined apart: the heel's outline under the band's cover, the rest of the face over it.
        expect(back[0].classList.contains("map-compass-component__skin--bare")).toBe(true);
        for (const side of ["front", "back"]) {
            const parts = Array.from(face(side).children);
            const heel = face(side).querySelectorAll(".map-compass-component__heel");
            const cover = face(side).querySelectorAll(`.map-compass-component__cover--${side}`);
            expect(heel.length).toBe(1);
            expect(cover.length).toBe(1);
            // A bare fill of skin; the back's is a group that carries its own piece of the shade over it, faded
            // out down the wrist like the hand's (see the shade's test).
            const coverSkin = side === "front" ? cover[0] : cover[0].querySelector(".map-compass-component__skin")!;
            expect(coverSkin.classList.contains("map-compass-component__skin--bare")).toBe(true);
            if (side === "back") {
                expect(cover[0].tagName.toLowerCase()).toBe("g");
                expect(Array.from(cover[0].children).map((e) => e.getAttribute("class"))).toEqual([
                    "map-compass-component__skin map-compass-component__skin--bare",
                    "map-compass-component__shade map-compass-component__shade--wrist",
                ]);
                expect(cover[0].children[1].getAttribute("d")).toBe(coverSkin.getAttribute("d"));
            }
            // Right after the heel's outline, then the outline's upper part and all that lies over the palm. The
            // back's is clipped on the heel's outline past the phone's left edge (x 38.5), under the little finger.
            const clip = cover[0].closest(".map-compass-component__cover-clip");
            const coverPart = side === "front" ? cover[0] : clip!;
            expect(clip === null).toBe(side === "front");
            if (clip) {
                const id = clip.getAttribute("clip-path")!.match(/^url\(#([\w-]+)\)$/)![1];
                const rect = face(side).querySelector(`clipPath[id="${id}"] rect`)!;
                expect(Number(rect.getAttribute("x"))).toBe(0);
                expect(Number(rect.getAttribute("x")) + Number(rect.getAttribute("width"))).toBe(38.5);
                expect(Number(rect.getAttribute("height"))).toBeGreaterThan(61);
            }
            expect(parts.indexOf(coverPart)).toBe(parts.indexOf(heel[0]) + 1);
            const line = Array.from(face(side).querySelectorAll(".map-compass-component__line:not(.map-compass-component__heel)"));
            expect(line.length).toBe(1);
            expect(parts.indexOf(line[0])).toBeGreaterThan(parts.indexOf(coverPart));
            // The band's shape, half a stroke inside its sides, from its top (49 in front, 47.5 behind with the
            // nape) down past the heel's bottom outline (y 60.75).
            const d = coverSkin.getAttribute("d")!;
            const [x0, top, x1, x2, bottom, x3] = d.match(/^M([\d.]+) ([\d.]+) H([\d.]+) L([\d.]+) ([\d.]+) H([\d.]+) Z$/)!.slice(1).map(Number);
            expect(top).toBe(side === "front" ? 49 : 47.5);
            expect(bottom).toBeGreaterThan(60.75);
            for (const [x, y] of [[x0, top], [x3, bottom]]) expect(x).toBeCloseTo(16 - (2 * (y - 54)) / 19 + 0.75, 1);
            expect(x1).toBeCloseTo(48 - x0, 2);
            expect(x2).toBeCloseTo(48 - x3, 2);
        }
        const backD = back[0].getAttribute("d")!;
        const knuckles = Array.from(backD.matchAll(/A([\d.]+) [\d.]+ 0 0 1 ([\d.]+) ([\d.]+)/g));
        expect(backD).toMatch(/^M16 60 .*Z$/);
        // Below the little finger the heel runs down the edge's outline, over the phone's bottom corner.
        expect(backD).toContain("A4.4 4.4 0 0 1 37.47 47 C37.75");
        expect(face("back").querySelector(".map-compass-component__heel")!.getAttribute("d")).toMatch(/ 37\.47 47$/);
        expect(face("back").querySelector(".map-compass-component__line:not(.map-compass-component__heel)")!.getAttribute("d")).toMatch(
            / 37\.47 47$/,
        );
        expect(knuckles.length).toBe(4);
        // Each knuckle is a 7-unit arc between the fingers' rows: its bulge stays within the edge's outline (x 37.75).
        for (const [, r, x, y] of knuckles.slice(0, 3)) {
            const bulge = Number(r) - Math.sqrt(Number(r) ** 2 - 3.5 ** 2);
            expect(Number(x) + bulge).toBeLessThanOrEqual(37.75);
            expect(Number(y) % 7).toBe(0);
        }
        // The little finger's stops where the heel starts, on its own circle (round x 36 - 2.67, y 45.5): neither
        // outline curls in under the finger past the other's end.
        const [, r, x, y] = knuckles[3].map(Number);
        expect(Math.hypot(x - (36 - Math.sqrt(r ** 2 - 3.5 ** 2)), y - 45.5)).toBeCloseTo(r, 2);
        expect(y).toBe(47);
        // The phone's back turns its top corner on the left edge (x 37 of the back's box) by the corner facets' two
        // chords, the points at 0°, 45° and 90° of the arc of radius 5 round (32, 7): their rims lie on its outline.
        const backBody = face("back").querySelector(".map-compass-component__body--back")!.getAttribute("d")!;
        const c45 = 5 * Math.SQRT1_2;
        expect(backBody).toContain(`H32 L${(32 + c45).toFixed(2)} ${(7 - c45).toFixed(2)} L37 7 V45`);
        // The shade darkens the phone's back inside its outline, under the camera; then the camera's and the lens's
        // fills, without the lens's ring of stroke (even-odd); then the hand's skin under its outlines, and the band's
        // cover over it, both fading out from the band's top (y 47.5) to the heel's bottom (y 60), where the band
        // runs on into the forearm, which does not tip away.
        const backParts = Array.from(face("back").children);
        const shades = Array.from(face("back").querySelectorAll(".map-compass-component__shade"));
        expect(shades.map((e) => e.tagName.toLowerCase())).toEqual(["path", "path", "path", "path"]);
        expect(shades.map((e) => e.classList.contains("map-compass-component__shade--wrist"))).toEqual([false, false, true, true]);
        expect(shades[3].closest(".map-compass-component__cover--back")).not.toBeNull();
        const fade = face("back").querySelector("linearGradient#map-compass-component-wrist-fade")!;
        expect(fade.getAttribute("gradientUnits")).toBe("userSpaceOnUse");
        expect(["x1", "y1", "x2", "y2"].map((a) => Number(fade.getAttribute(a)))).toEqual([0, 47.5, 0, 60]);
        expect(Array.from(fade.querySelectorAll("stop")).map((e) => [e.getAttribute("offset"), e.getAttribute("stop-opacity")])).toEqual([
            ["0", null],
            ["1", "0"],
        ]);
        const bodyBack = face("back").querySelector(".map-compass-component__body--back")!;
        expect(backParts.indexOf(shades[0])).toBe(backParts.indexOf(bodyBack) + 1);
        expect(backParts.indexOf(face("back").querySelector(".map-compass-component__camera")!)).toBe(backParts.indexOf(shades[0]) + 1);
        expect(shades[0].getAttribute("d")).toMatch(/^M16 2\.75 H/);
        expect(shades[0].getAttribute("d")).toContain("V45 A4.25 4.25 0 0 1 32 49.25 H16");
        expect(backParts.indexOf(shades[1])).toBe(backParts.indexOf(face("back").querySelector(".map-compass-component__lens")!) + 1);
        expect(shades[1].getAttribute("fill-rule")).toBe("evenodd");
        expect(shades[1].getAttribute("d")).toMatch(/^M17 5\.5 H20 A2\.5 2\.5 0 0 1 22\.5 8 /);
        expect(shades[1].getAttribute("d")).toContain("M15.25 10.5 A3.25 3.25 0 1 0 21.75 10.5");
        expect(shades[1].getAttribute("d")).toContain("M16.75 10.5 A1.75 1.75 0 1 0 20.25 10.5");
        expect(backParts.indexOf(shades[2])).toBe(backParts.indexOf(back[0]) + 1);
        expect(shades[2].getAttribute("d")).toBe(backD);
        const creases = face("back").querySelector(".map-compass-component__crease")!.getAttribute("d")!;
        expect(creases).toMatch(/^M/);
        expect(creases).not.toContain("q");
        // The thin edge with its button, the fingers across it, the hand in profile round it.
        expect(face("side").getAttribute("viewBox")).toBe("0 0 16 60");
        const edge = face("side").querySelector(".map-compass-component__body--edge")!;
        expect(Number(edge.getAttribute("width"))).toBeLessThanOrEqual(26 / 6);
        // Its fill stays off the front's and the back's planes (x 6 and 10), and its outline on the screen's side
        // stops where the front's fingers lie in that plane (y 21 to 49). It starts where the corner's lower facet
        // does (y 7) and ends inside the little finger (y 42 to 49), where the palm wraps the phone's corner; its
        // outline on the back's side stops halfway down that finger, its round cap well inside it.
        expect(Number(edge.getAttribute("x"))).toBeGreaterThan(6);
        expect(Number(edge.getAttribute("x")) + Number(edge.getAttribute("width"))).toBeLessThan(10);
        expect(Number(edge.getAttribute("y")) + Number(edge.getAttribute("height"))).toBe(48.5);
        expect(face("side").querySelector(".map-compass-component__rim")!.getAttribute("d")).toBe("M6 7 V45.5 M10 21 V7");
        expect(face("side").querySelector(".map-compass-component__button")).not.toBeNull();
        expect(face("side").querySelectorAll(".map-compass-component__profile").length).toBe(1);
        // The profile's outline leaves its bottom open, where the palm runs on into the wrist, past the hinge (y 60):
        // the dive lifts it, and it still reaches the forearm.
        const profileLine = face("side").querySelector(".map-compass-component__profile .map-compass-component__line")!;
        expect(profileLine.getAttribute("d")).not.toMatch(/Z$/);
        expect(profileLine.getAttribute("d")).toMatch(/^M[\d.]+ 68 .* L-?[\d.]+ 68$/);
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
        // No top and no right edge: both face away from the eye all through the turn and the dive.
        expect(hand.querySelector(".map-compass-component__face--top")).toBeNull();
        expect(hand.querySelector("[class*='__face--corner-right']")).toBeNull();
        // The left corner's facets lie on the arc of radius 5 that the left edge (x 11) and the top (y 2) run into:
        // each one 45° of it, its chord (2 x 5 sin 22.5°) long, so that the facets and the edge meet end on end.
        const facets = Array.from(hand.querySelectorAll("[class*='__face--corner-']"));
        expect(facets.map((f) => f.getAttribute("class")!.match(/__face--(corner-[\w-]+)/)![1])).toEqual([
            "corner-left-low",
            "corner-left-high",
        ]);
        const chord = 10 * Math.sin(Math.PI / 8);
        for (const f of facets) {
            const rim = f.querySelector(".map-compass-component__rim")!.getAttribute("d")!;
            const xs = Array.from(rim.matchAll(/[MH](-?[\d.]+)/g), (m) => Number(m[1]));
            expect(Math.min(...xs)).toBe(0);
            expect(Math.max(...xs)).toBeCloseTo(chord, 2);
        }
        // The lower facet alone can close the band across the depth at its upper end.
        const facetEnds = facets.map((f) => f.querySelector(".map-compass-component__rim--end")?.getAttribute("d") ?? null);
        expect(facetEnds).toEqual([`M${chord.toFixed(2)} 0 V4`, null]);
        expect(host.querySelector(".map-compass-component__arrows")).toBeNull();
        noDot();
    });

    it("draws the 8 still, the hand at its centre in a ring of arrows, under reduced motion", async () => {
        document.documentElement.dataset.reduceMotion = "true";
        await mountScreen();
        expect(guide().classList.contains("map-compass-component__guide--still")).toBe(true);
        expect(host.querySelector("[class*='--moving']")).toBeNull();
        expect(host.querySelector("animateMotion")).toBeNull();
        // No rail: the holder stands at the stage's centre.
        expect(host.querySelector(".map-compass-component__holder")!.hasAttribute("style")).toBe(false);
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

    it("draws the 8 and the rail from one curve, the rail at the stage's widest", () => {
        /** The points of a path's commands, in order, as [x, y]. */
        const points = (d: string) => Array.from(d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g), (m) => [Number(m[1]), Number(m[2])]);
        const drawn = figureEight();
        expect(drawn).toMatch(/^M100 50 C/);
        expect(drawn).not.toContain("Z");
        // 24 Bézier arcs, each ending on the curve x = 100 + 90 sin θ, y = 50 - 40 sin 2θ, the last on the start.
        const ends = points(drawn).filter((_, i) => i % 3 === 0);
        expect(ends.length).toBe(25);
        ends.forEach(([x, y], i) => {
            const t = (2 * Math.PI * i) / 24;
            expect(x).toBeCloseTo(100 + 90 * Math.sin(t), 1);
            expect(y).toBeCloseTo(50 - 40 * Math.sin(2 * t), 1);
        });
        // At each join the control points on either side line up with it: the direction does not break.
        const p = points(drawn);
        for (let i = 3; i < p.length - 1; i += 3) {
            const [a, b, c] = [p[i - 1], p[i], p[i + 1]];
            expect((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])).toBeCloseTo(0, 0);
        }
        // The rail is the drawn 8 scaled from the 200 x 100 viewBox to the 320 x 160 stage, its centre moved
        // from the stage's to the holder's (24, 30).
        expect(RAIL_WIDTH).toBe(320);
        const rail = points(RAIL.match(/path\('([^']*)'\)/)![1]);
        expect(rail.length).toBe(p.length);
        rail.forEach(([x, y], i) => {
            expect(x).toBeCloseTo((p[i][0] - 100) * 1.6 + 24, 0);
            expect(y).toBeCloseTo((p[i][1] - 50) * 1.6 + 30, 0);
        });
    });

    it("rides the rail top first, turns and dives the hand in each loop, still under reduced motion", () => {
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
        /** The block that opens at `head` (up to its closing brace at `indent` tabs). */
        const block = (head: string, indent = 1) => {
            const at = scss.indexOf(head);
            expect(at, head).toBeGreaterThanOrEqual(0);
            return scss.slice(at, scss.indexOf(`\n${"\t".repeat(indent)}}`, at));
        };
        // The holder rides the rail once in 3 s, its top along the tangent; the stage is the rail's container.
        const moving = block("&--moving {\n\t\t\toffset-path", 2);
        expect(moving).toContain("offset-path: var(--mc-rail);");
        expect(moving).toContain("offset-anchor: 50% 50%;");
        expect(moving).toContain("offset-rotate: auto 90deg;");
        expect(moving).toContain("animation: mc-rail 3s linear infinite;");
        expect(keyframes("mc-rail")).toMatch(/from \{\s*offset-distance: 0%;[\s\S]*to \{\s*offset-distance: 100%;/);
        expect(block("\n\t&__guide {")).toContain("container: mc-stage / inline-size;");
        expect(block("\n\t&__guide {")).toContain(`max-width: ${RAIL_WIDTH}px;`);
        // Without offset-path, or on a stage narrower than the rail, the lanes move the holder instead.
        expect(scss).not.toMatch(/\n\t&__lane-x \{[^}]*animation/);
        expect(block("@mixin mc-lanes {", 0)).toContain("animation: mc-lane-y 0.75s $mc-sine -1.125s infinite alternate;");
        expect(block('@supports not (offset-path: path("M0 0")) {')).toContain("@include mc-lanes;");
        const narrow = block(`@container mc-stage (width < ${RAIL_WIDTH}px) {`);
        expect(narrow).toContain("@include mc-lanes;");
        expect(narrow).toMatch(/\.map-compass-component__holder--moving \{\s*offset-path: none;\s*animation: none;/);
        expect(scss).toMatch(/&__guide--still &__lane-x,\s*&__guide--still &__lane-y,\s*&__guide--still &__wrist \{\s*animation: none;/);
        // In each loop, 0.75 s each way: the wrist turns the hand face to back and dives it forward, upright and
        // face-on at the crossings (no delay: the rail starts there), furthest and back at the far ends.
        expect(keyframes("mc-wrist")).toMatch(/rotateY\(0deg\)[\s\S]*rotateY\(180deg\)/);
        expect(scss).toContain("animation: mc-wrist 0.75s $mc-sine infinite alternate;");
        // The dive follows the turn: $mc-dive times the fourth power of the eased angle's share, sampled on
        // $mc-turn, straight between the samples. Each sample is the share cubic-bezier(0.37, 0, 0.63, 1) gives.
        expect(scss).toMatch(/\$mc-dive: 35deg;/);
        expect(keyframes("mc-tilt")).toMatch(
            /@each \$at, \$share in \$mc-turn \{\s*#\{\$at\} \{\s*transform: rotateX\(\$mc-dive \* math\.pow\(\$share, 4\)\);/,
        );
        expect(block("\n\t&__wrist {")).toContain("transform-origin: 50% 100%;");
        expect(block("\n\t&__wrist {")).toContain("animation: mc-tilt 0.75s linear infinite alternate;");
        expect(scss).toContain('@use "sass:math";');
        const turnMap = scss.slice(scss.indexOf("$mc-turn: ("), scss.indexOf(");", scss.indexOf("$mc-turn: (")));
        const turn = Array.from(turnMap.matchAll(/([\d.]+)%: ([\d.]+)/g), (m) => [Number(m[1]), Number(m[2])]);
        expect(turn[0]).toEqual([0, 0]);
        expect(turn[turn.length - 1]).toEqual([100, 1]);
        /** The eased share of the angle at share `p` of the time, on cubic-bezier(0.37, 0, 0.63, 1). */
        const eased = (p: number) => {
            const at = (t: number, a: number, b: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
            let [lo, hi] = [0, 1];
            for (let i = 0; i < 50; i++) {
                const mid = (lo + hi) / 2;
                if (at(mid, 0.37, 0.63) < p) lo = mid;
                else hi = mid;
            }
            return at(lo, 0, 1);
        };
        for (const [p, share] of turn) expect(share, `share at ${p}%`).toBeCloseTo(eased(p / 100), 3);
        /** The dive, in degrees, at share `p` (in %) of the time, as the keyframes interpolate it. */
        const dive = (p: number) => {
            const k = turn.findIndex(([at]) => at >= p);
            if (turn[k][0] === p) return 35 * turn[k][1] ** 4;
            const [[p0, s0], [p1, s1]] = [turn[k - 1], turn[k]];
            return 35 * (s0 ** 4 + ((s1 ** 4 - s0 ** 4) * (p - p0)) / (p1 - p0));
        };
        // Under 10° up to 130° (64.53 % of the time), while the left edge and its fingers stand out of the
        // phone; the whole of it at the far end.
        for (let p = 0; p <= 64.53; p += 0.01) expect(dive(p), `dive at ${p}%`).toBeLessThan(10);
        expect(dive(100)).toBe(35);
        // The profile, the faces, both sets of fingers and the left edge switch on and off with the wrist's period
        // and direction, by visibility, never by opacity: no hand is ever half drawn.
        expect(scss).toMatch(/&__hand--moving &__face--front,\s*&__hand--moving &__face--back \{\s*animation: mc-faces /);
        for (const name of [
            "profile",
            "faces",
            "front-finger",
            "side-finger",
            "side",
            "corner-high",
            "band-end",
            "cuff",
            "nape",
            "cover-front",
            "cover-back",
        ]) {
            expect(scss).toMatch(new RegExp(`mc-${name} 0\\.75s linear infinite alternate[;,]`));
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
        const edge = visibleAt("mc-side");
        // The corner's facets go with the left edge: the lower one faces the same way, the upper one is turned away.
        // The upper one also hides from 98° until the back shows, while the lower one's end closes the band.
        expect(scss).toMatch(/&__hand--moving &__face--side,\s*&__hand--moving &__face--corner-left-low \{\s*animation: mc-side /);
        expect(scss).toMatch(/&__hand--moving &__face--corner-left-high \{\s*animation: mc-corner-high /);
        expect(scss).toMatch(/&__hand--moving &__rim--end \{\s*animation: mc-band-end /);
        expect(scss).toMatch(/&__rim--end \{\s*visibility: hidden;/);
        // The eased angle (cubic-bezier(0.37, 0, 0.63, 1)) passes 45° at 33.47 %, 72° at 43.65 %, 108° at
        // 56.35 % and 155° at 75.53 %.
        expect([43.65, 43.655, 56.345, 56.35].map(profile)).toEqual([false, true, true, false]);
        expect([43.645, 43.65, 56.35, 56.355].map(faces)).toEqual([true, false, false, true]);
        expect([33.465, 33.47].map(front)).toEqual([true, false]);
        expect([33.47, 33.475, 75.52, 75.53].map(side)).toEqual([false, true, true, false]);
        expect([75.52, 75.53].map(edge)).toEqual([true, false]);
        // The eased angle passes 98° at 52.8 %: the upper facet hides from there until the back shows (108°), and
        // the lower facet's end shows strictly between, never with it.
        const high = visibleAt("mc-corner-high");
        const bandEnd = visibleAt("mc-band-end");
        expect([52.8, 52.81, 56.35, 56.36, 75.52, 75.53].map(high)).toEqual([true, false, false, true, true, false]);
        for (let i = 0; i <= 10000; i++) {
            const p = i / 100;
            expect(high(p) && bandEnd(p), `upper facet and band end at ${p}%`).toBe(false);
            if (!(p > 52.8 && p < 56.36)) expect(high(p), `upper facet at ${p}%`).toBe(edge(p));
            else expect(bandEnd(p) || p < 52.82 || p > 56.34, `band end at ${p}%`).toBe(true);
        }
        // Never two hands nor two sets of fingers; a hand everywhere but on the swaps' own instants.
        for (let i = 0; i <= 20000; i++) {
            const p = i / 200;
            expect(profile(p) && faces(p), `profile and faces at ${p}%`).toBe(false);
            expect(front(p) && side(p), `two sets of fingers at ${p}%`).toBe(false);
            if (i < 20000) expect(profile(p + 0.0025) || faces(p + 0.0025), `a hand at ${p + 0.0025}%`).toBe(true);
        }
        // The forearm and the band shift with the profile's wrist only while the profile shows, from one side
        // to the other, back on the axis either side of it.
        expect(scss).toMatch(/&__holder--moving &__forearm \{\s*animation: mc-align 0.75s linear infinite alternate;/);
        expect(block("\n\t&__cuff {")).toContain("mc-align 0.75s linear infinite alternate;");
        const align = new Map<number, number>();
        for (const m of keyframes("mc-align").matchAll(/((?:[\d.]+%,?\s*)+)\{\s*transform: translateX\((-?[\d.]+)(?:px)?\);/g)) {
            for (const p of m[1].split(",")) align.set(parseFloat(p), Number(m[2]));
        }
        expect([...align.entries()]).toEqual([
            [0, 0],
            [43.65, 0],
            [43.66, -4.2],
            [56.34, 4.2],
            [56.35, 0],
            [100, 0],
        ]);
        expect([43.65, 43.66, 56.34, 56.35].map(profile)).toEqual([false, true, true, false]);
        // The wrist band shows from 55° (37.4 %) to the loop's far end, with the wrist's period and direction; its
        // nape only while the back shows, from 108° (56.35 %). The heels' outlines never switch.
        expect(scss).not.toContain("mc-heel");
        expect(scss).toContain("mc-cuff 0.75s linear infinite alternate,");
        expect(scss).toMatch(/&__cuff--moving &__nape \{\s*animation: mc-nape 0.75s linear infinite alternate;/);
        expect(scss).toMatch(/&__nape \{\s*visibility: hidden;/);
        const band = visibleAt("mc-cuff");
        const nape = visibleAt("mc-nape");
        expect([37.4, 37.41, 62.59, 62.6, 100].map(band)).toEqual([false, true, true, true, true]);
        expect([56.35, 56.36, 62.59, 62.6, 100].map(nape)).toEqual([false, true, true, true, true]);
        for (let i = 0; i <= 10000; i++) {
            const p = i / 100;
            if (nape(p)) expect(band(p) && faces(p), `nape at ${p}%`).toBe(true);
        }
        // The OS setting alone stops every animation and takes the holder off the rail, back to the centre.
        const reduced = scss.slice(scss.indexOf("@media (prefers-reduced-motion: reduce)"));
        for (const name of [
            "lane-x",
            "lane-y",
            "holder",
            "wrist",
            "hand",
            "profile",
            "face--front",
            "face--back",
            "face--side",
            "face--corner-left-low",
            "face--corner-left-high",
            "rim--end",
            "cover",
            "shade",
            "cuff",
            "nape",
            "forearm",
            "front-finger",
        ]) {
            expect(reduced).toContain(`.map-compass-component__${name},`);
        }
        expect(reduced).toContain(".map-compass-component__side-finger {\n\t\tanimation: none !important;");
        expect(reduced).toMatch(/\.map-compass-component__holder \{\s*offset-path: none !important;/);
    });

    it("maps each face's band cover onto the band at every step of the turn, and shades the back as it dives", () => {
        const css = compile(
            resolve(dirname(fileURLToPath(import.meta.url)), "../components/map/compass/map_compass_component.scss"),
        ).css;
        /** The compiled keyframes of `name`, as [share in %, declarations] in their order. */
        const frames = (name: string): Array<[number[], string]> => {
            const at = css.indexOf(`@keyframes ${name} {`);
            expect(at, name).toBeGreaterThanOrEqual(0);
            const body = css.slice(at, css.indexOf("\n}", at));
            return Array.from(body.matchAll(/\n {2}([\d.%, ]+) \{([^}]*)\}/g), (m) => [
                m[1].split(",").map((p) => parseFloat(p)),
                m[2],
            ]);
        };
        /** The eased share of the turn at share `p` of the time, on cubic-bezier(0.37, 0, 0.63, 1). */
        const eased = (p: number) => {
            const at = (t: number, a: number, b: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
            let [lo, hi] = [0, 1];
            for (let i = 0; i < 50; i++) {
                const mid = (lo + hi) / 2;
                if (at(mid, 0.37, 0.63) < p) lo = mid;
                else hi = mid;
            }
            return at(lo, 0, 1);
        };
        /** Where the holder's perspective (300 px) draws x of a face turned `r` about the axis (x 24), `z` in front. */
        const drawn = (x: number, r: number, z: number) => {
            const [c, s] = [Math.cos(r), Math.sin(r)];
            return 24 + (((x - 24) * c + z * s) * 300) / (300 - (z * c - (x - 24) * s));
        };
        // The front's from 55° until the front hides at 72°; the back's from where the back shows at 108° to the
        // loop's far end: seen from behind, the back of the hand runs on into the wrist with no outline across.
        for (const [side, z, from, to, steps] of [
            ["front", 2, 37.41, 43.64, 26],
            ["back", -2, 56.36, 100, 176],
        ] as const) {
            const shown = frames(`mc-cover-${side}`).filter(([, d]) => d.includes("visible"));
            expect(shown.length).toBe(steps);
            for (let i = 1; i < shown.length; i++) expect(shown[i][0][0] - shown[i - 1][0][0]).toBeLessThanOrEqual(0.25);
            expect(shown[0][0][0]).toBeCloseTo(from, 2);
            expect(shown[shown.length - 1][0][0]).toBeCloseTo(to, 2);
            for (const [[p], d] of shown) {
                const [shift, scale] = d.match(/translateX\((-?[\d.]+)px\) scaleX\((-?[\d.]+)\)/)!.slice(1).map(Number);
                const r = Math.PI * eased(p / 100);
                // The cover's sides at y 54, half a stroke inside the band's (x 16 and 32), land on the band's
                // own: on the face at shift + scale x, mirrored about the axis on the back.
                for (const x of [16.75, 31.25]) {
                    const onFace = shift + scale * x;
                    expect(drawn(side === "front" ? onFace : 48 - onFace, r, z), `${side} ${x} at ${p}%`).toBeCloseTo(x, 1);
                }
            }
            // Hidden either side of its window: its face and the band show together only there.
            const hidden = frames(`mc-cover-${side}`).filter(([, d]) => d.includes("hidden"));
            expect(hidden.map(([ps]) => ps)).toEqual(to < 100 ? [[0, from - 0.01], [to + 0.01, 100]] : [[0, from - 0.01]]);
        }
        // The shade grows with the dive from 125° (62.6 %) to its darkest at the far end. It darkens the fills alone:
        // the outlines over them keep their colour. Its pieces over the hand and the band's cover fade out down
        // the wrist.
        expect(css).toMatch(/\.map-compass-component__shade \{\s*fill: #000000;\s*stroke: none;/);
        expect(css).toMatch(/\.map-compass-component__shade--wrist \{\s*fill: url\(#map-compass-component-wrist-fade\);/);
        const shade = frames("mc-shade").map(([ps, d]) => [ps[ps.length - 1], Number(d.match(/opacity: ([\d.]+)/)![1])]);
        expect(shade[0]).toEqual([62.6, 0]);
        for (let i = 1; i < shade.length; i++) expect(shade[i][1]).toBeGreaterThan(shade[i - 1][1]);
        expect(shade[shade.length - 1]).toEqual([100, 0.18]);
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
