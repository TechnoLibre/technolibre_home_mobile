/**
 * Pure rules that turn a finished track entry of a note into the values of
 * an Odoo `geo.track` record, and pick the servers it goes to.
 */

import { t } from "../../i18n";
import { Note, NoteEntry, NoteEntryTrackParams } from "../../models/note";
import { trackGeoJson } from "./trackSimplify";

export const GEO_TRACK_MODEL = "geo.track";
/** Many2many of project.task and crm.lead towards geo.track. */
export const TRACK_LINK_FIELD = "geo_track_ids";

/** Track entries of `note` that are done and hold at least two points, in note order. */
export function sendableTracks(note: Note): NoteEntry[] {
    return note.entries.filter((e) => {
        if (e.type !== "track") return false;
        const p = e.params as NoteEntryTrackParams;
        return p.state === "done" && p.pointCount >= 2;
    });
}

/**
 * What the Odoo copy depends on: name, point count, end and distance. The
 * bounding box and the simplification tolerance are left out, so changing
 * the tolerance does not resend the tracks already sent.
 */
export function trackSignature(p: NoteEntryTrackParams): string {
    return JSON.stringify([p.name, p.pointCount, p.endedAt, p.distanceM]);
}

/** Epoch milliseconds as an Odoo datetime, "YYYY-MM-DD HH:MM:SS" in UTC. */
export function odooDatetime(ms: number): string {
    return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

/**
 * The ten fields written to a geo.track. `client_uuid` is the entry id,
 * which lets a later upload find the record again. A blank name is
 * replaced by the default track title dated with the start; an unfinished
 * end is sent as `false`, Odoo's empty value.
 */
export function geoTrackValues(
    entryId: string,
    p: NoteEntryTrackParams,
    geometry: ReturnType<typeof trackGeoJson>,
    toleranceM: number,
): Record<string, unknown> {
    const name = p.name.trim()
        ? p.name
        : t("track.default_title", { date: odooDatetime(p.startedAt) });
    return {
        name,
        client_uuid: entryId,
        geometry_lonlat: JSON.stringify(geometry),
        distance_m: p.distanceM,
        elapsed_s: p.elapsedS,
        moving_s: p.movingS,
        started_at: odooDatetime(p.startedAt),
        ended_at: p.endedAt === null ? false : odooDatetime(p.endedAt),
        point_count: p.pointCount,
        simplify_m: toleranceM,
    };
}

/**
 * Servers a track goes to: the note's linked servers that are still live,
 * in their order and without repeat; with none, the first live server;
 * with no live server, none.
 */
export function trackTargets(linkConfigIds: string[], liveConfigIds: string[]): string[] {
    const live = new Set(liveConfigIds);
    const linked = [...new Set(linkConfigIds.filter((id) => live.has(id)))];
    if (linked.length > 0) return linked;
    return liveConfigIds.length > 0 ? [liveConfigIds[0]] : [];
}
