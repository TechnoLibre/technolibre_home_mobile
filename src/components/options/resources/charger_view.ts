/**
 * Pure helpers of the charger and cable tester of Options › Ressources ›
 * Port USB: the measure's loop, the verdict on its samples, and the
 * history of named results kept in localStorage.
 *
 * The current's raw sign varies by maker, so its direction comes from the
 * charge status: +|I| while charging, −|I| while discharging, and no value
 * in any other status. A raw 0 counts as not measured: a gauge that does
 * not measure may give 0 rather than nothing. The measure never gives a
 * verdict it cannot stand behind: an unplugged or changed source, a
 * battery nearly full, a charge the phone paused, too few readings or a
 * current whose unit native could not tell each give an unknown with its
 * reason.
 */

import type { BatteryPlugged } from "../../../plugins/deviceStatsPlugin";
import type { UsbPortInfo } from "../../../plugins/hardwarePlugin";
import { currentMa } from "./usb_view";

/** Readings of one measure, one every SAMPLE_MS. */
export const SAMPLE_COUNT = 30;
export const SAMPLE_MS = 1_000;
/** Readings with a current needed for a verdict. */
export const MIN_SAMPLES = 20;
/** Mean net input, in mA: below SLOW_BELOW_MA slow, from FAST_FROM_MA fast, fine between. */
export const SLOW_BELOW_MA = 500;
export const FAST_FROM_MA = 1_500;
/** From this charge level, the phone slows its charge: no verdict. */
export const NEARLY_FULL_PCT = 90;
export const HISTORY_KEY = "resources.charger.history";
export const HISTORY_MAX = 10;
export const NAME_MAX = 40;

/** What one reading of the port gives the measure. */
export type ChargeSample = Pick<
    UsbPortInfo,
    "plugged" | "status" | "currentUa" | "currentAverageUa" | "currentScaled" | "currentAverageScaled" | "voltageMv"
>;

export type ChargeVerdict = "slow" | "ok" | "fast";

export type ChargeUnknown =
    | "no_current"
    | "not_plugged"
    | "unplugged"
    | "too_few"
    | "nearly_full"
    | "charge_paused"
    | "unit_unsure"
    | "interrupted";

export type ChargeResult =
    | {
          kind: "verdict";
          verdict: ChargeVerdict;
          /** Mean net current into the battery, in whole mA. */
          meanMa: number;
          /** Mean voltage, in whole mV; null when no reading gave one. */
          voltageMv: number | null;
          plugged: BatteryPlugged;
          /** Readings the mean is taken on. */
          samples: number;
      }
    | { kind: "unknown"; reason: ChargeUnknown };

/** A current that counts: measured and not 0. */
function measured(ua: number | null): ua is number {
    return ua !== null && ua !== 0;
}

/**
 * The reading's net current into the battery, in mA: the instant current,
 * else the average one, signed by the charge status; null when neither is
 * measured or the status is neither charging nor discharging.
 */
export function signedMa(s: ChargeSample): number | null {
    if (s.status !== "charging" && s.status !== "discharging") return null;
    const ua = measured(s.currentUa) ? s.currentUa : measured(s.currentAverageUa) ? s.currentAverageUa : null;
    if (ua === null) return null;
    const ma = currentMa(ua);
    return s.status === "charging" ? ma : -ma;
}

/** Whether native read the value signedMa uses as mA; false when signedMa gives none. */
export function sampleScaled(s: ChargeSample): boolean {
    if (signedMa(s) === null) return false;
    return (measured(s.currentUa) ? s.currentScaled : s.currentAverageScaled) ?? false;
}

export function verdictOf(meanMa: number): ChargeVerdict {
    if (meanMa < SLOW_BELOW_MA) return "slow";
    return meanMa < FAST_FROM_MA ? "ok" : "fast";
}

function unknown(reason: ChargeUnknown): ChargeResult {
    return { kind: "unknown", reason };
}

/**
 * The result of a measure: the checks run in this order, the first that
 * holds giving the unknown — start level nearly full, first reading not
 * plugged, a source that changes, a battery full, a charge paused, no
 * current at all, fewer than MIN_SAMPLES currents, a unit native could not
 * tell (scaled and unscaled readings mixed, or only scaled ones on `usb`,
 * where a net input under 10 mA is plausible). Otherwise the verdict on
 * the mean of the signed currents.
 */
export function summarizeCharge(samples: readonly ChargeSample[], startLevelPct: number | null): ChargeResult {
    if (startLevelPct !== null && startLevelPct >= NEARLY_FULL_PCT) return unknown("nearly_full");
    const first = samples[0];
    if (first === undefined) return unknown("no_current");
    if (first.plugged === "none") return unknown("not_plugged");
    if (samples.some((x) => x.plugged !== first.plugged)) return unknown("unplugged");
    if (samples.some((x) => x.status === "full")) return unknown("nearly_full");
    if (samples.some((x) => x.status === "not_charging")) return unknown("charge_paused");
    const usable = samples.filter((x) => signedMa(x) !== null);
    if (usable.length === 0) return unknown("no_current");
    if (usable.length < MIN_SAMPLES) return unknown("too_few");
    const scaled = usable.filter(sampleScaled).length;
    if (scaled > 0 && scaled < usable.length) return unknown("unit_unsure");
    if (scaled === usable.length && first.plugged === "usb") return unknown("unit_unsure");
    const sum = usable.reduce((acc, x) => acc + (signedMa(x) ?? 0), 0);
    const volts = samples.map((x) => x.voltageMv).filter((v): v is number => v !== null);
    const meanMa = Math.round(sum / usable.length);
    return {
        kind: "verdict",
        verdict: verdictOf(meanMa),
        meanMa,
        voltageMv: volts.length ? Math.round(volts.reduce((a, b) => a + b, 0) / volts.length) : null,
        plugged: first.plugged,
        samples: usable.length,
    };
}

