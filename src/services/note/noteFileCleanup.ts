import { Directory, Filesystem } from "@capacitor/filesystem";

import { getCurrentLocale, t } from "../../i18n";
import type { Note, NoteEntry, NoteEntryVideoParams, NoteFileRef } from "../../models/note";
import { NoteFile, noteFileAvailable } from "../../plugins/noteFilePlugin";
import { formatBytes } from "../../utils/formatBytes";
import { deviceAttachmentIO } from "../attachmentService";

/**
 * What removing entries (an entry deleted or relinked, a note deleted)
 * frees on the device: the persistable permissions of linked files, the
 * copies the app made under notes/, a video's own thumbnail, a deleted
 * note's notes/<noteId>/ folder. A linked original is never deleted, only
 * its permission given back; nothing another entry still points to is
 * touched. remaining is the stored notes with the open note's in-memory
 * state in place of its stored one (withNote), so an entry removed but not
 * saved yet, and a second entry of the same note, are both seen.
 */

export interface CleanupPlan {
    /** content:// URIs whose permission is given back. */
    release: string[];
    /** App copies deleted. */
    deleteCopies: string[];
    /** Other app files deleted: a removed video's thumb_<entryId>.jpg. */
    deleteFiles: string[];
    /** Folders of removed notes, deleted with what they hold. */
    deleteDirs: string[];
}

/**
 * Whether params point at a copy the app made: copiedAt set, not linked,
 * the path under appRoot + "notes/" with no « .. » segment. appRoot is the
 * file URI of Directory.External with a trailing « / », for example
 * "file:///storage/x/files/"; an empty appRoot answers false.
 */
export function isAppCopy(params: Partial<NoteFileRef>, appRoot: string): boolean {
    const path = params.path;
    if (!appRoot || !params.copiedAt || params.linked || typeof path !== "string") return false;
    if (!path.startsWith(appRoot + "notes/")) return false;
    return !path.slice(appRoot.length).split("/").includes("..");
}

/** Every params.path and video thumbnailPath of remaining. */
function usedPaths(remaining: Note[]): { paths: Set<string>; thumbs: Set<string> } {
    const paths = new Set<string>();
    const thumbs = new Set<string>();
    for (const note of remaining) {
        for (const entry of note.entries ?? []) {
            const params = (entry.params ?? {}) as Partial<NoteEntryVideoParams>;
            if (typeof params.path === "string") paths.add(params.path);
            if (typeof params.thumbnailPath === "string") thumbs.add(params.thumbnailPath);
        }
    }
    return { paths, thumbs };
}

/**
 * What removing removed frees, compared with remaining:
 * - release: a removed linked path no remaining entry has as path;
 * - deleteCopies: a removed app copy (isAppCopy) no remaining entry has as
 *   path: never a content:// URI, never outside notes/;
 * - deleteFiles: a removed video's thumbnailPath when it is the app's
 *   appRoot + "thumb_" + entryId + ".jpg" and no remaining entry has it;
 * - deleteDirs: appRoot + "notes/" + noteId + "/" for each removedNoteIds,
 *   unless a remaining path lies under it.
 * Each list holds a path once. Without appRoot, only release is filled.
 */
export function cleanupPlan(removed: NoteEntry[], remaining: Note[], appRoot: string, removedNoteIds: string[] = []): CleanupPlan {
    const { paths, thumbs } = usedPaths(remaining);
    const release = new Set<string>();
    const deleteCopies = new Set<string>();
    const deleteFiles = new Set<string>();
    for (const entry of removed) {
        const params = (entry.params ?? {}) as Partial<NoteEntryVideoParams>;
        const path = params.path;
        if (typeof path === "string" && !paths.has(path)) {
            if (params.linked) release.add(path);
            else if (isAppCopy(params, appRoot)) deleteCopies.add(path);
        }
        const thumb = params.thumbnailPath;
        if (appRoot && entry.type === "video" && thumb === appRoot + "thumb_" + entry.id + ".jpg" && !thumbs.has(thumb)) {
            deleteFiles.add(thumb);
        }
    }
    const deleteDirs: string[] = [];
    if (appRoot) {
        for (const noteId of new Set(removedNoteIds)) {
            const dir = appRoot + "notes/" + noteId + "/";
            if (![...paths].some((p) => p.startsWith(dir))) deleteDirs.push(dir);
        }
    }
    return { release: [...release], deleteCopies: [...deleteCopies], deleteFiles: [...deleteFiles], deleteDirs };
}

/** What the cleanup needs of the device. */
export interface CleanupIO {
    /** The file URI of Directory.External with a trailing « / »; "" where the app makes no copy. */
    appRoot(): Promise<string>;
    release(uri: string): Promise<void>;
    deleteFile(path: string): Promise<void>;
    /** Deletes a folder and what it holds. */
    rmdir(path: string): Promise<void>;
    /** A file's size in bytes, null when unknown. */
    size(path: string): Promise<number | null>;
}

