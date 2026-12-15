import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Adds sync_stopped to the notes table: NULL while the note syncs, else
 * the JSON stop of its sync (see DatabaseService.getNoteSyncStop). Every
 * note starts NULL.
 */
export async function addNoteSyncStopped(db: DatabaseService): Promise<MigrationResult> {
  await db.addNoteSyncStoppedColumn();
  return { counts: {} };
}
