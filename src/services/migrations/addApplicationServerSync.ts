import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Adds applications.server_auto_sync and server_poll_interval_minutes, the
 * sync settings Odoo last sent, null on every existing row: Odoo has sent
 * none yet (see DatabaseService.addServerSyncColumnsToApplications).
 */
export async function addApplicationServerSync(db: DatabaseService): Promise<MigrationResult> {
  await db.addServerSyncColumnsToApplications();
  return { counts: {} };
}