/** The advice under a verdict: a slow input on `usb` points at the source first. */
export function adviceKey(r: Extract<ChargeResult, { kind: "verdict" }>): string {
    if (r.verdict === "slow") {
        return r.plugged === "usb" ? "resources.charger.advice.slow_usb" : "resources.charger.advice.slow_other";
    }
    return r.verdict === "ok" ? "resources.charger.advice.ok" : "resources.charger.advice.fast";
}

// ── History ──────────────────────────────────────────────────────────────────

/** A verdict the user named, kept to compare cables and chargers. */
export interface ChargeEntry {
    name: string;
    /** When it was saved, in ms since the epoch; also its key in the list. */
    at: number;
    plugged: BatteryPlugged;
    verdict: ChargeVerdict;
    meanMa: number;
}

const PLUGGED: readonly BatteryPlugged[] = ["none", "ac", "usb", "wireless", "dock", "unknown"];
const VERDICTS: readonly ChargeVerdict[] = ["slow", "ok", "fast"];

/** The stored item as an entry, or null when a field is missing or of the wrong kind. */
function toEntry(raw: unknown): ChargeEntry | null {
    if (typeof raw !== "object" || raw === null) return null;
    const o: Record<string, unknown> = { ...raw };
    const { name, at, plugged, verdict, meanMa } = o;
    if (typeof name !== "string" || name === "") return null;
    if (typeof at !== "number" || !Number.isFinite(at)) return null;
    if (typeof meanMa !== "number" || !Number.isFinite(meanMa)) return null;
    const source = PLUGGED.find((p) => p === plugged);
    const word = VERDICTS.find((v) => v === verdict);
    if (source === undefined || word === undefined) return null;
    return { name, at, plugged: source, verdict: word, meanMa };
}

/** The kept entries, newest first; a damaged entry is skipped and a damaged list reads as empty. */
export function loadChargerHistory(storage: Pick<Storage, "getItem"> = localStorage): ChargeEntry[] {
    let parsed: unknown;
    try {
        parsed = JSON.parse(storage.getItem(HISTORY_KEY) ?? "[]");
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];
    const out: ChargeEntry[] = [];
    for (const item of parsed) {
        const e = toEntry(item);
        if (e) out.push(e);
    }
    return out.slice(0, HISTORY_MAX);
}

function store(list: ChargeEntry[], storage: Pick<Storage, "getItem" | "setItem">): ChargeEntry[] {
    try {
        storage.setItem(HISTORY_KEY, JSON.stringify(list));
        return list;
    } catch (e) {
        console.warn("[resources] charger history not saved:", e);
        return loadChargerHistory(storage);
    }
}

/** Puts the entry first, keeps HISTORY_MAX entries, and returns the list as stored. */
export function saveChargerEntry(
    entry: ChargeEntry,
    storage: Pick<Storage, "getItem" | "setItem"> = localStorage,
): ChargeEntry[] {
    return store([entry, ...loadChargerHistory(storage)].slice(0, HISTORY_MAX), storage);
}

/** Removes the entry saved at `at` and returns the list as stored. */
export function removeChargerEntry(
    at: number,
    storage: Pick<Storage, "getItem" | "setItem"> = localStorage,
): ChargeEntry[] {
    return store(loadChargerHistory(storage).filter((e) => e.at !== at), storage);
}

/** The name as kept: trimmed, inner spaces collapsed, NAME_MAX characters at most; null when empty. */
export function cleanName(raw: string): string | null {
    const name = raw.trim().replace(/\s+/g, " ").slice(0, NAME_MAX).trim();
    return name === "" ? null : name;
}

// ── Measure ──────────────────────────────────────────────────────────────────

/** The pause between two readings; tests replace `sleep`. */
export const chargerClock = {
    sleep(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    },
};

/** True when the reading already decides an unknown, whatever follows. */
function decisive(sample: ChargeSample, first: ChargeSample): boolean {
    return sample.plugged === "none"
        || sample.plugged !== first.plugged
        || sample.status === "full"
        || sample.status === "not_charging";
}

/**
 * Reads up to SAMPLE_COUNT samples, SAMPLE_MS apart, calling `onSample`
 * with the count after each. Returns null when `cancelled()` holds before
 * a read or after a pause, and the samples so far, the deciding one
 * included, at the first that already decides an unknown (see
 * summarizeCharge). A read that rejects rejects the measure.
 */
export async function measureCharge(
    read: () => Promise<ChargeSample>,
    opts: { onSample(done: number): void; cancelled(): boolean },
): Promise<ChargeSample[] | null> {
    const samples: ChargeSample[] = [];
    for (let i = 0; i < SAMPLE_COUNT; i++) {
        if (opts.cancelled()) return null;
        const sample = await read();
        samples.push(sample);
        opts.onSample(samples.length);
        if (decisive(sample, samples[0] ?? sample)) return samples;
        if (i < SAMPLE_COUNT - 1) {
            await chargerClock.sleep(SAMPLE_MS);
            if (opts.cancelled()) return null;
        }
    }
    return samples;
}
