import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HardwarePlugin } from "../../../plugins/hardwarePlugin";
import { KeepAwakePlugin } from "../../../plugins/keepAwakePlugin";
import { ScreenHold } from "../../../services/card/screenHold";
import { BackEntry } from "../../chat/chatBackEntry";
import {
    DEAD_PIXEL_COLORS,
    HINT_MS,
    OLED_GREY,
    SCREEN_TESTS,
    TouchTracker,
    cellsOnSegment,
    gridSize,
    textOn,
    untouchedCells,
} from "./screen_test_view";
import type { ScreenTestId, ScreenTestResult, TouchPoint } from "./screen_test_view";

interface LayerProps {
    mode: string;
    onDone: (result: ScreenTestResult) => void;
}

interface LayerState {
    /** Dead pixels: index of the colour shown. */
    step: number;
    /** The exit hint shows. */
    hint: boolean;
    /** Grid: its size, and one flag per cell, row by row. */
    cols: number;
    rows: number;
    touched: boolean[];
    /** Multi-touch: the fingers down, by number. */
    points: TouchPoint[];
}

/** Background of the grid and of the multi-touch test. */
const GRID_BACKGROUND = "#ffffff";
const TOUCH_BACKGROUND = "#000000";

/**
 * One screen test over the whole screen, above the header and the
 * navigation: `pixels` shows the DEAD_PIXEL_COLORS one by one, a touch
 * going to the next and the last touch ending; `oled` shows OLED_GREY
 * until a touch; `grid` is a grid of cells (gridSize of the layer's own
 * size) that a finger colours, every cell its path crosses
 * (cellsOnSegment from that pointer's previous position), and ends by
 * itself once every cell is coloured; `touch` shows each finger down,
 * numbered by a TouchTracker, with their count. A live region
 * (role=status) says each step; the exit hint shows for HINT_MS. Until
 * the first cell is coloured, a `resize` rebuilds the grid to the new
 * size; after it, the grid keeps its cells and only its size is read
 * again.
 *
 * While it shows, the system bars are hidden (HardwarePlugin.setImmersive)
 * and a ScreenHold keeps the screen on at full brightness: the app's
 * pause releases the hold, the resume takes it again and hides the bars
 * again. The layer holds its own history entry (BackEntry, mark
 * screenTest), so Android's back ends the test with its result so far.
 *
 * `finish` runs once, whatever ends the test: it shows the bars, releases
 * the screen and gives the result to `onDone`. A test that ends by itself
 * (the last colour, the grid complete) also goes back over its history
 * entry (`dispose({ goBack: true })`); after a back, the entry is already
 * gone and `dispose()` only detaches. Removed without a finish (the
 * section closed), the layer gives the bars and the screen back and the
 * entry loses its mark.
 */
export class ScreenTestLayerComponent extends EnhancedComponent {
    static template = xml`
        <div class="screen-test" role="dialog" aria-modal="true" tabindex="-1" t-ref="root"
             t-att-aria-label="t('resources.screen_test.title')" t-att-data-mode="mode"
             t-att-style="'background:' + background"
             t-on-pointerdown="onPointerDown" t-on-pointermove="onPointerMove"
             t-on-pointerup="onPointerUp" t-on-pointercancel="onPointerUp">
            <button t-if="mode === 'pixels' or mode === 'oled'" type="button" class="screen-test__colour"
                    t-att-style="'background:' + background" t-att-aria-label="stepText"
                    t-on-click="onColour"/>
            <div t-if="mode === 'grid'" class="screen-test__grid" aria-hidden="true" t-att-style="gridStyle">
                <div t-foreach="state.touched" t-as="on" t-key="on_index" class="screen-test__cell"
                     t-att-data-touched="on ? 'true' : 'false'"/>
            </div>
            <t t-if="mode === 'touch'">
                <span t-foreach="state.points" t-as="p" t-key="p.id" class="screen-test__finger" aria-hidden="true"
                      t-att-style="'left:' + p.x + 'px;top:' + p.y + 'px'" t-esc="p.n"/>
                <p class="screen-test__count" aria-hidden="true" t-att-style="'color:' + ink" t-esc="countText"/>
            </t>
            <p t-if="state.hint" class="screen-test__hint" aria-hidden="true" t-att-style="'color:' + ink"
               t-esc="t('resources.screen_test.exit_hint')"/>
            <p class="sr-only" role="status" t-esc="stepText"/>
        </div>
    `;

