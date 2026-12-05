import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Adds the per-device API key pairing columns to the applications table.
 * Their defaults leave existing rows in password mode.
 */
export async function addApplicationPairingColumns(db: DatabaseService): Promise<MigrationResult> {
  await db.addPairingColumnsToApplications();
  return { counts: {} };
}
