import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Adds to the NFC tool tables the medium of templates and reads, the
 * origin of reads and their masked flag. Existing rows take the defaults
 * (NFC, read, not masked) and are not rewritten.
 */
export async function addCardMedium(db: DatabaseService): Promise<MigrationResult> {
  await db.addCardMediumColumns();
  return { counts: {} };
}
