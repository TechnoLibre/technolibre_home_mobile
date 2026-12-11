import type { NoteEntry, NoteEntryType, NoteEntryVideoParams, NoteFileRef } from "../../models/note";
import type { FileInfo, PickKind, PickedFile } from "../../plugins/noteFilePlugin";

/** Entry types whose params point to a file. */
export const FILE_ENTRY_TYPES: ReadonlySet<NoteEntryType> = new Set<NoteEntryType>([
    "photo",
    "video",
    "file",
]);

export function isFileEntry(e: NoteEntry): boolean {
    return FILE_ENTRY_TYPES.has(e.type);
}

/** The picker kind that re-selects a file for this entry type. */
export function pickKindOf(e: NoteEntry): PickKind {
    if (e.type === "photo") return "image";
    if (e.type === "video") return "video";
    return "any";
}

/** The link description of a picked file, linked in place. */
export function fileRefFromPicked(p: PickedFile, now: Date): NoteFileRef {
    const ref: NoteFileRef = {
        path: p.uri,
        linked: true,
        name: p.name,
        mimeType: p.mimeType,
        addedAt: now.toISOString(),
    };
    if (p.size !== null) ref.size = p.size;
    return ref;
}

/**
 * The params of an entry pointed at a newly picked file. Everything that
 * described the previous file (copy marks, thumbnail) is dropped; the other
 * fields, such as a transcription, are kept.
 */
export function relinkParams<T extends NoteFileRef>(params: T, p: PickedFile, now: Date): T {
    const next: T & { thumbnailPath?: string } = { ...params, ...fileRefFromPicked(p, now) };
    delete next.copiedAt;
    delete next.originalUri;
    delete next.thumbnailPath;
    if (p.size === null) delete next.size;
    return next;
}

export type FileState = "ok" | "missing" | "denied" | "unknown";

/** No probe result (web, iOS, rejected probe) is "unknown", never "missing". */
export function fileState(info?: FileInfo): FileState {
    if (!info) return "unknown";
    if (!info.exists) return "missing";
    return info.readable ? "ok" : "denied";
}

/** Whether a linked video plays in the app's own player at all. */
export const PLAY_LINKED_IN_APP = true;

/**
 * Largest linked video the app's player reads: the WebView's local server
 * gives a file's length as an int, which overflows past this size.
 */
export const IN_APP_MAX_BYTES = 2 ** 31 - 1;

/**
 * Whether « Lire » plays the video in the app rather than handing it to
 * another app. A video recorded in the app always plays here; a linked one
 * does up to IN_APP_MAX_BYTES, its probed size taking precedence over the
 * size remembered when it was picked. An unknown size counts as small.
 */
export function playsInApp(params: NoteEntryVideoParams, info?: FileInfo): boolean {
    return !params.linked || (PLAY_LINKED_IN_APP && (info?.size ?? params.size ?? 0) <= IN_APP_MAX_BYTES);
}

/** The probe finds the file gone or its access removed: the entry shows the missing block. */
export function isFileGone(info?: FileInfo): boolean {
    const state = fileState(info);
    return state === "missing" || state === "denied";
}

/**
 * An existence check for the gallery: false only when the probe finds the
 * file missing. A rejected or throwing probe, or a file whose access was
 * removed, keeps the photo listed.
 */
export function photoExists(
    probe: (path: string) => Promise<FileInfo>,
): (path: string) => Promise<boolean> {
    return async (path) => {
        try {
            return fileState(await probe(path)) !== "missing";
        } catch {
            return true;
        }
    };
}

export function mimeFamily(
    mime?: string,
): "image" | "video" | "audio" | "pdf" | "text" | "archive" | "other" {
    if (!mime) return "other";
    const m = mime.toLowerCase();
    if (m.startsWith("image/")) return "image";
    if (m.startsWith("video/")) return "video";
    if (m.startsWith("audio/")) return "audio";
    if (m === "application/pdf") return "pdf";
    if (m.startsWith("text/")) return "text";
    if (
        m === "application/zip" ||
        m === "application/x-zip-compressed" ||
        m === "application/gzip" ||
        m === "application/x-tar" ||
        m === "application/x-7z-compressed" ||
        m === "application/vnd.rar" ||
        m === "application/x-rar-compressed"
    ) {
        return "archive";
    }
    return "other";
}

/**
 * Probes, in parallel, every file entry that has a path. The result maps
 * an entry id to its probe; an entry whose probe rejects is left out, so
 * it displays as if no probe existed. A probe that throws synchronously
 * counts as a rejection.
 */
export async function probeFileEntries(
    entries: NoteEntry[],
    probe: (path: string) => Promise<FileInfo>,
): Promise<Record<string, FileInfo>> {
    const todo = entries.filter(
        (e) => isFileEntry(e) && !!(e.params as NoteFileRef).path,
    );
    const settled = await Promise.allSettled(
        todo.map(async (e) => probe((e.params as NoteFileRef).path)),
    );
    const out: Record<string, FileInfo> = {};
    settled.forEach((r, i) => {
        if (r.status === "fulfilled") out[todo[i].id] = r.value;
    });
    return out;
}
