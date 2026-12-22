import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Creates security_tls_seen, the certificate last accepted per server
 * (see DatabaseService.createSecurityTlsSeenTable). Starts empty: the
 * first check of each server sets its reference.
 */
export async function addSecurityTlsSeenTable(db: DatabaseService): Promise<MigrationResult> {
    await db.createSecurityTlsSeenTable();
    return { counts: {} };
}
