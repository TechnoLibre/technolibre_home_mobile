/**
 * The points of the track being recorded, as the app holds them in memory.
 *
 * A point reaches the app twice at most: as a live `point` event, and again
 * from the native journal when it is drained. The session remembers every
 * seq it has taken, so each point is drawn and stored once.
 */

import type { TrackRecorderApi } from "../../plugins/trackRecorderPlugin";
import type { TrackStore } from "./trackStore";
import { computeStats, TrackPoint, TrackStats } from "./trackStats";

export class TrackSession {
    private bySeq = new Map<number, TrackPoint>();
    private sorted: TrackPoint[] | null = null;
    private cachedStats: TrackStats | null = null;

    /** `initial` (the stored points) counts as seen. */
    constructor(readonly entryId: string, initial: TrackPoint[]) {
        this.ingest(initial);
    }

    /**
     * The points whose seq is new, in input order, the first of each seq
     * only. The session is left unchanged.
     */
    unseen(points: TrackPoint[]): TrackPoint[] {
        const seen = new Set<number>();
        return points.filter((p) => {
            if (this.bySeq.has(p.seq) || seen.has(p.seq)) return false;
            seen.add(p.seq);
            return true;
        });
    }

    /** Takes the points whose seq is new and returns them, in input order. */
    ingest(points: TrackPoint[]): TrackPoint[] {
        const fresh = this.unseen(points);
        for (const p of fresh) this.bySeq.set(p.seq, p);
        if (fresh.length) {
            this.sorted = null;
            this.cachedStats = null;
        }
        return fresh;
    }

    /** Every point taken, in seq order. */
    get points(): TrackPoint[] {
        if (!this.sorted) this.sorted = [...this.bySeq.values()].sort((a, b) => a.seq - b.seq);
        return this.sorted;
    }

    get stats(): TrackStats {
        if (!this.cachedStats) this.cachedStats = computeStats(this.points);
        return this.cachedStats;
    }
}

export interface DrainDeps {
    recorder: Pick<TrackRecorderApi, "readJournal" | "ackJournal">;
    store: Pick<TrackStore, "appendPoints">;
}

/**
 * Takes `extra` (points from live events) and the journal of the session's
 * entry, stores the new ones, then acknowledges the journal up to the
 * highest seq read. The recorder journals a point before emitting it, so
 * every journal point at or below that seq is stored once this resolves;
 * a seq skipped by the live events stays in the journal until then.
 * Resolves to the points new to the session.
 *
 * The session takes the new points only once they are stored. When the
 * write rejects, the session and the journal are left as they were, so
 * the next drain stores the same points again before acknowledging them.
 */
export async function drainJournal(
    session: TrackSession,
    extra: TrackPoint[],
    deps: DrainDeps,
): Promise<TrackPoint[]> {
    const entryId = session.entryId;
    const { points: journal } = await deps.recorder.readJournal({ entryId });
    const read = [...extra, ...journal];
    const fresh = session.unseen(read);
    if (fresh.length) await deps.store.appendPoints(entryId, fresh);
    session.ingest(fresh);
    if (read.length) {
        const upToSeq = Math.max(...read.map((p) => p.seq));
        await deps.recorder.ackJournal({ entryId, upToSeq });
    }
    return fresh;
}
