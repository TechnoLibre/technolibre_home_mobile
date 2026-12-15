/**
 * Writes to one track entry of a stored note, from a screen that does not
 * hold the note (the Maps list) as well as from the note's own screen.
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
