import type { Note, NoteEntry, NoteFileRef } from "../../models/note";
import type { NoteLink } from "../databaseService";
import { segment } from "../share/noteShareFiles";

/**
 * Copy of a linked file into the app's own folder. The copy is written by
 * NoteFile.copyIn under Directory.External at notes/<noteId>/<entryId>-<name>;
 * the entry then points at it (linked false, copiedAt, originalUri), the
 * Odoo links that sent the original are pointed at the copy, and the
 * original's permission is given back once nothing else uses it.
 */

/** Space left free on the device after any copy. */
export const COPY_MARGIN_BYTES = 200 * 1024 * 1024;

/**
 * Whether a copy of size bytes fits in free bytes with COPY_MARGIN_BYTES
 * left over; after is the free space once copied. An unknown size (null)
 * is allowed while the margin alone is free, after then null.
 */
export function copyVerdict(size: number | null, free: number): { ok: boolean; after: number | null } {
    if (size === null) return { ok: COPY_MARGIN_BYTES <= free, after: null };
    return { ok: size + COPY_MARGIN_BYTES <= free, after: free - size };
}

/**
 * The copy's path relative to Directory.External. The name goes through
 * segment(): separators become « _ », control characters go, an empty or
 * dots-only name becomes « file »; the path never leaves notes/<noteId>/.
 */
export function copyTargetPath(noteId: string, entryId: string, name: string): string {
    return `notes/${noteId}/${entryId}-${segment(name)}`;
}

/**
 * A copy of params pointed at the app copy uri: linked false, copiedAt now,
 * originalUri the path it had. params itself is left untouched.
 */
export function applyCopied<T extends NoteFileRef>(params: T, uri: string, now: Date): T {
    return { ...params, path: uri, linked: false, copiedAt: now.toISOString(), originalUri: params.path };
}

/**
 * A link's params with the attachment sent for entryId, and its in-flight
 * mark, moved from the path from to the path to: the sync compares those
 * paths with the entry's to decide whether the file was sent. null when
 * neither names from for entryId, the link then left as it is.
 */
export function retargetAttachments(
    params: Record<string, any>,
    entryId: string,
    from: string,
    to: string,
): Record<string, any> | null {
    let changed = false;
    const next: Record<string, any> = { ...params };
    const sent = params.attachments?.[entryId];
    if (sent && sent.path === from) {
        next.attachments = { ...params.attachments, [entryId]: { ...sent, path: to } };
        changed = true;
    }
    if (params.attachmentsInFlight?.[entryId] === from) {
        next.attachmentsInFlight = { ...params.attachmentsInFlight, [entryId]: to };
        changed = true;
    }
    return changed ? next : null;
}

/**
 * notes with note in place of the stored note of the same id, or appended
 * when none: the open note's entries, saved or not, are the ones compared.
 */
export function withNote(notes: Note[], note: Note): Note[] {
    let found = false;
    const out = notes.map((n) => {
        if (n.id !== note.id) return n;
        found = true;
        return note;
    });
    if (!found) out.push(note);
    return out;
}

/**
 * Whether an entry of notes has path as its params.path, the entry except
 * (by note id AND entry id) left out: an entry of another note with the
 * same entry id still counts.
 */
export function pathInUse(notes: Note[], path: string, except?: { noteId: string; entryId: string }): boolean {
    for (const note of notes) {
        for (const entry of note.entries ?? []) {
            if (except && note.id === except.noteId && entry.id === except.entryId) continue;
            if ((entry.params as Partial<NoteFileRef> | undefined)?.path === path) return true;
        }
    }
    return false;
}

/** What copyEntryIntoApp needs of the device, the open note and the database. */
export interface CopyIO {
    /** NoteFile.copyIn: rejects with code NOTE_FILE_CANCELLED once cancelled. */
    copyIn(o: { id: string; path: string; to: string }): Promise<{ uri: string; bytes: number }>;
    /** Writes params on the entry entryId of the open note and stores the note. */
    saveEntry(entryId: string, params: NoteFileRef): Promise<void>;
    /** NoteFile.release of a content:// URI. */
    release(uri: string): Promise<void>;
    /** Every stored note. */
    allNotes(): Promise<Note[]>;
    noteLinks(noteId: string): Promise<NoteLink[]>;
    setNoteLinkParams(linkId: string, params: Record<string, any>): Promise<void>;
}

/** The file name the copy keeps: the entry's name, else the path's last segment. */
function copyName(params: NoteFileRef): string {
    return params.name || params.path.split("/").pop() || "";
}

/**
 * Copies entry's file into the app, then, in this order: saves the entry
 * pointed at the copy, points at the copy every link of note that sent the
 * original for this entry, and releases the original's permission when the
 * entry was linked and no other entry (the open note's in-memory state
 * included) has it as path. Releasing last leaves, when the app stops
 * midway, an entry that still reads its file. A cancelled or failed copy
 * rejects before anything is changed. Returns the params saved.
 */
export async function copyEntryIntoApp(
    io: CopyIO,
    note: Note,
    entry: NoteEntry,
    copyId: string,
    now: Date = new Date(),
): Promise<NoteFileRef> {
    const before = entry.params as NoteFileRef;
    const old = before.path;
    const { uri } = await io.copyIn({ id: copyId, path: old, to: copyTargetPath(note.id, entry.id, copyName(before)) });
    const params = applyCopied(before, uri, now);
    await io.saveEntry(entry.id, params);
    for (const link of await io.noteLinks(note.id)) {
        const next = retargetAttachments(link.params ?? {}, entry.id, old, uri);
        if (next) await io.setNoteLinkParams(link.id, next);
    }
    if (before.linked && !pathInUse(withNote(await io.allNotes(), note), old, { noteId: note.id, entryId: entry.id })) {
        await io.release(old);
    }
    return params;
}

/**
 * Copies the file of an entry not yet in the note into the app and returns
 * its params pointed at the copy: such an entry has no link to retarget
 * and no permission to release. A cancelled or failed copy rejects.
 */
export async function copyPickedIntoApp(
    copyIn: CopyIO["copyIn"],
    noteId: string,
    entry: NoteEntry,
    copyId: string,
    now: Date = new Date(),
): Promise<NoteFileRef> {
    const before = entry.params as NoteFileRef;
    const { uri } = await copyIn({ id: copyId, path: before.path, to: copyTargetPath(noteId, entry.id, copyName(before)) });
    return applyCopied(before, uri, now);
}