    static props = {
        mode: String,
        onDone: Function,
    };

    private s!: LayerState;
    private root!: ReturnType<typeof useRef>;
    private entry!: BackEntry;
    private screen!: ScreenHold;
    private listeners: Promise<PluginListenerHandle>[] = [];
    private hintTimer: ReturnType<typeof setTimeout> | null = null;
    private finished = false;
    private tracker = new TouchTracker();
    /** Grid: each pointer's last position, from its pointerdown to its pointerup. */
    private last = new Map<number, { x: number; y: number }>();
    /** The layer's place on the screen, read at mount and at each resize. */
    private rect = { left: 0, top: 0, w: 0, h: 0 };
    private readonly onResize = (): void => this.measure(!this.s.touched.some((on) => on));

    setup() {
        this.state = this.s = useState<LayerState>({
            step: 0,
            hint: true,
            cols: 0,
            rows: 0,
            touched: [],
            points: [],
        });
        this.root = useRef("root");
        this.screen = new ScreenHold(KeepAwakePlugin);
        this.entry = new BackEntry("screenTest", () => this.finish(this.resultSoFar(), false));
        onMounted(() => this.opened());
        onWillUnmount(() => this.closing());
    }

    // ── Opening and closing ──────────────────────────────────────────────────

    /** Shown: takes a history entry, hides the bars, holds the screen, follows pause, resume and resize. */
    private opened(): void {
        this.entry.open();
        this.immersive(true);
        void this.screen.hold();
        this.keep(App.addListener("pause", () => {
            if (!this.finished) void this.screen.release();
        }));
        this.keep(App.addListener("resume", () => {
            if (this.finished) return;
            void this.screen.hold();
            this.immersive(true);
        }));
        this.measure(true);
        window.addEventListener("resize", this.onResize);
        this.hintTimer = setTimeout(() => {
            this.hintTimer = null;
            if (!this.finished) this.s.hint = false;
        }, HINT_MS);
        this.root.el?.focus({ preventScroll: true });
    }

    /** Removed: gives everything back when no finish did, and lets go of the history entry. */
    private closing(): void {
        if (!this.finished) {
            this.finished = true;
            this.restore();
        }
        this.entry.dispose();
    }

    /** Ends the test once: gives the bars and the screen back, then the result to the card. */
    private finish(result: ScreenTestResult, bySelf: boolean): void {
        if (this.finished) return;
        this.finished = true;
        this.restore();
        this.entry.dispose(bySelf ? { goBack: true } : {});
        (this.props as LayerProps).onDone(result);
    }

    /** Stops following pause, resume and resize, shows the bars and releases the screen. */
    private restore(): void {
        for (const handle of this.listeners) {
            void handle.then((h) => h.remove()).catch(() => undefined);
        }
        this.listeners = [];
        window.removeEventListener("resize", this.onResize);
        if (this.hintTimer !== null) clearTimeout(this.hintTimer);
        this.hintTimer = null;
        this.immersive(false);
        void this.screen.release();
    }

    private immersive(on: boolean): void {
        HardwarePlugin.setImmersive({ on }).catch((e: unknown) => console.warn("[screen test] immersive failed:", e));
    }

    /** Keeps a listener's handle for restore; a listener that fails is logged. */
    private keep(handle: Promise<PluginListenerHandle>): void {
        handle.catch((error) => console.warn("[screen test] app listener failed:", error));
        this.listeners.push(handle);
    }

    /** Reads the layer's size; `rebuild` also sizes the grid to it, its cells all untouched. */
    private measure(rebuild: boolean): void {
        const el = this.root.el;
        if (!el) return;
        const r = el.getBoundingClientRect();
        this.rect = { left: r.left, top: r.top, w: r.width, h: r.height };
        if (this.mode !== "grid" || !rebuild) return;
        const { cols, rows } = gridSize(r.width, r.height);
        this.s.cols = cols;
        this.s.rows = rows;
        this.s.touched = Array<boolean>(cols * rows).fill(false);
    }

    /** What the test found so far, for a back or a test that ends by itself. */
    private resultSoFar(): ScreenTestResult {
        switch (this.mode) {
            case "pixels":
                return { mode: "pixels", shown: this.s.step + 1, total: DEAD_PIXEL_COLORS.length };
            case "oled":
                return { mode: "oled" };
            case "grid":
                return { mode: "grid", untouched: untouchedCells(this.s.touched, this.s.cols), total: this.s.touched.length };
            case "touch":
                return { mode: "touch", max: this.tracker.max };
        }
    }

