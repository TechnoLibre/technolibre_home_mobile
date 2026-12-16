/**
 * « Delete everywhere » of a note: the deletion, on each live server, of
 * the records the note is mirrored to there (its task, its opportunity)
 * and of its GPS track copies. A record goes through an outbox row of kind
 * `record.unlink` keyed `unlink:<note id>` rather than by the note id: the
 * note's own deletion drops the outbox rows of its id, and this row must
 * outlive it. Track copies go through TrackSyncService (`track.delete`).
 * Only project.task and crm.lead records are deleted; an invoice stays.
 */

import { DatabaseService, NoteLink, OutboxOp } from "./databaseService";
import { OutboxBlockedError, OutboxRetryLaterError, OutboxService } from "./outboxService";
import { CapabilityService } from "./odoo/capabilityService";
import { OdooRpcError, SyncCredentials } from "./odoo/odooRpcClient";
import { CREATE_QUIET_WINDOW_MS, clientMarker, clientMarkerBlock } from "./outboxMarker";
import { OdooCall, TRACK_UPLOAD, TrackSyncService } from "./map/trackSync";
import { Note } from "../models/note";
import type { NewSyncHistoryEntry } from "./syncHistory";

export const RECORD_UNLINK = "record.unlink";

/** The models a note's deletion everywhere deletes, in the order they are listed. */
export type RemoteModel = "project.task" | "crm.lead";
const REMOTE_MODELS: RemoteModel[] = ["project.task", "crm.lead"];

/** A record of the note in Odoo: resId null for a creation sent whose answer never came. */
export interface RemoteRecord {
  model: RemoteModel;
  resId: number | null;
}

/** What one live server holds of a note: its records and its number of track copies. */
export interface RemoteDeletion {
  configId: string;
  /** The server's host, for the user (serverLabel). */
  server: string;
  records: RemoteRecord[];
  tracks: number;
}

/**
 * The params of a record.unlink row: a linked record by its id, or a
 * creation already sent by its marker, searched once quietUntil is past.
 * clientUuid names the note's record for the trace (onUnlinked): the
 * link's, null when it has none, or the creation's; a row queued before
 * it was kept has none.
 * noteTitle: the note's title when queued, for the sync history, since
 * the note is usually gone when the row runs.
 */
interface UnlinkParams {
  model: RemoteModel;
  resId: number | null;
  marker?: string;
  quietUntil?: string;
  clientUuid?: string | null;
  noteTitle?: string;
}

