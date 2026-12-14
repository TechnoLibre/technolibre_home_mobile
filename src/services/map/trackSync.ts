/**
 * The two outbox kinds that keep an Odoo `geo.track` per finished track
 * entry and server: `track.upload` creates or updates it, `track.delete`
 * removes it. A row's `noteId` is the track ENTRY id; the record is found
 * on the server by `client_uuid`, which is that entry id. `plan()` queues
 * both kinds from the notes and `track_uploads`.
 */

import { DatabaseService, OutboxOp } from "../databaseService";
import { OutboxBlockedError, OutboxService } from "../outboxService";
import { CAPABILITY_MAX_AGE_MS, CapabilityService } from "../odoo/capabilityService";
import { OdooRpcClient, OdooRpcError, SyncCredentials } from "../odoo/odooRpcClient";
import { Note, NoteEntry, NoteEntryTrackParams } from "../../models/note";
import { MapStore } from "./mapStore";
import { TrackStore } from "./trackStore";
import { trackGeoJson } from "./trackSimplify";
import { GEO_TRACK_MODEL, geoTrackValues, sendableTracks, trackSignature, trackTargets } from "./trackOdoo";
import { TrackUpload, TrackUploadStore } from "./trackUploadStore";

export const TRACK_UPLOAD = "track.upload";
export const TRACK_DELETE = "track.delete";

/** One model call on one server, inside an authenticated session. */
export type OdooCall = (model: string, method: string, args: any[], kwargs?: Record<string, any>) => Promise<any>;

/** A refusal by Odoo itself (an exception it names), as opposed to a transport failure. */
const isOdooRefusal = (e: unknown): e is OdooRpcError => e instanceof OdooRpcError && !!e.odooName;

const isTrackOp = (op: OutboxOp): boolean => op.kind === TRACK_UPLOAD || op.kind === TRACK_DELETE;

export class TrackSyncService {
    readonly uploads: TrackUploadStore;
    private readonly points: TrackStore;
    private readonly maps: MapStore;
    /**
     * Track entries of the notes forgetNoteTracks released. Entry ids are
     * never reused, so the set only grows while the app runs: plan()
     * leaves these entries alone, runUpload sends nothing for them and
     * upsert keeps no track_uploads row for them, so nothing about them
     * outlives the set.
     */
    private readonly forgotten = new Set<string>();
    /** The last plan() started: plans run one after the other. */
    private planning: Promise<number> = Promise.resolve(0);

    constructor(
        private db: DatabaseService,
        private rpc: OdooRpcClient,
        private outbox: OutboxService,
        private capabilities: CapabilityService,
        private now: () => Date = () => new Date(),
    ) {
        this.uploads = new TrackUploadStore(db);
        this.points = new TrackStore(db);
        this.maps = new MapStore(db);
        outbox.registerHandler(TRACK_UPLOAD, (creds, op) => this.runUpload(creds, op));
        outbox.registerHandler(TRACK_DELETE, (creds, op) => this.runDelete(creds, op));
    }

