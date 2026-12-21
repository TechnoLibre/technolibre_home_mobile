import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Turns automatic sync on, every 5 minutes, for the applications that
 * still hold the former defaults (off, 5 minutes); the others keep their
 * settings and are marked applications.sync_prefs_local = 1, a choice of
 * the user (see DatabaseService.enableAutoSyncByDefault).
 */
export async function enableApplicationAutoSync(db: DatabaseService): Promise<MigrationResult> {
  await db.enableAutoSyncByDefault();
  return { counts: {} };
}
