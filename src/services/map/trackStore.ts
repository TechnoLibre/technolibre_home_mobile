/**
 * Storage of the points of track entries in the `track_points` table, and
 * the summary a track entry keeps of them.
 *
 * A point is keyed by (entry_id, seq): writing the same seq twice keeps the
 * first copy, so a point delivered both live and from the native journal is
 * stored once.
 */

import { DatabaseService } from "../databaseService";
import { NoteEntryTrackParams } from "../../models/note";
import { TrackPoint, TrackStats } from "./trackStats";

const COLUMNS = ["entry_id", "seq", "t", "lat", "lon", "alt", "acc", "speed", "segment"];

/**
 * Rows per INSERT statement: 100 rows of 9 values stay under 999 bound
 * parameters, the lowest limit SQLite builds ship with.
 */
const ROWS_PER_INSERT = 100;

const rowToPoint = (row: any): TrackPoint => ({
    seq: row.seq,
    t: row.t,
    lat: row.lat,
    lon: row.lon,
    alt: row.alt ?? null,
    acc: row.acc,
    speed: row.speed ?? null,
    segment: row.segment,
});

export class TrackStore {
    constructor(private db: DatabaseService) {}

    /** Inserts the points not stored yet; resolves to how many were new. */
    async appendPoints(entryId: string, points: TrackPoint[]): Promise<number> {
        let inserted = 0;
        const tuple = `(${COLUMNS.map(() => "?").join(", ")})`;
        for (let i = 0; i < points.length; i += ROWS_PER_INSERT) {
            const chunk = points.slice(i, i + ROWS_PER_INSERT);
            const values = chunk.flatMap((p) => [
                entryId, p.seq, p.t, p.lat, p.lon, p.alt, p.acc, p.speed, p.segment,
            ]);
            inserted += await this.db.rawRun(
                `INSERT OR IGNORE INTO track_points (${COLUMNS.join(", ")}) VALUES `
                    + chunk.map(() => tuple).join(", "),
                values,
            );
        }
        return inserted;
    }

    /** Points of one entry in recording order. */
    async listPoints(entryId: string): Promise<TrackPoint[]> {
        const rows = await this.db.rawQuery(
            `SELECT ${COLUMNS.join(", ")} FROM track_points WHERE entry_id = ? ORDER BY seq`,
            [entryId],
        );
        return rows.map(rowToPoint);
    }

    /** Highest stored seq of an entry, -1 when it has no point. */
    async lastSeq(entryId: string): Promise<number> {
        const rows = await this.db.rawQuery(
            "SELECT seq FROM track_points WHERE entry_id = ? ORDER BY seq DESC LIMIT 1",
            [entryId],
        );
        return rows.length ? rows[0].seq : -1;
    }

    async deletePoints(entryId: string): Promise<void> {
        await this.db.rawRun("DELETE FROM track_points WHERE entry_id = ?", [entryId]);
    }

    /**
     * Deletes the points of every entry outside `entryIds` (points left by
     * deleted entries); resolves to the number of points removed.
     */
    async deletePointsNotIn(entryIds: string[]): Promise<number> {
        const marks = entryIds.map(() => "?").join(", ");
        return this.db.rawRun(
            `DELETE FROM track_points WHERE entry_id NOT IN (${marks})`,
            entryIds,
        );
    }
}

/**
 * New track params carrying `stats` and `pointCount`. Name, state and the
 * recording's start and end times are left as they are: they follow the
 * user's actions, not the points.
 */
export function summarize(
    params: NoteEntryTrackParams,
    stats: TrackStats,
    pointCount: number,
): NoteEntryTrackParams {
    return {
        ...params,
        distanceM: stats.distanceM,
        elapsedS: stats.elapsedS,
        movingS: stats.movingS,
        pointCount,
        bbox: stats.bbox,
    };
}
