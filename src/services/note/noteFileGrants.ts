import type { Note } from "../../models/note";

/**
 * The persistable permissions the app holds, compared with what the notes
 * reference and what the media library keeps. Android keeps a bounded
 * number of them per app and silently drops the oldest past that bound, so
 * a permission nothing uses any more (a relink, a deleted entry or note)
 * would one day push out one that is still needed.
 *
 * URIs compare as stored: getPersistedUriPermissions answers the URI string
 * the picker gave, which is the one the entry or the library root keeps,
 * percent-encoding included. Two plugins take persistable permissions
 * (noteFileGrants.test.ts holds that): NoteFilePlugin for the files of
 * note entries, MediaLibraryPlugin for the library's folder trees, whose
 * URIs come through kept. Another taker must hand its URIs to kept, or its
 * permissions are released at the next start. Any input that cannot be
 * read releases nothing.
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

/** The URIs of granted that no entry of notes references and kept does not list, in granted's order. */
export function unusedGrants(notes: Note[], granted: string[], kept: Iterable<string> = []): string[] {
    const used = referencedUris(notes);
    for (const uri of kept) used.add(uri);
    return granted.filter((uri) => !used.has(uri));
}

/**
 * Releases every persistable permission no note references and kept does
 * not list; answers the number released. The permissions are read first,
 * then the notes, then kept: a pick taken in between is not in the list
 * read, so its permission stays. Any of the three reads rejecting releases
 * nothing and answers 0. A release that rejects is logged and the others
 * go on.
 */
export async function releaseUnusedGrants(io: {
    persisted(): Promise<{ uris: string[] }>;
    notes(): Promise<Note[]>;
    kept(): Promise<string[]>;
    release(o: { uri: string }): Promise<void>;
}): Promise<number> {
    let granted: string[];
    let notes: Note[];
    let kept: string[];
    try {
        granted = (await io.persisted()).uris ?? [];
        notes = await io.notes();
        kept = await io.kept();
    } catch (e) {
        console.warn("[noteFileGrants] grants, notes or kept URIs unreadable, nothing released:", e);
        return 0;
    }
    let released = 0;
    for (const uri of unusedGrants(notes, granted, kept)) {
        try {
            await io.release({ uri });
            released++;
        } catch (e) {
            console.warn("[noteFileGrants] release failed:", e);
        }
    }
    return released;
}
