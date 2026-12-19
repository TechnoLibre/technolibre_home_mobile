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

/**
 * Why a track is held back from Odoo: "keep" leaves the copy Odoo holds as
 * it is, tied and never updated; "remove" deletes that copy.
 */
export type TrackHold = "keep" | "remove";

/**
 * The hold of a track entry, its own `odooHold` and its note's stop
 * (`noteStop`) taken together: "remove" when either is "remove", else
 * "keep" when either is set, else null (the track is sent as usual).
 */
export function trackHold(p: NoteEntryTrackParams, noteStop: TrackHold | null = null): TrackHold | null {
    const own = p.odooHold ?? null;
    if (own === "remove" || noteStop === "remove") return "remove";
    return own ?? noteStop;
}

/**
 * Entry id to hold, for the held track entries of `notes` only; `stops`
 * gives the stop of a note by its id.
 */
export function trackHolds(notes: Note[], stops: Map<string, TrackHold>): Map<string, TrackHold> {
    const holds = new Map<string, TrackHold>();
    for (const note of notes) {
        const noteStop = stops.get(note.id) ?? null;
        for (const e of note.entries) {
            if (e.type !== "track") continue;
            const hold = trackHold(e.params as NoteEntryTrackParams, noteStop);
            if (hold) holds.set(e.id, hold);
        }
    }
    return holds;
}

/**
 * Track entries of `note` that are done, hold at least two points and are
 * not held back (trackHold with the note's stop `noteStop`), in note order.
 */
export function sendableTracks(note: Note, noteStop: TrackHold | null = null): NoteEntry[] {
    return note.entries.filter((e) => {
        if (e.type !== "track") return false;
        const p = e.params as NoteEntryTrackParams;
        return p.state === "done" && p.pointCount >= 2 && trackHold(p, noteStop) === null;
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
 * in their order and without repeat, then `allNotesTo` (the server of
 * « Synchroniser toutes les notes », syncAllTarget; null when the setting
 * does not apply to the note) when it is live and not among them. A note
 * linked to no server, the setting off, sends its tracks nowhere: no
 * server is ever picked for it.
 */
export function trackTargets(linkConfigIds: string[], liveConfigIds: string[], allNotesTo: string | null): string[] {
    const live = new Set(liveConfigIds);
    const targets = [...new Set(linkConfigIds.filter((id) => live.has(id)))];
    if (allNotesTo !== null && live.has(allNotesTo) && !targets.includes(allNotesTo)) targets.push(allNotesTo);
    return targets;
}
