import type { NoteEntryTrackParams } from "../../models/note";

/** Whole seconds as h:mm:ss, hours unpadded; a negative time reads 0:00:00. */
export function formatDuration(totalS: number): string {
    const s = Math.max(0, Math.round(totalS));
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** Metres as kilometres with two decimals, without the unit. */
export function formatKm(metres: number): string {
    return (metres / 1000).toFixed(2);
}

/**
 * The one-line summary of a track, unescaped and without icon or label:
 * « name — 12.35 km — 1:02:05 », the time being the elapsed time. A blank
 * name is left out. Odoo's description, the share sheet, the shared text
 * and the print all write a track with it.
 */
export function trackSummary(p: NoteEntryTrackParams): string {
    const parts = [`${formatKm(p.distanceM)} km`, formatDuration(p.elapsedS)];
    if (p.name.trim() !== "") parts.unshift(p.name);
    return parts.join(" — ");
}
