/**
 * The history of the NFC transfers, received and sent, kept on this phone
 * in nfc_transfer_history (migration 2026122502,
 * DatabaseService.createNfcTransferHistoryTable).
 *
 * One row per transfer that ended: its direction, the file's name (cut and
 * cleaned by historyName), type and size, the link that carried it, how it
 * ended (done, refused, cancelled, failed) with its reason (the failure
 * code, or « peer » for a cancel by the other phone), when, and for a file
 * received and saved its MediaStore content URI, then the note
 * « Ajouter à la galerie ERPLibre » made of it. A write keeps the
 * TRANSFER_HISTORY_MAX newest rows. Deleting a row, or every row, leaves
 * the files where they are. Every method resolves without effect while the
 * table does not exist (the migration has not run).
 */

import { v4 as uuidv4 } from "uuid";
import type { DatabaseService } from "../databaseService";
import type { TransferLink } from "../../plugins/nfcTransferPlugin";

/** The newest rows kept: a write drops every row past them. */
export const TRANSFER_HISTORY_MAX = 200;
/** The longest name kept, in characters. */
export const HISTORY_NAME_MAX = 96;

export type TransferDirection = "received" | "sent";
export type TransferOutcome = "done" | "refused" | "cancelled" | "failed";

/** One row of nfc_transfer_history. */
export interface TransferHistoryEntry {
    id: string;
    /** ISO time of the end. */
    at: string;
    direction: TransferDirection;
    name: string;
    mime: string;
    size: number;
    link: TransferLink;
    outcome: TransferOutcome;
    /** failed: the TransferFailure code; cancelled: « peer » when the other phone cancelled; else null. */
    reason: string | null;
    /** received and done: the saved file's content URI, when the save gave one. */
    uri: string | null;
    /** The note « Ajouter à la galerie ERPLibre » created for this file, if any. */
    galleryNoteId: string | null;
}

export type NewTransferHistoryEntry = Omit<TransferHistoryEntry, "id" | "at" | "galleryNoteId">;

const DIRECTIONS: readonly TransferDirection[] = ["received", "sent"];
const OUTCOMES: readonly TransferOutcome[] = ["done", "refused", "cancelled", "failed"];

/**
 * name as the history keeps it: control characters and line breaks become
 * spaces, runs of spaces one space, the ends trimmed, cut to
 * HISTORY_NAME_MAX characters; an empty result is « ? ».
 */
export function historyName(name: string): string {
    // eslint-disable-next-line no-control-regex
    const clean = name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
    const cut = [...clean].slice(0, HISTORY_NAME_MAX).join("").trim();
    return cut || "?";
}

/** The rows of nfc_transfer_history, see the module comment. */
export class TransferHistoryStore {
    constructor(private readonly db: DatabaseService) {}

    private async ready(): Promise<boolean> {
        return (await this.db.rawQuery("PRAGMA table_info(nfc_transfer_history)")).length > 0;
    }

    /**
     * Writes entry at now (a new id, its name through historyName), then
     * keeps that row and the TRANSFER_HISTORY_MAX - 1 newest others (by
     * at, then insertion order): the table never holds more than
     * TRANSFER_HISTORY_MAX rows, and a row just written stays even when its
     * clock is behind. Returns the row, or null while the table does not
     * exist.
     */
    async add(entry: NewTransferHistoryEntry, now: Date = new Date()): Promise<TransferHistoryEntry | null> {
        if (!(await this.ready())) return null;
        const row: TransferHistoryEntry = {
            ...entry,
            id: uuidv4(),
            at: now.toISOString(),
            name: historyName(entry.name),
            size: Math.max(0, Math.round(entry.size)),
            galleryNoteId: null,
        };
        await this.db.rawRun(
            "INSERT INTO nfc_transfer_history (id, at, direction, name, mime, size, link, outcome, reason, uri, gallery_note_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [row.id, row.at, row.direction, row.name, row.mime, row.size, row.link, row.outcome, row.reason, row.uri, null],
        );
        const kept: Array<{ id: string }> =
            await this.db.rawQuery("SELECT id, at FROM nfc_transfer_history ORDER BY at DESC, rowid DESC");
        const drop = kept.filter((r) => r.id !== row.id).slice(TRANSFER_HISTORY_MAX - 1).map((r) => r.id);
        for (let i = 0; i < drop.length; i += 400) {
            const chunk = drop.slice(i, i + 400);
            await this.db.rawRun(`DELETE FROM nfc_transfer_history WHERE id IN (${chunk.map(() => "?").join(", ")})`, chunk);
        }
        return row;
    }

    /** Every row, newest first; a row whose direction or outcome is unknown is left out. */
    async list(): Promise<TransferHistoryEntry[]> {
        if (!(await this.ready())) return [];
        const rows: Array<Record<string, unknown>> =
            await this.db.rawQuery("SELECT * FROM nfc_transfer_history ORDER BY at DESC, rowid DESC");
        const out: TransferHistoryEntry[] = [];
        for (const r of rows) {
            const direction = r.direction as TransferDirection;
            const outcome = r.outcome as TransferOutcome;
            if (!DIRECTIONS.includes(direction) || !OUTCOMES.includes(outcome)) continue;
            const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
            out.push({
                id: String(r.id),
                at: String(r.at),
                direction,
                name: String(r.name ?? ""),
                mime: String(r.mime ?? ""),
                size: Number(r.size ?? 0),
                link: r.link === "wifi" ? "wifi" : "nfc",
                outcome,
                reason: text(r.reason),
                uri: text(r.uri),
                galleryNoteId: text(r.gallery_note_id),
            });
        }
        return out;
    }

    /** Deletes the row id; the file stays. */
    async remove(id: string): Promise<void> {
        if (!(await this.ready())) return;
        await this.db.rawRun("DELETE FROM nfc_transfer_history WHERE id = ?", [id]);
    }

    /** Deletes every row; the files stay. */
    async clear(): Promise<void> {
        if (!(await this.ready())) return;
        await this.db.rawRun("DELETE FROM nfc_transfer_history");
    }

    /** Records the gallery note made of row id's file. */
    async setGalleryNote(id: string, noteId: string): Promise<void> {
        if (!(await this.ready())) return;
        await this.db.rawRun("UPDATE nfc_transfer_history SET gallery_note_id = ? WHERE id = ?", [noteId, id]);
    }
}

/**
 * Writes entry through db when there is one (transferJournal), and resolves
 * once written; never rejects, a failure is logged by its kind only (a
 * message can carry a file name).
 */
export async function recordTransfer(db: DatabaseService | undefined, entry: NewTransferHistoryEntry): Promise<void> {
    if (!db) return;
    try {
        await new TransferHistoryStore(db).add(entry);
    } catch (e) {
        console.warn("[nfc-transfer] history write failed:", e instanceof Error ? e.name : typeof e);
    }
}
