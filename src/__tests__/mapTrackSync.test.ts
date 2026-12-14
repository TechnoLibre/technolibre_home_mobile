import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { SyncService, SyncCredentials, syncSessionKey, syncConfigIdOf } from "../services/syncService";
import { Note, NoteEntryTrackParams } from "../models/note";
import { TrackStore } from "../services/map/trackStore";
import { MapStore } from "../services/map/mapStore";
import { TrackPoint } from "../services/map/trackStats";
import { trackSignature } from "../services/map/trackOdoo";
import { TRACK_DELETE, TRACK_UPLOAD } from "../services/map/trackSync";
import { addActivitiesCacheTable } from "../services/migrations/addActivitiesCacheTable";
import { addSyncTargetTables } from "../services/migrations/addSyncTargetTables";

// ─── Helpers (copied from syncService.test.ts, never imported from it) ───────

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

const geoCalls = (fetchMock: ReturnType<typeof routeFetch>) =>
  rpcCalls(fetchMock).filter((c) => c.body.params.model === "geo.track");

const odooError = (name: string) =>
  ({ error: { code: 200, message: "Odoo Server Error", data: { name, message: "nope" } } });

/**
 * Server with a geo.track model (unless noModule) and the link field on
 * project.task and crm.lead (unless noLinkField). Creates answer 41
 * (task), 51 (lead), 7 (geo.track); a geo.track search answers found,
 * or, when found is a list of answers, the next one at each search (the
 * last one repeats); refuse answers that call with an Odoo error.
 */
function geoServer(over: {
  noModule?: boolean;
  noLinkField?: boolean;
  found?: any[];
  refuse?: { model: string; method: string; name: string } | { model: string; method: string; name: string }[];
} = {}) {
  const refusals = over.refuse ? (Array.isArray(over.refuse) ? over.refuse : [over.refuse]) : [];
  const answers: any[][] = over.found && over.found.length > 0 && Array.isArray(over.found[0])
    ? over.found as any[][]
    : [over.found ?? []];
  let searches = 0;
  return routeFetch((_url, body) => {
    const { model, method } = body.params as any;
    const kwargs = (body.params as any).kwargs ?? {};
    const refusal = refusals.find((r) => r.model === model && r.method === method);
    if (refusal) return odooError(refusal.name);
    if (model === "geo.track" && method === "fields_get") {
      return over.noModule ? odooError("builtins.KeyError") : { result: { client_uuid: { type: "char" } } };
    }
    if ((model === "project.task" || model === "crm.lead") && method === "fields_get") {
      return { result: over.noLinkField ? {} : { geo_track_ids: { type: "many2many" } } };
    }
    if (model === "res.partner" && method === "search_read") {
      return { result: kwargs.domain?.[0]?.[2] === 5 ? [{ id: 5 }] : [] };
    }
    if ((model === "crm.tag" || model === "project.tags") && method === "search_read") {
      return { result: [{ id: 31, name: "urgent" }] };
    }
    if (model === "project.task" && method === "create") return { result: 41 };
    if (model === "crm.lead" && method === "create") return { result: 51 };
    if (model === "geo.track" && method === "search_read") {
      const answer = answers[Math.min(searches, answers.length - 1)];
      searches++;
      return { result: answer };
    }
    if (model === "geo.track" && method === "create") return { result: 7 };
    if (method === "search_read") return { result: [] };
    return { result: true };
  });
}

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

const point = (seq: number, lon: number, lat: number, segment: number): TrackPoint => ({
  seq, t: START + seq * 1000, lat, lon, alt: null, acc: 5, speed: null, segment,
});

/** 3 positions in segment 0, 2 in segment 1. */
async function seedPoints(db: DatabaseService, entryId: string): Promise<void> {
  await new TrackStore(db).appendPoints(entryId, [
    point(0, 0, 45, 0),
    point(1, 0.001, 45, 0),
    point(2, 0.002, 45, 0),
    point(3, 0.010, 45.010, 1),
    point(4, 0.011, 45.011, 1),
  ]);
}

function queueUpload(svc: SyncService, entryId: string, configId = CONFIG_ID, noteId = "n1") {
  return svc.outbox.enqueue({ noteId: entryId, configId, kind: TRACK_UPLOAD, params: { noteId } });
}

function queueDelete(svc: SyncService, entryId: string, configId = CONFIG_ID) {
  return svc.outbox.enqueue({ noteId: entryId, configId, kind: TRACK_DELETE, params: {} });
}

