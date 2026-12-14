import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Creates track_uploads: per track entry and server, the geo.track it was
 * sent as and the signature sent or refused (see
 * DatabaseService.createTrackUploadsTable). Starts empty.
 */
export async function addTrackUploadsTable(db: DatabaseService): Promise<MigrationResult> {
    await db.createTrackUploadsTable();
    return { counts: {} };
}
