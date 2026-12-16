import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Creates sync_history: per note, what each sync pulled, pushed or failed
 * on, and the restores of a pulled change (see
 * DatabaseService.createSyncHistoryTable). Starts empty.
 */
export async function addSyncHistoryTable(db: DatabaseService): Promise<MigrationResult> {
    await db.createSyncHistoryTable();
    return { counts: {} };
}
