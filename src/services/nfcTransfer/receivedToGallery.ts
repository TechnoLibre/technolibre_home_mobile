/**
 * « Ajouter à la galerie ERPLibre » of a picture received by NFC. The
 * app's gallery (Applications › Galerie) lists the photos of the notes, so
 * the picture becomes a new note « Reçu par NFC — <nom> » holding one photo
 * entry of source "gallery", stored as a picked picture without a lasting
 * permission is: copied by NoteFile.copyIn into the notes' folder
 * (notes/<noteId>/<entryId>-<name> under the external files folder), the
 * entry pointed at the copy (linked false, copiedAt, originalUri the
 * MediaStore URI). The picture saved in Pictures › ERPLibre › Reçus stays
 * where it is. The history row then names the note.
 */

import type { Note, NoteEntry, NoteEntryPhotoParams } from "../../models/note";
import { copyPickedIntoApp } from "../note/noteFileCopy";
import type { TransferHistoryEntry, TransferHistoryStore } from "./transferHistory";

/** What addReceivedToGallery uses of the notes, the device and the app. */
export interface GalleryDeps {
    /** A new note of id (NoteService.getNewNote). */
    newNote(id: string): Note;
    newId(): string;
    /** A new photo entry of source "gallery", path empty. */
    newPhotoEntry(): NoteEntry;
    /** NoteFile.copyIn. */
    copyIn(o: { id: string; path: string; to: string }): Promise<{ uri: string; bytes: number }>;
    /** Stores the new note (DatabaseService.addNote). */
    addNote(note: Note): Promise<void>;
    /** Tells the note list to read the notes again. */
    reloaded(): void;
    /** The note's title for the file name (« Reçu par NFC — <nom> »). */
    title(name: string): string;
    history: Pick<TransferHistoryStore, "setGalleryNote">;
    now?: () => Date;
}

/**
 * Creates the note of row's picture as the module comment says and
 * returns its id. Rejects, with no note stored and the row unchanged, for
 * a row that is no received picture saved with its URI, or when the copy
 * fails (the file deleted, no space).
 */
export async function addReceivedToGallery(row: TransferHistoryEntry, deps: GalleryDeps): Promise<string> {
    if (row.direction !== "received" || row.outcome !== "done" || !row.uri || !row.mime.startsWith("image/")) {
        throw new Error("not a received picture");
    }
    const now = deps.now?.() ?? new Date();
    const note = deps.newNote(deps.newId());
    note.title = deps.title(row.name);
    note.date = now.toISOString();
    const entry = deps.newPhotoEntry();
    const picked: NoteEntryPhotoParams = {
        path: row.uri,
        linked: true,
        name: row.name,
        mimeType: row.mime,
        size: row.size,
        addedAt: now.toISOString(),
        source: "gallery",
    };
    entry.params = picked;
    entry.params = await copyPickedIntoApp(deps.copyIn, note.id, entry, `nfc-gallery-${row.id}`, now);
    note.entries.push(entry);
    await deps.addNote(note);
    await deps.history.setGalleryNote(row.id, note.id);
    deps.reloaded();
    return note.id;
}