    /**
     * Makes the server hold the current copy of a track and resolves to its
     * geo.track id, or null when it is not sent:
     * - a signature already refused on this server sends nothing;
     * - a signature already sent resolves to the stored id, without a call;
     * - points that draw no line are recorded as refused ("no line"),
     *   without a call, the earlier remote id kept for a later delete;
     * - otherwise the record found by client_uuid is written, or one is
     *   created. A create Odoo refuses (a concurrent create of the same
     *   client_uuid answers as a constraint error) is followed by a second
     *   search: a record found then is written and adopted, none records
     *   the refusal. A write Odoo refuses records the refusal too. A
     *   transport failure is thrown and leaves the row as it was.
     * An entry forgetNoteTracks released while the call was running gets
     * no row: a row left on a live server, its entry in no note and its
     * points gone, would make a later plan() queue a delete of the copy.
     */
    async upsert(call: OdooCall, configId: string, entryId: string, p: NoteEntryTrackParams): Promise<number | null> {
        const row = await this.uploads.get(entryId, configId);
        const sig = trackSignature(p);
        if (row?.refusedSig === sig) return null;
        if (row?.sig === sig && row.remoteId) return row.remoteId;

        const toleranceM = await this.maps.getTrackSimplifyM();
        const geometry = trackGeoJson(await this.points.listPoints(entryId), toleranceM);
        const save = async (r: TrackUpload): Promise<void> => {
            if (!this.forgotten.has(entryId)) await this.uploads.put(r);
        };
        const refuse = async (error: string, remoteId: number | null = null): Promise<null> => {
            await save({
                entryId, configId,
                remoteId: remoteId ?? row?.remoteId ?? null,
                sig: row?.sig ?? null,
                refusedSig: sig,
                error,
                updatedAt: this.now().toISOString(),
            });
            return null;
        };
        if (geometry.coordinates.length === 0) return refuse("no line");

        const values = geoTrackValues(entryId, p, geometry, toleranceM);
        const write = async (id: number): Promise<boolean> => {
            try {
                await call(GEO_TRACK_MODEL, "write", [[id], values]);
                return true;
            } catch (e: unknown) {
                if (!isOdooRefusal(e)) throw e;
                await refuse(e.message, id);
                return false;
            }
        };

        let id = await this.findRemote(call, entryId);
        if (id !== null) {
            if (!(await write(id))) return null;
        } else {
            try {
                id = Number(await call(GEO_TRACK_MODEL, "create", [values]));
            } catch (e: unknown) {
                if (!isOdooRefusal(e)) throw e;
                const crossed = await this.findRemote(call, entryId);
                if (crossed === null) return refuse(e.message);
                if (!(await write(crossed))) return null;
                id = crossed;
            }
        }
        await save({
            entryId, configId, remoteId: id, sig, refusedSig: null, error: null,
            updatedAt: this.now().toISOString(),
        });
        return id;
    }

    /**
     * Queues the outbox rows that bring each live server in line with the
     * notes, and resolves to the number queued. Never throws: an error is
     * a warning and resolves to the rows queued before it. Two calls never
     * overlap, so one never queues a row the other is queuing.
     *
     * - No live server, unreadable notes, or neither a track entry in any
     *   note nor a `track_uploads` row: nothing is queued.
     * - Deletions, whatever the upload setting: a row of a live server
     *   whose entry is in no note (an archived note holds its entries) and
     *   has no stored point gets one `track.delete`, and its queued
     *   uploads there are cancelled. A point count that cannot be read
     *   counts as points stored. An upload left for such an entry without
     *   a row is cancelled; one already tried (attempts > 0) may have
     *   created the record, so a delete is queued for it first. A running
     *   row is never cancelled.
     * - Uploads, only with the setting on: each sendable track goes to the
     *   live servers of its note's links, or else to the first live
     *   server, unless that server is known for less than
     *   CAPABILITY_MAX_AGE_MS to lack geo.track, its row already holds
     *   that signature as sent or refused, or an upload is queued there.
     *
     * Entries forgetNoteTracks released are skipped in both passes: their
     * note is being deleted and its Odoo copies stay.
     */
    plan(): Promise<number> {
        const run = this.planning.catch(() => 0).then(() => this.planNow());
        this.planning = run;
        return run;
    }

