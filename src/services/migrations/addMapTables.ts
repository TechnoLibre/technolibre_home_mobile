import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";

/**
 * Creates the tables of the maps feature: track_points, map_sources and
 * map_zones (see DatabaseService.createMapTables).
 */
export async function addMapTables(db: DatabaseService): Promise<MigrationResult> {
    await db.createMapTables();
    return { counts: {} };
}
