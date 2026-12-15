import { t } from "../../i18n";
import type { Note, NoteEntry, NoteEntryType, NoteEntryVideoParams, NoteFileRef } from "../../models/note";
import type { FileInfo, PickKind, PickedFile } from "../../plugins/noteFilePlugin";
import type { NoteLink } from "../databaseService";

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
 * The params of an entry of type pointed at a newly picked file.
 * Everything that described the previous file (copy marks, thumbnail) is
 * dropped; the other fields, such as a transcription, are kept. A photo or
 * a video becomes a picked one (source "gallery"): its edit button opens
 * the picker, never the camera.
 */
export function relinkParams<T extends NoteFileRef>(params: T, p: PickedFile, now: Date, type: NoteEntryType): T {
    const next: T & { thumbnailPath?: string; thumbnailVersion?: number; source?: string } = { ...params, ...fileRefFromPicked(p, now) };
    delete next.copiedAt;
    delete next.originalUri;
    delete next.thumbnailPath;
    delete next.thumbnailVersion;
    if (p.size === null) delete next.size;
    if (type === "photo" || type === "video") next.source = "gallery";
    return next;
}

/** The NoteFileRef fields that describe a linked or picked file, beyond its path. */
const LINK_FIELDS = ["linked", "name", "mimeType", "size", "addedAt", "copiedAt", "originalUri"] as const;

/**
 * Points params at a file the app wrote itself (a camera photo or
 * recording), in place: path is set, and the fields that described a
 * linked or picked file are deleted, so that neither the sync (which names
 * and types a file by params.name and params.mimeType) nor the display
 * reads the previous file's description.
 */
export function setAppFilePath(params: NoteFileRef, path: string): void {
    params.path = path;
    for (const field of LINK_FIELDS) delete params[field];
}

export type FileState = "ok" | "missing" | "denied" | "unknown";

/** No probe result (web, iOS, rejected probe) is "unknown", never "missing". */
export function fileState(info?: FileInfo): FileState {
    if (!info) return "unknown";
    if (!info.exists) return "missing";
    return info.readable ? "ok" : "denied";
}

/**
 * A duration for the entry « i » panel: « 45 s » under a minute,
 * « 11 min 48 s » under an hour, « 1 h 02 min » beyond (seconds dropped).
 */
