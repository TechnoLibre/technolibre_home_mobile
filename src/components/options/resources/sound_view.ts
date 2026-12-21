import type { SoundStream } from "../../../plugins/hardwarePlugin";

/**
 * Pure helpers of the Réglages du son card of Options › Ressources › Son
 * et micros: a stream's slider bounds and its level as text.
 */

/**
 * The slider bounds of a stream: its lowest index (0 when Android does
 * not give it, below Android 9) to its highest; null when the volume or
 * the highest index is unread, or when the bounds cross.
 */
export function volumeRange(s: SoundStream): { min: number; max: number } | null {
    if (s.volume === null || s.max === null) return null;
    const min = s.min ?? 0;
    return min <= s.max ? { min, max: s.max } : null;
}

/** "7 / 15": the level as the slider's output shows it. */
export function fmtVolume(value: number, max: number): string {
    return `${value} / ${max}`;
}
