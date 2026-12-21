import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { EventBus } from "@odoo/owl";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { NoteService } from "../services/note/noteService";
import { SyncService, SyncCredentials, syncSessionKey, syncConfigIdOf, MESSAGE_POST } from "../services/syncService";
import { Note, NoteEntryTrackParams } from "../models/note";
import { TrackStore } from "../services/map/trackStore";
import { TrackPoint } from "../services/map/trackStats";
import { trackSignature } from "../services/map/trackOdoo";
import { TRACK_DELETE } from "../services/map/trackSync";
import { noteWhere, loadDataMapInput } from "../services/dataMap";
import { addNoteSyncStopped } from "../services/migrations/addNoteSyncStopped";
import { APP_MIGRATIONS } from "../services/migrations";

// ─── Helpers (copied from mapTrackSync.test.ts, never imported from it) ──────

const CREDS: SyncCredentials = {
  odooUrl: "https://odoo.example.com",
  username: "admin",
  password: "secret",
  database: "mydb",
};
const CONFIG_ID = syncConfigIdOf(CREDS);

/** Registers the application behind a set of credentials (a live sync config). */
async function addApp(db: DatabaseService, c: SyncCredentials): Promise<void> {
  await db.addApplication({
    url: c.odooUrl, username: c.username, password: c.password, database: c.database,
    odooVersion: "", autoSync: false, pollIntervalMinutes: 5, ntfyUrl: "", ntfyTopic: "", ntfyToken: "",
  } as any);
}

/** Schema a migrated install has for sync, the maps tables, track_uploads and sync_stopped. */
async function prepare(db: DatabaseService): Promise<void> {
  await db.addSyncColumnsToNotes();
  await db.addSyncConfigIdColumn();
  await db.addSelectedSyncConfigIdsColumn();
  await db.addSyncPerServerStatusColumn();
  await db.addSyncFieldsToApplications();
  await db.addNtfyTokenColumn();
  await db.createNoteLinksTable();
  await db.createSyncPullCursorsTable();
  await db.createSyncOutboxTable();
  await db.createServerCapabilitiesTable();
  await db.createRemoteRecordsCacheTable();
  await db.createSyncTargetPrefsTable();
  await db.createTagsTable();
  await db.createUserGraphicPrefsTable();
  await db.createMapTables();
  await db.createTrackUploadsTable();
  await db.addNoteSyncStoppedColumn();
  await addApp(db, CREDS);
}

type RpcBody = { params: { model?: string; method?: string; args?: any[]; kwargs?: any; login?: string } };

/** fetch mock answering each call through handler(url, parsed JSON body). */
function routeFetch(handler: (url: string, body: RpcBody) => object) {
  return vi.fn(async (url: string, opts: { body: string }) => {
    const bodyText = JSON.stringify(handler(url, JSON.parse(opts.body)));
    return {
      ok: true,
      status: 200,
      text: async () => bodyText,
      headers: { forEach: () => {} },
    } as unknown as Response;
  });
}

const rpcCalls = (fetchMock: ReturnType<typeof routeFetch>) =>
  fetchMock.mock.calls.map(([url, opts]) => ({ url, body: JSON.parse(opts.body) as RpcBody }));

const sent = (fetchMock: ReturnType<typeof routeFetch>, model: string, method: string) =>
  rpcCalls(fetchMock).filter((c) => c.body.params.model === model && c.body.params.method === method);

const START = Date.UTC(2026, 0, 2, 3, 0, 0);
const TRACK_ENTRY_ID = "trk-1";

function trackParams(): NoteEntryTrackParams {
  return {
    name: "Tour", state: "done", startedAt: START, endedAt: START + 60 * 60 * 1000,
    distanceM: 1234, elapsedS: 3600, movingS: 3000, pointCount: 3, bbox: null,
  };
}

const NOTE: Note = {
  id: "n1", title: "Walk", done: false, archived: false, pinned: false, tags: [],
  entries: [{ id: TRACK_ENTRY_ID, type: "track", params: trackParams() }],
};

const point = (seq: number, lon: number, lat: number): TrackPoint => ({
  seq, t: START + seq * 1000, lat, lon, alt: null, acc: 5, speed: null, segment: 0,
});

