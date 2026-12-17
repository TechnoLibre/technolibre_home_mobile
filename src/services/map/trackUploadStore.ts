/**
 * The `track_uploads` table: per track entry and sync config, what sending
 * the track as an Odoo `geo.track` left behind.
 *
 * `sig` is the signature (trackSignature) of the copy Odoo holds as
 * `remoteId`; `refusedSig` the signature that is not sent again while it
 * is unchanged, either because the server refused it (`error` holds its
 * message; « Envoyer maintenant » and a recheck by hand drop it, see
 * TrackSyncService) or because the track draws no line (`error` "no
 * line").
 */

import { DatabaseService } from "../databaseService";

export interface TrackUpload {
    entryId: string;
    configId: string;
    remoteId: number | null;
    sig: string | null;
    refusedSig: string | null;
    error: string | null;
    updatedAt: string;
}

const rowToUpload = (row: any): TrackUpload => ({
    entryId: row.entry_id,
    configId: row.config_id,
    remoteId: row.remote_id ?? null,
    sig: row.sig ?? null,
    refusedSig: row.refused_sig ?? null,
    error: row.error ?? null,
    updatedAt: row.updated_at,
});

export class TrackUploadStore {
    constructor(private db: DatabaseService) {}

    async get(entryId: string, configId: string): Promise<TrackUpload | null> {
        const rows = await this.db.rawQuery(
            "SELECT * FROM track_uploads WHERE entry_id = ? AND config_id = ?",
            [entryId, configId],
        );
        return rows.length ? rowToUpload(rows[0]) : null;
    }

    /** Writes the row of (entryId, configId), replacing the one stored. */
    async put(row: TrackUpload): Promise<void> {
        await this.db.rawRun(
            "INSERT OR REPLACE INTO track_uploads (entry_id, config_id, remote_id, sig, refused_sig, error, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [row.entryId, row.configId, row.remoteId, row.sig, row.refusedSig, row.error, row.updatedAt],
        );
    }

    async delete(entryId: string, configId: string): Promise<void> {
        await this.db.rawRun(
            "DELETE FROM track_uploads WHERE entry_id = ? AND config_id = ?",
            [entryId, configId],
        );
    }

    /** Removes the rows of the entry, on every sync config. */
    async deleteEntry(entryId: string): Promise<void> {
        await this.db.rawRun("DELETE FROM track_uploads WHERE entry_id = ?", [entryId]);
    }

    /** Every row; [] while the table does not exist (before its migration). */
    async list(): Promise<TrackUpload[]> {
        try {
            return (await this.db.rawQuery("SELECT * FROM track_uploads")).map(rowToUpload);
        } catch {
            return [];
        }
    }
}
