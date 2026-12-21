import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { EventBus } from "@odoo/owl";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService, OutboxOp } from "../services/databaseService";
import { NoteService } from "../services/note/noteService";
import { SyncService, SyncCredentials, syncSessionKey, syncConfigIdOf, TASK_CREATE } from "../services/syncService";
import { Note, NoteEntryTrackParams } from "../models/note";
import { TrackStore } from "../services/map/trackStore";
import { TrackPoint } from "../services/map/trackStats";
import { TRACK_DELETE, TRACK_UPLOAD } from "../services/map/trackSync";
import { odooDatetime } from "../services/map/trackOdoo";
import { RECORD_UNLINK, serverLabel } from "../services/noteRemoteDelete";
import { CREATE_QUIET_WINDOW_MS } from "../services/outboxMarker";

// ─── Helpers (copied from mapTrackSync.test.ts, never imported from it) ──────

const CREDS: SyncCredentials = {
  odooUrl: "https://odoo.example.com",
  username: "admin",
  password: "secret",
  database: "mydb",
};
const OTHER_CREDS: SyncCredentials = {
  odooUrl: "https://other.example.com",
  username: "admin",
  password: "secret",
  database: "otherdb",
};
const CONFIG_ID = syncConfigIdOf(CREDS);
const OTHER_CONFIG_ID = syncConfigIdOf(OTHER_CREDS);

/** Registers the application behind a set of credentials (a live sync config). */
async function addApp(db: DatabaseService, c: SyncCredentials): Promise<void> {
  await db.addApplication({
    url: c.odooUrl, username: c.username, password: c.password, database: c.database,
    odooVersion: "", autoSync: false, pollIntervalMinutes: 5, ntfyUrl: "", ntfyTopic: "", ntfyToken: "",
  } as any);
}

/** Schema a migrated install has for sync, plus the maps tables and track_uploads. */
async function prepare(db: DatabaseService, apps: SyncCredentials[] = [CREDS]): Promise<void> {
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
  for (const c of apps) await addApp(db, c);
}

/** Binds a note to a project.task on the given sync target. */
async function linkTask(db: DatabaseService, noteId: string, resId: number, configId = CONFIG_ID): Promise<void> {
  await db.addNoteLink({
    id: `link-${noteId}-${configId}`,
    noteId,
    configId,
    model: "project.task",
    resId,
    kind: "create",
    remoteState: "ok",
    createdAt: "2026-01-01T00:00:00.000Z",
    lastSyncedAt: "2026-01-01T00:00:00.000Z",
  });
}

/** Binds a note to a crm.lead on the given sync target. */
async function linkLead(db: DatabaseService, noteId: string, resId: number, configId = CONFIG_ID): Promise<void> {
  await db.addNoteLink({
    id: `link-lead-${noteId}`,
    noteId,
    configId,
    model: "crm.lead",
    resId,
    kind: "create",
    remoteState: "ok",
    createdAt: "2026-01-01T00:00:00.000Z",
    lastSyncedAt: "2026-01-01T00:00:00.000Z",
  });
}

/** The uid get_session_info answers for the session of the tests. */
const SELF_UID = 2;

