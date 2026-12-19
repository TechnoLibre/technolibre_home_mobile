/**
 * Where each note and GPS track of this phone lives: on this phone only,
 * or on which live server and in which state. Pure rules over a snapshot
 * of the local tables (loadDataMapInput reads it): no network call, no
 * write. Servers come in liveConfigIds order, outbox rows oldest first.
 *
 * A place's state reads what the app will really do: an unreachable
 * server keeps a row "failed", which is pending, never an error; a
 * refusal the user must settle (blocked, incomplete, error, conflict) is
 * an error.
 */

import type {
  DatabaseService, NoteLink, NoteLinkKind, NoteLinkRemoteState, OutboxOp, OutboxStatus, PerServerSyncStatus,
} from "./databaseService";
import { Note, NoteEntry, NoteEntryTrackParams } from "../models/note";
import { TASK_CREATE } from "./syncService";
import { RECORD_UNLINK, serverLabel } from "./noteRemoteDelete";
import { retryAtOf } from "./outboxService";
import { GEO_TRACK_MODEL, trackHold, trackSignature, trackTargets } from "./map/trackOdoo";
import type { TrackHold } from "./map/trackOdoo";
import { TRACK_DELETE, TRACK_UPLOAD } from "./map/trackSync";
import { TrackUpload, TrackUploadStore } from "./map/trackUploadStore";
import { MapStore } from "./map/mapStore";
import { knownAbsent } from "./odoo/capabilityService";
import { readSyncAllTarget } from "./syncAllNotes";

export type PlaceState = "synced" | "pending" | "error";
/** Why a track has no place on any live server, the first that applies. */
export type LocalReason = "no_server" | "note_not_synced" | "recording" | "no_line" | "upload_off" | "no_module";

/** A note's per-server statuses (notes.sync_per_server_status). */
export interface NoteSyncRow {
  id: string;
  perServer: Record<string, PerServerSyncStatus>;
}

/** The snapshot every rule reads. now is epoch milliseconds. */
export interface DataMapInput {
  notes: Note[];
  syncRows: NoteSyncRow[];
  links: NoteLink[];
  ops: OutboxOp[];
  uploads: TrackUpload[];
  liveConfigIds: string[];
  /** Live servers known for less than CAPABILITY_ABSENT_MAX_AGE_MS to lack geo.track (knownAbsent). */
  geoTrackMissing: string[];
  trackUploadEnabled: boolean;
  /** The stop of each note whose sync is stopped, by note id (getSyncStoppedNotes). */
  syncStopped: Map<string, TrackHold>;
  /**
   * The server « Synchroniser toutes les notes » sends every note that is
   * not archived to (readSyncAllTarget); absent or null when the setting
   * is off or names no live server.
   */
  syncAllTarget?: string | null;
  now: number;
}

/** An outbox row as shown: retryAt is when a failed row runs again by itself (retryAtOf). */
export interface OpView {
  id: string;
  kind: string;
  status: OutboxStatus;
  attempts: number;
  lastError: string | null;
  retryAt: string | null;
}

/** A remote record the note is linked to; name is what the user knows it by, or null. */
export interface RecordView {
  model: string;
  resId: number;
  kind: NoteLinkKind;
  remoteState: NoteLinkRemoteState;
  name: string | null;
  lastSyncedAt: string | null;
}

export interface NotePlace {
  configId: string;
  /** The server's host (serverLabel). */
  server: string;
  state: PlaceState;
  records: RecordView[];
  ops: OpView[];
  lastSyncedAt: string | null;
}

export interface TrackPlace {
  configId: string;
  server: string;
  state: PlaceState;
  /** The geo.track Odoo holds, or null. */
  remoteId: number | null;
  /** The copy Odoo holds is of an earlier signature of the track. */
  stale: boolean;
  /** Why the place is in error: the refusal of Odoo or of the outbox row. */
  error: string | null;
  lastSyncedAt: string | null;
  ops: OpView[];
}

export interface TrackWhere {
  entryId: string;
  noteId: string;
  name: string;
  places: TrackPlace[];
  localOnly: boolean;
  reason: LocalReason | null;
}

