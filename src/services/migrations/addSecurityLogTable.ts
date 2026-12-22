import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Creates security_log, the security log's entries (see
 * DatabaseService.createSecurityLogTable). Starts empty.
 */
export async function addSecurityLogTable(db: DatabaseService): Promise<MigrationResult> {
    await db.createSecurityLogTable();
    return { counts: {} };
}
