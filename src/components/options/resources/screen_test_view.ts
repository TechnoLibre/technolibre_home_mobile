// The screen test's logic, apart from Owl: the four tests, the dead-pixel
// colours, the touch grid's cells and what the result says, the text
// colour readable on a background, and the fingers of the multi-touch test.

import { t } from "../../../i18n";

/** The screen tests, in the card's order. */
export const SCREEN_TESTS = ["pixels", "grid", "oled", "touch"] as const;
export type ScreenTestId = typeof SCREEN_TESTS[number];

/** The dead-pixel colours, shown over the whole screen one after the other in this order. */
export const DEAD_PIXEL_COLORS: readonly { key: "black" | "white" | "red" | "green" | "blue"; css: string }[] = [
    { key: "black", css: "#000000" },
    { key: "white", css: "#ffffff" },
    { key: "red", css: "#ff0000" },
    { key: "green", css: "#00ff00" },
    { key: "blue", css: "#0000ff" },
];

/** The uniform grey of the OLED burn-in test: a ghost image shows lighter or darker on it. */
export const OLED_GREY = "#808080";

/** Side, in CSS px, of a touch grid cell before the grid stretches to the screen. */
export const CELL_PX = 60;
/** Fingers the multi-touch test shows at once; one more is ignored. */
export const MAX_POINTERS = 10;
/** Untouched cells a grid result names; the rest are counted. */
export const MAX_LISTED = 10;
/** How long, in ms, the exit hint shows at the layer's opening. */
export const HINT_MS = 3_000;

/** A grid cell, 1-based, row first. */
export interface Cell {
    row: number;
    col: number;
}

/** What a test gives the card when its layer closes. */
export type ScreenTestResult =
    | { mode: "pixels"; shown: number; total: number }
    | { mode: "oled" }
    | { mode: "grid"; untouched: Cell[]; total: number }
    | { mode: "touch"; max: number };

/** The grid of a w × h screen: cells of CELL_PX, at least 3 × 3. */
export function gridSize(w: number, h: number): { cols: number; rows: number } {
    return { cols: Math.max(3, Math.floor(w / CELL_PX)), rows: Math.max(3, Math.floor(h / CELL_PX)) };
}

/** Index, row by row, of the cell under (x, y) of a w × h grid; -1 outside [0, w) × [0, h). */
export function cellAt(x: number, y: number, cols: number, rows: number, w: number, h: number): number {
    if (!(x >= 0 && y >= 0 && x < w && y < h)) return -1;
    const col = Math.min(cols - 1, Math.floor((x * cols) / w));
    const row = Math.min(rows - 1, Math.floor((y * rows) / h));
    return row * cols + col;
}

/**
 * Every cell the segment (x0, y0) → (x1, y1) crosses, in path order, each
 * once; points outside the grid are left out. The segment is sampled, ends
 * included, at steps of a quarter of the smaller cell side at most, so a
 * fast stroke whose move events land cells apart still colours the cells
 * between them.
 */
export function cellsOnSegment(
    x0: number, y0: number, x1: number, y1: number,
    cols: number, rows: number, w: number, h: number,
): number[] {
    const step = Math.min(w / cols, h / rows) / 4;
    const length = Math.hypot(x1 - x0, y1 - y0);
    const n = step > 0 ? Math.max(1, Math.ceil(length / step)) : 1;
    const out: number[] = [];
    for (let i = 0; i <= n; i++) {
        const cell = cellAt(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, cols, rows, w, h);
        if (cell >= 0 && !out.includes(cell)) out.push(cell);
    }
    return out;
}

/** The cells not touched, 1-based, row by row; `touched` holds one flag per cell, row by row. */
export function untouchedCells(touched: readonly boolean[], cols: number): Cell[] {
    const out: Cell[] = [];
    touched.forEach((on, i) => {
        if (!on) out.push({ row: Math.floor(i / cols) + 1, col: (i % cols) + 1 });
    });
    return out;
}

/**
 * The grid's result: every cell responded, or how many never did out of
 * `total`, the first MAX_LISTED named « ligne R colonne C » and the rest
 * counted. Each count reads in the singular when it is 1.
 */
export function untouchedText(cells: readonly Cell[], total: number): string {
    const count = cells.length;
    if (count === 0) return t("resources.screen_test.grid.all", { total });
    let list = cells
        .slice(0, MAX_LISTED)
        .map((c) => t("resources.screen_test.grid.cell", { row: c.row, col: c.col }))
        .join(", ");
    const more = count - MAX_LISTED;
    if (more > 0) {
        list += " " + (more === 1
            ? t("resources.screen_test.grid.more_one", { count: more })
            : t("resources.screen_test.grid.more_other", { count: more }));
    }
    return count === 1
        ? t("resources.screen_test.grid.untouched_one", { count, total, cells: list })
        : t("resources.screen_test.grid.untouched_other", { count, total, cells: list });
}

/** Linear value of one sRGB channel of 0..255. */
function linear(channel: number): number {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * The text colour readable on the `#rrggbb` background `css`: black when
 * its relative luminance (0.2126 R + 0.7152 G + 0.0722 B, linear) is 0.18
 * or more, white otherwise. An unreadable colour gives white.
 */
export function textOn(css: string): "#000000" | "#ffffff" {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(css);
    if (!m) return "#ffffff";
    const [r, g, b] = [m[1], m[2], m[3]].map((hex) => linear(parseInt(hex, 16)));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b >= 0.18 ? "#000000" : "#ffffff";
}

/** A finger on the screen: its pointer id, its number 1..MAX_POINTERS and where it is. */
export interface TouchPoint {
    id: number;
    n: number;
    x: number;
    y: number;
}

/**
 * The fingers on the screen, MAX_POINTERS at most: a new pointer takes the
 * smallest number no finger holds, a pointer beyond the limit is ignored
 * until it lifts, and `max` keeps the most fingers seen at once.
 */
export class TouchTracker {
    private readonly fingers = new Map<number, TouchPoint>();
    private highest = 0;

    down(id: number, x: number, y: number): void {
        const known = this.fingers.get(id);
        if (known) {
            known.x = x;
            known.y = y;
            return;
        }
        if (this.fingers.size >= MAX_POINTERS) return;
        const taken = new Set([...this.fingers.values()].map((p) => p.n));
        let n = 1;
        while (taken.has(n)) n++;
        this.fingers.set(id, { id, n, x, y });
        this.highest = Math.max(this.highest, this.fingers.size);
    }

    /** Moves a finger already down; an unknown pointer changes nothing. */
    move(id: number, x: number, y: number): void {
        const known = this.fingers.get(id);
        if (!known) return;
        known.x = x;
        known.y = y;
    }

    up(id: number): void {
        this.fingers.delete(id);
    }

    /** The fingers down, by number; copies, so a caller's change leaves the tracker alone. */
    get points(): TouchPoint[] {
        return [...this.fingers.values()].map((p) => ({ ...p })).sort((a, b) => a.n - b.n);
    }

    get count(): number {
        return this.fingers.size;
    }

    get max(): number {
        return this.highest;
    }
}
