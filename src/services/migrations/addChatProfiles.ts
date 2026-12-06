import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Creates the table of the people's contact details as the server let the
 * user read them (chat_profiles), for the profile card offline. Guarded: a
 * database that already has it is left as it is.
 */
export async function addChatProfiles(db: DatabaseService): Promise<MigrationResult> {
    await db.addChatProfiles();
    return { counts: {} };
}