export function formatDuration(ms: number): string {
    const total = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(total / 3600);
    const min = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h} h ${String(min).padStart(2, "0")} min`;
    if (min > 0) return `${min} min ${s} s`;
    return `${s} s`;
}

/**
 * A date as « YYYY-MM-DD HH:MM » in the device's time zone, from an ISO
 * 8601 string (one without an offset read as local time) or epoch ms;
 * "" when it does not parse.
 */
export function formatDateTime(value: string | number): string {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * What the sync did with the file of entryId, read from the note's links:
 * a size in params.attachmentsSkipped is « too_big », "missing" there is
 * « missing »; otherwise an attachment in params.attachments of any link
 * is « sent », and none is « none ». A skip on any link wins over a
 * send on another.
 */
export function odooState(entryId: string, links: NoteLink[]): "sent" | "too_big" | "missing" | "none" {
    for (const link of links) {
        const reason = link.params?.attachmentsSkipped?.[entryId];
        if (typeof reason === "number") return "too_big";
        if (reason === "missing") return "missing";
    }
    return links.some((l) => l.params?.attachments?.[entryId]) ? "sent" : "none";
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

/**
 * The kinds the « File » sheet offers: video, image and any file where the
 * native picker exists (Android), the Camera plugin's image picker alone
 * elsewhere.
 */
export function sheetKinds(available: boolean): PickKind[] {
    return available ? ["video", "image", "any"] : ["image"];
}

/** What attachFromPicker and relinkFromPicker need of the device and the note screen. */
export interface AttachDeps {
    /** Opens the system picker of kind; null when it is closed without a choice. */
    pick(kind: PickKind): Promise<PickedFile | null>;
    /** The new entry holding the picked file (NoteEntrySubservice.getNewLinkedEntry). */
    newEntry(kind: PickKind, p: PickedFile): NoteEntry;
    /** The URL of a thumbnail of the video at path, written for entryId; undefined when none can be made. */
    thumbnail(entryId: string, path: string): Promise<string | undefined>;
    alert(message: string): Promise<void>;
    /** Asks a yes/no question; true for yes. */
    confirm(message: string): Promise<boolean>;
    /**
     * Copies the file of an entry not yet in the note into the app, through
     * the confirmed copy dialog; the entry's params pointed at the copy, or
     * null when the copy is refused, cancelled or fails.
     */
    copyNow(entry: NoteEntry): Promise<NoteFileRef | null>;
    /** Stores the note as it is now. */
    save(): Promise<void>;
}

/**
 * Whether a picked file can be kept as a link: the provider granted a
 * persistable permission. Otherwise the user is told why and nothing is
 * linked, the URI being readable only until the app stops.
 */
async function linkable(p: PickedFile, deps: AttachDeps): Promise<boolean> {
    if (p.persisted) return true;
    await deps.alert(t("note_file.not_persisted"));
    return false;
}

/**
 * The thumbnail of a picked video, or undefined: a video whose first frame
 * cannot be read is still linked, and displays without a poster.
 */
async function videoThumbnail(entryId: string, path: string, deps: AttachDeps): Promise<string | undefined> {
    try {
        return await deps.thumbnail(entryId, path);
    } catch {
        return undefined;
    }
}

/**
 * Opens the picker of kind and, once a file is chosen, appends to the note
 * one entry linking it in place and saves the note. note gives the note as
 * the screen holds it now, read again after each wait: the screen may load
 * the note anew during the pick or the copy. A file the provider gives no
 * lasting permission for is offered a copy into the app instead
 * (note_file.not_persisted_copy): the entry, not yet in the note, goes to
 * copyNow, and is appended pointed at the copy only once copyNow answers
 * its params. A video's thumbnail comes after, made from the entry's
 * path: once made, it is set on the entry the note holds under the same
 * id (a pull may have replaced the entries meanwhile, a deletion removed
 * it) with thumbnailVersion now, and the note is saved again; a video
 * without a thumbnail stays as it is. A closed picker, a copy declined,
 * refused, cancelled or failed adds nothing and saves nothing. Returns
 * the new entry, or null.
 */
export async function attachFromPicker(
    note: () => Note,
    kind: PickKind,
    deps: AttachDeps,
    now: Date = new Date(),
): Promise<NoteEntry | null> {
    const picked = await deps.pick(kind);
    if (!picked) return null;
    let entry = deps.newEntry(kind, picked);
    if (!picked.persisted) {
        if (!(await deps.confirm(t("note_file.not_persisted_copy")))) return null;
        const params = await deps.copyNow(entry);
        if (!params) return null;
        entry = { ...entry, params: params as NoteEntry["params"] };
    }
    note().entries.push(entry);
    await deps.save();
    if (entry.type === "video") {
        const thumb = await videoThumbnail(entry.id, (entry.params as NoteFileRef).path, deps);
        const held = note().entries.find((e) => e.id === entry.id);
        if (thumb && held) {
            const params = held.params as NoteEntryVideoParams;
            params.thumbnailPath = thumb;
            params.thumbnailVersion = now.getTime();
            await deps.save();
        }
    }
    return entry;
}

/**
 * Points the file entry entryId at a newly picked file, chosen in the
 * picker of the entry's own kind (pickKindOf): relinkParams replaces the
 * file's description, a video's thumbnail is made again (thumbnailVersion
 * set to now: the file name stays thumb_<entryId>.jpg, the URL changes),
 * and the note is saved. note gives the note as the screen holds it now; the change goes
 * to the entry it holds under entryId once the file is chosen, a pull or
 * a reload during the pick having possibly replaced the entries or the
 * note. The entry keeps its id and its other params (transcription).
 * The attachment the sync remembers for the entry is left alone: its path
 * is no longer the entry's, so the next sync sends the new file. Returns a
 * deep copy of the entry as it was and the entry as it is now; null when
 * the entry is unknown or holds no file, the picker is closed, the file
 * cannot be kept as a link, or the entry is gone once the file is chosen,
 * the note then unchanged.
 */
export async function relinkFromPicker(
    note: () => Note,
    entryId: string,
    deps: AttachDeps,
    now: Date = new Date(),
): Promise<{ before: NoteEntry; after: NoteEntry } | null> {
    const asked = note().entries.find((e) => e.id === entryId);
    if (!asked || !isFileEntry(asked)) return null;
    const picked = await deps.pick(pickKindOf(asked));
    if (!picked || !(await linkable(picked, deps))) return null;
    const thumb = asked.type === "video" ? await videoThumbnail(entryId, picked.uri, deps) : undefined;
    // The entry as the note holds it now: a pull during the pick replaces the entries
    const entry = note().entries.find((e) => e.id === entryId);
    if (!entry) return null;
    const before: NoteEntry = JSON.parse(JSON.stringify(entry));
    const params: NoteFileRef & { thumbnailPath?: string; thumbnailVersion?: number } =
        relinkParams(entry.params as NoteFileRef, picked, now, entry.type);
    if (thumb) {
        params.thumbnailPath = thumb;
        params.thumbnailVersion = now.getTime();
    }
    entry.params = params as NoteEntry["params"];
    await deps.save();
    return { before, after: entry };
}
