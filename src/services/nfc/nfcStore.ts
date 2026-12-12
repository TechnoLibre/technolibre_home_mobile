import { v4 as uuidv4 } from "uuid";
import type { DatabaseService } from "../databaseService";
import type { Medium } from "../card/content";
import { maskRecords } from "../card/secrets";
import type { WireRecord } from "./ndef";

/** Number of reads kept in the history, both media together; older ones are pruned on insert. */
export const NFC_HISTORY_LIMIT = 500;

export interface NfcTemplate {
    id: string;
    name: string;
    records: WireRecord[];
    createdAt: string;
    updatedAt: string;
    /** Medium the template was made in: a badge only, it filters nothing. */
    medium: Medium;
}

/** A read card or scanned QR (`read`), or a QR the app generated (`made`). */
export type CardOrigin = "read" | "made";

export interface NfcRead {
    id: string;
    readAt: string;
    uid: string;
    chip: string;
    records: WireRecord[];
    medium: Medium;
    origin: CardOrigin;
    /** True when secrets were removed from `records` before storing. */
    masked: boolean;
}

const toTemplate = (row: any): NfcTemplate => ({
    id: row.id,
    name: row.name,
    records: JSON.parse(row.records_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    medium: row.medium,
});

const toRead = (row: any): NfcRead => ({
    id: row.id,
    readAt: row.read_at,
    uid: row.uid,
    chip: row.chip,
    records: JSON.parse(row.records_json),
    medium: row.medium,
    origin: row.origin,
    masked: Number(row.masked) === 1,
});

/** SQLite persistence of NFC templates and read history. */
export class NfcStore {
    constructor(private readonly db: DatabaseService) {}

    /** Templates ordered by name. */
    async listTemplates(): Promise<NfcTemplate[]> {
        const rows = await this.db.rawQuery("SELECT * FROM nfc_templates");
        return rows
            .map(toTemplate)
            .sort(
                (a, b) =>
                    a.name.localeCompare(b.name) ||
                    a.createdAt.localeCompare(b.createdAt),
            );
    }

    /**
     * Inserts a template in `medium`, or rewrites the one named by `id` in
     * place: the id, creation time and medium are kept, name, records and
     * update time change. Records are stored as given, secrets included.
     */
    async saveTemplate(
        name: string,
        records: WireRecord[],
        id?: string,
        medium: Medium = "nfc",
    ): Promise<NfcTemplate> {
        const now = new Date().toISOString();
        const json = JSON.stringify(records);
        if (id) {
            const existing = await this.db.rawQuery(
                "SELECT * FROM nfc_templates WHERE id = ?",
                [id],
            );
            if (existing.length > 0) {
                await this.db.rawRun(
                    "UPDATE nfc_templates SET name = ?, records_json = ?, updated_at = ? WHERE id = ?",
                    [name, json, now, id],
                );
                return {
                    id,
                    name,
                    records,
                    createdAt: existing[0].created_at,
                    updatedAt: now,
                    medium: existing[0].medium,
                };
            }
        }
        const newId = id ?? uuidv4();
        await this.db.rawRun(
            "INSERT INTO nfc_templates (id, name, records_json, created_at, updated_at, medium) VALUES (?, ?, ?, ?, ?, ?)",
            [newId, name, json, now, now, medium],
        );
        return { id: newId, name, records, createdAt: now, updatedAt: now, medium };
    }

    async deleteTemplate(id: string): Promise<void> {
        await this.db.rawRun("DELETE FROM nfc_templates WHERE id = ?", [id]);
    }

    /**
     * Records a read with its secrets removed (maskRecords, `masked` set
     * when any was), then prunes the history of both media to the newest
     * NFC_HISTORY_LIMIT. Medium and origin default to an NFC card read.
     */
    async addRead(r: {
        uid: string;
        chip: string;
        records: WireRecord[];
        medium?: Medium;
        origin?: CardOrigin;
    }): Promise<NfcRead> {
        const { records, masked } = maskRecords(r.records);
        const read: NfcRead = {
            id: uuidv4(),
            readAt: new Date().toISOString(),
            uid: r.uid,
            chip: r.chip,
            records,
            medium: r.medium ?? "nfc",
            origin: r.origin ?? "read",
            masked,
        };
        await this.db.rawRun(
            "INSERT INTO nfc_reads (id, read_at, uid, chip, records_json, medium, origin, masked) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            [read.id, read.readAt, read.uid, read.chip, JSON.stringify(read.records), read.medium, read.origin, masked ? 1 : 0],
        );
        const stale = (await this.listReads()).slice(NFC_HISTORY_LIMIT);
        for (const old of stale) {
            await this.deleteRead(old.id);
        }
        return read;
    }

    /**
     * Reads, newest first, of one medium when `filter` names it, else of
     * both. Sorting happens here, on the ISO timestamp; the sort is stable
     * and rows arrive in insertion order, so reads sharing a timestamp keep
     * newest-last-inserted first.
     */
    async listReads(filter?: Medium): Promise<NfcRead[]> {
        const rows = filter
            ? await this.db.rawQuery("SELECT * FROM nfc_reads WHERE medium = ?", [filter])
            : await this.db.rawQuery("SELECT * FROM nfc_reads");
        return rows
            .map(toRead)
            .reverse()
            .sort((a, b) => b.readAt.localeCompare(a.readAt));
    }

    async deleteRead(id: string): Promise<void> {
        await this.db.rawRun("DELETE FROM nfc_reads WHERE id = ?", [id]);
    }

    /** Deletes the reads of one medium when `filter` names it, else all of them. */
    async clearReads(filter?: Medium): Promise<void> {
        if (filter) await this.db.rawRun("DELETE FROM nfc_reads WHERE medium = ?", [filter]);
        else await this.db.rawRun("DELETE FROM nfc_reads");
    }
}
