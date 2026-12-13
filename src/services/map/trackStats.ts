/**
 * Pure statistics of a recorded GPS track.
 *
 * A track is a list of fixes ordered by `seq`. Fixes carry a `segment`
 * number: a user pause starts a new segment, and nothing is measured across
 * the boundary between two segments (no distance, no elapsed time).
 */

export interface TrackPoint {
    seq: number;
    /** Epoch milliseconds. */
    t: number;
    lat: number;
    lon: number;
    alt: number | null;
    /** Horizontal accuracy in metres. */
    acc: number;
    speed: number | null;
    segment: number;
}

/** A gap longer than this between two consecutive fixes is a stop. */
export const STOP_GAP_MS = 30_000;
export const EARTH_RADIUS_M = 6_371_008.8;

/** [west, south, east, north] in degrees. */
export type Bbox = [w: number, s: number, e: number, n: number];

export interface TrackStats {
    distanceM: number;
    /** Time spent inside segments, user pauses excluded. */
    elapsedS: number;
    /** Elapsed time minus the gaps longer than STOP_GAP_MS. */
    movingS: number;
    avgSpeedMps: number | null;
    paceSPerKm: number | null;
    bbox: Bbox | null;
    startedAt: number | null;
    endedAt: number | null;
}

const toRad = (deg: number): number => (deg * Math.PI) / 180;

/** Great-circle distance in metres between two coordinates. */
export function haversineM(
    a: { lat: number; lon: number },
    b: { lat: number; lon: number },
): number {
    const dLat = toRad(b.lat - a.lat);
    const dLon = toRad(b.lon - a.lon);
    const h =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bySeq(points: TrackPoint[]): TrackPoint[] {
    return [...points].sort((p, q) => p.seq - q.seq);
}

/**
 * Totals of a track. The distance of a stop gap still counts (the walker
 * did cover it); only its duration is dropped from moving time. Speed and
 * pace are null when there is no moving time or no distance.
 */
export function computeStats(points: TrackPoint[]): TrackStats {
    if (points.length === 0) {
        return {
            distanceM: 0,
            elapsedS: 0,
            movingS: 0,
            avgSpeedMps: null,
            paceSPerKm: null,
            bbox: null,
            startedAt: null,
            endedAt: null,
        };
    }
    const sorted = bySeq(points);
    let distanceM = 0;
    let elapsedMs = 0;
    let movingMs = 0;
    let w = Infinity;
    let s = Infinity;
    let e = -Infinity;
    let n = -Infinity;
    for (let i = 0; i < sorted.length; i++) {
        const p = sorted[i];
        w = Math.min(w, p.lon);
        e = Math.max(e, p.lon);
        s = Math.min(s, p.lat);
        n = Math.max(n, p.lat);
        if (i === 0) continue;
        const prev = sorted[i - 1];
        if (prev.segment !== p.segment) continue;
        const dt = p.t - prev.t;
        distanceM += haversineM(prev, p);
        elapsedMs += dt;
        if (dt <= STOP_GAP_MS) movingMs += dt;
    }
    const movingS = movingMs / 1000;
    const moving = movingS > 0 && distanceM > 0;
    return {
        distanceM,
        elapsedS: elapsedMs / 1000,
        movingS,
        avgSpeedMps: moving ? distanceM / movingS : null,
        paceSPerKm: moving ? movingS / (distanceM / 1000) : null,
        bbox: [w, s, e, n],
        startedAt: sorted[0].t,
        endedAt: sorted[sorted.length - 1].t,
    };
}

/** One line per segment as [lon, lat]; one-point segments are dropped. */
export function toMultiLineString(points: TrackPoint[]): {
    type: "MultiLineString";
    coordinates: [number, number][][];
} {
    const lines = new Map<number, [number, number][]>();
    for (const p of bySeq(points)) {
        let line = lines.get(p.segment);
        if (!line) {
            line = [];
            lines.set(p.segment, line);
        }
        line.push([p.lon, p.lat]);
    }
    return {
        type: "MultiLineString",
        coordinates: [...lines.values()].filter((l) => l.length >= 2),
    };
}