/** A "create" link of n1 to a record of model on CONFIG_ID. */
async function link(db: DatabaseService, id: string, model: string, resId: number): Promise<void> {
  await db.addNoteLink({
    id, noteId: "n1", configId: CONFIG_ID, model, resId, kind: "create", remoteState: "ok",
    createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: "2026-01-01T00:00:00.000Z",
  });
}

/** A task row as search_read answers it, Odoo 18. */
const taskRow = (id: number, name: string) => ({
  id, name, description: false, priority: "0", active: true, tag_ids: [], date_deadline: false,
  state: "01_in_progress", write_date: "2026-01-03 10:00:00",
});
const leadRow = (id: number, name: string) => ({
  id, name, description: false, tag_ids: [], date_deadline: false, write_date: "2026-01-03 10:00:00",
});

/**
 * A server holding records by model: task 5 and lead 9 (unless given),
 * geo.track 7 for the track entry. fields_get answers geo_track_ids on
 * project.task and crm.lead, client_uuid on geo.track. A search_read
 * answers the stored records matching its id / client_uuid clauses; one
 * with a write_date clause (a pull) answers pulled[model] instead, nothing
 * by default. create stores a record (task 41, lead 51, geo.track 8),
 * unlink removes it, any other call answers true. offline fails every
 * call before it reaches the server.
 */