export interface NoteWhere {
  noteId: string;
  title: string;
  places: NotePlace[];
  /** Hosts of the servers no longer configured that hold an ok link of the note. */
  removedServers: string[];
  localOnly: boolean;
  reason: "no_server" | null;
  /** The note's outbox rows on live servers, any status: what forgetting it drops. */
  queuedOps: number;
  tracks: TrackWhere[];
}

/** A deletion waiting in the outbox; resId null when the record is found by marker. */
export interface DeletionView {
  op: OpView;
  model: string;
  resId: number | null;
}

export interface ServerState {
  configId: string;
  server: string;
  /** Note ids per state. */
  notes: Record<PlaceState, string[]>;
  /** Ids of the notes whose task is there, per state. */
  tasks: Record<PlaceState, string[]>;
  /** Track entry ids per state. */
  tracks: Record<PlaceState, string[]>;
  deletions: DeletionView[];
}

export interface DataMap {
  servers: ServerState[];
  localNotes: string[];
  localTracks: string[];
  trackUploadEnabled: boolean;
}

const TASK_MODEL = "project.task";
/** The records whose push ties the note's tracks (TrackSyncService.linkTracks), whatever the upload switch. */
export const TRACK_HOLDERS = ["project.task", "crm.lead"];
/** track_uploads.error of points that draw no line. */
const NO_LINE = "no line";

/** A row that waits for the user: never retried by itself. */
const isStuck = (status: OutboxStatus): boolean => status === "blocked" || status === "incomplete";
/** A row the outbox runs, or runs again, by itself. */
const isWaiting = (status: OutboxStatus): boolean =>
  status === "queued" || status === "running" || status === "failed";

const emptyBuckets = (): Record<PlaceState, string[]> => ({ synced: [], pending: [], error: [] });

const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/**
 * The input indexed once: links and rows by note id (a track row's
 * noteId is its entry id), uploads by "entry|config", and the note
 * holding each track entry.
 */
interface Index {
  input: DataMapInput;
  live: Set<string>;
  missing: Set<string>;
  perServer: Map<string, Record<string, PerServerSyncStatus>>;
  links: Map<string, NoteLink[]>;
  ops: Map<string, OutboxOp[]>;
  uploads: Map<string, TrackUpload[]>;
  holder: Map<string, Note>;
}

function group<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

function index(input: DataMapInput): Index {
  return {
    input,
    live: new Set(input.liveConfigIds),
    missing: new Set(input.geoTrackMissing),
    perServer: new Map(input.syncRows.map((r) => [r.id, r.perServer])),
    links: group(input.links, (l) => l.noteId),
    ops: group(input.ops, (o) => o.noteId),
    uploads: group(input.uploads, (u) => u.entryId),
    holder: new Map(input.notes.flatMap((n) =>
      n.entries.filter((e) => e.type === "track").map((e): [string, Note] => [e.id, n]))),
  };
}

function opView(op: OutboxOp, now: number): OpView {
  return {
    id: op.id, kind: op.kind, status: op.status, attempts: op.attempts,
    lastError: op.lastError, retryAt: retryAtOf(op, now),
  };
}

/** A "create" link is named by its record's title, an activity or a message by the record it is on. */
function recordView(link: NoteLink): RecordView {
  const name = link.kind === "create" ? link.params?.base?.remote?.title : link.params?.resName;
  return {
    model: link.model, resId: link.resId, kind: link.kind, remoteState: link.remoteState,
    name: text(name), lastSyncedAt: link.lastSyncedAt,
  };
}

const latest = (dates: (string | null)[]): string | null =>
  dates.filter((d): d is string => !!d).sort().at(-1) ?? null;

/**
 * The note on one live server, or null when nothing ties it there: no
 * status, no ok link, no outbox row. Error wins over pending, pending
 * over synced; an ok link holding a conflict is an error, as the note
 * list shows that note in conflict.
 */
