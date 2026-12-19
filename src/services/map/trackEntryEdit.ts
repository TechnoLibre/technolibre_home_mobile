/**
 * Writes to one track entry of a stored note, and moves one to another
 * note, from a screen that does not hold the note (the Maps list) as well
 * as from the note's own screen.
 */

import { Events } from "../../constants/events";
import type { Note, NoteEntryTrackParams } from "../../models/note";
import { discardTrack } from "./trackReconcile";
import type { DiscardDeps, ReconcileDeps } from "./trackReconcile";

export interface TrackEntryDeps {
    notes: ReconcileDeps["notes"];
    bus: { trigger(name: string, payload?: any): void };
}

/** The note `noteId` and its track entry `entryId`, or null when either is gone. */
async function findTrack(deps: TrackEntryDeps, noteId: string, entryId: string): Promise<Note | null> {
    const note = (await deps.notes.getNotes()).find((n) => n.id === noteId);
    const entry = note?.entries.find((e) => e.id === entryId);
    return note && entry?.type === "track" ? note : null;
}

/**
 * Merges `patch` into the params of the track entry and stores its note;
 * a key whose value is undefined is removed (clearing `odooHold`). The new
 * params then reach an open note screen as SET_TRACK_PARAMS
 * ({ noteId, entryId, params }), so its copy of the note does not write
 * the old params back. Resolves to the new params, or null when the entry
 * is gone or the note's edit is refused: nothing is announced then.
 */
export async function writeTrackParams(
    deps: TrackEntryDeps,
    noteId: string,
    entryId: string,
    patch: Partial<NoteEntryTrackParams>,
): Promise<NoteEntryTrackParams | null> {
    const note = await findTrack(deps, noteId, entryId);
    if (!note) return null;
    let params: NoteEntryTrackParams | null = null;
    const entries = note.entries.map((e) => {
        if (e.id !== entryId) return e;
        const merged: Record<string, unknown> = { ...(e.params as NoteEntryTrackParams), ...patch };
        for (const [k, v] of Object.entries(patch)) if (v === undefined) delete merged[k];
        params = merged as unknown as NoteEntryTrackParams;
        return { ...e, params };
    });
    if (await deps.notes.crud.edit(noteId, { ...note, entries }) === false) return null;
    deps.bus.trigger(Events.SET_TRACK_PARAMS, { noteId, entryId, params });
    return params;
}

/**
 * Removes the track entry from its stored note, then forgets its points
 * (discardTrack: the recorder stopped if busy with it, its journal
 * emptied, its stored points deleted). Resolves to false, with nothing
 * removed, when the entry is gone or the note's edit is refused. The
 * copies in Odoo go at the next flush, which plans their track.delete.
 */
export async function deleteTrackEntry(deps: TrackEntryDeps & DiscardDeps, noteId: string, entryId: string): Promise<boolean> {
    const note = await findTrack(deps, noteId, entryId);
    if (!note) return false;
    const entries = note.entries.filter((e) => e.id !== entryId);
    if (await deps.notes.crud.edit(noteId, { ...note, entries }) === false) return false;
    await discardTrack(entryId, deps);
    return true;
}

/** A note moveTrackEntry creates to receive the entry. */
export interface NewTrackNote {
    id: string;
    title: string;
    /** Note.date, ISO 8601. */
    date: string;
}

export interface TrackMoveDeps {
    notes: {
        getNotes(): Promise<Note[]>;
        crud: {
            edit(noteId: string, note: Note): Promise<unknown>;
            add(note: Note): Promise<unknown>;
            delete(noteId: string): Promise<unknown>;
        };
    };
    bus: { trigger(name: string, payload?: any): void };
    tracks: { releaseQueuedUploads(entryId: string): Promise<number> };
}

export type TrackMoveOutcome = "moved" | "gone" | "same_note" | "recording" | "refused";

