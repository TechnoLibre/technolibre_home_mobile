/**
 * The two outbox kinds that keep an Odoo `geo.track` per finished track
 * entry and server: `track.upload` creates or updates it, `track.delete`
 * removes it. A row's `noteId` is the track ENTRY id; the record is found
 * on the server by `client_uuid`, which is that entry id. `plan()` queues
 * both kinds from the notes and `track_uploads`.
 */

import { t } from "../../i18n";
import { DatabaseService, OutboxOp, ServerCapability } from "../databaseService";
import { OutboxBlockedError, OutboxService } from "../outboxService";
import { CAPABILITY_ABSENT_MAX_AGE_MS, CapabilityService, knownAbsent } from "../odoo/capabilityService";
import { readSyncAllTarget } from "../syncAllNotes";
import { OdooRpcClient, OdooRpcError, SyncCredentials } from "../odoo/odooRpcClient";
import { Note, NoteEntry, NoteEntryTrackParams } from "../../models/note";
import { MapStore } from "./mapStore";
import { TrackStore } from "./trackStore";
import { trackGeoJson } from "./trackSimplify";
import {
    GEO_TRACK_MODEL, TRACK_LINK_FIELD, TrackHold, geoTrackValues, sendableTracks, trackHold, trackHolds,
    trackSignature, trackTargets,
} from "./trackOdoo";
import { TrackUpload, TrackUploadStore } from "./trackUploadStore";

export const TRACK_UPLOAD = "track.upload";
export const TRACK_DELETE = "track.delete";

/**
 * lastError of a track row whose server could not be reached before
 * geo.track was probed: the row stays failed and is retried as usual;
 * the why sheet reads it as « Serveur injoignable ».
 */
export const TRACK_UNREACHABLE = "server unreachable";

/**
 * An outbox row's lastError as the user reads it: TRACK_UNREACHABLE reads
 * « Serveur injoignable » (track.why.unreachable), any other as stored.
 */
export function trackErrorText(error: string | null): string {
    if (error === TRACK_UNREACHABLE) return t("track.why.unreachable");
    return error ?? "";
}

/**
 * blockedReason of a track row whose server refused the connection before
 * geo.track was probed (a login refused, an HTTP or server error), its
 * lastError the server's message: the row waits for a recheck that
 * reaches the server (recheck) or « Envoyer maintenant » (sendNow).
 */
export const TRACK_SERVER_REFUSED = "server_refused";

/** One model call on one server, inside an authenticated session. */
export type OdooCall = (model: string, method: string, args: any[], kwargs?: Record<string, any>) => Promise<any>;

/** A refusal by Odoo itself (an exception it names), as opposed to a transport failure. */
const isOdooRefusal = (e: unknown): e is OdooRpcError => e instanceof OdooRpcError && !!e.odooName;

const isTrackOp = (op: OutboxOp): boolean => op.kind === TRACK_UPLOAD || op.kind === TRACK_DELETE;

/** The class of an error, safe for a log: Odoo's exception name, else the error's name, else its type. */
export function errorClass(e: unknown): string {
    if (isOdooRefusal(e)) return e.odooName!;
    if (e instanceof Error) return e.name;
    return typeof e;
}

/** One logcat line « [track] <text> »: never an entry id, a server, a login or an Odoo message. */
function warnTrack(text: string): void {
    console.warn(`[track] ${text}`);
}

/** track_uploads.error of points that draw no line: a refusal by the phone, not by Odoo. */
const NO_LINE = "no line";