function notePlace(ix: Index, n: Note, configId: string): NotePlace | null {
  const status = ix.perServer.get(n.id)?.[configId];
  const links = (ix.links.get(n.id) ?? []).filter((l) => l.configId === configId);
  const ok = links.filter((l) => l.remoteState === "ok");
  const rows = (ix.ops.get(n.id) ?? []).filter((o) => o.configId === configId);
  if (status === undefined && ok.length === 0 && rows.length === 0) return null;
  let state: PlaceState = "synced";
  if (status === "error" || status === "conflict" || rows.some((o) => isStuck(o.status))
    || ok.some((l) => !!l.params?.conflict)) {
    state = "error";
  } else if (status === "pending" || rows.some((o) => isWaiting(o.status))) {
    state = "pending";
  }
  return {
    configId, server: serverLabel(configId), state,
    records: links.map(recordView),
    ops: rows.map((o) => opView(o, ix.input.now)),
    lastSyncedAt: latest(links.map((l) => l.lastSyncedAt)),
  };
}

/** The state of the note's task on one live server, or null when it has none there. */
function taskState(ix: Index, n: Note, configId: string): PlaceState | null {
  const tasks = (ix.links.get(n.id) ?? []).filter((l) =>
    l.configId === configId && l.remoteState === "ok" && l.kind === "create" && l.model === TASK_MODEL);
  const rows = (ix.ops.get(n.id) ?? []).filter((o) => o.configId === configId && o.kind === TASK_CREATE);
  if (tasks.some((l) => !!l.params?.conflict) || rows.some((o) => isStuck(o.status))) return "error";
  if (rows.some((o) => isWaiting(o.status))) return "pending";
  return tasks.length > 0 ? "synced" : null;
}

/**
 * The note on each live server its sync was chosen for (notePlace: a
 * per-server status, an ok link or an outbox row there), in
 * liveConfigIds order: the servers its sync sheet shows.
 */
function notePlaces(ix: Index, n: Note): NotePlace[] {
  return ix.input.liveConfigIds
    .map((configId) => notePlace(ix, n, configId))
    .filter((p): p is NotePlace => p !== null);
}

function noteWhereIn(ix: Index, n: Note): NoteWhere {
  const places = notePlaces(ix, n);
  const removed = (ix.links.get(n.id) ?? [])
    .filter((l) => l.remoteState === "ok" && !ix.live.has(l.configId))
    .map((l) => serverLabel(l.configId));
  return {
    noteId: n.id,
    title: n.title,
    places,
    removedServers: [...new Set(removed)],
    localOnly: places.length === 0,
    reason: ix.live.size === 0 ? "no_server" : null,
    queuedOps: (ix.ops.get(n.id) ?? []).filter((o) => ix.live.has(o.configId)).length,
    tracks: n.entries.filter((e) => e.type === "track").map((e) => trackWhereIn(ix, n, e)),
  };
}

/** The server « Synchroniser toutes les notes » sends the note to, or null: none for an archived note. */
function allNotesTo(ix: Index, n: Note): string | null {
  return n.archived ? null : ix.input.syncAllTarget ?? null;
}

/**
 * Whether the note syncs to some live server: one its sync was chosen
 * for (`places`, notePlaces), whatever the state there, or the server of
 * « Synchroniser toutes les notes » (allNotesTo) while live. A note that
 * does not sends nothing, its tracks included.
 */
function noteSyncs(ix: Index, n: Note, places: NotePlace[]): boolean {
  const to = allNotesTo(ix, n);
  return places.length > 0 || (to !== null && ix.live.has(to));
}

/**
 * The live servers the track would go to, before the geo.track check:
 * with the upload switch on, trackTargets of the note's ok links, of the
 * servers where its sync is still pending or in error (`places` not
 * synced: plan() sends the track once that sync makes the link) and of
 * allNotesTo, none for a note chosen for no server, the setting off; a
 * note synced on a server with no ok link left sends no track there.
 * Off, only the servers of its ok task or opportunity links, whose push
 * ties the track anyway.
 */
function trackCandidates(ix: Index, n: Note, places: NotePlace[]): string[] {
  const ok = (ix.links.get(n.id) ?? []).filter((l) => l.remoteState === "ok");
  if (ix.input.trackUploadEnabled) {
    const waiting = places.filter((p) => p.state !== "synced").map((p) => p.configId);
    return trackTargets([...ok.map((l) => l.configId), ...waiting], ix.input.liveConfigIds, allNotesTo(ix, n));
  }
  const holders = ok.filter((l) => l.kind === "create" && TRACK_HOLDERS.includes(l.model) && ix.live.has(l.configId));
  return [...new Set(holders.map((l) => l.configId))];
}

