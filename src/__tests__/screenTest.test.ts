// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the card on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
// @capacitor/app has no alias in vitest.config.ts: the listeners are kept by event
const app = vi.hoisted(() => ({ listeners: new Map<string, () => void>() }));
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (event: string, fn: () => void) => {
            app.listeners.set(event, fn);
            return { remove: async () => { app.listeners.delete(event); } };
        }),
    },
}));

import { Component, mount, useState, xml } from "@odoo/owl";
import type { Mock } from "vitest";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { ScreenTestComponent } from "../components/options/resources/screen_test_component";
import {
    CELL_PX,
    DEAD_PIXEL_COLORS,
    HINT_MS,
    MAX_LISTED,
    MAX_POINTERS,
    OLED_GREY,
    SCREEN_TESTS,
    TouchTracker,
    cellAt,
    cellsOnSegment,
    gridSize,
    textOn,
    untouchedCells,
    untouchedText,
} from "../components/options/resources/screen_test_view";
import type { Cell } from "../components/options/resources/screen_test_view";
import { t } from "../i18n";
import { makeHardwareMock } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

let mock: HardwareMock;
let keep: { isEnabled: () => Promise<{ enabled: boolean }>; setEnabled: Mock; setBrightness: Mock };
let host: HTMLElement;
let app_: { destroy(): void } | null = null;
let parent: Host;
/** The size getBoundingClientRect gives every element, the layer's included. */
let size = { w: 120, h: 180 };

/** Holds the card the way Écran does: `active` and its presence change from outside. */
class Host extends Component {
    static template = xml`<div><ScreenTestComponent t-if="state.shown" active="state.active"/></div>`;
    static components = { ScreenTestComponent };
    state: { active: boolean; shown: boolean } = { active: true, shown: true };
    setup() {
        this.state = useState({ active: true, shown: true });
        parent = this;
    }
}

