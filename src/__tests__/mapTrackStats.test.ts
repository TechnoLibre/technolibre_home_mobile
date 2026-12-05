import { describe, expect, it } from "vitest";
import {
    computeStats,
    haversineM,
    toMultiLineString,
    type TrackPoint,
} from "../services/map/trackStats";

function pt(
    seq: number,
    tSec: number,
    lat: number,
    lon = 0,
    segment = 0,
): TrackPoint {
    return {
        seq,
        t: tSec * 1000,
        lat,
        lon,
        alt: null,
        acc: 5,
        speed: null,
        segment,
    };
}

describe("haversineM", () => {
    it("measures 0.001 degree of latitude", () => {
        expect(
            haversineM({ lat: 0, lon: 0 }, { lat: 0.001, lon: 0 }),
        ).toBeCloseTo(111.19, 1);
    });
});

describe("computeStats", () => {
    it("sums distance and moving time of a steady walk", () => {
        const s = computeStats([
            pt(0, 0, 0),
            pt(1, 10, 0.001),
            pt(2, 20, 0.002),
        ]);
        expect(s.distanceM).toBeCloseTo(222.39, 1);
        expect(s.elapsedS).toBe(20);
        expect(s.movingS).toBe(20);
        expect(s.paceSPerKm).toBeCloseTo(89.93, 1);
        expect(s.startedAt).toBe(0);
        expect(s.endedAt).toBe(20_000);
    });

    it("does not count a gap over 30 s as moving time but keeps its distance", () => {
        const s = computeStats([
            pt(0, 0, 0),
            pt(1, 10, 0.001),
            pt(2, 60, 0.002),
        ]);
        expect(s.elapsedS).toBe(60);
        expect(s.movingS).toBe(10);
        expect(s.distanceM).toBeCloseTo(222.39, 1);
        expect(s.avgSpeedMps).toBeCloseTo(22.239, 2);
    });

    it("counts a gap of exactly 30 s as moving time", () => {
        const s = computeStats([pt(0, 0, 0), pt(1, 30, 0.001)]);
        expect(s.movingS).toBe(30);
    });

    it("ignores the jump across a pause", () => {
        const pts = [
            pt(0, 0, 0),
            pt(1, 10, 0.001),
            pt(2, 100, 0.01, 0, 1),
            pt(3, 110, 0.011, 0, 1),
        ];
        const s = computeStats(pts);
        expect(s.distanceM).toBeCloseTo(222.39, 1);
        expect(s.elapsedS).toBe(20);
        expect(toMultiLineString(pts).coordinates).toHaveLength(2);
    });

    it("sorts by seq before summing", () => {
        const s = computeStats([
            pt(2, 20, 0.002),
            pt(0, 0, 0),
            pt(1, 10, 0.001),
        ]);
        expect(s.distanceM).toBeCloseTo(222.39, 1);
        expect(s.elapsedS).toBe(20);
    });

    it("returns zeros and nulls for no point", () => {
        expect(computeStats([])).toEqual({
            distanceM: 0,
            elapsedS: 0,
            movingS: 0,
            avgSpeedMps: null,
            paceSPerKm: null,
            bbox: null,
            startedAt: null,
            endedAt: null,
        });
    });

    it("returns a degenerate bbox for one point", () => {
        const s = computeStats([pt(0, 5, 45.5, -73.5)]);
        expect(s.distanceM).toBe(0);
        expect(s.bbox).toEqual([-73.5, 45.5, -73.5, 45.5]);
        expect(s.avgSpeedMps).toBeNull();
        expect(s.paceSPerKm).toBeNull();
    });

    it("computes the bbox as [w, s, e, n]", () => {
        const s = computeStats([
            pt(0, 0, 10, 20),
            pt(1, 5, 12, 18),
            pt(2, 10, 11, 25),
        ]);
        expect(s.bbox).toEqual([18, 10, 25, 12]);
    });
});

describe("toMultiLineString", () => {
    it("emits [lon, lat] per segment and drops single-point segments", () => {
        const g = toMultiLineString([
            pt(0, 0, 1, 2, 0),
            pt(1, 1, 3, 4, 0),
            pt(2, 2, 5, 6, 1),
            pt(3, 3, 7, 8, 2),
            pt(4, 4, 9, 10, 2),
        ]);
        expect(g.type).toBe("MultiLineString");
        expect(g.coordinates).toEqual([
            [
                [2, 1],
                [4, 3],
            ],
            [
                [8, 7],
                [10, 9],
            ],
        ]);
    });
});
