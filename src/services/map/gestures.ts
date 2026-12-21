// Multi-finger gesture recognizer for the map view. Pure: it consumes
// normalized touch events and returns at most one gesture per event, so
// the view decides what to do with it and whether MapLibre sees the touches.
//
// A session runs from the first finger down to the last finger up.
//  - 3 fingers dragging: the axis is decided once the touch centroid has
//    moved AXIS_PX. Vertical turns into tilt moves (up raises the tilt),
//    ending with a single "end" when a finger lifts; horizontal emits
//    nothing for the rest of the session.
//  - 3 fingers touching briefly without moving: a tap, reported as
//    recenter when the last finger lifts; lifting them one by one emits
//    nothing more. A 2-finger session emits nothing: its tap is
//    MapLibre's zoom out.

export const TAP_MAX_MS = 250;
export const TAP_MAX_PX = 10;
export const AXIS_PX = 24;
export const TILT_DEG_PER_PX = 0.5;

export type GestureEvent = {
    type: "start" | "move" | "end" | "cancel";
    touches: { id: number; x: number; y: number }[];
    tMs: number;
};

export type Gesture =
    | { kind: "tilt"; deltaDeg: number; phase: "move" | "end" }
    | { kind: "recenter" }
    | null;

type Pt = { x: number; y: number };
type Axis = "none" | "tilt" | "sideways";

export class GestureRecognizer {
    private active = false;
    private startMs = 0;
    private maxCount = 0;
    private tapValid = true;
    private origins = new Map<number, Pt>();
    private axis: Axis = "none";
    private originCentroid: Pt | null = null;
    private lastY = 0;
    private tiltOpen = false;
    // Ids of the fingers the anchor was taken from; a different set means
    // the centroid jumps without any finger moving, so the anchor follows.
    private anchorIds = "";

    /**
     * True while the view keeps this session's touches from MapLibre: from
     * the third finger on, and before that while two fingers are still
     * short and under TAP_MAX_PX, since they may be the start of a 3-finger
     * gesture and their wiggle would pan the map.
     */
    claims(): boolean {
        if (!this.active) return false;
        if (this.maxCount >= 3) return true;
        return this.maxCount === 2 && this.tapValid;
    }

    push(e: GestureEvent): Gesture {
        if (e.type === "cancel") return this.finish(true);
        const n = e.touches.length;
        if (e.type === "end" && n === 0) {
            if (e.tMs - this.startMs >= TAP_MAX_MS) this.tapValid = false;
            return this.finish(false);
        }

        if (!this.active) {
            if (n === 0) return null;
            this.active = true;
            this.startMs = e.tMs;
        }

        // Remember where every finger first landed to measure tap drift.
        for (const t of e.touches) {
            if (!this.origins.has(t.id)) {
                this.origins.set(t.id, { x: t.x, y: t.y });
            }
        }
        for (const t of e.touches) {
            const o = this.origins.get(t.id)!;
            if (Math.hypot(t.x - o.x, t.y - o.y) >= TAP_MAX_PX) {
                this.tapValid = false;
            }
        }
        if (e.tMs - this.startMs >= TAP_MAX_MS) this.tapValid = false;

        if (n > this.maxCount) this.maxCount = n;

        // Fewer than 3 fingers is no 3-finger drag: drop the anchor so the
        // next third finger starts afresh. Whenever the set of fingers
        // changes (3rd lands, a 4th lands or lifts, a finger bounces) the
        // anchor is retaken without emitting, so no jump reads as movement.
        const ids = e.touches.map((t) => t.id).sort((a, b) => a - b).join(",");
        let reanchored = false;
        if (n < 3) {
            this.originCentroid = null;
            this.anchorIds = "";
        } else if (!this.originCentroid || ids !== this.anchorIds) {
            const c0 = centroid(e.touches);
            this.originCentroid = c0;
            this.lastY = c0.y;
            this.anchorIds = ids;
            reanchored = true;
        }

        if (e.type === "end") {
            // Some fingers lifted while others stay down.
            if (n < 3 && this.tiltOpen) {
                this.tiltOpen = false;
                return { kind: "tilt", deltaDeg: 0, phase: "end" };
            }
            return null;
        }

        // With 3 fingers or more and no reanchor, the anchor is set.
        const origin = this.originCentroid;
        if (n < 3 || reanchored || !origin) return null;

        const c = centroid(e.touches);

        if (this.axis === "none") {
            const dx = c.x - origin.x;
            const dy = c.y - origin.y;
            if (Math.hypot(dx, dy) < AXIS_PX) return null;
            if (Math.abs(dy) >= Math.abs(dx)) {
                this.axis = "tilt";
                this.tiltOpen = true;
                const delta = -dy * TILT_DEG_PER_PX;
                this.lastY = c.y;
                return { kind: "tilt", deltaDeg: delta, phase: "move" };
            }
            this.axis = "sideways";
            return null;
        }

        if (this.axis === "tilt" && this.tiltOpen) {
            const delta = -(c.y - this.lastY) * TILT_DEG_PER_PX;
            this.lastY = c.y;
            if (delta === 0) return null;
            return { kind: "tilt", deltaDeg: delta, phase: "move" };
        }
        return null;
    }

    // Closes the session; a tap is reported only on a normal last-finger-up.
    private finish(cancelled: boolean): Gesture {
        let out: Gesture = null;
        if (this.tiltOpen) {
            out = { kind: "tilt", deltaDeg: 0, phase: "end" };
        } else if (!cancelled && this.tapValid && this.axis === "none" && this.maxCount === 3) {
            out = { kind: "recenter" };
        }
        this.active = false;
        this.maxCount = 0;
        this.tapValid = true;
        this.origins.clear();
        this.axis = "none";
        this.originCentroid = null;
        this.anchorIds = "";
        this.tiltOpen = false;
        return out;
    }
}

function centroid(ts: { x: number; y: number }[]): Pt {
    let x = 0;
    let y = 0;
    for (const t of ts) {
        x += t.x;
        y += t.y;
    }
    return { x: x / ts.length, y: y / ts.length };
}
