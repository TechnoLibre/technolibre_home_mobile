import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Adds pulled_changes to the notes table: NULL until a sync brings a
 * change from Odoo into the note, then the JSON of what it changed (see
 * DatabaseService.getNotePulledChanges), cleared when the note is opened.
 * Every note starts NULL.
 */
export async function addNotePulledChanges(db: DatabaseService): Promise<MigrationResult> {
  await db.addNotePulledChangesColumn();
  return { counts: {} };
}