/**
 * The track on one live server, or null when it has no place there.
 * Counted rows are its track.upload and track.delete rows there, minus
 * the uploads when the switch is off (the outbox ends them unsent).
 * Error: a counted row waiting for the user, or a signature Odoo refused.
 * Pending: a counted row the outbox runs, or a sendable track bound for
 * the server whose copy is missing or older; a refused signature, "no
 * line" included, is never pending, since plan() does not queue it again
 * unchanged. A track held back from Odoo (trackHold of its own hold and
 * of its note's stop `noteStop`) is not sendable, as plan() never queues
 * its upload. Synced: a copy is there, maybe of an earlier signature.
 */
function trackPlace(
  ix: Index, entryId: string, p: NoteEntryTrackParams, sig: string, targets: Set<string>, configId: string,
  noteStop: TrackHold | null,
): TrackPlace | null {
  const row = (ix.uploads.get(entryId) ?? []).find((u) => u.configId === configId) ?? null;
  const ops = (ix.ops.get(entryId) ?? []).filter((o) => o.configId === configId
    && (o.kind === TRACK_DELETE || (o.kind === TRACK_UPLOAD && ix.input.trackUploadEnabled)));
  const sendable = p.state === "done" && p.pointCount >= 2 && trackHold(p, noteStop) === null;
  const hasCopy = row !== null && row.remoteId !== null;
  const stuck = ops.find((o) => isStuck(o.status));
  let state: PlaceState;
  let error: string | null = null;
  if (stuck) {
    state = "error";
    error = stuck.lastError;
  } else if (row && row.refusedSig === sig && row.error !== NO_LINE) {
    state = "error";
    error = row.error;
  } else if (ops.some((o) => isWaiting(o.status))
    || (sendable && targets.has(configId) && !(hasCopy && row!.sig === sig) && row?.refusedSig !== sig)) {
    state = "pending";
  } else if (hasCopy) {
    state = "synced";
  } else {
    return null;
  }
  return {
    configId, server: serverLabel(configId), state,
    remoteId: row?.remoteId ?? null,
    stale: hasCopy && row!.sig !== sig,
    error,
    lastSyncedAt: hasCopy ? row!.updatedAt : null,
    ops: ops.map((o) => opView(o, ix.input.now)),
  };
}

/**
 * Why a track with no place stays on this phone, the first reason that
 * applies, or null. « note_not_synced » (its note syncs to no server,
 * noteSyncs over `places`) comes right after « no_server »: neither
 * recording nor the points change where it goes.
 */
function localReason(
  ix: Index, n: Note, places: NotePlace[], p: NoteEntryTrackParams, sig: string, entryId: string,
  candidates: string[],
): LocalReason | null {
  if (ix.live.size === 0) return "no_server";
  if (!noteSyncs(ix, n, places)) return "note_not_synced";
  if (p.state !== "done") return "recording";
  if (p.pointCount < 2
    || (ix.uploads.get(entryId) ?? []).some((u) => u.refusedSig === sig && u.error === NO_LINE)) return "no_line";
  if (!ix.input.trackUploadEnabled && candidates.length === 0) return "upload_off";
  if (candidates.length > 0 && candidates.every((c) => ix.missing.has(c))) return "no_module";
  return null;
}

function trackWhereIn(ix: Index, n: Note, e: NoteEntry): TrackWhere {
  const p = e.params as NoteEntryTrackParams;
  const sig = trackSignature(p);
  const notePlacesOf = notePlaces(ix, n);
  const candidates = trackCandidates(ix, n, notePlacesOf);
  const targets = new Set(candidates.filter((c) => !ix.missing.has(c)));
  const noteStop = ix.input.syncStopped.get(n.id) ?? null;
  const places = ix.input.liveConfigIds
    .map((configId) => trackPlace(ix, e.id, p, sig, targets, configId, noteStop))
    .filter((x): x is TrackPlace => x !== null);
  return {
    entryId: e.id,
    noteId: n.id,
    name: p.name || n.title,
    places,
    localOnly: places.length === 0,
    reason: places.length === 0 ? localReason(ix, n, notePlacesOf, p, sig, e.id, candidates) : null,
  };
}

