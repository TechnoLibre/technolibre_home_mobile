import type { AudioDevice, CameraInfo } from "../../../plugins/hardwarePlugin";

/**
 * Pure helpers of the HardwarePlugin cards of Options › Ressources: their
 * parts, the formatting of the camera and audio measures, the route of the
 * torch page and the modes of the vibrator test. A list or a measure the
 * phone does not report formats to null, which the card shows as « Non
 * disponible ».
 */

/**
 * The HardwarePlugin cards, by the section that holds them: chip (Puce,
 * Mémoire vive), battery (Batterie), display (Caractéristiques), audio
 * (Audio), buttons (Vibreur), cameras (Lampe, Caméras) and others
 * (Présences matérielles, Autres capteurs du fabricant). Each is a
 * SectionId of the page.
 */
export const HARDWARE_PARTS = ["chip", "battery", "display", "audio", "buttons", "cameras", "others"] as const;
export type HardwarePart = (typeof HARDWARE_PARTS)[number];

/** `id` as a HardwarePart when its section holds HardwarePlugin cards, else null. */
export function hardwarePart(id: string): HardwarePart | null {
    return (HARDWARE_PARTS as readonly string[]).includes(id) ? (id as HardwarePart) : null;
}

/** Options › Lampe, opened from the Lampe card. */
export const TORCH_ROUTE = "/options/torch";

/**
 * What the vibrator's Tester button does, in the select's order: hold
 * vibrates while the button stays pressed, pulse once per tap, pattern
 * three short pulses per tap. The first is the default of each visit.
 */
export const VIBRATE_MODES = ["hold", "pulse", "pattern"] as const;
export type VibrateMode = (typeof VIBRATE_MODES)[number];

/** `raw` when it names a mode, else the default (the first) one. */
export function vibrateMode(raw: string): VibrateMode {
    return (VIBRATE_MODES as readonly string[]).includes(raw) ? (raw as VibrateMode) : VIBRATE_MODES[0];
}

/** True for the keys that press a focused button: Space and Enter. */
export function isPressKey(key: string): boolean {
    return key === " " || key === "Enter";
}

const SEP = " · ";

/** `n` with at most `digits` decimals, trailing zeros dropped: 6 → "6", 4.459 → "4.46". */
function trimmed(n: number, digits: number): string {
    return String(Number(n.toFixed(digits)));
}

/** "12.2 MP". */
export function fmtMegapixels(mp: number | null): string | null {
    return mp === null ? null : `${trimmed(mp, 1)} MP`;
}

/** "4.38 mm · 6 mm". */
export function fmtFocals(mm: number[]): string | null {
    return mm.length === 0 ? null : mm.map((v) => `${trimmed(v, 2)} mm`).join(SEP);
}

/** "f/1.8 · f/2.4". */
export function fmtApertures(f: number[]): string | null {
    return f.length === 0 ? null : f.map((v) => `f/${trimmed(v, 2)}`).join(SEP);
}

/** Horizontal field of view rounded to the degree: "65°". */
export function fmtFov(deg: number | null): string | null {
    return deg === null ? null : `${Math.round(deg)}°`;
}

/**
 * True when a camera exposes depth output (DEPTH_OUTPUT), the only way a
 * ToF or lidar sensor is open to apps; no capability means no such sensor
 * an app can read.
 */
export function hasDepthSensor(cams: CameraInfo[]): boolean {
    return cams.some((c) => c.capabilities.includes("depth"));
}

/** Whether the device records, plays or both. */
export function audioDirection(d: AudioDevice): "in" | "out" | "both" {
    if (d.input && d.output) return "both";
    return d.input ? "in" : "out";
}

/**
 * The sample rates in kHz, ascending and once each: "44.1 · 48 kHz".
 * Android reports none for a device that takes any rate: null then.
 */
export function fmtSampleRates(hz: number[]): string | null {
    if (hz.length === 0) return null;
    const rates = [...new Set(hz)].sort((a, b) => a - b);
    return `${rates.map((r) => trimmed(r / 1_000, 2)).join(SEP)} kHz`;
}
