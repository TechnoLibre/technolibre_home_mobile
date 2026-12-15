/**
 * Brings track entries back in line with the native recorder after the app
 * was away: killed by the system, sent to the background, or stopped from
 * the recorder's notification.
 *
 * The recorder keeps every kept point in its journal until the app
 * acknowledges it, so the journal holds whatever the app missed. An entry
 * that is not `done` while the recorder no longer records it is closed at
 * its last point; it is never left empty or open.
 */

import { Events } from "../../constants/events";
import type { Note, NoteEntryTrackParams } from "../../models/note";
import type { TrackRecorderApi, TrackRecorderState } from "../../plugins/trackRecorderPlugin";
import type { TrackStore } from "./trackStore";
import { summarize } from "./trackStore";
import { computeStats, TrackPoint } from "./trackStats";

export interface ReconcileInput {
    entry: NoteEntryTrackParams & { id: string };
    /** Points still in the native journal of the entry. */
    journal: TrackPoint[];
    /** Points of the entry in `track_points`. */
    stored: TrackPoint[];
    recorder: { state: TrackRecorderState; entryId: string | null };
}

export interface ReconcileResult {
    /** Journal points not stored yet, one per seq, in seq order. */
    toAppend: TrackPoint[];
    /** The entry's params, summarised over the stored and appended points. */
    params: NoteEntryTrackParams;
    /** Highest seq read from the journal; null when the journal is empty. */
    ackUpTo: number | null;
}

/**
 * Pure. The summary is recomputed from every point. An entry not `done`
 * whose recorder is idle or busy with another entry becomes `done`, with
 * `endedAt` the time of its last point, or `startedAt` when it has none.
 * The entry the recorder is busy with keeps its state.
 */
export function reconcile(input: ReconcileInput): ReconcileResult {
    const { entry, journal, stored, recorder } = input;
    const seen = new Set(stored.map((p) => p.seq));
    const toAppend: TrackPoint[] = [];
    let ackUpTo: number | null = null;
    for (const p of journal) {
        if (ackUpTo === null || p.seq > ackUpTo) ackUpTo = p.seq;
        if (seen.has(p.seq)) continue;
        seen.add(p.seq);
        toAppend.push(p);
    }
    toAppend.sort((a, b) => a.seq - b.seq);

    const all = [...stored, ...toAppend].sort((a, b) => a.seq - b.seq);
    const { id: _id, ...current } = entry;
    let params = summarize(current, computeStats(all), all.length);
    const live = recorder.state !== "idle" && recorder.entryId === entry.id;
    if (params.state !== "done" && !live) {
        params = {
            ...params,
            state: "done",
            endedAt: all.length ? all[all.length - 1].t : params.startedAt,
        };
    }
    return { toAppend, params, ackUpTo };
}

export interface ReconcileDeps {
    recorder: Pick<TrackRecorderApi, "status" | "readJournal" | "ackJournal">;
    store: Pick<TrackStore, "listPoints" | "appendPoints">;
    notes: {
        getNotes(): Promise<Note[]>;
        crud: { edit(noteId: string, note: Note): Promise<unknown> };
    };
}

export interface ReconcileOptions {
    /** Only this entry. */
    entryId?: string;
}

export interface TrackChange {
    noteId: string;
    entryId: string;
    params: NoteEntryTrackParams;
}

/**
 * Triggers Events.TRACK_FINISHED ({ entryId }) on bus for each change that
 * leaves its entry `done`, in order; the other changes announce nothing.
 * The listener (NotificationService) flushes the outbox, which plans the
 * finished track's upload.
 */
export function announceFinished(changes: TrackChange[], bus: { trigger(name: string, payload?: any): void }): void {
    for (const c of changes) {
        if (c.params.state === "done") bus.trigger(Events.TRACK_FINISHED, { entryId: c.entryId });
    }
}

/** Entries drained by a live session, with the number of owners of each. */
const owners = new Map<string, number>();

/**
 * Marks `entryId` as drained by a live session (the Maps screen), or as
 * being started, until the returned function runs. `reconcileTracks` skips
 * an owned entry: a second reader acknowledging its journal would store the
 * points without the session seeing them, so the session's line and summary
 * would miss them; and an entry saved before `TrackRecorder.start` settles
 * would read as orphaned to a status taken meanwhile and be closed.
 */
export function ownTrack(entryId: string): () => void {
    owners.set(entryId, (owners.get(entryId) ?? 0) + 1);
    let released = false;
    return () => {
        if (released) return;
        released = true;
        const n = (owners.get(entryId) ?? 1) - 1;
        if (n > 0) owners.set(entryId, n);
        else owners.delete(entryId);
    };
}

export function isTrackOwned(entryId: string): boolean {
    return owners.has(entryId);
}

/** Tail of the reconciliation runs: each run starts once the previous one ends. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Reconciles every track entry not `done` and not owned by a live session
 * (narrowed by `options`): stores its journal points, acknowledges the
 * journal once they are stored, and writes the new params into its note
 * when they differ. The recorder status is read per entry, after the
 * ownership check. The entry the recorder is busy with keeps its state and
 * gets its journal drained and its summary refreshed. An entry whose read
 * or write fails is left as it was, journal included, for the next call;
 * a note whose edit fails reports no change. Runs one at a time. Resolves
 * to the entries whose params were written.
 */
