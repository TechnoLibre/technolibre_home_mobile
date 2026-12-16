import type { CompassAccuracy } from "../../plugins/compassPlugin";
import { cardinal8, normalizeDeg, type HeadingSource } from "./heading";
import type { MeasureId } from "./mapProfiles";
import { formatDuration, formatKm } from "./trackFormat";
import type { TrackPoint, TrackStats } from "./trackStats";

/** What a measure reads when its value is unknown. */
export const NO_VALUE = "—";

export type Cardinal = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";

/** Measures that only exist during a recording. */
export const TRIP_MEASURES: readonly MeasureId[] = [
    "distance", "elapsed", "moving", "avgSpeed", "maxSpeed",
];

/**
 * The dashboard's full set of figures. The heading is not in it: the
 * dashboard draws it on the compass rose.
 */
export const DASHBOARD_MEASURES: readonly MeasureId[] = [
    "speed", "altitude", "distance", "elapsed", "moving", "avgSpeed", "maxSpeed",
];

/** A speed above this (324 km/h) is a GPS glitch, not a movement. */
export const MAX_PLAUSIBLE_MPS = 90;
/** A point less precise than this does not count toward the top speed. */
export const MAX_SPEED_ACC_M = 50;

export interface TripInput {
    stats: TrackStats;
    maxSpeedMps: number | null;
}

export interface MeasureInput {
    speedMps: number | null;
    /** As displayed: the chosen north is already applied. */
    headingDeg: number | null;
    altitudeM: number | null;
    /** The live recording, null when nothing is recorded. */
    trip: TripInput | null;
}

export interface MeasureCell {
    id: MeasureId;
    /** "map.measure.<id>". */
    labelKey: string;
    value: string;
    unit: string;
    cardinal: Cardinal | null;
    /** Whole degrees in [0, 360); set on the heading cell only. */
    headingDeg: number | null;
}

const KMH_PER_MPS = 3.6;

const UNITS: Record<MeasureId, string> = {
    speed: "km/h",
    heading: "",
    altitude: "m",
    distance: "km",
    elapsed: "",
    moving: "",
    avgSpeed: "km/h",
    maxSpeed: "km/h",
};

/** A cell without cardinal; a null value reads NO_VALUE, the unit stays. */
function cell(id: MeasureId, value: string | null): MeasureCell {
    return {
        id,
        labelKey: `map.measure.${id}`,
        value: value ?? NO_VALUE,
        unit: UNITS[id],
        cardinal: null,
        headingDeg: null,
    };
}

/** m/s as km/h with one decimal; null stays null. */
function kmh1(mps: number | null): string | null {
    return mps === null ? null : (mps * KMH_PER_MPS).toFixed(1);
}

function headingCell(deg: number | null): MeasureCell {
    if (deg === null) {
        return cell("heading", null);
    }
    // 359.6 rounds to 360, which the modulo folds back to 0.
    const r = Math.round(normalizeDeg(deg)) % 360;
    return { ...cell("heading", `${r}°`), cardinal: cardinal8(r), headingDeg: r };
}

/** speed, heading or altitude, read from the live fix. */
function liveCell(id: MeasureId, input: MeasureInput): MeasureCell {
    switch (id) {
        case "speed":
            return cell(id, input.speedMps === null
                ? null : String(Math.round(input.speedMps * KMH_PER_MPS)));
        case "heading":
            return headingCell(input.headingDeg);
        default:
            return cell(id, input.altitudeM === null
                ? null : String(Math.round(input.altitudeM)));
    }
}

/** One of TRIP_MEASURES, read from the live recording. */
function tripCell(id: MeasureId, trip: TripInput): MeasureCell {
    switch (id) {
        case "distance":
            return cell(id, formatKm(trip.stats.distanceM));
        case "elapsed":
            return cell(id, formatDuration(trip.stats.elapsedS));
        case "moving":
            return cell(id, formatDuration(trip.stats.movingS));
        case "avgSpeed":
            return cell(id, kmh1(trip.stats.avgSpeedMps));
        default:
            return cell(id, kmh1(trip.maxSpeedMps));
    }
}

/**
 * One display cell per id, in the order of `ids`. Without a recording
 * (`trip` null) the trip measures are left out rather than shown empty.
 * Speeds are metric: a whole km/h for the live speed, one decimal for the
 * average and top speeds.
 */
export function measureCells(
    ids: readonly MeasureId[],
    input: MeasureInput,
): MeasureCell[] {
    const cells: MeasureCell[] = [];
    for (const id of ids) {
        if (!TRIP_MEASURES.includes(id)) {
            cells.push(liveCell(id, input));
        } else if (input.trip !== null) {
            cells.push(tripCell(id, input.trip));
        }
    }
    return cells;
}

/**
 * The dashboard's ids: the profile's ids that belong to
 * `DASHBOARD_MEASURES`, in the profile's order, then the rest of
 * `DASHBOARD_MEASURES` in its own order. Never the heading, never a
 * duplicate. The trip ids stay: `measureCells` drops them while nothing is
 * recorded.
 */
export function dashboardMeasureIds(profileIds: readonly MeasureId[]): MeasureId[] {
    const ids: MeasureId[] = [];
    for (const id of [...profileIds, ...DASHBOARD_MEASURES]) {
        if (DASHBOARD_MEASURES.includes(id) && !ids.includes(id)) {
            ids.push(id);
        }
    }
    return ids;
}

/**
 * The speed to display: an unknown speed reads 0 once a speed was seen on
 * the screen (a standstill reports no speed), and stays unknown before.
 */
export function shownSpeedMps(
    speedMps: number | null,
    speedSeen: boolean,
): number | null {
    return speedMps ?? (speedSeen ? 0 : null);
}

function median3(a: number, b: number, c: number): number {
    return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
}

/**
 * Top speed of a recording, robust to one-point spikes. Points are read in
 * `seq` order; a speed counts when finite, within [0, MAX_PLAUSIBLE_MPS]
 * and measured at an accuracy of MAX_SPEED_ACC_M or better. The result is
 * the highest median of each window of 3 consecutive counted speeds, so a
 * lone spike never wins; fewer than 3 counted speeds give null.
 */
export function maxSpeedMps(points: readonly TrackPoint[]): number | null {
    const speeds: number[] = [];
    for (const p of [...points].sort((a, b) => a.seq - b.seq)) {
        const s = p.speed;
        if (s !== null && Number.isFinite(s) && s >= 0
            && s <= MAX_PLAUSIBLE_MPS && p.acc <= MAX_SPEED_ACC_M) {
            speeds.push(s);
        }
    }
    if (speeds.length < 3) {
        return null;
    }
    let max = -Infinity;
    for (let i = 0; i + 2 < speeds.length; i++) {
        max = Math.max(max, median3(speeds[i], speeds[i + 1], speeds[i + 2]));
    }
    return max;
}

/**
 * True when the heading comes from the compass and the sensor reports a
 * low or unreliable accuracy: the rose then shows its warning mark.
 */
export function compassWarning(
    accuracy: CompassAccuracy | null,
    source: HeadingSource | null,
): boolean {
    return source === "compass" && (accuracy === "unreliable" || accuracy === "low");
}
