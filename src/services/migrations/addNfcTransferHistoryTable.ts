import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Creates nfc_transfer_history, the files received and sent by NFC (see
 * DatabaseService.createNfcTransferHistoryTable). Starts empty: the
 * transfers before it left no row.
 */
export async function addNfcTransferHistoryTable(db: DatabaseService): Promise<MigrationResult> {
    await db.createNfcTransferHistoryTable();
    return { counts: {} };
}
