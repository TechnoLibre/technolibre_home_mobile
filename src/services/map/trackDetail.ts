/**
 * Pure detailed statistics of a recorded GPS track, for the statistics page.
 *
 * Distance, elapsed and moving time and average speed come from
 * `computeStats`, so the page and the note's stats line agree. This module
 * adds the elevation, the altitude range, the maximum speed and an altitude
 * profile.
 *
 * Elevation uses a hysteresis of ELEVATION_NOISE_M, « un écart de moins de
 * 3 m est du bruit GPS »: a change under 3 m is GPS noise and is not
 * counted. Inside a segment the reference is the first known
 * altitude; a point at least 3 m above it adds the climb to the gain and
 * becomes the reference, a point at least 3 m below adds the drop to the
 * loss likewise, and anything closer leaves the reference where it is. A
 * new segment restarts the reference, so the jump between two pieces of a
 * paused track is neither climbed nor descended.
 */

import { computeStats, haversineM } from "./trackStats";
import type { TrackPoint } from "./trackStats";

/** Altitude change, in metres, under which a difference is GPS noise. */
export const ELEVATION_NOISE_M = 3;
/** Most points the altitude profile keeps. */
export const PROFILE_MAX_POINTS = 200;

/** One point of the altitude profile: distance from the start, altitude. */
export interface ProfilePoint {
    distanceM: number;
    alt: number;
}

export interface TrackDetail {
    distanceM: number;
    elapsedS: number;
    movingS: number;
    avgSpeedMps: number | null;
    /** Highest speed a fix reported; null when no fix carries one. */
    maxSpeedMps: number | null;
    /**
     * Null, never 0, when fewer than two points carry an altitude, as the
     * statistics page then says the track has no altitude.
     */
    gainM: number | null;
    lossM: number | null;
    minAltM: number | null;
    maxAltM: number | null;
    pointCount: number;
    /** Points that carry an altitude. */
    altitudeCount: number;
    startedAt: number | null;
    endedAt: number | null;
    profile: ProfilePoint[];
}

function bySeq(points: TrackPoint[]): TrackPoint[] {
    return [...points].sort((p, q) => p.seq - q.seq);
}

/**
 * Gain and loss in whole metres, smoothed by the `noiseM` hysteresis
 * described above. Points without altitude are skipped; null when fewer
 * than two points carry an altitude.
 */
export function elevationChange(
    points: TrackPoint[],
    noiseM = ELEVATION_NOISE_M,
): { gainM: number; lossM: number } | null {
    let known = 0;
    let gain = 0;
    let loss = 0;
    let ref: number | null = null;
    let segment: number | null = null;
    for (const p of bySeq(points)) {
        if (p.alt === null) continue;
        known++;
        if (ref === null || p.segment !== segment) {
            ref = p.alt;
            segment = p.segment;
            continue;
        }
        if (p.alt - ref >= noiseM) {
            gain += p.alt - ref;
            ref = p.alt;
        } else if (ref - p.alt >= noiseM) {
            loss += ref - p.alt;
            ref = p.alt;
        }
    }
    if (known < 2) return null;
    return { gainM: Math.round(gain), lossM: Math.round(loss) };
}

/**
 * Altitude against distance from the start. The distance adds up inside
 * segments only, as `computeStats` measures it, and counts every point,
 * with or without altitude; only the points with an altitude are kept.
 * Over `maxPoints` points, the indices `Math.round(i * (n - 1) / (maxPoints - 1))`
 * are kept, which always keeps the first and the last.
 */
export function altitudeProfile(points: TrackPoint[], maxPoints = PROFILE_MAX_POINTS): ProfilePoint[] {
    const sorted = bySeq(points);
    const all: ProfilePoint[] = [];
    let distanceM = 0;
    for (let i = 0; i < sorted.length; i++) {
        const p = sorted[i];
        const prev = sorted[i - 1];
        if (prev && prev.segment === p.segment) distanceM += haversineM(prev, p);
        if (p.alt !== null) all.push({ distanceM, alt: p.alt });
    }
    const n = all.length;
    if (n <= maxPoints) return all;
    if (maxPoints < 2) return all.slice(0, Math.max(0, maxPoints));
    return Array.from({ length: maxPoints }, (_, i) => all[Math.round((i * (n - 1)) / (maxPoints - 1))]);
}

/** Every figure of the statistics page, from the points of one track. */
export function trackDetail(points: TrackPoint[]): TrackDetail {
    const stats = computeStats(points);
    let maxSpeedMps: number | null = null;
    let minAltM: number | null = null;
    let maxAltM: number | null = null;
    let altitudeCount = 0;
    for (const p of points) {
        if (p.speed !== null && (maxSpeedMps === null || p.speed > maxSpeedMps)) maxSpeedMps = p.speed;
        if (p.alt === null) continue;
        altitudeCount++;
        if (minAltM === null || p.alt < minAltM) minAltM = p.alt;
        if (maxAltM === null || p.alt > maxAltM) maxAltM = p.alt;
    }
    if (altitudeCount < 2) {
        minAltM = null;
        maxAltM = null;
    }
    const elevation = elevationChange(points);
    return {
        distanceM: stats.distanceM,
        elapsedS: stats.elapsedS,
        movingS: stats.movingS,
        avgSpeedMps: stats.avgSpeedMps,
        maxSpeedMps,
        gainM: elevation ? elevation.gainM : null,
        lossM: elevation ? elevation.lossM : null,
        minAltM,
        maxAltM,
        pointCount: points.length,
        altitudeCount,
        startedAt: stats.startedAt,
        endedAt: stats.endedAt,
        profile: altitudeProfile(points),
    };
}

/** A coordinate with at most one decimal, without trailing zero. */
const num = (v: number): string => String(Number(v.toFixed(1)));

/**
 * SVG path data of the profile in a `width` × `height` box: distance on
 * x from 0 to `width`, altitude on y from `height` (lowest) to 0 (highest);
 * a flat profile is drawn at mid height. `area` is the line closed down to
 * the bottom edge, for the fill. Null under two points.
 */
export function profilePath(
    profile: ProfilePoint[],
    width: number,
    height: number,
): { line: string; area: string } | null {
    if (profile.length < 2) return null;
    const first = profile[0].distanceM;
    const total = profile[profile.length - 1].distanceM - first;
    let min = Infinity;
    let max = -Infinity;
    for (const p of profile) {
        min = Math.min(min, p.alt);
        max = Math.max(max, p.alt);
    }
    const x = (p: ProfilePoint) => (total > 0 ? ((p.distanceM - first) / total) * width : 0);
    const y = (p: ProfilePoint) => (max > min ? height - ((p.alt - min) / (max - min)) * height : height / 2);
    const line = profile.map((p, i) => `${i === 0 ? "M" : "L"}${num(x(p))} ${num(y(p))}`).join(" ");
    const lastX = num(x(profile[profile.length - 1]));
    const firstX = num(x(profile[0]));
    return { line, area: `${line} L${lastX} ${num(height)} L${firstX} ${num(height)} Z` };
}

/** Metres per second as km/h with one decimal, without the unit; « – » when unknown. */
export function formatSpeed(mps: number | null): string {
    return mps === null ? "–" : (mps * 3.6).toFixed(1);
}
