import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Creates the media library's tables (roots, albums, tracks, resume
 * positions) and their indexes. Every statement is IF NOT EXISTS: a
 * second run changes nothing and keeps the rows.
 */
export async function addMediaLibraryTables(db: DatabaseService): Promise<MigrationResult> {
  await db.createMediaLibraryTables();
  return { counts: {} };
}