    private async planNow(): Promise<number> {
        let queued = 0;
        try {
            const live = [...await this.db.getLiveSyncConfigIds()];
            if (live.length === 0) return 0;
            const notes = await this.db.getAllNotes();
            const rows = await this.uploads.list();
            const held = new Set<string>();
            for (const note of notes) {
                for (const e of note.entries) if (e.type === "track") held.add(e.id);
            }
            if (held.size === 0 && rows.length === 0) return 0;

            const ops = new Map<string, OutboxOp[]>();
            for (const configId of live) {
                ops.set(configId, (await this.db.getOutboxOpsForConfig(configId)).filter(isTrackOp));
            }
            const has = (configId: string, entryId: string, kind: string) =>
                ops.get(configId)!.some((op) => op.noteId === entryId && op.kind === kind);
            const queue = async (entryId: string, configId: string, kind: string, params: Record<string, any>) => {
                ops.get(configId)!.push(await this.outbox.enqueue({ noteId: entryId, configId, kind, params }));
                queued++;
            };
            const cancel = async (configId: string, op: OutboxOp) => {
                await this.outbox.cancel(op.id);
                ops.set(configId, ops.get(configId)!.filter((o) => o.id !== op.id));
            };
            const gone = new Map<string, boolean>();
            /** Whether the entry is in no note and has no stored point. */
            const isGone = async (entryId: string): Promise<boolean> => {
                if (held.has(entryId) || this.forgotten.has(entryId)) return false;
                if (!gone.has(entryId)) {
                    gone.set(entryId, await this.points.lastSeq(entryId).then((seq) => seq === -1, () => false));
                }
                return gone.get(entryId)!;
            };

            const liveSet = new Set(live);
            const rowOf = new Map(rows.map((r) => [`${r.entryId}|${r.configId}`, r]));
            for (const row of rows) {
                if (!liveSet.has(row.configId) || !(await isGone(row.entryId))) continue;
                for (const op of [...ops.get(row.configId)!]) {
                    if (op.noteId === row.entryId && op.kind === TRACK_UPLOAD && op.status !== "running") {
                        await cancel(row.configId, op);
                    }
                }
                if (!has(row.configId, row.entryId, TRACK_DELETE)) {
                    await queue(row.entryId, row.configId, TRACK_DELETE, {});
                }
            }
            for (const configId of live) {
                for (const op of [...ops.get(configId)!]) {
                    if (op.kind !== TRACK_UPLOAD || op.status === "running") continue;
                    if (rowOf.has(`${op.noteId}|${configId}`) || !(await isGone(op.noteId))) continue;
                    if (op.attempts > 0 && !has(configId, op.noteId, TRACK_DELETE)) {
                        await queue(op.noteId, configId, TRACK_DELETE, {});
                    }
                    await cancel(configId, op);
                }
            }

            if (!(await this.maps.getTrackUploadEnabled())) return queued;
            const lacking = new Map<string, boolean>();
            const lacksGeoTrack = async (configId: string): Promise<boolean> => {
                if (!lacking.has(configId)) {
                    const cap = await this.capabilities.cached(configId, GEO_TRACK_MODEL);
                    lacking.set(configId, !!cap && !cap.exists
                        && this.now().getTime() - new Date(cap.probedAt).getTime() < CAPABILITY_MAX_AGE_MS);
                }
                return lacking.get(configId)!;
            };
            for (const note of notes) {
                const entries = sendableTracks(note).filter((e) => !this.forgotten.has(e.id));
                if (entries.length === 0) continue;
                const targets = trackTargets(await this.db.getLiveLinkConfigIds(note.id), live);
                for (const entry of entries) {
                    const sig = trackSignature(entry.params as NoteEntryTrackParams);
                    for (const configId of targets) {
                        if (await lacksGeoTrack(configId)) continue;
                        const row = rowOf.get(`${entry.id}|${configId}`);
                        if (row && (row.sig === sig || row.refusedSig === sig)) continue;
                        if (has(configId, entry.id, TRACK_UPLOAD)) continue;
                        await queue(entry.id, configId, TRACK_UPLOAD, { noteId: note.id });
                    }
                }
            }
            return queued;
        } catch (e: unknown) {
            console.warn("[track] upload plan failed:", e);
            return queued;
        }
    }

