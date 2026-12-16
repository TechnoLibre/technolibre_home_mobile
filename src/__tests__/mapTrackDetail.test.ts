import { describe, expect, it } from "vitest";

import {
    altitudeProfile,
    ELEVATION_NOISE_M,
    elevationChange,
    formatSpeed,
    PROFILE_MAX_POINTS,
    profilePath,
    trackDetail,
} from "../services/map/trackDetail";
import { computeStats } from "../services/map/trackStats";
import type { TrackPoint } from "../services/map/trackStats";

const T = Date.UTC(2026, 0, 2, 3, 0, 0);

const point = (
    seq: number,
    t: number,
    lat: number,
    lon: number,
    alt: number | null,
    segment: number,
    speed: number | null = null,
): TrackPoint => ({ seq, t, lat, lon, alt, acc: 5, speed, segment });

/** One segment, a fix per second about 11 m apart, with these altitudes. */
const seg0 = (alts: Array<number | null>): TrackPoint[] =>
    alts.map((alt, i) => point(i, T + i * 1000, 45 + i * 0.0001, 0, alt, 0));

/** Segment 0 with the altitudes `a`, then segment 1 with `b`. */
const twoSegs = (a: Array<number | null>, b: Array<number | null>): TrackPoint[] => [
    ...a.map((alt, i) => point(i, T + i * 1000, 45 + i * 0.0001, 0, alt, 0)),
    ...b.map((alt, i) => point(a.length + i, T + 60_000 + i * 1000, 45.01 + i * 0.0001, 0, alt, 1)),
];

/** One segment whose fixes carry these speeds and altitudes. */
const withSpeeds = (speeds: Array<number | null>, alts: Array<number | null>): TrackPoint[] =>
    speeds.map((speed, i) => point(i, T + i * 1000, 45 + i * 0.0001, 0, alts[i], 0, speed));

describe("trackDetail constants", () => {
    it("are the 3 m noise threshold and the 200-point profile", () => {
        expect(ELEVATION_NOISE_M).toBe(3);
        expect(PROFILE_MAX_POINTS).toBe(200);
    });
});

describe("elevationChange", () => {
    it("counts a climb only past the 3 m noise threshold", () => {
        // one segment, altitudes 100 101 99 102 106 104 100
        expect(elevationChange(seg0([100, 101, 99, 102, 106, 104, 100]))).toEqual({ gainM: 6, lossM: 6 });
    });

    it("GPS jitter of ±2 m adds no gain nor loss", () => {
        expect(elevationChange(seg0([100, 102, 100, 98, 100, 102]))).toEqual({ gainM: 0, lossM: 0 });
    });

    it("a new segment restarts the reference: the jump between pieces is not climbed", () => {
        // segment 0: 100, 100 ; segment 1: 200, 210
        expect(elevationChange(twoSegs([100, 100], [200, 210]))).toEqual({ gainM: 10, lossM: 0 });
    });

    it("points without altitude are skipped; fewer than two altitudes gives null", () => {
        expect(elevationChange(seg0([null, 100, null]))).toBeNull();
        expect(elevationChange(seg0([null, 100, null, 104]))).toEqual({ gainM: 4, lossM: 0 });
    });

    it("reads the points in seq order whatever the array order", () => {
        expect(elevationChange(seg0([100, 110, 120]).reverse())).toEqual({ gainM: 20, lossM: 0 });
    });
});

describe("trackDetail", () => {
    it("trackDetail: max speed from the fixes' speed, min/max altitude, counts", () => {
        const d = trackDetail(withSpeeds([null, 1.2, 3.4, 2.0], [100, null, 110, 104]));
        expect(d.maxSpeedMps).toBe(3.4);
        expect([d.minAltM, d.maxAltM, d.pointCount, d.altitudeCount]).toEqual([100, 110, 4, 3]);
    });

    it("trackDetail without any altitude says null, never 0", () => {
        const d = trackDetail(seg0([null, null, null]));
        expect([d.gainM, d.lossM, d.minAltM, d.maxAltM]).toEqual([null, null, null, null]);
        expect(d.profile).toEqual([]);
    });

    it("a single altitude gives no altitude range, as the page reads no altitude", () => {
        const d = trackDetail(seg0([null, 100, null]));
        expect([d.gainM, d.lossM, d.minAltM, d.maxAltM, d.altitudeCount]).toEqual([null, null, null, null, 1]);
    });

    it("takes distance, times and average speed from computeStats", () => {
        const points = twoSegs([100, 104, 108], [108, 100]);
        const s = computeStats(points);
        const d = trackDetail(points);
        expect([d.distanceM, d.elapsedS, d.movingS, d.avgSpeedMps, d.startedAt, d.endedAt])
            .toEqual([s.distanceM, s.elapsedS, s.movingS, s.avgSpeedMps, s.startedAt, s.endedAt]);
        expect([d.gainM, d.lossM]).toEqual([8, 8]);
    });

    it("max speed is null when no fix carries a speed", () => {
        expect(trackDetail(seg0([100, 101])).maxSpeedMps).toBeNull();
    });
});

describe("altitudeProfile", () => {
    it("altitudeProfile keeps first and last and at most maxPoints", () => {
        const p = altitudeProfile(seg0(Array.from({ length: 1000 }, (_, i) => i)), 200);
        expect(p).toHaveLength(200);
        expect(p[0].alt).toBe(0);
        expect(p[199].alt).toBe(999);
    });

    it("measures distance inside segments only, and keeps only points with altitude", () => {
        const points = twoSegs([100, null, 102], [200, 201]);
        const p = altitudeProfile(points);
        expect(p.map((q) => q.alt)).toEqual([100, 102, 200, 201]);
        // the gap between the two segments adds no distance
        expect(p[2].distanceM).toBeCloseTo(p[1].distanceM, 6);
        expect(p[3].distanceM).toBeCloseTo(computeStats(points).distanceM, 6);
    });
});

describe("profilePath", () => {
    it("profilePath scales distance on x and altitude on y", () => {
        expect(profilePath([{ distanceM: 0, alt: 100 }, { distanceM: 1000, alt: 110 }, { distanceM: 2000, alt: 100 }], 200, 100))
            .toEqual({ line: "M0 100 L100 0 L200 100", area: "M0 100 L100 0 L200 100 L200 100 L0 100 Z" });
        expect(profilePath([{ distanceM: 0, alt: 100 }], 200, 100)).toBeNull();
    });

    it("draws a flat profile at mid height", () => {
        expect(profilePath([{ distanceM: 0, alt: 50 }, { distanceM: 300, alt: 50 }], 334, 150))
            .toEqual({ line: "M0 75 L334 75", area: "M0 75 L334 75 L334 150 L0 150 Z" });
    });
});

describe("formatSpeed", () => {
    it("converts metres per second to km/h with one decimal, a dash for null", () => {
        expect(formatSpeed(1.5)).toBe("5.4");
        expect(formatSpeed(null)).toBe("–");
    });
});
