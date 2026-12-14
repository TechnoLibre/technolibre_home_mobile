// Heading choice between the GPS course and the compass, display helpers and
// a circular smoother. Pure functions: no Capacitor, no DOM.

/** Minimum ground speed (m/s) at which the GPS course is trusted. */
export const GPS_MIN_SPEED_MPS = 1.4;

/** Smoothing time constants (ms), per heading source. */
export const GPS_TAU_MS = 500;
export const COMPASS_TAU_MS = 1000;

export type North = "true" | "magnetic";
export type HeadingSource = "gps" | "compass" | "last" | "none";

export interface HeadingInput {
    speedMps: number | null;
    /** GPS course over ground, referenced to true north. */
    courseDeg: number | null;
    /** Compass reading, referenced to magnetic north. */
    compassMagneticDeg: number | null;
    /** Magnetic declination (east positive); null when unknown. */
    declinationDeg: number | null;
}

/** Wraps any angle into [0, 360). */
export function normalizeDeg(deg: number): number {
    const r = deg % 360;
    return r < 0 ? r + 360 : r;
}

/**
 * Picks the true-north heading: the GPS course while moving, else the
 * compass corrected by the declination (used as is when the declination is
 * unknown), else the previous heading, else none.
 */
export function selectHeading(
    input: HeadingInput,
    lastTrueDeg: number | null,
): { trueDeg: number | null; source: HeadingSource } {
    if (
        input.speedMps !== null &&
        input.speedMps >= GPS_MIN_SPEED_MPS &&
        input.courseDeg !== null
    ) {
        return { trueDeg: normalizeDeg(input.courseDeg), source: "gps" };
    }
    if (input.compassMagneticDeg !== null) {
        return {
            trueDeg: normalizeDeg(
                input.compassMagneticDeg + (input.declinationDeg ?? 0),
            ),
            source: "compass",
        };
    }
    if (lastTrueDeg !== null) {
        return { trueDeg: lastTrueDeg, source: "last" };
    }
    return { trueDeg: null, source: "none" };
}

/** Degrees to show: true north as is, magnetic = true - declination. */
export function displayDeg(
    trueDeg: number,
    declinationDeg: number | null,
    north: North,
): number {
    if (north === "true" || declinationDeg === null) {
        return trueDeg;
    }
    return normalizeDeg(trueDeg - declinationDeg);
}

const CARDINALS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

/** Name of the 45-degree sector, centred on each direction, containing deg. */
export function cardinal8(deg: number): (typeof CARDINALS)[number] {
    return CARDINALS[Math.floor((normalizeDeg(deg) + 22.5) / 45) % 8];
}

/**
 * Exponential smoothing of the (sin, cos) unit vector, so the 359 -> 1
 * wrap never swings through 180. `alpha = 1 - exp(-dt / tau)`; the first
 * push returns its input and a push with dt <= 0 leaves the value as is.
 */
export class HeadingSmoother {
    private x = 0;
    private y = 0;
    private lastMs: number | null = null;
    private current = 0;

    constructor(private readonly tauMs: number) {}

    push(deg: number, tMs: number): number {
        const rad = (deg * Math.PI) / 180;
        if (this.lastMs === null) {
            this.x = Math.sin(rad);
            this.y = Math.cos(rad);
            this.current = normalizeDeg(deg);
            this.lastMs = tMs;
            return this.current;
        }
        const dt = tMs - this.lastMs;
        if (dt <= 0) {
            return this.current;
        }
        const alpha = 1 - Math.exp(-dt / this.tauMs);
        this.x += alpha * (Math.sin(rad) - this.x);
        this.y += alpha * (Math.cos(rad) - this.y);
        this.lastMs = tMs;
        if (Math.hypot(this.x, this.y) > 1e-9) {
            this.current = normalizeDeg(
                (Math.atan2(this.x, this.y) * 180) / Math.PI,
            );
        }
        return this.current;
    }

    reset(): void {
        this.x = 0;
        this.y = 0;
        this.lastMs = null;
        this.current = 0;
    }
}