/**
 * Moves the finished track entry `entryId` from note `fromNoteId` to `to`:
 * an existing note's id, or a NewTrackNote, first stored empty. The entry
 * keeps its id and params, so its Odoo copy keeps its identity
 * (client_uuid): at the next push of each note, linkTracks detaches it
 * from the records of the old note (command 3) and ties it to those of the
 * new one (command 4). The target gains the entry at its end, then the
 * source loses it; each write reads the note fresh and goes through
 * crud.edit, which marks the note pending on its live links. A refused
 * write undoes the first (undoTarget): a target read back holding the
 * entry gets its previous entries back, and a note made here is deleted
 * only once read back without it. A refused source write is undone only
 * when the source, read back, still holds the entry (or is unreadable);
 * one read back without it, or gone, counts as moved. A before-delete hook (forgetNoteTracks,
 * discardNoteTracks) would forget the track and erase its points while the
 * source still holds it, so a note made here that cannot be emptied stays,
 * holding the track. Once both are written, it announces
 * TRACK_ENTRY_MOVED (an open screen of the source drops its copy of the
 * entry) and RELOAD_NOTES, then releases the entry's never-tried uploads
 * (releaseQueuedUploads), which plan() queues again for the servers of the
 * new note. Resolves to "gone" (no such note or track entry), "same_note",
 * "recording" (not finished: its recorder writes to it) or "refused"
 * (nothing changed, except a new note that could not be emptied, kept
 * holding the track), else "moved".
 */
export async function moveTrackEntry(
    deps: TrackMoveDeps, fromNoteId: string, to: string | NewTrackNote, entryId: string,
): Promise<TrackMoveOutcome> {
    const notes = await deps.notes.getNotes();
    const from = notes.find((n) => n.id === fromNoteId);
    const entry = from?.entries.find((e) => e.id === entryId && e.type === "track");
    if (!from || !entry) return "gone";
    const toId = typeof to === "string" ? to : to.id;
    if (toId === fromNoteId) return "same_note";
    if ((entry.params as NoteEntryTrackParams).state !== "done") return "recording";
    const edit = async (noteId: string, note: Note): Promise<boolean> => {
        try {
            return (await deps.notes.crud.edit(noteId, note)) !== false;
        } catch {
            return false;
        }
    };
    let before: Note;
    if (typeof to === "string") {
        const target = notes.find((n) => n.id === to);
        if (!target) return "gone";
        before = target;
    } else {
        before = { id: to.id, title: to.title, date: to.date, done: false, archived: false, pinned: false, tags: [], entries: [] };
        if ((await deps.notes.crud.add(before)) === false) return "refused";
    }
    // A refused edit may still have stored the note (crud.edit wrote it,
    // then its follow-up threw): the target is read back, never assumed.
    const targetHolds = async (): Promise<boolean> =>
        (await deps.notes.getNotes()).find((n) => n.id === toId)?.entries.some((e) => e.id === entryId) ?? false;
    const undoTarget = async (): Promise<void> => {
        try {
            if (await targetHolds()) await edit(toId, before);
            if (typeof to !== "string" && !(await targetHolds())) await deps.notes.crud.delete(toId);
        } catch {
            // Unreadable or undeletable: the note stays as it is.
        }
    };
    if (!(await edit(toId, { ...before, entries: [...before.entries, entry] }))) {
        await undoTarget();
        return "refused";
    }
    const source = (await deps.notes.getNotes()).find((n) => n.id === fromNoteId) ?? from;
    // The source is read back too: once stored without the entry, undoing
    // the target would leave the track in no note, and plan() deletes the
    // Odoo copies of an entry no note holds. Unreadable counts as holding.
    const sourceHolds = async (): Promise<boolean> => {
        try {
            return (await deps.notes.getNotes()).find((n) => n.id === fromNoteId)?.entries.some((e) => e.id === entryId) ?? false;
        } catch {
            return true;
        }
    };
    if (!(await edit(fromNoteId, { ...source, entries: source.entries.filter((e) => e.id !== entryId) })) && (await sourceHolds())) {
        await undoTarget();
        return "refused";
    }
    deps.bus.trigger(Events.TRACK_ENTRY_MOVED, { fromNoteId, toNoteId: toId, entryId });
    deps.bus.trigger(Events.RELOAD_NOTES);
    await deps.tracks.releaseQueuedUploads(entryId);
    return "moved";
}