/** The host of the url part of a config id ("<url>|<username>|<database>"); the url itself when it does not parse. */
export function serverLabel(configId: string): string {
  const url = configId.split("|")[0];
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** Runs fn with a call on the server of creds, inside an authenticated session. */
export type ScopedCall = <T>(creds: SyncCredentials, fn: (call: OdooCall) => Promise<T>) => Promise<T>;

/** A refusal by Odoo itself (an exception it names), as opposed to a transport failure. */
const isOdooRefusal = (e: unknown): e is OdooRpcError => e instanceof OdooRpcError && !!e.odooName;

const isRemoteModel = (model: string): model is RemoteModel => (REMOTE_MODELS as string[]).includes(model);

/**
 * Records a marker search reads at most. A search that fills it is
 * ambiguous: a candidate beyond it may pass the checks too.
 */
const MARKER_SEARCH_LIMIT = 5;

/**
 * Gap allowed between the phone's clock, which dates the sending of a
 * creation, and the server's, which dates the record (create_date).
 */
const CLOCK_MARGIN_MS = 5 * 60 * 1000;

/** A record a marker search answers (fields MARKER_FIELDS). */
interface MarkerCandidate {
  id: number;
  description: string | false;
  create_uid: [number, string] | false;
  create_date: string | false;
}
const MARKER_FIELDS = ["id", "description", "create_uid", "create_date"];

/** An Odoo datetime ("YYYY-MM-DD HH:MM:SS", UTC) in epoch milliseconds; NaN when it does not parse. */
const odooTime = (value: string | false): number =>
  typeof value === "string" ? Date.parse(`${value.replace(" ", "T")}Z`) : NaN;

export class NoteRemoteDeleteService {
  /**
   * creates maps the outbox kind of each creation (task.create,
   * lead.create) to the model it creates; it is passed in rather than
   * imported, syncService importing this module. uid gives the id of the
   * user the credentials log in as. onUnlinked is told each record run
   * unlinked, with the client uuid of the note's record there (null when
   * unknown), for the trace in Odoo.
   */
  constructor(
    private db: DatabaseService,
    private outbox: OutboxService,
    private tracks: TrackSyncService,
    private capabilities: Pick<CapabilityService, "ensure">,
    private call: ScopedCall,
    private creates: Record<string, RemoteModel>,
    private uid: (creds: SyncCredentials) => Promise<number>,
    private now: () => Date = () => new Date(),
    private onUnlinked: (
      configId: string, record: { model: RemoteModel; resId: number; clientUuid: string | null },
    ) => void = () => {},
  ) {
    outbox.registerHandler(RECORD_UNLINK, (creds, op) => this.run(creds, op));
  }

  /**
   * What each live server holds of the note, in the order of
   * getLiveSyncConfigIds, a server holding nothing left out; [] when no
   * server holds anything. Records: the ok "create" links to a task or an
   * opportunity, then the creations already sent (a creation row whose
   * params.createSentAt is set) of a model with no such link there, with
   * resId null. A creation row without createSentAt sent nothing, whatever
   * its attempts. Tracks: the note's track entries with a copy there (a
   * track_uploads row with a remote id) or an upload already tried there
   * (attempts > 0). Rejects on a database error.
   */
  async preview(note: Note): Promise<RemoteDeletion[]> {
    const records = await this.records(note);
    const entryIds = new Set(note.entries.filter((e) => e.type === "track").map((e) => e.id));
    const rows = entryIds.size > 0 ? (await this.tracks.uploads.list()).filter((r) => entryIds.has(r.entryId)) : [];
    const result: RemoteDeletion[] = [];
    for (const [configId, params] of records) {
      let tracks = 0;
      if (entryIds.size > 0) {
        const tried = new Set((await this.db.getOutboxOpsForConfig(configId))
          .filter((op) => op.kind === TRACK_UPLOAD && op.attempts > 0 && entryIds.has(op.noteId))
          .map((op) => op.noteId));
        for (const id of entryIds) {
          const copy = rows.some((r) => r.entryId === id && r.configId === configId && r.remoteId !== null);
          if (copy || tried.has(id)) tracks++;
        }
      }
      if (params.length === 0 && tracks === 0) continue;
      result.push({
        configId,
        server: serverLabel(configId),
        records: params.map(({ model, resId }) => ({ model, resId })),
        tracks,
      });
    }
    return result;
  }

  /**
   * The before-delete work of a deletion everywhere, run while the note
   * and its links are still stored: the deletion of its track copies
   * (TrackSyncService.deleteNoteTracks) first, then its records
   * (queueRecords). Resolves to the rows queued. Never throws: an error
   * is a warning and resolves to the rows queued before it.
   */
  async queue(note: Note): Promise<number> {
    return (await this.tracks.deleteNoteTracks(note)) + (await this.queueRecords(note));
  }

  /**
   * One record.unlink row per record preview lists, on its server, keyed
   * `unlink:<note id>`; the track copies are left alone. Run while the
   * note's links and creations are still stored: they say what to delete.
   * Used by queue, and by a stop of the note's sync in mode "remove",
   * which keeps the note and lets TrackSyncService.plan delete its track
   * copies. Each row carries the note's title (params.noteTitle) for the
   * sync history. Resolves to the rows queued. Never throws: an error is a
   * warning and resolves to the rows queued before it.
   */
  async queueRecords(note: Note): Promise<number> {
    let queued = 0;
    try {
      for (const [configId, records] of await this.records(note)) {
        for (const params of records) {
          await this.outbox.enqueue({
            noteId: `unlink:${note.id}`, configId, kind: RECORD_UNLINK, params: { ...params, noteTitle: note.title },
          });
          queued++;
        }
      }
    } catch (e: unknown) {
      console.warn("[note] remote deletions not queued:", e);
    }
    return queued;
  }

  /**
   * The unlink params of the note's records per live server, in the order
   * of getLiveSyncConfigIds, every live server present. A creation's
   * quiet window starts at its createSentAt, taken as now when later.
   */
  private async records(note: Note): Promise<Map<string, UnlinkParams[]>> {
    const links = (await this.db.getNoteLinks(note.id)).filter((l): l is NoteLink & { model: RemoteModel } =>
      l.kind === "create" && l.remoteState === "ok" && isRemoteModel(l.model));
    links.sort((a, b) => REMOTE_MODELS.indexOf(a.model) - REMOTE_MODELS.indexOf(b.model));
    const creations = (await this.db.getOutboxOpsForNote(note.id))
      .filter((op) => !!this.creates[op.kind] && !!op.params?.createSentAt);
    const now = this.now().getTime();
    const result = new Map<string, UnlinkParams[]>();
    for (const configId of await this.db.getLiveSyncConfigIds()) {
      const params: UnlinkParams[] = links
        .filter((l) => l.configId === configId)
        .map((l) => ({ model: l.model, resId: l.resId, clientUuid: l.clientUuid ?? null }));
      for (const op of creations) {
        const model = this.creates[op.kind];
        if (op.configId !== configId || params.some((p) => p.model === model && p.resId !== null)) continue;
        const sentAt = Date.parse(op.params.createSentAt);
        const from = Number.isNaN(sentAt) ? now : Math.min(sentAt, now);
        params.push({
          model,
          resId: null,
          marker: clientMarker(op.clientUuid),
          quietUntil: new Date(from + CREATE_QUIET_WINDOW_MS).toISOString(),
          clientUuid: op.clientUuid,
        });
      }
      result.set(configId, params);
    }
    return result;
  }

  /**
   * A record.unlink row. Before quietUntil, waits without a call
   * (OutboxRetryLaterError). Then probes the model: not probed fails
   * (retried); a model the server no longer has (its module uninstalled)
   * ends the row with no other call. Then finds the record, archived ones
   * included (active_test false), by id or by marker (see marked), and
   * unlinks it; none found ends the row. Any error Odoo names, on the
   * search or on the unlink (access rights, a record its own rules keep),
   * is a warning and blocks the row as "refused", never retried; any other
   * error is thrown and retried with the outbox's backoff. A record
   * unlinked is reported to onUnlinked with the row's clientUuid, or for a
   * row without one the uuid its marker carries.
   *
   * The sync history gets a "delete" row for a row that ended, under the
   * note's id and the title it was queued with, reason "gone" when no
   * record was found or the model is gone; and a "refused" error row for
   * a refusal. A row waiting or retried writes nothing.
   */
  private async run(creds: SyncCredentials, op: OutboxOp): Promise<void> {
    await this.outbox.attempt(op.id, async (row) => {
      const { model, resId, marker, quietUntil, clientUuid, noteTitle } = row.params as UnlinkParams;
      const log = (entry: Pick<NewSyncHistoryEntry, "kind" | "action" | "resId" | "reason">) =>
        this.logHistory(op, model, noteTitle ?? "", entry);
      if (quietUntil && Date.parse(quietUntil) > this.now().getTime()) {
        throw new OutboxRetryLaterError("creation may still be running", quietUntil);
      }
      const cap = await this.capabilities.ensure(creds, model, { online: true });
      if (!cap) throw new Error(`${model} not probed`);
      if (cap.exists === false) {
        await log({ kind: "pushed", action: "delete", resId, reason: "gone" });
        return;
      }
      const byId = resId !== null && resId !== undefined;
      const uid = byId ? null : await this.uid(creds);
      const unlinked = await this.call(creds, async (call): Promise<number | null> => {
        try {
          const found = byId
            ? await this.byId(call, model, resId)
            : await this.marked(call, model, uid!, marker!, quietUntil!, op.id);
          if (found !== null) await call(model, "unlink", [[found]]);
          return found;
        } catch (e: unknown) {
          if (!isOdooRefusal(e)) throw e;
          console.warn("[note] remote deletion refused:", `${model} #${resId ?? marker}`, e.message);
          await log({ kind: "error", action: "refused", resId, reason: e.message });
          throw new OutboxBlockedError(e.message, "refused", [], RECORD_UNLINK, op.id);
        }
      });
      if (unlinked !== null) {
        this.onUnlinked(op.configId, {
          model, resId: unlinked,
          clientUuid: clientUuid ?? (marker ? marker.slice(clientMarker("").length) : null),
        });
      }
      await log({ kind: "pushed", action: "delete", resId: unlinked ?? resId, reason: unlinked === null ? "gone" : null });
    });
  }

  /**
   * Writes a row of a record.unlink to the sync history: the note's id is
   * op's without its "unlink:" prefix, noteDeleted when the note is no
   * longer stored. A write that fails is a warning, never raised.
   */
  private async logHistory(
    op: OutboxOp,
    model: RemoteModel,
    noteTitle: string,
    entry: Pick<NewSyncHistoryEntry, "kind" | "action" | "resId" | "reason">,
  ): Promise<void> {
    try {
      const noteId = op.noteId.replace(/^unlink:/, "");
      await this.db.addSyncHistory({
        ...entry,
        noteId,
        noteTitle,
        noteDeleted: !(await this.db.getNoteById(noteId)),
        configId: op.configId,
        model,
      });
    } catch (e: unknown) {
      console.warn("[note] deletion history not written:", e instanceof Error ? e.name : typeof e);
    }
  }

  /** The id of model's record resId when it still exists, archived included; null otherwise. */
  private async byId(call: OdooCall, model: RemoteModel, resId: number): Promise<number | null> {
    const found = await call(model, "search_read", [], {
      domain: [["id", "=", resId]], fields: ["id"], limit: 1, context: { active_test: false },
    });
    return Array.isArray(found) && found.length > 0 ? Number(found[0].id) : null;
  }

  /**
   * The record a creation sent without an answer left, found by its
   * marker, archived included. Odoo copies a description with the record
   * (« Duplicate », a copy by hand), so the marker alone does not name the
   * record the app created: the search keeps the records uid created, and
   * a candidate must hold the exact block withMarker writes
   * (clientMarkerBlock, inside the paragraph Odoo hides, see
   * hiddenMarkerParagraph, or the visible one an older app wrote) and be
   * created between the sending of the creation
   * (quietUntil less the quiet window) and quietUntil, each widened by
   * CLOCK_MARGIN_MS; a later copy by the same user fails that test. None
   * found: the creation never committed, null. Exactly one candidate
   * passing: its id. Otherwise nothing is unlinked: several passing, or a
   * search filling MARKER_SEARCH_LIMIT, block the row as "ambiguous"; none
   * passing blocks it as "unverified"; both with the ids found, and a
   * warning.
   */
  private async marked(
    call: OdooCall, model: RemoteModel, uid: number, marker: string, quietUntil: string, opId: string,
  ): Promise<number | null> {
    const found: MarkerCandidate[] = await call(model, "search_read", [], {
      domain: [["create_uid", "=", uid], ["description", "ilike", marker]],
      fields: MARKER_FIELDS,
      limit: MARKER_SEARCH_LIMIT,
      context: { active_test: false },
    });
    const rows = Array.isArray(found) ? found : [];
    if (rows.length === 0) return null;
    const block = clientMarkerBlock(marker);
    const until = Date.parse(quietUntil);
    const from = until - CREATE_QUIET_WINDOW_MS - CLOCK_MARGIN_MS;
    const passing = rows.filter((r) => {
      const created = odooTime(r.create_date);
      return Array.isArray(r.create_uid) && r.create_uid[0] === uid
        && typeof r.description === "string" && r.description.includes(block)
        && created >= from && created <= until + CLOCK_MARGIN_MS;
    });
    if (passing.length === 1 && rows.length < MARKER_SEARCH_LIMIT) return passing[0].id;
    const ids = rows.map((r) => r.id);
    const reason = passing.length === 0 ? "unverified" : "ambiguous";
    const message = reason === "ambiguous"
      ? `Several ${model} records carry ${marker}: ${ids.map((id) => `#${id}`).join(", ")}`
      : `No ${model} record carrying ${marker} is the one the app created: ${ids.map((id) => `#${id}`).join(", ")}`;
    console.warn("[note] remote deletion refused:", `${model} #${marker}`, message);
    throw new OutboxBlockedError(message, reason, ids, RECORD_UNLINK, opId);
  }
}