/** Runs op, a rejection ignored: a file, folder or permission already gone is no error. */
async function quietly(op: () => Promise<unknown>): Promise<void> {
    try {
        await op();
    } catch {
        // Already gone, or the device refused: nothing left to free here
    }
}

/**
 * The device's cleanup: NoteFile.release, Filesystem.deleteFile and
 * Filesystem.rmdir (recursive) by file URI, deviceAttachmentIO.size. Each
 * of them swallows its own error: every note deletion asks to remove a
 * notes/<noteId>/ folder that most notes never had. Off Android (no
 * native plugin, so no link and no copy) appRoot is "" and release does
 * nothing.
 */
export const deviceCleanupIO: CleanupIO = {
    async appRoot() {
        if (!noteFileAvailable()) return "";
        const { uri } = await Filesystem.getUri({ directory: Directory.External, path: "" });
        return uri.replace(/\/+$/, "") + "/";
    },
    async release(uri) {
        if (noteFileAvailable()) await quietly(() => NoteFile.release({ uri }));
    },
    async deleteFile(path) {
        await quietly(() => Filesystem.deleteFile({ path }));
    },
    async rmdir(path) {
        await quietly(() => Filesystem.rmdir({ path, recursive: true }));
    },
    async size(path) {
        try {
            return await deviceAttachmentIO.size(path);
        } catch {
            return null;
        }
    },
};

/** io.appRoot(), or "" when it rejects: then nothing is deleted, links are still released. */
async function rootOf(io: CleanupIO): Promise<string> {
    try {
        return await io.appRoot();
    } catch (e) {
        console.warn("[noteFileCleanup] app folder unknown, no copy deleted:", e);
        return "";
    }
}

/** Runs op on each item; a rejection is logged and the next item goes on. */
async function each(items: string[], what: string, op: (item: string) => Promise<void>): Promise<void> {
    for (const item of items) {
        try {
            await op(item);
        } catch (e) {
            console.warn(`[noteFileCleanup] ${what} failed:`, e);
        }
    }
}

/**
 * Carries out cleanupPlan: releases, then deletes the copies (unless
 * keepCopies), the thumbnails and the folders of removedNoteIds. Never
 * rejects.
 */
export async function cleanupRemovedEntries(
    io: CleanupIO,
    removed: NoteEntry[],
    remaining: Note[],
    opts: { removedNoteIds?: string[]; keepCopies?: boolean } = {},
): Promise<void> {
    const plan = cleanupPlan(removed, remaining, await rootOf(io), opts.removedNoteIds);
    await each(plan.release, "release", (uri) => io.release(uri));
    if (!opts.keepCopies) await each(plan.deleteCopies, "copy deletion", (path) => io.deleteFile(path));
    await each(plan.deleteFiles, "file deletion", (path) => io.deleteFile(path));
    await each(plan.deleteDirs, "folder deletion", (path) => io.rmdir(path));
}

/**
 * The app copies removing removed would delete (cleanupPlan.deleteCopies)
 * and their total size; a copy of unknown size counts with 0 bytes.
 */
export async function copiesFreed(io: CleanupIO, removed: NoteEntry[], remaining: Note[]): Promise<{ count: number; bytes: number }> {
    const { deleteCopies } = cleanupPlan(removed, remaining, await rootOf(io));
    let bytes = 0;
    for (const path of deleteCopies) {
        try {
            bytes += (await io.size(path)) ?? 0;
        } catch {
            // Unknown size: the copy is counted, not its bytes
        }
    }
    return { count: deleteCopies.length, bytes };
}

/**
 * The line about the app copies a deletion frees: "" when none is freed,
 * otherwise note_file.delete_copy_confirm (an entry) or
 * note_file.delete_note_copies (a note) with the size in lang.
 */
export function freedCopiesText(kind: "entry" | "note", freed: { count: number; bytes: number }, lang: string): string {
    if (freed.count === 0) return "";
    const size = formatBytes(freed.bytes, lang);
    return kind === "entry"
        ? t("note_file.delete_copy_confirm", { size })
        : t("note_file.delete_note_copies", { count: freed.count, size });
}

/**
 * A deletion's confirmation: base alone when no copy is freed, otherwise
 * base then, on a new line, freedCopiesText(kind).
 */
export function deleteConfirmText(kind: "entry" | "note", base: string, freed: { count: number; bytes: number }, lang: string): string {
    const extra = freedCopiesText(kind, freed, lang);
    return extra ? `${base}\n${extra}` : base;
}

/**
 * The line a note's delete dialog adds about the app copies freedBy()
 * counts (freedCopiesText "note"), "" when none. A count that rejects is
 * logged and answers "".
 */
export async function noteCopiesLine(freedBy: () => Promise<{ count: number; bytes: number }>): Promise<string> {
    let freed = { count: 0, bytes: 0 };
    try {
        freed = await freedBy();
    } catch (e) {
        console.warn("[noteFileCleanup] copies freed unknown:", e);
    }
    return freedCopiesText("note", freed, getCurrentLocale());
}