/** A record as a search_read with create_uid and create_date answers it. */
interface MarkerRecord {
  id: number;
  description: string;
  create_uid: [number, string];
  create_date: string;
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

const odooError = (name: string) =>
  ({ error: { code: 200, message: "Odoo Server Error", data: { name, message: "nope" } } });

const START = Date.UTC(2026, 0, 2, 3, 0, 0);

function trackParams(over: Partial<NoteEntryTrackParams> = {}): NoteEntryTrackParams {
  return {
    name: "Tour",
    state: "done",
    startedAt: START,
    endedAt: START + 60 * 60 * 1000,
    distanceM: 1234,
    elapsedS: 3600,
    movingS: 3000,
    pointCount: 5,
    bbox: null,
    ...over,
  };
}

/** A note holding one done track entry. */
function trackNote(id: string, entryId: string, over: Partial<NoteEntryTrackParams> = {}): Note {
  return {
    id, title: "Walk", done: false, archived: false, pinned: false, tags: [],
    entries: [{ id: entryId, type: "track", params: trackParams(over) }],
  };
}

/** A note without any entry. */
function plainNote(id: string): Note {
  return { id, title: "Plain", done: false, archived: false, pinned: false, tags: [], entries: [] };
}

const point = (seq: number, lon: number, lat: number, segment: number): TrackPoint => ({
  seq, t: START + seq * 1000, lat, lon, alt: null, acc: 5, speed: null, segment,
});

async function seedPoints(db: DatabaseService, entryId: string): Promise<void> {
  await new TrackStore(db).appendPoints(entryId, [
    point(0, 0, 45, 0),
    point(1, 0.001, 45, 0),
    point(2, 0.002, 45, 0),
  ]);
}

/**
 * Server for the deletions. fields_get answers a description field on
 * project.task and crm.lead (KeyError for a model in missing) and
 * client_uuid on geo.track; get_session_info answers uid SELF_UID; a
 * search by id finds the record unless "<model>#<id>" is in gone; a
 * search by marker answers the records of marker whose description holds
 * the searched text and whose creator matches the domain's create_uid
 * clause, as Odoo does; a geo.track search finds 7; refuse answers that
 * call with an Odoo error; offline fails every call before it reaches the
 * server.
 */
function deleteServer(over: {
  gone?: string[];
  refuse?: { model: string; method: string; name: string };
  marker?: MarkerRecord[];
  offline?: boolean;
  missing?: string[];
} = {}) {
  const handler = routeFetch((url, body) => {
    if (url.endsWith("/web/session/get_session_info")) return { result: { uid: SELF_UID, partner_id: 3 } };
    const { model, method } = body.params as any;
    const kwargs = (body.params as any).kwargs ?? {};
    if (over.refuse && over.refuse.model === model && over.refuse.method === method) {
      return odooError(over.refuse.name);
    }
    if ((model === "project.task" || model === "crm.lead") && method === "fields_get") {
      return over.missing?.includes(model)
        ? odooError("builtins.KeyError")
        : { result: { description: { type: "html" } } };
    }
    if ((model === "project.task" || model === "crm.lead") && method === "search_read") {
      const domain: any[][] = kwargs.domain ?? [];
      const clause = (f: string) => domain.find((c) => c[0] === f);
      const byId = clause("id");
      if (byId) return { result: over.gone?.includes(`${model}#${byId[2]}`) ? [] : [{ id: byId[2] }] };
      const text = clause("description")?.[2];
      if (text === undefined) return { result: [] };
      const creator = clause("create_uid")?.[2];
      return {
        result: (over.marker ?? [])
          .filter((r) => r.description.toLowerCase().includes(String(text).toLowerCase()))
          .filter((r) => creator === undefined || r.create_uid[0] === creator)
          .slice(0, kwargs.limit ?? undefined),
      };
    }
    if (model === "geo.track" && method === "fields_get") return { result: { client_uuid: { type: "char" } } };
    if (model === "geo.track" && method === "search_read") return { result: [{ id: 7 }] };
    return { result: true };
  });
  if (!over.offline) return handler;
  return vi.fn(async (_url: string, _opts: { body: string }): Promise<Response> => {
    throw new TypeError("Failed to fetch");
  }) as unknown as ReturnType<typeof routeFetch>;
}

/** The unlinks sent, as "<model> <args>". */
const unlinks = (fetchMock: ReturnType<typeof routeFetch>) =>
  rpcCalls(fetchMock)
    .filter((c) => c.body.params.method === "unlink")
    .map((c) => `${c.body.params.model} ${JSON.stringify(c.body.params.args)}`);

// ─── Tests ────────────────────────────────────────────────────────────────────

let svc: SyncService;
let db: DatabaseService;

async function start(apps: SyncCredentials[] = [CREDS]): Promise<void> {
  await prepare(db, apps);
  svc = new SyncService(db);
  for (const creds of [CREDS, OTHER_CREDS]) {
    await SecureStoragePlugin.set({
      key: syncSessionKey(creds),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
  }
}

const sentRow = (entryId: string, configId: string, sig: string | null, remoteId: number | null = 7) =>
  svc.tracks.uploads.put({
    entryId, configId, remoteId, sig, refusedSig: null, error: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

/** A NoteService whose delete hooks run in the app.ts order: the mode hook, then the points dropped. */
function notes(): NoteService {
  const noteService = new NoteService(new EventBus(), db);
  noteService.crud.onBeforeDelete((note, mode) => mode === "everywhere"
    ? svc.remoteDelete.queue(note).then(() => undefined)
    : svc.tracks.forgetNoteTracks(note));
  noteService.crud.onBeforeDelete(async (note) => {
    const store = new TrackStore(db);
    for (const e of note.entries) if (e.type === "track") await store.deletePoints(e.id);
  });
  return noteService;
}

/** Note n1 with track trk-1, linked to task 41 and opportunity 51, its track copy 7 on CONFIG_ID. */
async function fixture(): Promise<Note> {
  const note = trackNote("n1", "trk-1");
  await db.addNote(note);
  await seedPoints(db, "trk-1");
  await linkTask(db, "n1", 41);
  await linkLead(db, "n1", 51);
  await sentRow("trk-1", CONFIG_ID, "s", 7);
  return note;
}

/** Every sync_outbox row of both configs. */
const allRows = async (): Promise<OutboxOp[]> => [
  ...await db.getOutboxOpsForConfig(CONFIG_ID),
  ...await db.getOutboxOpsForConfig(OTHER_CONFIG_ID),
];

/** The record.unlink row of model, or undefined. */
const unlinkRow = async (model: string): Promise<OutboxOp | undefined> =>
  (await allRows()).find((op) => op.kind === RECORD_UNLINK && op.params.model === model);

/** A task.create row of the note on CONFIG_ID with the given attempts and params. */
async function taskCreateRow(noteId: string, attempts: number, params: Record<string, any>, clientUuid?: string) {
  const op = await svc.outbox.enqueue({ noteId, configId: CONFIG_ID, kind: TASK_CREATE, params, clientUuid });
  await db.updateOutboxOp(op.id, { attempts, status: "failed", updatedAt: new Date().toISOString() });
  return op;
}

beforeEach(async () => {
  SecureStoragePlugin._store.clear();
  db = new DatabaseService();
  await db.initialize();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("NoteRemoteDeleteService — preview", () => {
  it("names the task, the opportunity and the tracks Odoo holds, per server", async () => {
    await start();
    const note = await fixture();

    expect(await svc.remoteDelete.preview(note)).toEqual([{
      configId: CONFIG_ID,
      server: "odoo.example.com",
      records: [{ model: "project.task", resId: 41 }, { model: "crm.lead", resId: 51 }],
      tracks: 1,
    }]);
  });

  it("is empty for a note with nothing in Odoo", async () => {
    await start();
    const note = plainNote("n1");
    await db.addNote(note);
    await svc.outbox.enqueue({ noteId: "n1", configId: CONFIG_ID, kind: TASK_CREATE, params: {} });

    expect(await svc.remoteDelete.preview(note)).toEqual([]);
  });

  it("leaves out a server no longer on the phone and a record deleted on the server", async () => {
    await start();
    const note = plainNote("n1");
    await db.addNote(note);
    await linkTask(db, "n1", 41, OTHER_CONFIG_ID);
    await db.addNoteLink({
      id: "link-deleted", noteId: "n1", configId: CONFIG_ID, model: "crm.lead", resId: 51,
      kind: "create", remoteState: "deleted",
      createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: "2026-01-01T00:00:00.000Z",
    });

    expect(await svc.remoteDelete.preview(note)).toEqual([]);
  });

  it("counts a creation already sent and an upload already tried", async () => {
    await start();
    const note = trackNote("n1", "trk-1");
    await db.addNote(note);
    await taskCreateRow("n1", 1, { createSentAt: new Date(START).toISOString() });
    const upload = await svc.outbox.enqueue({
      noteId: "trk-1", configId: CONFIG_ID, kind: TRACK_UPLOAD, params: { noteId: "n1" },
    });
    await db.updateOutboxOp(upload.id, { attempts: 1, status: "failed", updatedAt: new Date().toISOString() });

    expect(await svc.remoteDelete.preview(note)).toEqual([{
      configId: CONFIG_ID,
      server: "odoo.example.com",
      records: [{ model: "project.task", resId: null }],
      tracks: 1,
    }]);
  });

  it("a creation that failed before sending is not in Odoo", async () => {
    await start();
    const note = plainNote("n1");
    await db.addNote(note);
    await taskCreateRow("n1", 1, {});

    expect(await svc.remoteDelete.preview(note)).toEqual([]);
  });

  it("an autonomous track copy alone makes the note known to Odoo", async () => {
    await start();
    const note = trackNote("n1", "trk-1");
    await db.addNote(note);
    await sentRow("trk-1", CONFIG_ID, "s", 7);

    expect(await svc.remoteDelete.preview(note)).toEqual([{
      configId: CONFIG_ID, server: "odoo.example.com", records: [], tracks: 1,
    }]);
  });

  it("labels a server by its host", () => {
    expect(serverLabel("https://odoo.example.com/|admin|mydb")).toBe("odoo.example.com");
  });
});

describe("NoteRemoteDeleteService — delete everywhere", () => {
  it("queues one unlink per record and one track.delete per copy", async () => {
    await start();
    await fixture();

    await notes().crud.delete("n1", "everywhere");

    const rows = (await allRows()).map((op) => ({
      kind: op.kind, noteId: op.noteId, configId: op.configId,
      ...(op.kind === RECORD_UNLINK ? { params: op.params } : {}),
    }));
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(expect.arrayContaining([
      { kind: RECORD_UNLINK, noteId: "unlink:n1", configId: CONFIG_ID, params: { model: "project.task", resId: 41, clientUuid: null, noteTitle: "Walk" } },
      { kind: RECORD_UNLINK, noteId: "unlink:n1", configId: CONFIG_ID, params: { model: "crm.lead", resId: 51, clientUuid: null, noteTitle: "Walk" } },
      { kind: TRACK_DELETE, noteId: "trk-1", configId: CONFIG_ID },
    ]));
    expect(await db.getNoteLinks("n1")).toEqual([]);
  });

  it("runs the deletions once online, a track tied to the task included", async () => {
    await start();
    await fixture();
    await notes().crud.delete("n1", "everywhere");
    const fetchMock = deleteServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(unlinks(fetchMock).sort()).toEqual([
      "crm.lead [[51]]",
      "geo.track [[7]]",
      "project.task [[41]]",
    ]);
    expect(await allRows()).toEqual([]);
    expect(await svc.tracks.uploads.list()).toEqual([]);
    const finds = [...sent(fetchMock, "project.task", "search_read"), ...sent(fetchMock, "crm.lead", "search_read")];
    expect(finds).toHaveLength(2);
    for (const find of finds) {
      expect(find.body.params.args).toEqual([]);
      expect(find.body.params.kwargs.context.active_test).toBe(false);
    }
    expect(sent(fetchMock, "project.task", "search_read")[0].body.params.kwargs).toMatchObject({
      domain: [["id", "=", 41]], fields: ["id"], limit: 1,
    });
  });

  it("deletions queued offline wait and survive a restart", async () => {
    await start();
    await fixture();
    await notes().crud.delete("n1", "everywhere");
    vi.stubGlobal("fetch", deleteServer({ offline: true }));

    await svc.outbox.drain(CREDS, CONFIG_ID);

    const failed = await allRows();
    expect(failed).toHaveLength(3);
    for (const op of failed) expect(op).toMatchObject({ status: "failed", attempts: 1 });

    svc = new SyncService(db);
    const fetchMock = deleteServer();
    vi.stubGlobal("fetch", fetchMock);
    await svc.outbox.drain(CREDS, CONFIG_ID, { force: true });

    expect(unlinks(fetchMock).sort()).toEqual([
      "crm.lead [[51]]",
      "geo.track [[7]]",
      "project.task [[41]]",
    ]);
    expect(await allRows()).toEqual([]);
  });

  it("a refused deletion stays blocked and is logged, the others still go", async () => {
    await start();
    await fixture();
    await notes().crud.delete("n1", "everywhere");
    const fetchMock = deleteServer({
      refuse: { model: "crm.lead", method: "unlink", name: "odoo.exceptions.AccessError" },
    });
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await svc.outbox.drain(CREDS, CONFIG_ID);

    const lead = await unlinkRow("crm.lead");
    expect(lead).toMatchObject({ status: "blocked", params: { blockedReason: "refused" } });
    expect(lead!.lastError).toBeTruthy();
    expect(warn.mock.calls.some((c) => c[0] === "[note] remote deletion refused:")).toBe(true);
    expect(unlinks(fetchMock)).toEqual(expect.arrayContaining(["project.task [[41]]", "geo.track [[7]]"]));
  });

  it("a deletion everywhere writes a delete row per record, marked note supprimée", async () => {
    await start();
    await db.createSyncHistoryTable();
    await fixture();
    await notes().crud.delete("n1", "everywhere");
    vi.stubGlobal("fetch", deleteServer());

    await svc.outbox.drain(CREDS, CONFIG_ID);

    const pushed = (await db.getSyncHistory("n1")).filter((e) => e.kind === "pushed");
    expect(pushed).toHaveLength(2);
    expect(pushed).toEqual(expect.arrayContaining([
      expect.objectContaining({
        action: "delete", model: "project.task", resId: 41, noteTitle: "Walk", noteDeleted: true, reason: null,
        configId: CONFIG_ID,
      }),
      expect.objectContaining({
        action: "delete", model: "crm.lead", resId: 51, noteTitle: "Walk", noteDeleted: true, reason: null,
        configId: CONFIG_ID,
      }),
    ]));
  });

  it("a record already gone writes a delete row marked gone", async () => {
    await start();
    await db.createSyncHistoryTable();
    await fixture();
    await notes().crud.delete("n1", "everywhere");
    vi.stubGlobal("fetch", deleteServer({ gone: ["crm.lead#51"] }));

    await svc.outbox.drain(CREDS, CONFIG_ID);

    const lead = (await db.getSyncHistory("n1")).find((e) => e.model === "crm.lead");
    expect(lead).toMatchObject({ kind: "pushed", action: "delete", resId: 51, reason: "gone" });
  });

  it("a refused deletion writes an error row", async () => {
    await start();
    await db.createSyncHistoryTable();
    await fixture();
    await notes().crud.delete("n1", "everywhere");
    vi.stubGlobal("fetch", deleteServer({
      refuse: { model: "crm.lead", method: "unlink", name: "odoo.exceptions.AccessError" },
    }));
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await svc.outbox.drain(CREDS, CONFIG_ID);

    const errors = (await db.getSyncHistory("n1")).filter((e) => e.kind === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ kind: "error", action: "refused", model: "crm.lead", resId: 51, noteTitle: "Walk" });
    expect((await db.getSyncHistory("n1")).filter((e) => e.kind === "pushed").map((e) => e.model)).toEqual(["project.task"]);
  });

  it("a history that cannot be written fails no deletion", async () => {
    await start();
    await db.createSyncHistoryTable();
    await fixture();
    await notes().crud.delete("n1", "everywhere");
    const fetchMock = deleteServer();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(db, "addSyncHistory").mockRejectedValue(new Error("disk full"));
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(unlinks(fetchMock).sort()).toEqual(["crm.lead [[51]]", "geo.track [[7]]", "project.task [[41]]"]);
    expect(await allRows()).toEqual([]);
  });

  it("a refused search blocks like a refused unlink, no retry", async () => {
    await start();
    await fixture();
    await notes().crud.delete("n1", "everywhere");
    const fetchMock = deleteServer({
      refuse: { model: "crm.lead", method: "search_read", name: "odoo.exceptions.AccessError" },
    });
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(await unlinkRow("crm.lead")).toMatchObject({ status: "blocked", params: { blockedReason: "refused" } });
    expect(warn.mock.calls.some((c) => c[0] === "[note] remote deletion refused:")).toBe(true);
    expect(sent(fetchMock, "crm.lead", "unlink")).toHaveLength(0);
    expect(unlinks(fetchMock)).toEqual(expect.arrayContaining(["project.task [[41]]", "geo.track [[7]]"]));

    fetchMock.mockClear();
    await svc.outbox.drain(CREDS, CONFIG_ID, { force: true });
    expect(rpcCalls(fetchMock).filter((c) => c.body.params.model === "crm.lead")).toEqual([]);
  });

  it("a model gone from the server ends the row without a call", async () => {
    await start();
    await fixture();
    await notes().crud.delete("n1", "everywhere");
    const fetchMock = deleteServer({ missing: ["crm.lead"] });
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(sent(fetchMock, "crm.lead", "search_read")).toHaveLength(0);
    expect(sent(fetchMock, "crm.lead", "unlink")).toHaveLength(0);
    expect(await unlinkRow("crm.lead")).toBeUndefined();
    expect(sent(fetchMock, "project.task", "unlink")).toHaveLength(1);
  });

  it("a record already gone, or archived, is handled", async () => {
    await start();
    await fixture();
    await notes().crud.delete("n1", "everywhere");
    const fetchMock = deleteServer({ gone: ["project.task#41"] });
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(sent(fetchMock, "project.task", "search_read")).toHaveLength(1);
    expect(sent(fetchMock, "project.task", "unlink")).toHaveLength(0);
    expect(await unlinkRow("project.task")).toBeUndefined();
    expect(sent(fetchMock, "crm.lead", "unlink")).toHaveLength(1);
  });

  /**
   * Note n1 whose task.create (client uuid c-1) was sent at T with no
   * answer, deleted everywhere; the clock then stands past the quiet
   * window.
   */
  const T = Date.UTC(2026, 5, 1, 12, 0, 0);
  async function sentCreationDeleted(): Promise<void> {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T);
    await start();
    await db.addNote(plainNote("n1"));
    const create = await svc.outbox.enqueue({
      noteId: "n1", configId: CONFIG_ID, kind: TASK_CREATE,
      params: { createSentAt: new Date(T).toISOString() }, clientUuid: "c-1",
    });
    await db.updateOutboxOp(create.id, {
      attempts: 1, status: "failed", updatedAt: new Date(T - 60 * 60 * 1000).toISOString(),
    });
    await notes().crud.delete("n1", "everywhere");
    vi.setSystemTime(T + CREATE_QUIET_WINDOW_MS + 1000);
  }

  /** A task record: the block withMarker writes for c-1, by SELF_UID, created at T + 2 s. */
  const record = (id: number, over: Partial<MarkerRecord> = {}): MarkerRecord => ({
    id,
    description: "<p>Walk</p>\n<p><small>erplibre-mobile:c-1</small></p>",
    create_uid: [SELF_UID, "Me"],
    create_date: odooDatetime(T + 2000),
    ...over,
  });

  /** Drains CONFIG_ID once, forced, against deleteServer({ marker }); the fetch mock and console.warn spy. */
  async function drainMarker(marker: MarkerRecord[]) {
    const fetchMock = deleteServer({ marker });
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await svc.outbox.drain(CREDS, CONFIG_ID, { force: true });
    return { fetchMock, warn };
  }

  const refusedLogged = (warn: ReturnType<typeof vi.spyOn>) =>
    warn.mock.calls.some((c: unknown[]) => c[0] === "[note] remote deletion refused:");

  it("a creation already sent waits for the quiet window, then its single exact match is unlinked", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T);
    await start();
    await db.addNote(plainNote("n1"));
    const create = await svc.outbox.enqueue({
      noteId: "n1", configId: CONFIG_ID, kind: TASK_CREATE,
      params: { createSentAt: new Date(T).toISOString() }, clientUuid: "c-1",
    });
    await db.updateOutboxOp(create.id, {
      attempts: 1, status: "failed", updatedAt: new Date(T - 60 * 60 * 1000).toISOString(),
    });
    await notes().crud.delete("n1", "everywhere");
    let fetchMock = deleteServer();
    vi.stubGlobal("fetch", fetchMock);
    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(rpcCalls(fetchMock).filter((c) => c.body.params.model === "project.task")).toEqual([]);
    const waiting = await unlinkRow("project.task");
    expect(waiting).toMatchObject({ status: "failed", attempts: 0 });
    expect(waiting!.params.notBefore).toBe(new Date(T + CREATE_QUIET_WINDOW_MS).toISOString());

    vi.setSystemTime(T + CREATE_QUIET_WINDOW_MS + 1000);
    ({ fetchMock } = await drainMarker([record(77)]));

    const [search] = sent(fetchMock, "project.task", "search_read");
    expect(search.body.params.kwargs).toMatchObject({
      domain: [["create_uid", "=", SELF_UID], ["description", "ilike", "erplibre-mobile:c-1"]],
      fields: ["id", "description", "create_uid", "create_date"],
      context: { active_test: false },
    });
    expect(unlinks(fetchMock)).toEqual(["project.task [[77]]"]);
    expect(await unlinkRow("project.task")).toBeUndefined();
  });

  it("a copy of the record by another user is never unlinked", async () => {
    await sentCreationDeleted();

    const { fetchMock } = await drainMarker([record(78, { create_uid: [9, "Other"] })]);

    expect(sent(fetchMock, "project.task", "search_read")).toHaveLength(1);
    expect(sent(fetchMock, "project.task", "unlink")).toHaveLength(0);
    expect(await unlinkRow("project.task")).toBeUndefined();
  });

  /** A copy of record 77 the same user makes in Odoo a day after the creation. */
  const laterCopy = () => record(78, { create_date: odooDatetime(T + 24 * 60 * 60 * 1000) });

  it("the original is unlinked, not the user's own later copy", async () => {
    await sentCreationDeleted();

    const { fetchMock } = await drainMarker([record(77), laterCopy()]);

    expect(unlinks(fetchMock)).toEqual(["project.task [[77]]"]);
    expect(await unlinkRow("project.task")).toBeUndefined();
  });

  it("the user's own later copy alone is never unlinked", async () => {
    await sentCreationDeleted();

    const { fetchMock, warn } = await drainMarker([laterCopy()]);

    expect(sent(fetchMock, "project.task", "unlink")).toHaveLength(0);
    expect(await unlinkRow("project.task")).toMatchObject({
      status: "blocked", params: { blockedReason: "unverified", candidates: [78] },
    });
    expect(refusedLogged(warn)).toBe(true);
  });

  it("a description holding the marker text but not its block is never unlinked", async () => {
    await sentCreationDeleted();

    const { fetchMock, warn } = await drainMarker([
      record(77, { description: "<p>See erplibre-mobile:c-1 on the phone</p>" }),
    ]);

    expect(sent(fetchMock, "project.task", "unlink")).toHaveLength(0);
    expect(await unlinkRow("project.task")).toMatchObject({
      status: "blocked", params: { blockedReason: "unverified", candidates: [77] },
    });
    expect(refusedLogged(warn)).toBe(true);
  });

  it("unlinks the record whose hidden paragraph holds the exact block", async () => {
    await sentCreationDeleted();

    const { fetchMock } = await drainMarker([
      record(77, { description: '<p>Walk</p>\n<p class="d-none"><small>erplibre-mobile:c-1</small></p>' }),
    ]);

    expect(unlinks(fetchMock)).toEqual(["project.task [[77]]"]);
  });

  it("several exact matches block the row, nothing unlinked", async () => {
    await sentCreationDeleted();

    const { fetchMock, warn } = await drainMarker([record(77), record(78, { create_date: odooDatetime(T + 3000) })]);

    expect(sent(fetchMock, "project.task", "unlink")).toHaveLength(0);
    expect(await unlinkRow("project.task")).toMatchObject({
      status: "blocked", params: { blockedReason: "ambiguous", candidates: [77, 78] },
    });
    expect(refusedLogged(warn)).toBe(true);
  });

  it("no match ends the row: the creation never committed, nothing to delete", async () => {
    await sentCreationDeleted();

    const { fetchMock } = await drainMarker([]);

    expect(sent(fetchMock, "project.task", "search_read")).toHaveLength(1);
    expect(sent(fetchMock, "project.task", "unlink")).toHaveLength(0);
    expect(await unlinkRow("project.task")).toBeUndefined();
  });

  it("reports the record it unlinked with its client uuid, for the trace", async () => {
    await sentCreationDeleted();

    await drainMarker([record(77)]);

    expect(svc.trace.pending(CONFIG_ID)).toEqual([
      { model: "project.task", resId: 77, clientUuid: "c-1", event: "delete", at: expect.any(String) },
    ]);
  });

  it("reports a linked record by the link's client uuid, none for a link without one", async () => {
    await start();
    await db.addNote(plainNote("n1"));
    await db.addNoteLink({
      id: "link-n1-task", noteId: "n1", configId: CONFIG_ID, model: "project.task", resId: 41,
      kind: "create", remoteState: "ok", clientUuid: "c-41",
      createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: "2026-01-01T00:00:00.000Z",
    });
    await linkLead(db, "n1", 51);
    await notes().crud.delete("n1", "everywhere");
    const fetchMock = deleteServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(unlinks(fetchMock).sort()).toEqual(["crm.lead [[51]]", "project.task [[41]]"]);
    expect(svc.trace.pending(CONFIG_ID)).toEqual([
      { model: "project.task", resId: 41, clientUuid: "c-41", event: "delete", at: expect.any(String) },
    ]);
  });

  it("a row queued before the client uuid was kept reports the marker's", async () => {
    await sentCreationDeleted();
    const row = (await unlinkRow("project.task"))!;
    const { clientUuid: _dropped, ...older } = row.params;
    await db.updateOutboxOp(row.id, { params: older, updatedAt: new Date().toISOString() });

    await drainMarker([record(77)]);

    expect(svc.trace.pending(CONFIG_ID).map((e) => e.clientUuid)).toEqual(["c-1"]);
  });

  it("reports nothing when the deletion finds nothing", async () => {
    await sentCreationDeleted();

    await drainMarker([]);

    expect(svc.trace.pending(CONFIG_ID)).toEqual([]);
  });

  it("reports nothing when the deletion is refused", async () => {
    await sentCreationDeleted();
    vi.stubGlobal("fetch", deleteServer({
      marker: [record(77)],
      refuse: { model: "project.task", method: "unlink", name: "odoo.exceptions.AccessError" },
    }));
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await svc.outbox.drain(CREDS, CONFIG_ID, { force: true });

    expect(await unlinkRow("project.task")).toMatchObject({ status: "blocked" });
    expect(svc.trace.pending(CONFIG_ID)).toEqual([]);
  });

  it("forgetting on this phone leaves Odoo untouched", async () => {
    await start();
    await fixture();

    await notes().crud.delete("n1", "local");

    expect((await allRows()).filter((op) => op.kind === RECORD_UNLINK || op.kind === TRACK_DELETE)).toEqual([]);
    const fetchMock = deleteServer();
    vi.stubGlobal("fetch", fetchMock);
    await svc.outbox.drain(CREDS, CONFIG_ID);
    await svc.tracks.plan();
    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(rpcCalls(fetchMock).filter((c) => c.body.params.method === "unlink")).toEqual([]);
  });

  it("a delete without a mode forgets", async () => {
    await start();
    await fixture();

    await notes().crud.delete("n1");

    expect((await allRows()).filter((op) => op.kind === RECORD_UNLINK || op.kind === TRACK_DELETE)).toEqual([]);
    const fetchMock = deleteServer();
    vi.stubGlobal("fetch", fetchMock);
    await svc.outbox.drain(CREDS, CONFIG_ID);
    await svc.tracks.plan();
    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(rpcCalls(fetchMock).filter((c) => c.body.params.method === "unlink")).toEqual([]);
  });
});
