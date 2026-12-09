import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Creates the nfc_templates and nfc_reads tables used by the NFC card tool
 * (saved templates and read history).
 */
export async function addNfcTables(db: DatabaseService): Promise<MigrationResult> {
  await db.createNfcTables();
  return { counts: {} };
}