/** The values of the single geo.track create or write sent. */
function sentValues(call: { body: RpcBody }): Record<string, any> {
  const args = call.body.params.args!;
  return call.body.params.method === "create" ? args[0] : args[1];
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("TrackSyncService — outbox kinds", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepare(db, [CREDS, OTHER_CREDS]);
    svc = new SyncService(db);
    for (const creds of [CREDS, OTHER_CREDS]) {
      await SecureStoragePlugin.set({
        key: syncSessionKey(creds),
        value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
      });
    }
  });

  afterEach(() => vi.unstubAllGlobals());

  it("creates one geo.track for a queued upload", async () => {
    const note = trackNote("n1", "trk-1");
    await db.addNote(note);
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1");
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    const creates = sent(fetchMock, "geo.track", "create");
    expect(creates).toHaveLength(1);
    const values = sentValues(creates[0]);
    expect(values.client_uuid).toBe("trk-1");
    expect(values.simplify_m).toBe(5);
    expect(values.point_count).toBe(5);
    const geometry = JSON.parse(values.geometry_lonlat);
    expect(geometry.coordinates).toHaveLength(2);
    expect(geometry.coordinates[0][0]).toEqual([0, 45]);
    const row = await svc.tracks.uploads.get("trk-1", CONFIG_ID);
    expect(row).toMatchObject({
      remoteId: 7, sig: trackSignature(note.entries[0].params as NoteEntryTrackParams), refusedSig: null, error: null,
    });
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
  });

  it("writes the geo.track found by client_uuid instead of creating a second", async () => {
    await db.addNote(trackNote("n1", "trk-1"));
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1");
    const fetchMock = geoServer({ found: [{ id: 7 }] });
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    const [search] = sent(fetchMock, "geo.track", "search_read");
    expect(search.body.params.args).toEqual([]);
    expect(search.body.params.kwargs).toEqual({
      domain: [["client_uuid", "=", "trk-1"]], fields: ["id"], limit: 1,
    });
    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(0);
    const writes = sent(fetchMock, "geo.track", "write");
    expect(writes).toHaveLength(1);
    expect(writes[0].body.params.args![0]).toEqual([7]);
    expect(sentValues(writes[0]).client_uuid).toBe("trk-1");
    expect((await svc.tracks.uploads.get("trk-1", CONFIG_ID))?.remoteId).toBe(7);
  });

  it("adopts the record a crossing create left", async () => {
    await db.addNote(trackNote("n1", "trk-1"));
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1");
    const fetchMock = geoServer({
      found: [[], [{ id: 9 }]],
      refuse: { model: "geo.track", method: "create", name: "odoo.exceptions.ValidationError" },
    });
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(sent(fetchMock, "geo.track", "search_read")).toHaveLength(2);
    const writes = sent(fetchMock, "geo.track", "write");
    expect(writes).toHaveLength(1);
    expect(writes[0].body.params.args![0]).toEqual([9]);
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toMatchObject({ remoteId: 9, refusedSig: null });
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
  });

  it("records a refusal and does not send the same track again", async () => {
    const note = trackNote("n1", "trk-1");
    await db.addNote(note);
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1");
    const fetchMock = geoServer({
      found: [[], []],
      refuse: { model: "geo.track", method: "create", name: "odoo.exceptions.ValidationError" },
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(result).toMatchObject({ failed: 0, blocked: 0 });
    const row = await svc.tracks.uploads.get("trk-1", CONFIG_ID);
    expect(row?.refusedSig).toBe(trackSignature(note.entries[0].params as NoteEntryTrackParams));
    expect(row?.error).toBeTruthy();
    expect(row?.remoteId).toBeNull();
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);

    fetchMock.mockClear();
    await queueUpload(svc, "trk-1");
    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(geoCalls(fetchMock)).toHaveLength(0);
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
  });

  it("records a refusal of the write to the record found", async () => {
    await db.addNote(trackNote("n1", "trk-1"));
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1");
    const fetchMock = geoServer({
      found: [{ id: 7 }],
      refuse: { model: "geo.track", method: "write", name: "odoo.exceptions.AccessError" },
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(result).toMatchObject({ failed: 0, blocked: 0 });
    const row = await svc.tracks.uploads.get("trk-1", CONFIG_ID);
    expect(row?.refusedSig).toBeTruthy();
    expect(row?.error).toBeTruthy();
  });

  it("sends nothing for an unchanged track", async () => {
    await db.addNote(trackNote("n1", "trk-1"));
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1");
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);
    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(1);

    fetchMock.mockClear();
    await queueUpload(svc, "trk-1");
    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(geoCalls(fetchMock)).toHaveLength(0);
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
  });

  it("a track whose points draw no line is recorded and not queued again", async () => {
    const note = trackNote("n1", "trk-1");
    await db.addNote(note);
    await new TrackStore(db).appendPoints("trk-1", [point(0, 0, 45, 0), point(1, 0.010, 45.010, 1)]);
    const empty = trackNote("n2", "trk-2");
    await db.addNote(empty);
    await queueUpload(svc, "trk-1");
    await queueUpload(svc, "trk-2", CONFIG_ID, "n2");
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(result).toMatchObject({ failed: 0, blocked: 0 });
    for (const method of ["search_read", "create", "write"]) {
      expect(sent(fetchMock, "geo.track", method)).toHaveLength(0);
    }
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
    for (const [entryId, n] of [["trk-1", note], ["trk-2", empty]] as const) {
      expect(await svc.tracks.uploads.get(entryId, CONFIG_ID)).toMatchObject({
        entryId,
        configId: CONFIG_ID,
        remoteId: null,
        sig: null,
        refusedSig: trackSignature(n.entries[0].params as NoteEntryTrackParams),
        error: "no line",
      });
    }
  });

  it("drops the upload silently when the server has no geo.track", async () => {
    await db.addNote(trackNote("n1", "trk-1"));
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1");
    const fetchMock = geoServer({ noModule: true });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(result).toMatchObject({ failed: 0, blocked: 0 });
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(0);
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toBeNull();
  });

  it("keeps the upload for a retry after a network error", async () => {
    await db.addNote(trackNote("n1", "trk-1"));
    await seedPoints(db, "trk-1");
    const op = await queueUpload(svc, "trk-1");
    const server = geoServer();
    const fetchMock = vi.fn(async (url: string, opts: { body: string }) => {
      const { model, method } = JSON.parse(opts.body).params ?? {};
      if (model === "geo.track" && method === "search_read") throw new TypeError("Failed to fetch");
      return server(url, opts);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(result.failed).toBe(1);
    expect(await db.getOutboxOp(op.id)).toMatchObject({ status: "failed", attempts: 1 });
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toBeNull();
  });

  it("a queued upload sends nothing once the setting is off", async () => {
    await db.addNote(trackNote("n1", "trk-1"));
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1");
    await new MapStore(db).setTrackUploadEnabled(false);
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(geoCalls(fetchMock)).toHaveLength(0);
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
  });

  it("simplifies with the Maps setting", async () => {
    // 20 positions about 8 m apart eastward, 2 m north then south in turn
    const zigzag = Array.from({ length: 20 }, (_, i) =>
      point(i, i * 0.0001, 45 + (i % 2 === 0 ? 1 : -1) * (2 / 111195), 0));
    const store = new TrackStore(db);
    const maps = new MapStore(db);
    await db.addNote(trackNote("n1", "trk-1", { pointCount: 20 }));
    await store.appendPoints("trk-1", zigzag);
    await maps.setTrackSimplifyM(50);
    await queueUpload(svc, "trk-1");
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);
    await svc.outbox.drain(CREDS, CONFIG_ID);
    const first = sentValues(sent(fetchMock, "geo.track", "create")[0]);
    expect(JSON.parse(first.geometry_lonlat).coordinates[0]).toHaveLength(2);
    expect(first.simplify_m).toBe(50);

    fetchMock.mockClear();
    await db.addNote(trackNote("n2", "trk-2", { pointCount: 20 }));
    await store.appendPoints("trk-2", zigzag);
    await maps.setTrackSimplifyM(0);
    await queueUpload(svc, "trk-2", CONFIG_ID, "n2");
    await svc.outbox.drain(CREDS, CONFIG_ID);
    const second = sentValues(sent(fetchMock, "geo.track", "create")[0]);
    expect(JSON.parse(second.geometry_lonlat).coordinates[0]).toHaveLength(20);
    expect(second.simplify_m).toBe(0);
  });

  it("deletes the geo.track by client_uuid", async () => {
    await svc.tracks.uploads.put({
      entryId: "trk-1", configId: CONFIG_ID, remoteId: 7, sig: "s", refusedSig: null, error: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await queueDelete(svc, "trk-1");
    const fetchMock = geoServer({ found: [{ id: 7 }] });
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    const methods = geoCalls(fetchMock)
      .map((c) => c.body.params.method)
      .filter((m) => m === "search_read" || m === "unlink");
    expect(methods).toEqual(["search_read", "unlink"]);
    const [unlink] = sent(fetchMock, "geo.track", "unlink");
    expect(unlink.body.params.args).toEqual([[7]]);
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toBeNull();
    expect(rpcCalls(fetchMock).some((c) => c.body.params.method === "unlink_orphans")).toBe(false);
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
  });

  it("a delete whose entry is back in a note sends nothing", async () => {
    await db.addNote(trackNote("n1", "trk-1"));
    await svc.tracks.uploads.put({
      entryId: "trk-1", configId: CONFIG_ID, remoteId: 7, sig: "s", refusedSig: null, error: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await queueDelete(svc, "trk-1");
    const fetchMock = geoServer({ found: [{ id: 7 }] });
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(geoCalls(fetchMock)).toHaveLength(0);
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
    expect((await svc.tracks.uploads.get("trk-1", CONFIG_ID))?.remoteId).toBe(7);
  });

  it("a delete the server refuses stays blocked", async () => {
    await svc.tracks.uploads.put({
      entryId: "trk-1", configId: CONFIG_ID, remoteId: 7, sig: "s", refusedSig: null, error: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const op = await queueDelete(svc, "trk-1");
    const fetchMock = geoServer({
      found: [{ id: 7 }],
      refuse: { model: "geo.track", method: "unlink", name: "odoo.exceptions.AccessError" },
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(result.blocked).toBe(1);
    expect((await db.getOutboxOp(op.id))?.status).toBe("blocked");
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).not.toBeNull();
  });

  it("a delete on a server without geo.track forgets the upload", async () => {
    await svc.tracks.uploads.put({
      entryId: "trk-1", configId: CONFIG_ID, remoteId: 7, sig: "s", refusedSig: null, error: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await queueDelete(svc, "trk-1");
    const fetchMock = geoServer({ noModule: true });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(result).toMatchObject({ failed: 0, blocked: 0 });
    expect(sent(fetchMock, "geo.track", "unlink")).toHaveLength(0);
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toBeNull();
  });

  it("keeps each server's upload apart", async () => {
    await db.addNote(trackNote("n1", "trk-1"));
    await seedPoints(db, "trk-1");
    await linkTask(db, "n1", 41, OTHER_CONFIG_ID);
    await queueUpload(svc, "trk-1", OTHER_CONFIG_ID);
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(OTHER_CREDS, OTHER_CONFIG_ID);

    const [create] = sent(fetchMock, "geo.track", "create");
    expect(create.url).toContain("other.example.com");
    expect((await svc.tracks.uploads.get("trk-1", OTHER_CONFIG_ID))?.remoteId).toBe(7);
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toBeNull();
  });

  it("moves the uploads with a renamed sync config", async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    await addSyncTargetTables(db);
    await addActivitiesCacheTable(db);
    await db.createSyncOutboxTable();
    await db.createNoteLinksTable();
    await db.addSyncColumnsToNotes();
    await db.addSyncConfigIdColumn();
    await db.addSelectedSyncConfigIdsColumn();
    await db.addSyncPerServerStatusColumn();
    await db.createSyncPullCursorsTable();
    await db.createServerCapabilitiesTable();
    await db.createRemoteRecordsCacheTable();
    await db.createChatTables();
    await db.createTrackUploadsTable();
    const svc = new SyncService(db);
    await svc.tracks.uploads.put({
      entryId: "trk-1", configId: CONFIG_ID, remoteId: 7, sig: "s", refusedSig: null, error: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });

    await db.renameSyncConfigId(CONFIG_ID, "new|id");

    expect(await svc.tracks.uploads.get("trk-1", "new|id")).not.toBeNull();
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toBeNull();
    expect(await svc.tracks.uploads.list()).toHaveLength(1);
  });
});

describe("TrackUploadStore", () => {
  it("lists nothing while the table does not exist", async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    vi.spyOn(db, "rawQuery").mockRejectedValueOnce(new Error("no such table: track_uploads"));
    const svc = new SyncService(db);
    expect(await svc.tracks.uploads.list()).toEqual([]);
    vi.restoreAllMocks();
  });

});
