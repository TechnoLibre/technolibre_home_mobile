import { describe, it, expect } from "vitest";
import {
    DEFAULT_SIMPLIFY_M, SIMPLIFY_CHOICES_M, simplifyLine, trackGeoJson,
} from "../services/map/trackSimplify";
import { TrackPoint } from "../services/map/trackStats";

/** `n` positions alternating `amp` degrees of latitude either side of lat 45. */
function zigzag(n: number, amp: number): [number, number][] {
    const out: [number, number][] = [];
    for (let i = 0; i < n; i++) {
        out.push([i * 1e-5, 45 + (i % 2 === 0 ? -amp : amp)]);
    }
    return out;
}

const point = (seq: number, lon: number, lat: number, segment: number): TrackPoint => ({
    seq,
    t: 1_000_000 + seq * 1000,
    lat,
    lon,
    alt: null,
    acc: 5,
    speed: null,
    segment,
});

describe("trackSimplify", () => {
    it("offers none, 5, 15, 30 and 50 m, 5 by default", () => {
        expect(SIMPLIFY_CHOICES_M).toEqual([0, 5, 15, 30, 50]);
        expect(DEFAULT_SIMPLIFY_M).toBe(5);
    });

    it("returns every point for tolerance 0", () => {
        const input = zigzag(50, 1e-4);
        const out = simplifyLine(input, 0);
        expect(out).toEqual(input);
        expect(out).not.toBe(input);
    });

    it("reduces a straight line to its ends", () => {
        const input: [number, number][] = [];
        for (let i = 0; i < 100; i++) input.push([i * 1e-4, 45]);
        expect(simplifyLine(input, 5)).toEqual([input[0], input[99]]);
    });

    it("keeps a 10 m bump at 5 m and drops it at 15 m", () => {
        const input: [number, number][] = [[0, 45], [0.001, 45 + 8.9932e-5], [0.002, 45]];
        expect(simplifyLine(input, 5)).toHaveLength(3);
        expect(simplifyLine(input, 15)).toHaveLength(2);
    });

    it("simplifies 100 000 points without recursion", () => {
        // 9e-6 degrees of latitude is about 1 m.
        const input = zigzag(100_000, 9e-6);
        let out: [number, number][] = [];
        expect(() => { out = simplifyLine(input, 5); }).not.toThrow();
        expect(out.length).toBeGreaterThanOrEqual(2);
        expect(out[0]).toEqual(input[0]);
        expect(out[out.length - 1]).toEqual(input[input.length - 1]);
    });

    it("simplifies each piece and drops a one-point piece", () => {
        const points = [
            point(1, 0, 45, 0),
            point(2, 0.001, 45, 0),
            point(3, 0.002, 45, 0),
            point(4, 0.01, 45, 1),
            point(5, 0.02, 45, 2),
            point(6, 0.021, 45, 2),
        ];
        const g = trackGeoJson(points, 5);
        expect(g.type).toBe("MultiLineString");
        expect(g.coordinates.length).toBe(2);
        expect(g.coordinates[0].length).toBe(2);
    });
});
