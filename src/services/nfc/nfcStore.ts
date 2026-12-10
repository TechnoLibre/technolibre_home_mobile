import { v4 as uuidv4 } from "uuid";
import type { DatabaseService } from "../databaseService";
import type { WireRecord } from "./ndef";

/** Number of reads kept in the history; older ones are pruned on insert. */
export const NFC_HISTORY_LIMIT = 500;

export interface NfcTemplate {
    id: string;
    name: string;
    records: WireRecord[];
    createdAt: string;
    updatedAt: string;
}

export interface NfcRead {
    id: string;
    readAt: string;
    uid: string;
    chip: string;
    records: WireRecord[];
}

const toTemplate = (row: any): NfcTemplate => ({
    id: row.id,
    name: row.name,
    records: JSON.parse(row.records_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
});

const toRead = (row: any): NfcRead => ({
    id: row.id,
    readAt: row.read_at,
    uid: row.uid,
    chip: row.chip,
    records: JSON.parse(row.records_json),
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
     * Inserts a template, or rewrites the one named by `id` in place: the
     * id and creation time are kept, name, records and update time change.
     */
    async saveTemplate(
        name: string,
        records: WireRecord[],
        id?: string,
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
                };
            }
        }
        const newId = id ?? uuidv4();
        await this.db.rawRun(
            "INSERT INTO nfc_templates (id, name, records_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            [newId, name, json, now, now],
        );
        return { id: newId, name, records, createdAt: now, updatedAt: now };
    }

    async deleteTemplate(id: string): Promise<void> {
        await this.db.rawRun("DELETE FROM nfc_templates WHERE id = ?", [id]);
    }

    /** Records a read, then prunes the history to the newest NFC_HISTORY_LIMIT. */
    async addRead(r: {
        uid: string;
        chip: string;
        records: WireRecord[];
    }): Promise<NfcRead> {
        const read: NfcRead = {
            id: uuidv4(),
            readAt: new Date().toISOString(),
            uid: r.uid,
            chip: r.chip,
            records: r.records,
        };
        await this.db.rawRun(
            "INSERT INTO nfc_reads (id, read_at, uid, chip, records_json) VALUES (?, ?, ?, ?, ?)",
            [read.id, read.readAt, read.uid, read.chip, JSON.stringify(read.records)],
        );
        const stale = (await this.listReads()).slice(NFC_HISTORY_LIMIT);
        for (const old of stale) {
            await this.deleteRead(old.id);
        }
        return read;
    }

    /**
     * Reads, newest first. Sorting happens here, on the ISO timestamp; the
     * sort is stable and rows arrive in insertion order, so reads sharing a
     * timestamp keep newest-last-inserted first.
     */
    async listReads(): Promise<NfcRead[]> {
        const rows = await this.db.rawQuery("SELECT * FROM nfc_reads");
        return rows
            .map(toRead)
            .reverse()
            .sort((a, b) => b.readAt.localeCompare(a.readAt));
    }

    async deleteRead(id: string): Promise<void> {
        await this.db.rawRun("DELETE FROM nfc_reads WHERE id = ?", [id]);
    }

    async clearReads(): Promise<void> {
        await this.db.rawRun("DELETE FROM nfc_reads");
    }
}