/**
 * Where the note lives. An id no note has (a note not saved yet) is on
 * this phone only, untitled.
 */
export function noteWhere(input: DataMapInput, noteId: string): NoteWhere {
  const ix = index(input);
  const n = input.notes.find((x) => x.id === noteId);
  if (n) return noteWhereIn(ix, n);
  return {
    noteId, title: "", places: [], removedServers: [], localOnly: true,
    reason: ix.live.size === 0 ? "no_server" : null, queuedOps: 0, tracks: [],
  };
}

/** Where the track entry lives, or null when no note holds it. */
export function trackWhere(input: DataMapInput, entryId: string): TrackWhere | null {
  const ix = index(input);
  const n = ix.holder.get(entryId);
  const e = n?.entries.find((x) => x.id === entryId);
  return n && e ? trackWhereIn(ix, n, e) : null;
}

/**
 * The whole map: per live server, its notes, tasks and tracks by state and
 * the deletions it still has to run; then what is on this phone only.
 */
export function buildDataMap(input: DataMapInput): DataMap {
  const ix = index(input);
  const servers = new Map<string, ServerState>(input.liveConfigIds.map((configId) => [configId, {
    configId, server: serverLabel(configId),
    notes: emptyBuckets(), tasks: emptyBuckets(), tracks: emptyBuckets(), deletions: [],
  }]));
  const localNotes: string[] = [];
  const localTracks: string[] = [];
  for (const n of input.notes) {
    const where = noteWhereIn(ix, n);
    if (where.localOnly) localNotes.push(n.id);
    for (const place of where.places) servers.get(place.configId)!.notes[place.state].push(n.id);
    for (const [configId, server] of servers) {
      const state = taskState(ix, n, configId);
      if (state) server.tasks[state].push(n.id);
    }
    for (const t of where.tracks) {
      if (t.localOnly) localTracks.push(t.entryId);
      for (const place of t.places) servers.get(place.configId)!.tracks[place.state].push(t.entryId);
    }
  }
  // A track.delete of an entry still in a note is shown in that track's place
  for (const op of input.ops) {
    const server = servers.get(op.configId);
    if (!server) continue;
    if (op.kind === RECORD_UNLINK) {
      server.deletions.push({ op: opView(op, input.now), model: op.params?.model, resId: op.params?.resId ?? null });
    } else if (op.kind === TRACK_DELETE && !ix.holder.has(op.noteId)) {
      const row = (ix.uploads.get(op.noteId) ?? []).find((u) => u.configId === op.configId);
      server.deletions.push({ op: opView(op, input.now), model: GEO_TRACK_MODEL, resId: row?.remoteId ?? null });
    }
  }
  return { servers: [...servers.values()], localNotes, localTracks, trackUploadEnabled: input.trackUploadEnabled };
}

/**
 * Reads the snapshot the rules work on, one query per table: every note
 * (archived ones included), their per-server statuses, every link, every
 * outbox row (oldest first), every track_uploads row, the live servers,
 * those known for less than CAPABILITY_ABSENT_MAX_AGE_MS to lack
 * geo.track, the upload switch, the stop of each stopped note and the
 * server of « Synchroniser toutes les notes ». Writes nothing.
 */
export async function loadDataMapInput(db: DatabaseService, now: Date = new Date()): Promise<DataMapInput> {
  const at = now.getTime();
  const liveConfigIds = [...await db.getLiveSyncConfigIds()];
  const geoTrackMissing: string[] = [];
  for (const configId of liveConfigIds) {
    const cap = await db.getServerCapability(configId, GEO_TRACK_MODEL);
    if (knownAbsent(cap, at)) {
      geoTrackMissing.push(configId);
    }
  }
  return {
    notes: await db.getAllNotes(),
    syncRows: await db.getAllNotePerServerStatuses(),
    links: await db.getAllNoteLinks(),
    ops: await db.getAllOutboxOps(),
    uploads: await new TrackUploadStore(db).list(),
    liveConfigIds,
    geoTrackMissing,
    trackUploadEnabled: await new MapStore(db).getTrackUploadEnabled(),
    syncStopped: await db.getSyncStoppedNotes(),
    syncAllTarget: await readSyncAllTarget(db, liveConfigIds),
    now: at,
  };
}