    // ── Touches ──────────────────────────────────────────────────────────────

    /** Dead pixels: the next colour, the last one ending the test; OLED: ends the test. */
    onColour(): void {
        if (this.finished) return;
        if (this.mode === "oled") {
            this.finish({ mode: "oled" }, true);
            return;
        }
        const total = DEAD_PIXEL_COLORS.length;
        if (this.s.step < total - 1) this.s.step++;
        else this.finish({ mode: "pixels", shown: total, total }, true);
    }

    onPointerDown(ev: PointerEvent): void {
        if (this.finished) return;
        const { x, y } = this.at(ev);
        if (this.mode === "grid") {
            this.last.set(ev.pointerId, { x, y });
            this.colourCells(x, y, x, y);
        } else if (this.mode === "touch") {
            this.tracker.down(ev.pointerId, x, y);
            this.s.points = this.tracker.points;
        }
    }

    onPointerMove(ev: PointerEvent): void {
        if (this.finished) return;
        const { x, y } = this.at(ev);
        if (this.mode === "grid") {
            const previous = this.last.get(ev.pointerId);
            if (!previous) return;
            this.last.set(ev.pointerId, { x, y });
            this.colourCells(previous.x, previous.y, x, y);
        } else if (this.mode === "touch") {
            this.tracker.move(ev.pointerId, x, y);
            this.s.points = this.tracker.points;
        }
    }

    /** pointerup and pointercancel: the pointer is no longer followed. */
    onPointerUp(ev: PointerEvent): void {
        if (this.finished) return;
        this.last.delete(ev.pointerId);
        if (this.mode === "touch") {
            this.tracker.up(ev.pointerId);
            this.s.points = this.tracker.points;
        }
    }

    /** The pointer's place in the layer, in CSS px. */
    private at(ev: PointerEvent): { x: number; y: number } {
        return { x: ev.clientX - this.rect.left, y: ev.clientY - this.rect.top };
    }

    /** Colours every cell of the stroke (x0, y0) → (x1, y1); a grid fully coloured ends the test. */
    private colourCells(x0: number, y0: number, x1: number, y1: number): void {
        const { cols, rows, touched } = this.s;
        const crossed = cellsOnSegment(x0, y0, x1, y1, cols, rows, this.rect.w, this.rect.h);
        for (const cell of crossed) if (!touched[cell]) touched[cell] = true;
        if (crossed.length > 0 && touched.length > 0 && touched.every((on) => on)) {
            this.finish({ mode: "grid", untouched: [], total: touched.length }, true);
        }
    }

    // ── View ─────────────────────────────────────────────────────────────────

    get mode(): ScreenTestId {
        const asked = (this.props as LayerProps).mode;
        return SCREEN_TESTS.find((id) => id === asked) ?? "pixels";
    }

    /** The layer's colour: the colour tested, the grey, or the fixed ground of the grid and multi-touch. */
    get background(): string {
        switch (this.mode) {
            case "pixels":
                return DEAD_PIXEL_COLORS[this.s.step].css;
            case "oled":
                return OLED_GREY;
            case "grid":
                return GRID_BACKGROUND;
            case "touch":
                return TOUCH_BACKGROUND;
        }
    }

    /** The colour of the hint and the count, readable on the background. */
    get ink(): string {
        return textOn(this.background);
    }

    get gridStyle(): string {
        return `grid-template-columns:repeat(${this.s.cols},1fr);grid-template-rows:repeat(${this.s.rows},1fr)`;
    }

    get countText(): string {
        const count = this.s.points.length;
        return count === 1
            ? this.t("resources.screen_test.touch.count_one", { count })
            : this.t("resources.screen_test.touch.count_other", { count });
    }

    /** What the live region says: the step, or the fingers down once one is. */
    get stepText(): string {
        switch (this.mode) {
            case "pixels": {
                const c = DEAD_PIXEL_COLORS[this.s.step];
                return this.t("resources.screen_test.pixels.step", {
                    n: this.s.step + 1,
                    total: DEAD_PIXEL_COLORS.length,
                    color: this.t(`resources.screen_test.color.${c.key}`),
                });
            }
            case "oled":
                return this.t("resources.screen_test.oled.step");
            case "grid":
                return this.t("resources.screen_test.grid.step");
            case "touch":
                return this.s.points.length > 0 ? this.countText : this.t("resources.screen_test.touch.step");
        }
    }
}