export function reconcileTracks(
    deps: ReconcileDeps,
    options: ReconcileOptions = {},
): Promise<TrackChange[]> {
    const run = queue.then(() => reconcileOnce(deps, options));
    queue = run.catch(() => undefined);
    return run;
}

async function reconcileOnce(deps: ReconcileDeps, options: ReconcileOptions): Promise<TrackChange[]> {
    const changes: TrackChange[] = [];
    for (const note of await deps.notes.getNotes()) {
        const noteChanges: TrackChange[] = [];
        const entries = [];
        for (const e of note.entries) {
            const p = e.params as NoteEntryTrackParams;
            const wanted = e.type === "track"
                && p.state !== "done"
                && (!options.entryId || options.entryId === e.id)
                && !isTrackOwned(e.id);
            if (!wanted) {
                entries.push(e);
                continue;
            }
            try {
                // Read once the entry is known unowned: a starter owns its
                // entry until the recorder runs it, so this status sees that
                // start and the fresh entry is not closed as an orphan.
                const { state, entryId: liveId } = await deps.recorder.status();
                const recorder = { state, entryId: liveId };
                const { points: journal } = await deps.recorder.readJournal({ entryId: e.id });
                const stored = await deps.store.listPoints(e.id);
                const r = reconcile({ entry: { ...p, id: e.id }, journal, stored, recorder });
                if (r.toAppend.length) await deps.store.appendPoints(e.id, r.toAppend);
                if (r.ackUpTo !== null) await deps.recorder.ackJournal({ entryId: e.id, upToSeq: r.ackUpTo });
                if (JSON.stringify(r.params) === JSON.stringify(p)) {
                    entries.push(e);
                    continue;
                }
                entries.push({ ...e, params: r.params });
                noteChanges.push({ noteId: note.id, entryId: e.id, params: r.params });
            } catch (err) {
                console.warn("[track] reconcile failed for an entry:", err);
                entries.push(e);
            }
        }
        if (!noteChanges.length) continue;
        try {
            if (await deps.notes.crud.edit(note.id, { ...note, entries }) !== false) changes.push(...noteChanges);
        } catch (err) {
            console.warn("[track] reconcile could not write a note:", err);
        }
    }
    return changes;
}

export interface DiscardDeps {
    recorder: Pick<TrackRecorderApi, "status" | "stop" | "readJournal" | "ackJournal">;
    store: Pick<TrackStore, "deletePoints">;
}

/**
 * Forgets the points of a deleted track entry: stops the recorder when it
 * is busy with the entry, empties the entry's journal, then deletes its
 * stored points, so no location history of the entry stays on the phone.
 */
export async function discardTrack(entryId: string, deps: DiscardDeps): Promise<void> {
    const status = await deps.recorder.status();
    if (status.state !== "idle" && status.entryId === entryId) await deps.recorder.stop();
    const { points } = await deps.recorder.readJournal({ entryId });
    if (points.length) {
        const upToSeq = points.reduce((max, p) => Math.max(max, p.seq), points[0].seq);
        await deps.recorder.ackJournal({ entryId, upToSeq });
    }
    await deps.store.deletePoints(entryId);
}

/**
 * Discards every track entry of `note`, which is about to be deleted. An
 * entry whose discard fails is reported and the others still run.
 */
export async function discardNoteTracks(note: Note, deps: DiscardDeps): Promise<void> {
    for (const e of note.entries) {
        if (e.type !== "track") continue;
        try {
            await discardTrack(e.id, deps);
        } catch (err) {
            console.warn("[track] discard failed for an entry:", err);
        }
    }
}

export interface BootDeps extends ReconcileDeps {
    recorder: ReconcileDeps["recorder"] & DiscardDeps["recorder"];
    store: ReconcileDeps["store"] & DiscardDeps["store"] & Pick<TrackStore, "deletePointsNotIn">;
}

/**
 * The startup pass, before any screen reads a track. A recording whose entry
 * no longer exists is stopped and its journal and points discarded; every
 * open entry is reconciled; the stored points of entries that no longer
 * exist are deleted. The notes are read once.
 */
export async function reconcileAtBoot(deps: BootDeps): Promise<TrackChange[]> {
    const notes = await deps.notes.getNotes();
    const trackIds = notes.flatMap((n) => n.entries.filter((e) => e.type === "track").map((e) => e.id));
    const status = await deps.recorder.status();
    if (status.state !== "idle" && status.entryId && !trackIds.includes(status.entryId)) {
        await discardTrack(status.entryId, deps)
            .catch((err) => console.warn("[track] orphan recording not discarded:", err));
    }
    const changes = await reconcileTracks({
        recorder: deps.recorder,
        store: deps.store,
        notes: { getNotes: async () => notes, crud: deps.notes.crud },
    });
    await deps.store.deletePointsNotIn(trackIds);
    return changes;
}
