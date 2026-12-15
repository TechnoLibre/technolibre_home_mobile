import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Adds to the notes table their creation and modification dates. The
 * notes already stored keep both null: the app shows them as unknown.
 */
export async function addNoteDates(db: DatabaseService): Promise<MigrationResult> {
  await db.addDatesToNotes();
  return { counts: {} };
}