async function mountCard(): Promise<void> {
    const c = await mount(Host, host, { props: {}, env: { eventBus: new EventTarget() } });
    app_ = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

function card(): HTMLElement {
    const el = host.querySelector<HTMLElement>(".devres__screen-test");
    if (!el) throw new Error("no screen test card");
    return el;
}

function layer(): HTMLElement | null {
    return host.querySelector<HTMLElement>(".screen-test");
}

function openLayer(): HTMLElement {
    const el = layer();
    if (!el) throw new Error("no screen test layer");
    return el;
}

function testButton(id: string): HTMLButtonElement {
    const b = card().querySelector<HTMLButtonElement>(`button[data-screen-test="${id}"]`);
    if (!b) throw new Error(`no test button ${id}`);
    return b;
}

function result(id: string): string {
    return card().querySelector<HTMLElement>(`p.devres__screen-result[data-result="${id}"]`)?.textContent?.trim() ?? "";
}

function live(): string {
    return openLayer().querySelector<HTMLElement>("p.sr-only[role=status]")?.textContent?.trim() ?? "";
}

function colour(): HTMLButtonElement {
    const b = openLayer().querySelector<HTMLButtonElement>("button.screen-test__colour");
    if (!b) throw new Error("no colour button");
    return b;
}

function cells(): HTMLElement[] {
    return [...openLayer().querySelectorAll<HTMLElement>(".screen-test__cell")];
}

function touchedCount(): number {
    return openLayer().querySelectorAll(".screen-test__cell[data-touched=\"true\"]").length;
}

async function click(el: HTMLElement): Promise<void> {
    el.click();
    await settle();
}

async function open(id: string): Promise<void> {
    await click(testButton(id));
}

/** A pointer event at (x, y) for pointer `id`; jsdom has no PointerEvent, a MouseEvent then carries the id. */
function pointerEvent(type: string, id: number, x = 0, y = 0): MouseEvent {
    const init = { clientX: x, clientY: y, bubbles: true };
    if (typeof globalThis.PointerEvent === "function") return new PointerEvent(type, { ...init, pointerId: id });
    const ev = new MouseEvent(type, init);
    Object.defineProperty(ev, "pointerId", { value: id });
    return ev;
}

async function pointer(type: "pointerdown" | "pointermove" | "pointerup", id: number, x = 0, y = 0): Promise<void> {
    openLayer().dispatchEvent(pointerEvent(type, id, x, y));
    await settle();
}

/** Android's back: the popstate that lands below the layer's history entry. */
async function back(): Promise<void> {
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    await settle();
}

async function resize(w: number, h: number): Promise<void> {
    size = { w, h };
    window.dispatchEvent(new Event("resize"));
    await settle();
}

function lastCall(fn: Mock): unknown {
    return fn.mock.calls[fn.mock.calls.length - 1]?.[0];
}

beforeEach(() => {
    size = { w: 120, h: 180 };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({
        x: 0, y: 0, left: 0, top: 0, width: size.w, height: size.h, right: size.w, bottom: size.h,
        toJSON: () => ({}),
    }));
    app.listeners.clear();
    window.history.replaceState(null, "");
    mock = makeHardwareMock();
    __setPluginMock("HardwarePlugin", mock.hw);
    keep = {
        isEnabled: async () => ({ enabled: false }),
        setEnabled: vi.fn(async (o: { enabled: boolean }) => o),
        setBrightness: vi.fn(async () => undefined),
    };
    __setPluginMock("KeepAwakePlugin", keep);
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    app_?.destroy();
    app_ = null;
    host.remove();
    __clearPluginMocks();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe("screen_test_view", () => {
    it("lists the four tests, the five colours, the grey and the bounds", () => {
        expect([...SCREEN_TESTS]).toEqual(["pixels", "grid", "oled", "touch"]);
        expect(DEAD_PIXEL_COLORS.map((c) => c.css)).toEqual(["#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff"]);
        expect(DEAD_PIXEL_COLORS.map((c) => c.key)).toEqual(["black", "white", "red", "green", "blue"]);
        expect(OLED_GREY).toBe("#808080");
        expect(CELL_PX).toBe(60);
        expect(MAX_POINTERS).toBe(10);
        expect(MAX_LISTED).toBe(10);
        expect(HINT_MS).toBe(3_000);
    });

    it("sizes the grid in cells of 60 px, three at least each way", () => {
        expect(gridSize(360, 780)).toEqual({ cols: 6, rows: 13 });
        expect(gridSize(100, 100)).toEqual({ cols: 3, rows: 3 });
        expect(gridSize(240, 180)).toEqual({ cols: 4, rows: 3 });
    });

    it("finds the cell under a point, -1 outside the screen", () => {
        expect(cellAt(0, 0, 6, 13, 360, 780)).toBe(0);
        expect(cellAt(359, 779, 6, 13, 360, 780)).toBe(77);
        expect(cellAt(360, 10, 6, 13, 360, 780)).toBe(-1);
        expect(cellAt(10, -1, 6, 13, 360, 780)).toBe(-1);
    });

    it("finds every cell a stroke crosses, in path order, once each", () => {
        expect(cellsOnSegment(10, 10, 110, 10, 3, 3, 120, 180)).toEqual([0, 1, 2]);
        const diagonal = cellsOnSegment(10, 10, 110, 170, 3, 3, 120, 180);
        expect(diagonal[0]).toBe(0);
        expect(diagonal[diagonal.length - 1]).toBe(8);
        expect(diagonal).toContain(4);
        expect(new Set(diagonal).size).toBe(diagonal.length);
        expect(cellsOnSegment(10, 10, 10, 10, 3, 3, 120, 180)).toEqual([0]);
        expect(cellsOnSegment(110, 10, 200, 10, 3, 3, 120, 180)).toEqual([2]);
    });

    it("lists the untouched cells 1-based", () => {
        expect(untouchedCells([true, false, true, false], 2)).toEqual([{ row: 1, col: 2 }, { row: 2, col: 2 }]);
        expect(untouchedCells([true, true], 2)).toEqual([]);
    });

    it("names ten untouched cells at most, then how many more, singular for one", () => {
        const twelve: Cell[] = Array.from({ length: 12 }, (_, i) => ({ row: 1 + Math.floor(i / 6), col: 1 + (i % 6) }));
        const text = untouchedText(twelve, 78);
        const listed = twelve.slice(0, 10).map((c) => t("resources.screen_test.grid.cell", { row: c.row, col: c.col }));
        expect(text.startsWith(t("resources.screen_test.grid.untouched_other", { count: 12, total: 78, cells: "" }))).toBe(true);
        for (const cell of listed) expect(text).toContain(cell);
        expect(text).not.toContain(t("resources.screen_test.grid.cell", { row: 2, col: 5 }));
        expect(text.endsWith(t("resources.screen_test.grid.more_other", { count: 2 }))).toBe(true);
        const eleven = untouchedText(twelve.slice(0, 11), 78);
        expect(eleven.endsWith(t("resources.screen_test.grid.more_one", { count: 1 }))).toBe(true);
        const one = untouchedText([{ row: 2, col: 1 }], 9);
        expect(one).toBe(t("resources.screen_test.grid.untouched_one", {
            count: 1, total: 9, cells: t("resources.screen_test.grid.cell", { row: 2, col: 1 }),
        }));
        const two = untouchedText([{ row: 2, col: 1 }, { row: 2, col: 2 }], 9);
        expect(two.startsWith(t("resources.screen_test.grid.untouched_other", { count: 2, total: 9, cells: "" }))).toBe(true);
        expect(untouchedText([], 9)).toBe(t("resources.screen_test.grid.all", { total: 9 }));
    });

    it("numbers ten fingers at most, a new one taking the smallest free number", () => {
        const tracker = new TouchTracker();
        for (let id = 1; id <= 11; id++) tracker.down(id, id * 10, id * 10);
        expect(tracker.count).toBe(10);
        expect(tracker.max).toBe(10);
        expect(tracker.points.map((p) => p.id)).not.toContain(11);
        const second = tracker.points.find((p) => p.n === 2);
        expect(second?.id).toBe(2);
        tracker.up(2);
        tracker.down(42, 5, 5);
        expect(tracker.points.find((p) => p.id === 42)?.n).toBe(2);
        tracker.move(99, 1, 1);
        expect(tracker.points.find((p) => p.id === 99)).toBeUndefined();
        tracker.move(42, 7, 8);
        expect(tracker.points.find((p) => p.id === 42)).toMatchObject({ x: 7, y: 8 });
    });

    it("writes black on a light background, white on a dark one", () => {
        expect(textOn("#ffffff")).toBe("#000000");
        expect(textOn("#000000")).toBe("#ffffff");
        expect(textOn("#808080")).toBe("#000000");
        expect(textOn("#0000ff")).toBe("#ffffff");
    });
});

describe("ScreenTestComponent", () => {
    it("the card lists the four tests and the TalkBack note", async () => {
        await mountCard();
        const ids = [...card().querySelectorAll<HTMLElement>("button[data-screen-test]")].map((b) => b.dataset.screenTest);
        expect(ids).toEqual(["pixels", "grid", "oled", "touch"]);
        expect(card().textContent).toContain(t("resources.screen_test.talkback_note"));
        expect(card().textContent).toContain(t("resources.screen_test.title"));
        for (const id of ["pixels", "grid", "oled", "touch"]) {
            expect(testButton(id).classList.contains("devres__test-action")).toBe(true);
        }
        expect(layer()).toBeNull();
    });

    it("Pixels morts opens a full-screen layer, immersive and bright", async () => {
        await mountCard();
        await open("pixels");
        const el = openLayer();
        expect(el.getAttribute("role")).toBe("dialog");
        expect(el.getAttribute("aria-modal")).toBe("true");
        expect(mock.hw.setImmersive).toHaveBeenCalledWith({ on: true });
        expect(keep.setBrightness).toHaveBeenCalledWith({ level: 1 });
        const step = t("resources.screen_test.pixels.step", {
            n: 1, total: 5, color: t("resources.screen_test.color.black"),
        });
        expect(live()).toBe(step);
        expect(colour().getAttribute("aria-label")).toBe(step);
        expect(colour().style.background).toMatch(/#000000|rgb\(0, 0, 0\)/);
    });

    it("each touch shows the next colour, the last closes", async () => {
        await mountCard();
        await open("pixels");
        for (let i = 0; i < 4; i++) await click(colour());
        expect(live()).toBe(t("resources.screen_test.pixels.step", {
            n: 5, total: 5, color: t("resources.screen_test.color.blue"),
        }));
        await click(colour());
        expect(layer()).toBeNull();
        expect(lastCall(mock.hw.setImmersive)).toEqual({ on: false });
        expect(lastCall(keep.setBrightness)).toEqual({ level: null });
        expect(result("pixels")).toBe(t("resources.screen_test.pixels.done", { total: 5 }));
    });

    it("Android's back closes the layer at any step and gives back bars and brightness", async () => {
        await mountCard();
        for (const id of SCREEN_TESTS) {
            await open(id);
            expect(layer()).not.toBeNull();
            await back();
            expect(layer(), id).toBeNull();
            expect(lastCall(mock.hw.setImmersive), id).toEqual({ on: false });
            expect(lastCall(keep.setBrightness), id).toEqual({ level: null });
        }
        expect(result("pixels")).toBe(t("resources.screen_test.pixels.stopped", { n: 1, total: 5 }));
        expect(result("oled")).toBe(t("resources.screen_test.oled.done"));
        // A second colour, then back: stopped at the second
        await open("pixels");
        await click(colour());
        await back();
        expect(result("pixels")).toBe(t("resources.screen_test.pixels.stopped", { n: 2, total: 5 }));
    });

    it("the grid lists the cells never touched", async () => {
        await mountCard();
        await open("grid");
        expect(cells()).toHaveLength(9);
        expect(live()).toBe(t("resources.screen_test.grid.step"));
        await pointer("pointerdown", 1, 10, 10);
        // No sample lands in the middle cell: cellsOnSegment colours it
        await pointer("pointermove", 1, 110, 10);
        await pointer("pointerup", 1);
        expect(touchedCount()).toBe(3);
        await back();
        const text = result("grid");
        expect(text.startsWith(t("resources.screen_test.grid.untouched_other", { count: 6, total: 9, cells: "" }))).toBe(true);
        expect(text).toContain(`: ${t("resources.screen_test.grid.cell", { row: 2, col: 1 })}`);
        expect(text).not.toContain(t("resources.screen_test.grid.cell", { row: 1, col: 2 }));
    });

    it("two pointers moving at once each colour from their own previous position", async () => {
        await mountCard();
        await open("grid");
        await pointer("pointerdown", 1, 10, 10);
        await pointer("pointerdown", 2, 10, 170);
        await pointer("pointermove", 1, 110, 10);
        await pointer("pointermove", 2, 110, 170);
        const touched = cells().map((c) => c.dataset.touched === "true");
        expect(touched).toEqual([true, true, true, false, false, false, true, true, true]);
    });

    it("a grid coloured entirely closes itself", async () => {
        await mountCard();
        await open("grid");
        await pointer("pointerdown", 1, 10, 10);
        for (const [x, y] of [[110, 10], [110, 90], [10, 90], [10, 170], [110, 170]]) {
            await pointer("pointermove", 1, x, y);
        }
        expect(layer()).toBeNull();
        expect(result("grid")).toBe(t("resources.screen_test.grid.all", { total: 9 }));
        expect(lastCall(mock.hw.setImmersive)).toEqual({ on: false });
    });

    it("a resize before the first touch rebuilds the grid, after it keeps it", async () => {
        await mountCard();
        await open("grid");
        expect(cells()).toHaveLength(9);
        await resize(240, 180);
        expect(cells()).toHaveLength(12);
        await pointer("pointerdown", 1, 10, 10);
        await pointer("pointerup", 1);
        await resize(120, 180);
        expect(cells()).toHaveLength(12);
        expect(cells()[0].dataset.touched).toBe("true");
    });

    it("multi-touch shows each finger and keeps the highest count", async () => {
        await mountCard();
        await open("touch");
        expect(live()).toBe(t("resources.screen_test.touch.step"));
        await pointer("pointerdown", 1, 10, 10);
        await pointer("pointerdown", 2, 50, 50);
        await pointer("pointerdown", 3, 90, 90);
        const fingers = [...openLayer().querySelectorAll<HTMLElement>(".screen-test__finger")];
        expect(fingers.map((f) => f.textContent?.trim())).toEqual(["1", "2", "3"]);
        expect(live()).toBe(t("resources.screen_test.touch.count_other", { count: 3 }));
        await pointer("pointerup", 2);
        expect(openLayer().querySelectorAll(".screen-test__finger")).toHaveLength(2);
        await back();
        expect(result("touch")).toBe(t("resources.screen_test.touch.max_other", { max: 3 }));
    });

    it("one finger reads in the singular", async () => {
        await mountCard();
        await open("touch");
        await pointer("pointerdown", 1, 10, 10);
        expect(live()).toBe(t("resources.screen_test.touch.count_one", { count: 1 }));
        const plural = /\b1 (doigts|fingers|cases|cells|autres)\b/;
        expect(openLayer().textContent ?? "").not.toMatch(plural);
        await back();
        expect(result("touch")).toBe(t("resources.screen_test.touch.max_one", { max: 1 }));
        expect(card().textContent ?? "").not.toMatch(plural);
    });

    it("a layer that closes itself leaves no history entry and no listener", async () => {
        const done = vi.spyOn(ScreenTestComponent.prototype, "onDone");
        await mountCard();
        await open("pixels");
        expect(window.history.state?.screenTest).toBeTruthy();
        for (let i = 0; i < 5; i++) await click(colour());
        expect(layer()).toBeNull();
        await settle();
        expect(window.history.state?.screenTest).toBeFalsy();
        const before = result("pixels");
        await back();
        expect(result("pixels")).toBe(before);
        expect(done).toHaveBeenCalledTimes(1);

        await open("grid");
        await pointer("pointerdown", 1, 10, 10);
        for (const [x, y] of [[110, 10], [110, 90], [10, 90], [10, 170], [110, 170]]) {
            await pointer("pointermove", 1, x, y);
        }
        expect(layer()).toBeNull();
        await settle();
        expect(window.history.state?.screenTest).toBeFalsy();
        await back();
        expect(result("grid")).toBe(t("resources.screen_test.grid.all", { total: 9 }));
        expect(done).toHaveBeenCalledTimes(2);
    });

    it("the app's pause gives the screen back, the resume takes it again", async () => {
        await mountCard();
        await open("oled");
        expect(mock.hw.setImmersive).toHaveBeenCalledTimes(1);
        app.listeners.get("pause")?.();
        await settle();
        expect(lastCall(keep.setBrightness)).toEqual({ level: null });
        app.listeners.get("resume")?.();
        await settle();
        expect(lastCall(keep.setBrightness)).toEqual({ level: 1 });
        expect(mock.hw.setImmersive).toHaveBeenCalledTimes(2);
        expect(lastCall(mock.hw.setImmersive)).toEqual({ on: true });
        expect(layer()).not.toBeNull();
    });

    it("the page going inactive leaves the layer open", async () => {
        await mountCard();
        await open("touch");
        parent.state.active = false;
        await settle();
        expect(layer()).not.toBeNull();
    });

    it("the exit hint goes after 3 s", async () => {
        await mountCard();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        testButton("oled").click();
        // Owl renders on animation frames, which stay real
        const frames = async () => {
            for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(() => r(undefined)));
        };
        await frames();
        expect(openLayer().querySelector(".screen-test__hint")?.textContent?.trim()).toBe(t("resources.screen_test.exit_hint"));
        vi.advanceTimersByTime(HINT_MS - 1);
        await frames();
        expect(openLayer().querySelector(".screen-test__hint")).not.toBeNull();
        vi.advanceTimersByTime(1);
        await frames();
        expect(openLayer().querySelector(".screen-test__hint")).toBeNull();
    });

    it("leaving the section with a layer open gives everything back", async () => {
        await mountCard();
        await open("grid");
        parent.state.shown = false;
        await settle();
        expect(layer()).toBeNull();
        expect(lastCall(mock.hw.setImmersive)).toEqual({ on: false });
        expect(lastCall(keep.setBrightness)).toEqual({ level: null });
        expect(window.history.state?.screenTest).toBeFalsy();
        expect(app.listeners.size).toBe(0);
    });
});
