import { Capacitor } from "@capacitor/core";

import { t } from "../../i18n";
import type { Note, NoteEntry, NoteEntryVideoParams, NoteFileRef } from "../../models/note";
import type { FileInfo } from "../../plugins/noteFilePlugin";
import { formatBytes } from "../../utils/formatBytes";
import { resolveMediaPath } from "../attachmentService";
import { uriPath } from "../share/noteShareFiles";
import { formatDuration } from "./noteFileEntry";

/** The name the in-app video recorder gives its files: VID_yyyyMMddHHmmss.mp4. */
export const ORPHAN_NAME = /^VID_\d{14}\.mp4$/;

/**
 * A video the app recorded that no note entry points to. uri is its
 * file:// URI in the external files folder; path is the recorder's form of
 * it (Capacitor.convertFileSrc), the one an entry stores. readable is
 * false when the full probe gives no duration (an interrupted recording).
 */
export interface OrphanVideo {
    name: string;
    uri: string;
    path: string;
    date: Date | null;
    durationMs?: number;
    size?: number;
    readable: boolean;
}

/** The local time a recorder name carries; null for another name or an impossible date. */
export function orphanDate(name: string): Date | null {
    const m = name.match(/^VID_(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\.mp4$/);
    if (!m) return null;
    const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
    const date = new Date(y, mo - 1, d, h, mi, s);
    // Date rolls an out-of-range field over (month 13 → next year): such a name is no date
    const same = date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d
        && date.getHours() === h && date.getMinutes() === mi && date.getSeconds() === s;
    return same ? date : null;
}

/** The absolute path of an entry path or a file URI, for comparison; "" when it has none. */
function absolutePath(path: string): string {
    const resolved = resolveMediaPath(path);
    return resolved.directory === undefined ? uriPath(resolved.path) : "";
}

/**
 * The files of files named as the recorder names them (ORPHAN_NAME) that
 * no entry of notes points to, archived notes included. An entry points
 * to a file when its params.path, in any of the forms an entry stores
 * (the recorder's WebView URL, a file:// URI, an absolute path), is the
 * file's absolute path.
 */
export function orphanCandidates(
    files: Array<{ name: string; uri: string }>,
    notes: Note[],
): Array<{ name: string; uri: string }> {
    const used = new Set<string>();
    for (const note of notes) {
        for (const entry of note.entries ?? []) {
            const path = (entry.params as Partial<NoteFileRef>)?.path;
            if (typeof path === "string" && path) used.add(absolutePath(path));
        }
    }
    used.delete("");
    return files.filter((file) => ORPHAN_NAME.test(file.name) && !used.has(absolutePath(file.uri)));
}

/** What listOrphanVideos reads of the device. */
export interface OrphanIO {
    /** The files of the external files folder's root. */
    list(): Promise<Array<{ name: string; uri: string }>>;
    /** Every stored note, archived ones included. */
    notes(): Promise<Note[]>;
    /** The full probe of a file. */
    probe(path: string): Promise<FileInfo>;
}

/**
 * The app's recordings that no note points to (orphanCandidates), each
 * probed in full, newest first by the date of its name. A video whose
 * probe gives no duration, or rejects, stays listed as unreadable. A
 * folder or a note list that cannot be read lists nothing: a video a note
 * holds is never offered. Nothing is ever attached or deleted here.
 */
export async function listOrphanVideos(io: OrphanIO): Promise<OrphanVideo[]> {
    let candidates: Array<{ name: string; uri: string }>;
    try {
        const [files, notes] = await Promise.all([io.list(), io.notes()]);
        candidates = orphanCandidates(files, notes);
    } catch {
        return [];
    }
    const videos = await Promise.all(candidates.map(async ({ name, uri }): Promise<OrphanVideo> => {
        let info: FileInfo | undefined;
        try {
            info = await io.probe(uri);
        } catch {
            info = undefined;
        }
        const video: OrphanVideo = {
            name,
            uri,
            path: Capacitor.convertFileSrc(uri),
            date: orphanDate(name),
            readable: !!info?.durationMs,
        };
        if (info?.durationMs) video.durationMs = info.durationMs;
        if (info?.size !== undefined) video.size = info.size;
        return video;
    }));
    return videos.sort((a, b) => (b.date?.getTime() ?? -Infinity) - (a.date?.getTime() ?? -Infinity)
        || b.name.localeCompare(a.name));
}

/**
 * The row of an orphan in the Video choice: « <date> · <duration> ·
 * <size> », the parts it has, or « <date> · ⚠ unreadable ». The name
 * stands for a date it does not carry.
 */
export function orphanRowText(o: OrphanVideo, lang: string): string {
    const when = o.date
        ? new Intl.DateTimeFormat(lang, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(o.date)
        : o.name;
    if (!o.readable) return `${when} · ⚠ ${t("note_file.orphan_unreadable")}`;
    const parts = [when];
    if (o.durationMs) parts.push(formatDuration(o.durationMs));
    if (o.size !== undefined) parts.push(formatBytes(o.size, lang));
    return parts.join(" · ");
}

/**
 * entry (a new video entry) pointed at the orphan o: an app recording
 * (source "camera", linked false) at the recorder's path, with its name,
 * its size when known and addedAt now. entry is left as it was.
 */
export function orphanEntry(entry: NoteEntry, o: OrphanVideo, now: Date): NoteEntry {
    const params: NoteEntryVideoParams = {
        ...(entry.params as NoteEntryVideoParams),
        path: o.path,
        source: "camera",
        linked: false,
        name: o.name,
        addedAt: now.toISOString(),
    };
    if (o.size !== undefined) params.size = o.size;
    return { ...entry, params };
}
