import type { Note, NoteEntryType, NoteFileRef } from "../../models/note";
import type { FileInfo } from "../../plugins/noteFilePlugin";
import type { NoteDates, NoteLink } from "../databaseService";
import { fileState, isFileEntry } from "./noteFileEntry";

/** What the note « i » panel shows: dates, entries, files, Odoo, tags, priority, pin. */
export interface NoteInfoSummary {
    createdAt: string | null;
    modifiedAt: string | null;
    entries: { total: number; byType: Partial<Record<NoteEntryType, number>> };
    files: { count: number; bytes: number; linkedBytes: number; appBytes: number; missing: number; notPersisted: number };
    odoo: { lastSyncedAt: string | null; servers: number; skippedTooBig: number };
    tags: number;
    priority?: number;
    pinned: boolean;
}

/**
 * Sums up note for its « i » panel. files maps an entry id to its light
 * probe (none where the plugin is absent); links are the note's links;
 * lastSyncedAt is the note's last sync, null when it never synced.
 *
 * Files are the photo, video and file entries (isFileEntry). A file the
 * probe finds gone (missing) counts in missing and weighs nothing; the
 * others weigh their probed size, else the size remembered at pick time,
 * else nothing: a linked entry in linkedBytes, any other (a copy, a
 * recording) in appBytes. notPersisted counts the linked entries whose
 * probe says the permission is not lasting. servers counts the distinct
 * servers of the links whose record exists (remoteState "ok");
 * skippedTooBig the entries a link left out for their size.
 */
export function noteInfoSummary(
    note: Note,
    dates: NoteDates,
    files: Record<string, FileInfo>,
    links: NoteLink[],
    lastSyncedAt: string | null,
): NoteInfoSummary {
    const entries = note.entries ?? [];
    const byType: Partial<Record<NoteEntryType, number>> = {};
    for (const e of entries) byType[e.type] = (byType[e.type] ?? 0) + 1;

    const sum = { count: 0, bytes: 0, linkedBytes: 0, appBytes: 0, missing: 0, notPersisted: 0 };
    for (const e of entries.filter(isFileEntry)) {
        const params = e.params as NoteFileRef;
        const info = files[e.id];
        sum.count++;
        if (params.linked && info?.persisted === false) sum.notPersisted++;
        if (fileState(info) === "missing") {
            sum.missing++;
            continue;
        }
        const size = info?.size ?? params.size ?? 0;
        if (params.linked) sum.linkedBytes += size;
        else sum.appBytes += size;
        sum.bytes += size;
    }

    const tooBig = new Set<string>();
    for (const link of links) {
        for (const [entryId, reason] of Object.entries(link.params?.attachmentsSkipped ?? {})) {
            if (typeof reason === "number") tooBig.add(entryId);
        }
    }
    const servers = new Set(links.filter((l) => l.remoteState === "ok").map((l) => l.configId));

    return {
        createdAt: dates.createdAt,
        modifiedAt: dates.modifiedAt,
        entries: { total: entries.length, byType },
        files: sum,
        odoo: { lastSyncedAt, servers: servers.size, skippedTooBig: tooBig.size },
        tags: (note.tags ?? []).length,
        priority: note.priority,
        pinned: !!note.pinned,
    };
}