function odooServer(over: {
  records?: Record<string, any[]>;
  pulled?: Record<string, any[]>;
  offline?: boolean;
} = {}) {
  const store = new Map<string, Map<number, any>>();
  const initial = over.records ?? {
    "project.task": [taskRow(5, "Walk")],
    "crm.lead": [leadRow(9, "Walk")],
    "geo.track": [{ id: 7, client_uuid: TRACK_ENTRY_ID }],
  };
  for (const [model, rows] of Object.entries(initial)) store.set(model, new Map(rows.map((r) => [r.id, r])));
  const nextId: Record<string, number> = { "project.task": 41, "crm.lead": 51, "geo.track": 8 };
  const handler = routeFetch((url, body) => {
    if (url.endsWith("/web/session/get_session_info")) return { result: { uid: 2, partner_id: 3 } };
    const { model, method, args } = body.params as any;
    const kwargs = (body.params as any).kwargs ?? {};
    const rows = store.get(model) ?? new Map<number, any>();
    if (method === "fields_get") {
      if (model === "geo.track") return { result: { client_uuid: { type: "char" } } };
      return { result: { geo_track_ids: { type: "many2many" }, description: { type: "html" } } };
    }
    if (method === "search_read") {
      const domain: any[][] = kwargs.domain ?? [];
      if (domain.some((c) => c[0] === "write_date")) return { result: over.pulled?.[model] ?? [] };
      const clauses = domain.filter((c) => Array.isArray(c));
      if (clauses.some((c) => c[0] !== "id" && c[0] !== "client_uuid")) return { result: [] };
      const found = [...rows.values()].filter((r) => clauses.every((c) =>
        c[1] === "in" ? c[2].includes(r[c[0]]) : r[c[0]] === c[2]));
      return { result: found };
    }
    if (method === "create") {
      const id = nextId[model] ?? 100;
      nextId[model] = id + 1;
      rows.set(id, { id, ...args[0] });
      store.set(model, rows);
      return { result: id };
    }
    if (method === "unlink") {
      for (const id of args[0]) rows.delete(id);
      return { result: true };
    }
    return { result: true };
  });
  if (!over.offline) return handler;
  return vi.fn(async (_url: string, _opts: { body: string }): Promise<Response> => {
    throw new TypeError("Failed to fetch");
  }) as unknown as ReturnType<typeof routeFetch>;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("SyncService — stop, resume and pull one note's sync", () => {
  let svc: SyncService;
  let db: DatabaseService;
  let noteService: NoteService;
  let fetchMock: ReturnType<typeof routeFetch>;

  /** A whole sync run on CREDS: plan, push, outbox, pull. */
  const drain = () => svc.syncAll(CREDS);

  /** Stubs fetch with server. */
  const serve = (server: ReturnType<typeof routeFetch>) => {
    fetchMock = server;
    vi.stubGlobal("fetch", fetchMock);
  };

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepare(db);
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
    noteService = new NoteService(new EventBus(), db);
    await db.addNote(NOTE);
    await new TrackStore(db).appendPoints(TRACK_ENTRY_ID, [point(0, 0, 45), point(1, 0.001, 45), point(2, 0.002, 45)]);
    await link(db, "link-task", "project.task", 5);
    await link(db, "link-lead", "crm.lead", 9);
    await svc.tracks.uploads.put({
      entryId: TRACK_ENTRY_ID, configId: CONFIG_ID, remoteId: 7, sig: trackSignature(trackParams()),
      refusedSig: null, error: null, updatedAt: "2026-01-01T00:00:00.000Z",
    });
    // Offline unless a test serves: nothing may reach the network unasked
    serve(odooServer({ offline: true }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("stop keep: the flag is set, the note's queued rows are cancelled, its statuses cleared", async () => {
    await db.markNotePendingForConfigs("n1", [CONFIG_ID]);
    await svc.outbox.enqueue({ noteId: "n1", configId: CONFIG_ID, kind: MESSAGE_POST, params: {} });

    await svc.stopNoteSync("n1", "keep");

    expect(await db.getNoteSyncStop("n1")).toMatchObject({ mode: "keep", removed: [] });
    expect((await db.getOutboxOpsForNote("n1")).filter((op) => op.status !== "running")).toEqual([]);
    expect(await db.getNotePerServerStatus("n1")).toEqual({});
    expect(await db.refreshNoteSyncStatus("n1")).toBe("local");
    expect((await db.getNoteLinks("n1")).map((l) => l.remoteState)).toEqual(["ok", "ok"]);
  });

  it("an edit after stop keeps the note out of the push queue", async () => {
    await svc.stopNoteSync("n1", "keep");
    serve(odooServer());

    await noteService.crud.edit("n1", { ...NOTE, title: "changé" });

    expect(await db.getNoteIdsPendingForConfig(CONFIG_ID)).not.toContain("n1");
    await svc.pushNote(CREDS, "n1");
    expect(rpcCalls(fetchMock)).toEqual([]);
  });

  it("a stopped note stays out of the push queue even with a pending status", async () => {
    await svc.stopNoteSync("n1", "keep");
    await db.setNotePerServerStatus("n1", CONFIG_ID, "pending");

    expect(await db.getNoteIdsPendingForConfig(CONFIG_ID)).not.toContain("n1");
  });

  it("an edit after stop leaves noteWhere/noteSyncServers without pending", async () => {
    await svc.stopNoteSync("n1", "keep");

    await noteService.crud.edit("n1", { ...NOTE, title: "changé" });
    await db.markNotePendingForConfigs("n1", [CONFIG_ID]);

    expect(await db.getNotePerServerStatus("n1")).toEqual({});
    const where = noteWhere(await loadDataMapInput(db), "n1");
    expect(where.places.map((p) => p.state)).not.toContain("pending");
    expect((await db.getNoteById("n1"))!.title).toBe("changé");
  });

  it("the pull skips the links of a stopped note", async () => {
    await svc.stopNoteSync("n1", "keep");
    serve(odooServer({ pulled: { "project.task": [taskRow(5, "Titre serveur")] } }));

    await drain();

    expect((await db.getNoteById("n1"))!.title).toBe("Walk");
    expect(sent(fetchMock, "project.task", "search_read")).toEqual([]);
  });

  it("stop remove: one record.unlink per task and lead, links marked deleted, track copies planned for deletion", async () => {
    await svc.stopNoteSync("n1", "remove");

    const ops = await db.getOutboxOpsForNote("unlink:n1");
    expect(ops.map((o) => o.params.model).sort()).toEqual(["crm.lead", "project.task"]);
    expect((await db.getNoteLinks("n1")).map((l) => l.remoteState)).toEqual(["deleted", "deleted"]);
    expect((await db.getNoteSyncStop("n1"))!.removed.map((r) => [r.kind, r.resId]).sort())
      .toEqual([["lead", 9], ["task", 5]]);
    // stopNoteSync ran plan() itself: the uploaded track's copy is already queued for deletion
    expect((await db.getOutboxOpsForConfig(CONFIG_ID)).filter((o) => o.kind === TRACK_DELETE).map((o) => o.noteId))
      .toEqual([TRACK_ENTRY_ID]);
  });

  it("resume clears the flag and marks the note pending on its linked servers", async () => {
    await svc.stopNoteSync("n1", "keep");
    await svc.resumeNoteSync("n1");

    expect(await db.getNoteSyncStop("n1")).toBeNull();
    expect(await db.getNoteIdsPendingForConfig(CONFIG_ID)).toContain("n1");
    expect(await db.getNotePerServerStatus("n1")).toEqual({ [CONFIG_ID]: "pending" });
  });

  it("resume after remove recreates the task on the next sync and re-uploads the tracks", async () => {
    await svc.stopNoteSync("n1", "remove");
    serve(odooServer());
    await drain(); // record.unlink and track.delete run
    expect(sent(fetchMock, "project.task", "unlink")).toHaveLength(1);
    expect(sent(fetchMock, "crm.lead", "unlink")).toHaveLength(1);
    expect(sent(fetchMock, "geo.track", "unlink")).toHaveLength(1);

    await svc.resumeNoteSync("n1");
    await drain(); // syncAll: the queued creations are the user's confirmation

    expect(sent(fetchMock, "project.task", "create")).toHaveLength(1);
    expect(sent(fetchMock, "crm.lead", "create")).toHaveLength(1);
    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(1);
    expect((await db.getNoteLinks("n1")).filter((l) => l.kind === "create" && l.remoteState === "ok")
      .map((l) => l.model).sort()).toEqual(["crm.lead", "project.task"]);
    expect(await db.refreshNoteSyncStatus("n1")).toBe("synced");
  });

  it("resume before the removal ran cancels it and keeps the records", async () => {
    await svc.stopNoteSync("n1", "remove"); // offline: nothing ran
    await svc.resumeNoteSync("n1");

    expect((await db.getOutboxOpsForNote("unlink:n1")).filter((o) => o.status !== "running")).toEqual([]);
    expect((await db.getNoteLinks("n1")).map((l) => l.remoteState)).toEqual(["ok", "ok"]);
    serve(odooServer());
    await drain();
    expect(sent(fetchMock, "project.task", "create")).toEqual([]);
    expect(sent(fetchMock, "project.task", "unlink")).toEqual([]);
    expect(sent(fetchMock, "geo.track", "unlink")).toEqual([]);
  });

  it("pullNote merges this note's task and sends nothing", async () => {
    serve(odooServer({ records: { "project.task": [taskRow(5, "Titre serveur")] } }));

    expect(await svc.pullNote(CREDS, "n1")).toEqual({ changed: true, read: 1, conflicts: 0 });

    expect((await db.getNoteById("n1"))!.title).toBe("Titre serveur");
    expect(rpcCalls(fetchMock).map((c) => c.body.params.method).filter((m) => m && m !== "search_read")).toEqual([]);
  });

  it("pullNote refuses a stopped note without a call", async () => {
    await svc.stopNoteSync("n1", "keep");
    serve(odooServer({ records: { "project.task": [taskRow(5, "Titre serveur")] } }));

    expect(await svc.pullNote(CREDS, "n1")).toEqual({ changed: false, read: 0, conflicts: 0 });
    expect(rpcCalls(fetchMock)).toEqual([]);
  });

  it("pullNote throws a transport failure", async () => {
    await expect(svc.pullNote(CREDS, "n1")).rejects.toThrow();
  });

  it("migration 2026121501 adds sync_stopped once", async () => {
    const fresh = new DatabaseService();
    await fresh.initialize();
    await addNoteSyncStopped(fresh);
    await addNoteSyncStopped(fresh);

    const cols = (await fresh.rawQuery("PRAGMA table_info(notes)")).map((c) => c.name);
    expect(cols.filter((c) => c === "sync_stopped")).toHaveLength(1);
    expect(APP_MIGRATIONS.find((m) => m.version === 2026121501)?.run).toBe(addNoteSyncStopped);
  });
});
