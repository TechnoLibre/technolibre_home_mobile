/**
 * The rules of « Déplacer vers une autre note… », pure: which notes a track
 * may move to, in which order, and what the move will change in Odoo,
 * read from the local snapshot (DataMapInput) only.
 */
import { t } from "../../i18n";
import type { Note, NoteEntryTrackParams } from "../../models/note";
import { TRACK_HOLDERS } from "../../services/dataMap";
import type { DataMapInput } from "../../services/dataMap";
import type { NoteLink } from "../../services/databaseService";
import { trackHold, trackTargets } from "../../services/map/trackOdoo";
import { serverLabel } from "../../services/noteRemoteDelete";
import { recordName } from "../../utils/syncLabels";

/** The most notes the picker lists; the search reaches the others. */
export const MAX_CANDIDATES = 50;

/** Lower case without diacritics, so « Été » matches « ete ». */
const fold = (text: string): string => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Epoch ms: the latest of the note's date and its track entries' endedAt ?? startedAt; 0 for none. */
export function noteRecency(note: Note): number {
    let latest = note.date ? Date.parse(note.date) || 0 : 0;
    for (const e of note.entries) {
        if (e.type !== "track") continue;
        const p = e.params as NoteEntryTrackParams;
        const at = p.endedAt ?? p.startedAt;
        if (typeof at === "number" && at > latest) latest = at;
    }
    return latest;
}

/**
 * Notes a track of fromNoteId may move to: not archived, not fromNoteId,
 * title holding the query (case and accents ignored); most recent first
 * (noteRecency), a tie by the later stored position first; at most `max`.
 */
export function moveCandidates(notes: Note[], fromNoteId: string, query: string, max = MAX_CANDIDATES): Note[] {
    const q = fold(query.trim());
    return notes
        .map((note, at) => ({ note, at, recency: noteRecency(note) }))
        .filter(({ note }) => !note.archived && note.id !== fromNoteId && fold(note.title ?? "").includes(q))
        .sort((a, b) => b.recency - a.recency || b.at - a.at)
        .slice(0, max)
        .map(({ note }) => note);
}

/**
 * What the move of track `entryId` to `to` (an existing note, or a new
 * note when `noteId` is null) changes, one sentence each, in this order:
 * - the move itself; with no live server, that line alone;
 * - each task or opportunity of the old note the track is tied to
 *   (trackLinks): detached at its next push, or still tied when the old
 *   note's sync is stopped, since a stopped note pushes nothing;
 * - the new note: its sync stopped, or the track held back (trackHold
 *   with the new note's stop: sendableTracks leaves it out, so linkTracks
 *   never ties it), or no task nor opportunity, or each one it will be
 *   tied to;
 * - each copy already on a server: removed when the hold is « remove »
 *   (plan() deletes it on every live server), else kept and detached on
 *   a server the track no longer goes to — none under a « keep » hold,
 *   else trackTargets of the new note's links and of the server of
 *   « Synchroniser toutes les notes » (unless the note is archived) with
 *   the upload switch on, its holders' servers with it off;
 * - when Odoo sees it, and how to undo it.
 */
export function moveConfirmLines(input: DataMapInput, entryId: string, to: { noteId: string | null; title: string }): string[] {
    const source = input.notes.find((n) => n.entries.some((e) => e.id === entryId));
    const from = source?.title.trim() || t("label.untitled");
    const lines = [t("track.move.confirm_moves", { from, to: to.title })];
    if (input.liveConfigIds.length === 0) return lines;

    const live = new Set(input.liveConfigIds);
    const okLinks = (noteId: string | null): NoteLink[] => (noteId === null
        ? []
        : input.links.filter((l) => l.noteId === noteId && l.remoteState === "ok"));
    const holders = (noteId: string | null): NoteLink[] => okLinks(noteId)
        .filter((l) => l.kind === "create" && TRACK_HOLDERS.includes(l.model) && live.has(l.configId));
    const record = (l: NoteLink): { server: string; record: string } =>
        ({ server: serverLabel(l.configId), record: recordName(t, l.model, l.resId) });

    if (source) {
        const sourceStopped = input.syncStopped.has(source.id);
        for (const l of holders(source.id)) {
            if (l.params?.trackLinks?.[entryId] === undefined) continue;
            lines.push(sourceStopped
                ? t("track.move.confirm_stays_tied", { ...record(l), from })
                : t("track.move.confirm_detach", record(l)));
        }
    }

    const entry = source?.entries.find((e) => e.id === entryId);
    const targetStop = to.noteId === null ? null : input.syncStopped.get(to.noteId) ?? null;
    const hold = entry ? trackHold(entry.params as NoteEntryTrackParams, targetStop) : targetStop;
    const targetHolders = holders(to.noteId);
    if (targetStop !== null) lines.push(t("track.move.confirm_target_stopped", { to: to.title }));
    else if (hold !== null) lines.push(t("track.move.confirm_held", { to: to.title }));
    else if (targetHolders.length === 0) lines.push(t("track.move.confirm_no_record", { to: to.title }));
    else for (const l of targetHolders) lines.push(t("track.move.confirm_tie", record(l)));

    const copies = input.uploads.filter((u) => u.entryId === entryId && u.remoteId !== null && live.has(u.configId));
    if (hold === "remove") {
        for (const u of copies) lines.push(t("track.move.confirm_copy_removed", { server: serverLabel(u.configId) }));
    } else {
        const targets = hold === "keep"
            ? []
            : input.trackUploadEnabled
            ? trackTargets(okLinks(to.noteId).map((l) => l.configId), input.liveConfigIds,
                to.noteId !== null && input.notes.find((n) => n.id === to.noteId)?.archived
                    ? null : input.syncAllTarget ?? null)
            : targetHolders.map((l) => l.configId);
        for (const u of copies) {
            if (!targets.includes(u.configId)) lines.push(t("track.move.confirm_copy_stays", { server: serverLabel(u.configId) }));
        }
    }

    lines.push(t("track.move.confirm_when"));
    return lines;
}
