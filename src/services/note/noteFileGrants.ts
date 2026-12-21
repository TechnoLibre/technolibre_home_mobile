import type { Note } from "../../models/note";

/**
 * The persistable read permissions the app holds on linked files, compared
 * with what the notes reference. Android keeps a bounded number of them per
 * app and silently drops the oldest past that bound, so a permission no
 * entry uses any more (a relink, a deleted entry or note) would one day push
 * out one that an entry still needs.
 *
 * URIs compare as stored: getPersistedUriPermissions answers the URI string
 * the picker gave, which is the one the entry keeps, percent-encoding
 * included. NoteFilePlugin is the only taker of persistable permissions
 * (noteFileGrants.test.ts holds that); another taker must add its URIs to
 * referencedUris, or its permissions are released at the next start.
 */

/** params.path and params.originalUri of every entry of notes that are content:// URIs, as stored. */
export function referencedUris(notes: Note[]): Set<string> {
    const uris = new Set<string>();
    for (const note of notes) {
        for (const entry of note.entries ?? []) {
            const params = (entry.params ?? {}) as { path?: unknown; originalUri?: unknown };
            for (const value of [params.path, params.originalUri]) {
                if (typeof value === "string" && value.startsWith("content://")) uris.add(value);
            }
        }
    }
    return uris;
}

/** The URIs of granted that no entry of notes references, in granted's order. */
export function unusedGrants(notes: Note[], granted: string[]): string[] {
    const used = referencedUris(notes);
    return granted.filter((uri) => !used.has(uri));
}

/**
 * Releases every persistable permission no note references; answers the
 * number released. The permissions are read before the notes: a pick taken
 * in between is not in the list read, so its permission stays. Either read
 * rejecting releases nothing and answers 0. A release that rejects is
 * logged and the others go on.
 */
export async function releaseUnusedGrants(io: {
    persisted(): Promise<{ uris: string[] }>;
    notes(): Promise<Note[]>;
    release(o: { uri: string }): Promise<void>;
}): Promise<number> {
    let granted: string[];
    let notes: Note[];
    try {
        granted = (await io.persisted()).uris ?? [];
        notes = await io.notes();
    } catch (e) {
        console.warn("[noteFileGrants] grants or notes unreadable, nothing released:", e);
        return 0;
    }
    let released = 0;
    for (const uri of unusedGrants(notes, granted)) {
        try {
            await io.release({ uri });
            released++;
        } catch (e) {
            console.warn("[noteFileGrants] release failed:", e);
        }
    }
    return released;
}
