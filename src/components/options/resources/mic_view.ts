import type { MicPoint } from "../../../plugins/hardwarePlugin";

/**
 * Pure helpers of the Micros card of Options › Ressources › Son et micros:
 * the meter's scale, and the levels and positions as text.
 */

/** Bottom of the meter's scale, in dBFS: quieter reads as an empty bar. */
export const METER_MIN_DB = -60;

/** A level in dBFS as a share of the meter, 0 at METER_MIN_DB or below, 100 at 0 dB or above. */
export function meterPct(db: number): number {
    if (!Number.isFinite(db)) return 0;
    const pct = ((db - METER_MIN_DB) / -METER_MIN_DB) * 100;
    return Math.max(0, Math.min(100, Math.round(pct)));
}

/** A level rounded to the decibel, held on the meter's scale: the value aria-valuenow gives. */
export function meterValue(db: number): number {
    if (!Number.isFinite(db)) return METER_MIN_DB;
    return Math.max(METER_MIN_DB, Math.min(0, Math.round(db)));
}

/** Within this many dB of full scale, a peak is saturated. */
export const CLIP_DB = -1;

export function isClipping(peakDb: number): boolean {
    return peakDb >= CLIP_DB;
}

/** "-32 dB": a level rounded to the decibel; "-0" reads as 0. */
export function fmtDb(db: number): string {
    const n = Math.round(db);
    return `${n === 0 ? 0 : n} dB`;
}

/** A position in centimetres, one decimal: "3.5, 0.4, 0.5 cm". */
export function fmtPositionCm(p: MicPoint): string {
    const cm = (m: number): string => String(Number((m * 100).toFixed(1)));
    return `${cm(p.x)}, ${cm(p.y)}, ${cm(p.z)} cm`;
}

/** A level reported by MicrophoneInfo, one decimal at most: "-37.5". */
export function fmtLevel(db: number): string {
    return String(Number(db.toFixed(1)));
}