/**
 * Keeps each server's geo.track copies in line with the notes' tracks.
 *
 * A track can be held back from Odoo. Its hold is trackHold of the
 * entry's params (odooHold) with its note's stop (noteStops), every
 * decision here reading it that way: a held track is never uploaded nor
 * written; held "keep", its copy stays as the server holds it, still tied
 * to its task or opportunity; held "remove", its copy is deleted on every
 * live server, as the copy of an entry that left its note, and detached
 * from the records it was tied to.
 *
 * Each row that ends unsent, fails or is refused writes one console.warn
 * line (warnTrack), for a diagnosis by logcat on a debug build; the line
 * names the stage and the cause, never the entry, the server or Odoo's
 * message. Entries a note deletion released end silently.
 */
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
    /**
     * Track entries of the notes deleteNoteTracks is deleting everywhere,
     * for the app's lifetime (entry ids are never reused): plan() queues no
     * upload for them, runUpload sends nothing for them, and runDelete
     * unlinks their copy even while their note is still stored.
     */
    private readonly deleting = new Set<string>();
    /**
     * Whether a model has geo_track_ids, by `configId|model`, and when it
     * was asked (epoch milliseconds). A field found holds until recheck();
     * a missing one is asked again past CAPABILITY_ABSENT_MAX_AGE_MS, as a
     * module probe is, or at recheck().
     */
    private readonly linkFields = new Map<string, { has: boolean; at: number }>();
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
     *   the refusal. A search or a write Odoo refuses records the refusal
     *   too, with Odoo's message: a user outside the geo.track group gets
     *   an AccessError on the search itself. A refusal is never retried
     *   on its own (plan() skips its signature); sendNow and recheck()
     *   drop it. A transport failure is thrown and leaves the row as it
     *   was, for the outbox to retry.
     * An entry forgetNoteTracks released while the call was running gets
     * no row: a row left on a live server, its entry in no note and its
     * points gone, would make a later plan() queue a delete of the copy.
     */
    async upsert(call: OdooCall, configId: string, entryId: string, p: NoteEntryTrackParams): Promise<number | null> {
        const row = await this.uploads.get(entryId, configId);
        const sig = trackSignature(p);
        // Silent: the refusal warned once when recorded, and linkTracks
        // calls upsert again at every push of the note.
        if (row?.refusedSig === sig) return null;
        if (row?.sig === sig && row.remoteId) return row.remoteId;

        const toleranceM = await this.maps.getTrackSimplifyM();
        const geometry = trackGeoJson(await this.points.listPoints(entryId), toleranceM);
        const save = async (r: TrackUpload): Promise<void> => {
            if (!this.forgotten.has(entryId)) await this.uploads.put(r);
        };
        /** Records a refusal by Odoo (cause), or by the phone (null: points that draw no line). */
        const refuse = async (cause: OdooRpcError | null, remoteId: number | null = null): Promise<null> => {
            warnTrack(cause ? `upload refused by Odoo: ${cause.odooName}` : "upload not sent: fewer than two points");
            await save({
                entryId, configId,
                remoteId: remoteId ?? row?.remoteId ?? null,
                sig: row?.sig ?? null,
                refusedSig: sig,
                error: cause ? cause.message : NO_LINE,
                updatedAt: this.now().toISOString(),
            });
            return null;
        };
        if (geometry.coordinates.length === 0) return refuse(null);

        const values = geoTrackValues(entryId, p, geometry, toleranceM);
        const write = async (id: number): Promise<boolean> => {
            try {
                await call(GEO_TRACK_MODEL, "write", [[id], values]);
                return true;
            } catch (e: unknown) {
                if (!isOdooRefusal(e)) throw e;
                await refuse(e, id);
                return false;
            }
        };

        /** findRemote; undefined once a search Odoo refuses is recorded. */
        const find = async (): Promise<number | null | undefined> => {
            try {
                return await this.findRemote(call, entryId);
            } catch (e: unknown) {
                if (!isOdooRefusal(e)) throw e;
                await refuse(e);
                return undefined;
            }
        };

        let id = await find();
        if (id === undefined) return null;
        if (id !== null) {
            if (!(await write(id))) return null;
        } else {
            try {
                id = Number(await call(GEO_TRACK_MODEL, "create", [values]));
            } catch (e: unknown) {
                if (!isOdooRefusal(e)) throw e;
                const crossed = await find();
                if (crossed === undefined) return null;
                if (crossed === null) return refuse(e);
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
     * Ties the note's sendable tracks to one linked record (a project.task
     * or crm.lead) through its geo_track_ids, and resolves to whether the
     * server stays pending for them. Never throws.
     *
     * - A link with neither a sendable track nor a tied one makes no call;
     *   a leftover trackError is dropped.
     * - A model without geo_track_ids (fields_get, cached per configId and
     *   model by hasLinkField) is left alone, nothing stored.
     * - A tied track no longer sendable (gone from the note, unfinished,
     *   or held "remove") is detached with command 3, its trackError
     *   dropped; the geo.track itself is never unlinked here. A tied
     *   track held "keep" stays tied and is not upserted: no call at all.
     * - Each sendable track is upserted whatever the upload setting, then
     *   tied with command 4 (3 then 4 when it was tied to another id). A
     *   tie Odoo refuses is checked by client_uuid, since a refusal by the
     *   record (validation, access) and a deleted geo.track answer alike:
     *   none found records the geo.track as refused at this signature, so
     *   it is not created again while unchanged (until sendNow or
     *   recheck() drops the refusal); one found keeps the
     *   message in this link's trackError only, the shared track_uploads
     *   row going on (its remoteId taken from the search when a crossing
     *   create replaced it), and the tie is tried again at the next push.
     * - trackLinks and trackError are saved after each step on a fresh
     *   read of the link's params. An error Odoo does not name (network)
     *   stops the round with held; one it names elsewhere stops it without.
     */
    async linkTracks(
        call: OdooCall,
        configId: string,
        linkId: string,
        resModel: string,
        resId: number,
        note: Note,
    ): Promise<{ held: boolean }> {
        const save = async (links: Record<string, number>, errors: Record<string, string>): Promise<void> => {
            const fresh = (await this.db.getNoteLinks(note.id)).find((l) => l.id === linkId);
            if (!fresh) return;
            await this.db.setNoteLinkParams(linkId, { ...(fresh.params ?? {}), trackLinks: links, trackError: errors });
        };
        try {
            const link = (await this.db.getNoteLinks(note.id)).find((l) => l.id === linkId);
            if (!link) return { held: false };
            const noteStop = (await this.noteStops()).get(note.id) ?? null;
            const sendable = sendableTracks(note, noteStop);
            const sendableIds = new Set(sendable.map((e) => e.id));
            const kept = new Set(note.entries
                .filter((e) => e.type === "track" && trackHold(e.params as NoteEntryTrackParams, noteStop) === "keep")
                .map((e) => e.id));
            const linked: Record<string, number> = { ...(link.params?.trackLinks ?? {}) };
            const errors: Record<string, string> = { ...(link.params?.trackError ?? {}) };
            const detach = Object.keys(linked).filter((id) => !sendableIds.has(id) && !kept.has(id));
            if (sendable.length === 0 && detach.length === 0) {
                if (Object.keys(errors).length > 0) await save(linked, {});
                return { held: false };
            }
            if (!(await this.hasLinkField(call, configId, resModel))) return { held: false };

            for (const key of Object.keys(errors)) if (!sendableIds.has(key)) delete errors[key];
            for (const entryId of detach) {
                const remoteId = linked[entryId];
                await call(resModel, "write", [[resId], { [TRACK_LINK_FIELD]: [[3, remoteId]] }]);
                delete linked[entryId];
                await save(linked, errors);
            }

            for (const entry of sendable) {
                const p = entry.params as NoteEntryTrackParams;
                const id = await this.upsert(call, configId, entry.id, p);
                if (id === null || linked[entry.id] === id) continue;
                const previous = linked[entry.id];
                try {
                    await call(resModel, "write", [[resId], {
                        [TRACK_LINK_FIELD]: previous ? [[3, previous], [4, id]] : [[4, id]],
                    }]);
                } catch (e: unknown) {
                    if (!isOdooRefusal(e)) throw e;
                    await this.tieRefused(call, configId, entry.id, trackSignature(p), e, errors);
                    await save(linked, errors);
                    continue;
                }
                linked[entry.id] = id;
                delete errors[entry.id];
                await save(linked, errors);
            }
            return { held: false };
        } catch (e: unknown) {
            warnTrack(`tie failed: ${errorClass(e)}`);
            return { held: !isOdooRefusal(e) };
        }
    }

    /**
     * After Odoo refused tying entryId's geo.track (refusal): searches it
     * by client_uuid. Gone, its track_uploads row takes sig as refused with
     * the message; found, the message goes to errors (the link's
     * trackError) and the row takes the found id when it differs. An entry
     * forgetNoteTracks released keeps no row, as in upsert.
     */
    private async tieRefused(
        call: OdooCall,
        configId: string,
        entryId: string,
        sig: string,
        refusal: OdooRpcError,
        errors: Record<string, string>,
    ): Promise<void> {
        warnTrack(`tie refused by Odoo: ${refusal.odooName}`);
        const message = refusal.message;
        const found = await this.findRemote(call, entryId);
        const row = await this.uploads.get(entryId, configId);
        const keep = !!row && !this.forgotten.has(entryId);
        const updatedAt = this.now().toISOString();
        if (found === null) {
            if (keep) await this.uploads.put({ ...row!, refusedSig: sig, error: message, updatedAt });
            return;
        }
        errors[entryId] = message;
        if (keep && row!.remoteId !== found) await this.uploads.put({ ...row!, remoteId: found, updatedAt });
    }

    /**
     * Whether resModel has geo_track_ids on this server. fields_get hides
     * a field from a user outside its groups, so a missing field may only
     * be out of reach: that answer is asked again past
     * CAPABILITY_ABSENT_MAX_AGE_MS; a field found is asked once (see
     * linkFields). recheck() forgets both.
     */
    private async hasLinkField(call: OdooCall, configId: string, resModel: string): Promise<boolean> {
        const key = `${configId}|${resModel}`;
        const nowMs = this.now().getTime();
        const known = this.linkFields.get(key);
        if (known && (known.has || nowMs - known.at < CAPABILITY_ABSENT_MAX_AGE_MS)) return known.has;
        const fields = await call(resModel, "fields_get", [[TRACK_LINK_FIELD]], { attributes: ["type"] });
        const has = !!fields && typeof fields === "object" && TRACK_LINK_FIELD in fields;
        this.linkFields.set(key, { has, at: nowMs });
        return has;
    }

    /**
     * What a recheck by hand that reached configId's server
     * (SyncService.recheckOptionalModels) changes for tracks: the
     * geo_track_ids answers of that server are forgotten, so the next push
     * asks fields_get again, and every refusal recorded there except « no
     * line » is dropped (refusedSig and error null), so the next plan()
     * queues those tracks again: a group granted since counts at once.
     * Each track row of that server blocked by a refused connection
     * (TRACK_SERVER_REFUSED) is queued again, the server being reached
     * now. Never throws: an error is a warning.
     */
    async recheck(configId: string): Promise<void> {
        for (const key of [...this.linkFields.keys()]) {
            if (key.startsWith(`${configId}|`)) this.linkFields.delete(key);
        }
        try {
            for (const row of await this.uploads.list()) {
                if (row.configId !== configId || row.refusedSig === null || row.error === NO_LINE) continue;
                await this.uploads.put({ ...row, refusedSig: null, error: null, updatedAt: this.now().toISOString() });
            }
            for (const op of await this.db.getOutboxOpsForConfig(configId)) {
                if (isTrackOp(op) && op.status === "blocked" && op.params?.blockedReason === TRACK_SERVER_REFUSED) {
                    await this.outbox.retry(op.id);
                }
            }
        } catch (e: unknown) {
            warnTrack(`refusals not dropped by the recheck: ${errorClass(e)}`);
        }
    }

    /**
     * Queues the outbox rows that bring each live server in line with the
     * notes, and resolves to the number queued. Never throws: an error is
     * a warning and resolves to the rows queued before it. Two calls never
     * overlap, so one never queues a row the other is queuing.
     *
     * - No live server, unreadable notes, or neither a track entry in any
     *   note, nor a `track_uploads` row, nor an entry deleteNoteTracks is
     *   deleting: nothing is queued.
     * - Holds are read once per plan: trackHolds of the notes with
     *   noteStops. An entry held "remove" counts below as an entry in no
     *   note without points, though its note and points are stored; an
     *   entry held "keep" has its queued uploads cancelled on every live
     *   server, unless running, and nothing queued.
     * - Deletions, whatever the upload setting: a row of a live server
     *   whose entry is in no note (an archived note holds its entries) and
     *   has no stored point gets one `track.delete`, and its queued
     *   uploads there are cancelled. A point count that cannot be read
     *   counts as points stored. An upload left for such an entry without
     *   a row is cancelled; one already tried (attempts > 0) may have
     *   created the record, so a delete is queued for it first, but only
     *   while the note that queued it (params.noteId) still exists, or
     *   while the entry is being deleted everywhere (deleteNoteTracks):
     *   otherwise the whole note was forgotten and its Odoo copies stay. A
     *   running row is never cancelled.
     * - An upload queued, failed or blocked on a server that is not a
     *   target of the entry's note (trackTargets: its live links, plus the
     *   server of « Synchroniser toutes les notes » for a note not
     *   archived) is cancelled, whatever the upload setting: a note linked
     *   to no server sends nothing. A row tried before may have reached
     *   that server; its copy, if any, is found again by client_uuid once
     *   the note targets it.
     * - Uploads, only with the setting on: each sendable track goes to its
     *   note's targets (trackTargets, as above), but not to one known for
     *   less than CAPABILITY_ABSENT_MAX_AGE_MS to lack geo.track
     *   (knownAbsent), nor where its row already holds that signature as
     *   sent or refused, nor where an upload is queued. A held track is not
     *   sendable (sendableTracks with its note's stop).
     *
     * Entries forgetNoteTracks released are skipped in both passes: their
     * note is being deleted and its Odoo copies stay. Entries
     * deleteNoteTracks is deleting are skipped in the upload pass.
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
            /** The note holding each track entry. */
            const holder = new Map<string, Note>();
            for (const note of notes) {
                for (const e of note.entries) if (e.type === "track") holder.set(e.id, note);
            }
            if (holder.size === 0 && rows.length === 0 && this.deleting.size === 0) return 0;
            const allNotesTo = await readSyncAllTarget(this.db, live);
            const targetsByNote = new Map<string, string[]>();
            /** trackTargets of the note, read once per plan. */
            const targetsOf = async (note: Note): Promise<string[]> => {
                if (!targetsByNote.has(note.id)) {
                    targetsByNote.set(note.id, trackTargets(
                        await this.db.getLiveLinkConfigIds(note.id), live, note.archived ? null : allNotesTo));
                }
                return targetsByNote.get(note.id)!;
            };
            const stops = await this.noteStops();
            const holds = trackHolds(notes, stops);
            /** The entry's hold; none for an entry forgetNoteTracks released. */
            const holdOf = (entryId: string): TrackHold | null =>
                this.forgotten.has(entryId) ? null : holds.get(entryId) ?? null;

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
                if (holder.has(entryId) || this.forgotten.has(entryId)) return false;
                if (!gone.has(entryId)) {
                    gone.set(entryId, await this.points.lastSeq(entryId).then((seq) => seq === -1, () => false));
                }
                return gone.get(entryId)!;
            };
            /** Whether the entry's copies are to be deleted: held "remove", or gone. */
            const removed = async (entryId: string): Promise<boolean> =>
                holdOf(entryId) === "remove" || await isGone(entryId);

            const liveSet = new Set(live);
            const noteIds = new Set(notes.map((n) => n.id));
            const rowOf = new Map(rows.map((r) => [`${r.entryId}|${r.configId}`, r]));
            for (const row of rows) {
                if (!liveSet.has(row.configId) || !(await removed(row.entryId))) continue;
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
                    if (holdOf(op.noteId) === "keep") {
                        await cancel(configId, op);
                        continue;
                    }
                    if (!(await removed(op.noteId))) {
                        const note = holder.get(op.noteId);
                        if (!note || this.forgotten.has(op.noteId) || this.deleting.has(op.noteId)) continue;
                        if (!(await targetsOf(note)).includes(configId)) await cancel(configId, op);
                        continue;
                    }
                    if (rowOf.has(`${op.noteId}|${configId}`)) continue;
                    const deleted = noteIds.has(op.params?.noteId) || this.deleting.has(op.noteId);
                    if (op.attempts > 0 && deleted && !has(configId, op.noteId, TRACK_DELETE)) {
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
                    lacking.set(configId, knownAbsent(cap, this.now().getTime()));
                }
                return lacking.get(configId)!;
            };
            for (const note of notes) {
                const entries = sendableTracks(note, stops.get(note.id) ?? null)
                    .filter((e) => !this.forgotten.has(e.id) && !this.deleting.has(e.id));
                if (entries.length === 0) continue;
                const targets = await targetsOf(note);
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
            warnTrack(`plan failed: ${errorClass(e)}`);
            return queued;
        }
    }

    /**
     * « Envoyer maintenant » for one track entry, resolving to the number
     * of its track.upload rows now queued or due, on every live server.
     * Each track_uploads row of the entry whose refusal holds the entry's
     * current signature is put back without it (refusedSig and error
     * null), so plan() queues the track again there; plan() then runs,
     * and each failed track.upload of the entry is made due now instead
     * of waiting for its retry, each one blocked by a refused connection
     * (TRACK_SERVER_REFUSED) queued again. A held entry stays held: plan()
     * queues nothing for it. An entry in no note resolves to 0. Never throws: an
     * error is a warning and resolves to 0.
     */
    async sendNow(entryId: string): Promise<number> {
        try {
            const found = await this.findEntry(entryId);
            if (!found) return 0;
            const sig = trackSignature(found.entry.params as NoteEntryTrackParams);
            for (const row of await this.uploads.list()) {
                if (row.entryId !== entryId || row.refusedSig !== sig) continue;
                await this.uploads.put({ ...row, refusedSig: null, error: null, updatedAt: this.now().toISOString() });
            }
            await this.plan();
            let ready = 0;
            for (const configId of await this.db.getLiveSyncConfigIds()) {
                for (const op of await this.db.getOutboxOpsForConfig(configId)) {
                    if (op.kind !== TRACK_UPLOAD || op.noteId !== entryId) continue;
                    if (op.status === "failed") await this.outbox.dueNow(op.id);
                    if (op.status === "blocked" && op.params?.blockedReason === TRACK_SERVER_REFUSED) {
                        await this.outbox.retry(op.id);
                        ready++;
                        continue;
                    }
                    if (op.status === "queued" || op.status === "failed") ready++;
                }
            }
            return ready;
        } catch (e: unknown) {
            warnTrack(`track not sent now: ${errorClass(e)}`);
            return 0;
        }
    }

    /**
     * After the entry moved to another note (moveTrackEntry): cancels each
     * of its track.upload rows, on every live server, that is queued and
     * was never tried (attempts 0), and resolves to the number cancelled.
     * plan() then queues it again for the servers of the note holding it
     * now, with that note's id. A row tried before is left to run: it may
     * have reached its server, and its upsert finds the same record by
     * client_uuid. Never throws: an error is a warning and resolves to the
     * rows cancelled before it.
     */
    async releaseQueuedUploads(entryId: string): Promise<number> {
        let cancelled = 0;
        try {
            for (const configId of await this.db.getLiveSyncConfigIds()) {
                for (const op of await this.db.getOutboxOpsForConfig(configId)) {
                    if (op.kind !== TRACK_UPLOAD || op.noteId !== entryId) continue;
                    if (op.status !== "queued" || op.attempts > 0) continue;
                    await this.outbox.cancel(op.id);
                    cancelled++;
                }
            }
        } catch (e: unknown) {
            warnTrack(`queued uploads of a moved track not released: ${errorClass(e)}`);
        }
        return cancelled;
    }

    /**
     * The stop of each note whose sync is stopped, by note id
     * (DatabaseService.getSyncStoppedNotes), read with trackHold as the
     * hold of all its tracks: "keep" leaves their copies as Odoo holds
     * them, "remove" deletes them. Empty before sync_stopped exists.
     */
    private async noteStops(): Promise<Map<string, TrackHold>> {
        return this.db.getSyncStoppedNotes();
    }

    /**
     * Before-delete hook of a whole note forgotten on this phone (mode
     * "local"): forgets its track entries. Their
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
            warnTrack(`tracks of a deleted note not forgotten: ${errorClass(e)}`);
        }
    }

    /**
     * Before-delete hook of a whole note deleted everywhere: queues the
     * deletion of its tracks' Odoo copies and resolves to the rows queued.
     * On every live server, each queued track.upload of its entries is
     * cancelled unless running, a track.delete queued first when it was
     * already tried (attempts > 0) and no track_uploads row exists there,
     * since it may have created the record; then each track_uploads row of
     * its entries gets one track.delete unless one is queued. A copy tied
     * to a task or opportunity is deleted too. An upload running meanwhile
     * is left to end: the track_uploads row it saves makes the next plan()
     * queue its delete once the entry's points are gone. Never throws: an
     * error is a warning and resolves to the rows queued before it.
     */
    async deleteNoteTracks(note: Note): Promise<number> {
        const ids = new Set(note.entries.filter((e) => e.type === "track").map((e) => e.id));
        if (ids.size === 0) return 0;
        // Before any await: a plan or a drain running meanwhile already sees them
        for (const id of ids) this.deleting.add(id);
        let queued = 0;
        try {
            const rows = (await this.uploads.list()).filter((r) => ids.has(r.entryId));
            for (const configId of await this.db.getLiveSyncConfigIds()) {
                const ops = (await this.db.getOutboxOpsForConfig(configId))
                    .filter((op) => isTrackOp(op) && ids.has(op.noteId));
                const deleteQueued = new Set(ops.filter((op) => op.kind === TRACK_DELETE).map((op) => op.noteId));
                const queueDelete = async (entryId: string): Promise<void> => {
                    if (deleteQueued.has(entryId)) return;
                    await this.outbox.enqueue({ noteId: entryId, configId, kind: TRACK_DELETE, params: {} });
                    deleteQueued.add(entryId);
                    queued++;
                };
                const hasRow = (entryId: string) => rows.some((r) => r.entryId === entryId && r.configId === configId);
                for (const op of ops) {
                    if (op.kind !== TRACK_UPLOAD || op.status === "running") continue;
                    if (op.attempts > 0 && !hasRow(op.noteId)) await queueDelete(op.noteId);
                    await this.outbox.cancel(op.id);
                }
                for (const row of rows) {
                    if (row.configId === configId) await queueDelete(row.entryId);
                }
            }
        } catch (e: unknown) {
            warnTrack(`tracks of a deleted note not queued for deletion: ${errorClass(e)}`);
        }
        return queued;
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

    /** The track entry of that id and its note, archived notes included, or null. */
    private async findEntry(entryId: string): Promise<{ note: Note; entry: NoteEntry } | null> {
        for (const note of await this.db.getAllNotes()) {
            const entry = note.entries.find((e) => e.id === entryId && e.type === "track");
            if (entry) return { note, entry };
        }
        return null;
    }

    /** The hold of a found entry: its odooHold with its note's stop. */
    private async holdOfEntry(found: { note: Note; entry: NoteEntry }): Promise<TrackHold | null> {
        const stops = await this.noteStops();
        return trackHold(found.entry.params as NoteEntryTrackParams, stops.get(found.note.id) ?? null);
    }

    /**
     * The geo.track probe of creds' server (CapabilityService
     * ensureWithCause), else the error that settles the row, classified:
     * - unreachable (offline, no answer): Error(TRACK_UNREACHABLE), the
     *   row failed and retried as usual;
     * - refused (a login refused, an HTTP or server error):
     *   OutboxBlockedError with the server's message and
     *   TRACK_SERVER_REFUSED, the row blocked so a refusal is not asked
     *   again at every retry: Odoo counts failed logins and blocks the
     *   next ones. It writes one warnTrack line.
     */
    private async geoTrackProbe(creds: SyncCredentials, op: OutboxOp, stage: "upload" | "delete"): Promise<ServerCapability> {
        const found = await this.capabilities.ensureWithCause(creds, GEO_TRACK_MODEL, { online: true });
        if (found.cap) return found.cap;
        if (found.stopped === "refused") {
            warnTrack(`${stage} blocked: the server refused the connection`);
            throw new OutboxBlockedError(found.error ?? "", TRACK_SERVER_REFUSED, [], op.kind, op.id);
        }
        throw new Error(TRACK_UNREACHABLE);
    }

    /**
     * A `track.upload` row: ends with nothing sent when the upload setting
     * is off, the entry belongs to a note being deleted (forgetNoteTracks,
     * deleteNoteTracks), is in no note, is not done or is held (holdOfEntry,
     * read when the row runs), or the server has no geo.track model;
     * without a probe of the model, fails or blocks as geoTrackProbe
     * says; otherwise upserts the track. A failure once forgetNoteTracks
     * has released the entry ends the row instead: the note is deleted, its copy stays as
     * the server holds it, and nothing is left to retry. Each other end
     * with nothing sent, and each failure with its attempt number, writes
     * its warnTrack line.
     */
    private async runUpload(creds: SyncCredentials, op: OutboxOp): Promise<void> {
        await this.outbox.attempt(op.id, async (tried) => {
            try {
                if (this.forgotten.has(op.noteId) || this.deleting.has(op.noteId)) return;
                if (!(await this.maps.getTrackUploadEnabled())) return warnTrack("upload not sent: track upload is off");
                const found = await this.findEntry(op.noteId);
                if (!found) return warnTrack("upload not sent: the track is in no note");
                const p = found.entry.params as NoteEntryTrackParams;
                if (p.state !== "done") return warnTrack("upload not sent: the track is recording");
                if (await this.holdOfEntry(found)) return warnTrack("upload not sent: the track is held back");
                const cap = await this.geoTrackProbe(creds, op, "upload");
                if (!cap.exists) return warnTrack("upload not sent: the server has no geo.track");
                await this.rpc.callWithRpc(creds, (sessionId) =>
                    this.upsert(this.callFor(creds.odooUrl, sessionId), op.configId, op.noteId, p));
            } catch (e: unknown) {
                if (this.forgotten.has(op.noteId)) return;
                if (!(e instanceof OutboxBlockedError)) {
                    warnTrack(`upload failed (attempt ${tried.attempts}): ${errorClass(e)}`);
                }
                throw e;
            }
        });
    }

    /**
     * A `track.delete` row: ends with nothing sent when the entry is in a
     * note again, unless deleteNoteTracks is deleting it (its note is still
     * stored until the before-delete hooks end) or it is held "remove"
     * (holdOfEntry, read when the row runs); without a probe of geo.track,
     * fails or blocks as geoTrackProbe says;
     * forgets the upload on a server without the model; otherwise unlinks
     * the record found by client_uuid, if any, then forgets the upload. A
     * search or an unlink Odoo refuses blocks the row, the upload row kept:
     * a refusal answers the same at every retry. An end with nothing sent,
     * a refusal and each other failure, with its attempt number, write
     * their warnTrack line.
     */
    private async runDelete(creds: SyncCredentials, op: OutboxOp): Promise<void> {
        await this.outbox.attempt(op.id, async (tried) => {
            try {
                if (!this.deleting.has(op.noteId)) {
                    const found = await this.findEntry(op.noteId);
                    if (found && (await this.holdOfEntry(found)) !== "remove") {
                        return warnTrack("delete not sent: the track is in a note again");
                    }
                }
                const cap = await this.geoTrackProbe(creds, op, "delete");
                if (cap.exists) {
                    await this.rpc.callWithRpc(creds, async (sessionId) => {
                        const call = this.callFor(creds.odooUrl, sessionId);
                        try {
                            const id = await this.findRemote(call, op.noteId);
                            if (id === null) return;
                            await call(GEO_TRACK_MODEL, "unlink", [[id]]);
                        } catch (e: unknown) {
                            if (isOdooRefusal(e)) {
                                warnTrack(`delete refused by Odoo: ${e.odooName}`);
                                throw new OutboxBlockedError(e.message, "refused", [], TRACK_DELETE, op.id);
                            }
                            throw e;
                        }
                    });
                }
                await this.uploads.delete(op.noteId, op.configId);
            } catch (e: unknown) {
                if (!(e instanceof OutboxBlockedError)) {
                    warnTrack(`delete failed (attempt ${tried.attempts}): ${errorClass(e)}`);
                }
                throw e;
            }
        });
    }
}