    /**
     * Before-delete hook of a whole note: forgets its track entries. Their
     * `track_uploads` rows are removed and their queued `track.upload` and
     * `track.delete` rows, on every live server, cancelled unless running.
     * Nothing is queued and no server is called: the Odoo copies stay,
     * tied to their task or opportunity, as a deleted note leaves every
     * other remote record. Never throws: an error is a warning.
     */
    async forgetNoteTracks(note: Note): Promise<void> {
        const ids = new Set(note.entries.filter((e) => e.type === "track").map((e) => e.id));
        if (ids.size === 0) return;
        // Before any await: a plan or a drain running meanwhile already skips them
        for (const id of ids) this.forgotten.add(id);
        try {
            for (const id of ids) await this.uploads.deleteEntry(id);
            for (const configId of await this.db.getLiveSyncConfigIds()) {
                for (const op of await this.db.getOutboxOpsForConfig(configId)) {
                    if (isTrackOp(op) && ids.has(op.noteId) && op.status !== "running") await this.outbox.cancel(op.id);
                }
            }
        } catch (e: unknown) {
            console.warn("[track] tracks of a deleted note not forgotten:", e);
        }
    }

    /** The id of the geo.track whose client_uuid is entryId, or null. */
    private async findRemote(call: OdooCall, entryId: string): Promise<number | null> {
        const found = await call(GEO_TRACK_MODEL, "search_read", [], {
            domain: [["client_uuid", "=", entryId]], fields: ["id"], limit: 1,
        });
        return Array.isArray(found) && found.length > 0 ? found[0].id : null;
    }

    private callFor(odooUrl: string, sessionId: string): OdooCall {
        return (model, method, args, kwargs = {}) =>
            this.rpc.jsonRpc(odooUrl, sessionId, model, method, args, kwargs);
    }

    /** The track entry of that id in any note, archived ones included, or null. */
    private async findEntry(entryId: string): Promise<NoteEntry | null> {
        for (const note of await this.db.getAllNotes()) {
            const entry = note.entries.find((e) => e.id === entryId && e.type === "track");
            if (entry) return entry;
        }
        return null;
    }

    /**
     * A `track.upload` row: ends with nothing sent when the upload setting
     * is off, the entry belongs to a note being deleted (forgetNoteTracks),
     * is in no note or is not done, or the server has no geo.track model;
     * fails (retried) when the model could not be probed; otherwise
     * upserts the track.
     */
    private async runUpload(creds: SyncCredentials, op: OutboxOp): Promise<void> {
        await this.outbox.attempt(op.id, async () => {
            if (this.forgotten.has(op.noteId)) return;
            if (!(await this.maps.getTrackUploadEnabled())) return;
            const entry = await this.findEntry(op.noteId);
            if (!entry) return;
            const p = entry.params as NoteEntryTrackParams;
            if (p.state !== "done") return;
            const cap = await this.capabilities.ensure(creds, GEO_TRACK_MODEL, { online: true });
            if (!cap) throw new Error("geo.track not probed");
            if (!cap.exists) return;
            await this.rpc.callWithRpc(creds, (sessionId) =>
                this.upsert(this.callFor(creds.odooUrl, sessionId), op.configId, op.noteId, p));
        });
    }

    /**
     * A `track.delete` row: ends with nothing sent when the entry is in a
     * note again; fails (retried) when geo.track could not be probed;
     * forgets the upload on a server without the model; otherwise unlinks
     * the record found by client_uuid, if any, then forgets the upload. An
     * unlink Odoo refuses blocks the row, the upload row kept.
     */
    private async runDelete(creds: SyncCredentials, op: OutboxOp): Promise<void> {
        await this.outbox.attempt(op.id, async () => {
            if (await this.findEntry(op.noteId)) return;
            const cap = await this.capabilities.ensure(creds, GEO_TRACK_MODEL, { online: true });
            if (!cap) throw new Error("geo.track not probed");
            if (cap.exists) {
                await this.rpc.callWithRpc(creds, async (sessionId) => {
                    const call = this.callFor(creds.odooUrl, sessionId);
                    const id = await this.findRemote(call, op.noteId);
                    if (id === null) return;
                    try {
                        await call(GEO_TRACK_MODEL, "unlink", [[id]]);
                    } catch (e: unknown) {
                        if (isOdooRefusal(e)) {
                            throw new OutboxBlockedError(e.message, "refused", [], TRACK_DELETE, op.id);
                        }
                        throw e;
                    }
                });
            }
            await this.uploads.delete(op.noteId, op.configId);
        });
    }
}
