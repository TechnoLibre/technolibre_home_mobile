/**
 * Simplification of a recorded track before it is sent to Odoo
 * (Douglas-Peucker, tolerance in metres).
 *
 * Distances are measured in a local equirectangular plane centred on the
 * first position of a line: x = Δlon·cos(lat0)·k, y = Δlat·k, with
 * k = π/180·EARTH_RADIUS_M metres per degree. Over the extent of one track
 * the error of this plane stays far below the smallest tolerance offered.
 */

import { EARTH_RADIUS_M, TrackPoint, toMultiLineString } from "./trackStats";

/** Tolerances offered to the user, in metres; 0 sends every point. */
export const SIMPLIFY_CHOICES_M: readonly number[] = [0, 5, 15, 30, 50];
export const DEFAULT_SIMPLIFY_M = 5;

const M_PER_DEG = (Math.PI / 180) * EARTH_RADIUS_M;

/** Distance in metres from (px, py) to the segment (ax, ay)–(bx, by). */
function segmentDistance(
    px: number, py: number, ax: number, ay: number, bx: number, by: number,
): number {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let u = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
    if (u < 0) u = 0;
    else if (u > 1) u = 1;
    const ex = px - (ax + u * dx);
    const ey = py - (ay + u * dy);
    return Math.sqrt(ex * ex + ey * ey);
}

/**
 * Positions of `line` ([lon, lat]) that stay once every position closer
 * than `toleranceM` to the segment joining its kept neighbours is dropped.
 * Returns a new array; the two ends are always kept. A tolerance ≤ 0 or a
 * line of two positions or fewer gives a copy. Ranges to split are held on
 * an explicit stack, so the call depth does not grow with the line.
 */
export function simplifyLine(line: [number, number][], toleranceM: number): [number, number][] {
    const n = line.length;
    if (toleranceM <= 0 || n <= 2) return line.slice();
    const lon0 = line[0][0];
    const lat0 = line[0][1];
    const kx = Math.cos((lat0 * Math.PI) / 180) * M_PER_DEG;
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        xs[i] = (line[i][0] - lon0) * kx;
        ys[i] = (line[i][1] - lat0) * M_PER_DEG;
    }
    const keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    const stack: number[] = [0, n - 1];
    while (stack.length > 0) {
        const last = stack.pop()!;
        const first = stack.pop()!;
        let maxD = -1;
        let index = -1;
        for (let i = first + 1; i < last; i++) {
            const d = segmentDistance(xs[i], ys[i], xs[first], ys[first], xs[last], ys[last]);
            if (d > maxD) {
                maxD = d;
                index = i;
            }
        }
        if (index !== -1 && maxD > toleranceM) {
            keep[index] = 1;
            stack.push(first, index, index, last);
        }
    }
    const out: [number, number][] = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(line[i]);
    return out;
}

/**
 * The track as a GeoJSON MultiLineString ([lon, lat]), one line per
 * segment, each line simplified at `toleranceM`. Segments of a single
 * point are dropped by toMultiLineString, so the result may hold no line.
 */
export function trackGeoJson(points: TrackPoint[], toleranceM: number): {
    type: "MultiLineString";
    coordinates: [number, number][][];
} {
    const g = toMultiLineString(points);
    return {
        type: "MultiLineString",
        coordinates: g.coordinates.map((l) => simplifyLine(l, toleranceM)),
    };
}
