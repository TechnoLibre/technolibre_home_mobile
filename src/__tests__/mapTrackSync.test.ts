import { describe, it, expect, beforeEach, vi, afterEach, type MockInstance } from "vitest";
import { EventBus } from "@odoo/owl";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { NoteService } from "../services/note/noteService";
import { SyncService, SyncCredentials, syncSessionKey, syncConfigIdOf } from "../services/syncService";
import { Note, NoteEntryTrackParams } from "../models/note";
import { TrackStore } from "../services/map/trackStore";
import { MapStore } from "../services/map/mapStore";
import { TrackPoint } from "../services/map/trackStats";
import { trackSignature } from "../services/map/trackOdoo";
import {
  TRACK_DELETE, TRACK_SERVER_REFUSED, TRACK_UNREACHABLE, TRACK_UPLOAD, errorClass,
} from "../services/map/trackSync";
import { moveTrackEntry } from "../services/map/trackEntryEdit";
import { CAPABILITY_ABSENT_MAX_AGE_MS } from "../services/odoo/capabilityService";
import { addActivitiesCacheTable } from "../services/migrations/addActivitiesCacheTable";
import { addSyncTargetTables } from "../services/migrations/addSyncTargetTables";
import { readSyncAll, writeSyncAll } from "../services/syncAllNotes";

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

type Refusal = { model: string; method: string; name: string; field?: string };

/**
 * Server with a geo.track model (unless noModule) and the link field on
 * project.task and crm.lead (unless noLinkField). Creates answer 41
 * (task), 51 (lead), 7 (geo.track); a geo.track search answers found,
 * or, when found is a list of answers, the next one at each search (the
 * last one repeats); refuse answers that call with an Odoo error, only
 * when its values (args[1]) hold `field` if one is given.
 */
function geoServer(over: {
  noModule?: boolean;
  noLinkField?: boolean;
  found?: any[];
  refuse?: Refusal | Refusal[];
} = {}) {
  const refusals = over.refuse ? (Array.isArray(over.refuse) ? over.refuse : [over.refuse]) : [];
  const answers: any[][] = over.found && over.found.length > 0 && Array.isArray(over.found[0])
    ? over.found as any[][]
    : [over.found ?? []];
  let searches = 0;
  return routeFetch((_url, body) => {
    const { model, method } = body.params as any;
    const kwargs = (body.params as any).kwargs ?? {};
    const values = (body.params as any).args?.[1];
    const refusal = refusals.find((r) => r.model === model && r.method === method
      && (!r.field || (!!values && typeof values === "object" && r.field in values)));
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
    // Every other model exists, without fields: a recheck goes past it
    if (method === "fields_get") return { result: {} };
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

  it.each(["odoo.exceptions.AccessError", "odoo.exceptions.UserError"])(
    "records a search by client_uuid Odoo refuses (%s) as a refusal, not a failure",
    async (name) => {
      const note = trackNote("n1", "trk-1");
      await db.addNote(note);
      await seedPoints(db, "trk-1");
      await queueUpload(svc, "trk-1");
      const fetchMock = geoServer({ refuse: { model: "geo.track", method: "search_read", name } });
      vi.stubGlobal("fetch", fetchMock);

      const result = await svc.outbox.drain(CREDS, CONFIG_ID);

      expect(result).toMatchObject({ failed: 0, blocked: 0 });
      expect(sent(fetchMock, "geo.track", "create")).toHaveLength(0);
      expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
      expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toMatchObject({
        remoteId: null,
        sig: null,
        refusedSig: trackSignature(note.entries[0].params as NoteEntryTrackParams),
        error: expect.stringContaining("nope"),
      });
      expect(await svc.tracks.plan()).toBe(0);
    },
  );

  it("records a refused second search, after a refused create, as a refusal", async () => {
    const note = trackNote("n1", "trk-1");
    await db.addNote(note);
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1");
    const server = geoServer({
      refuse: { model: "geo.track", method: "create", name: "odoo.exceptions.ValidationError" },
    });
    const denied = routeFetch(() => odooError("odoo.exceptions.AccessError"));
    let searches = 0;
    const fetchMock = vi.fn(async (url: string, opts: { body: string }) => {
      const { model, method } = JSON.parse(opts.body).params ?? {};
      if (model === "geo.track" && method === "search_read" && searches++ > 0) return denied(url, opts);
      return server(url, opts);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(result).toMatchObject({ failed: 0, blocked: 0 });
    expect(searches).toBe(2);
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toMatchObject({
      remoteId: null,
      refusedSig: trackSignature(note.entries[0].params as NoteEntryTrackParams),
      error: expect.stringContaining("nope"),
    });
  });

  it("an upload whose server cannot be reached fails as « server unreachable », retried", async () => {
    await db.addNote(trackNote("n1", "trk-1"));
    await linkTask(db, "n1", 41);
    await seedPoints(db, "trk-1");
    const op = await queueUpload(svc, "trk-1");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));

    const result = await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(result).toMatchObject({ failed: 1, blocked: 0 });
    const row = await db.getOutboxOp(op.id);
    expect(row).toMatchObject({ status: "failed", attempts: 1, lastError: TRACK_UNREACHABLE });
    expect(row!.nextAttemptAt).not.toBeNull();
    expect(warn).toHaveBeenCalledWith("[track] upload failed (attempt 1): Error");
    warn.mockRestore();
  });

  it("a delete whose server cannot be reached fails as « server unreachable », retried", async () => {
    await svc.tracks.uploads.put({
      entryId: "gone-1", configId: CONFIG_ID, remoteId: 7, sig: "s", refusedSig: null, error: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const op = await queueDelete(svc, "gone-1");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(await db.getOutboxOp(op.id)).toMatchObject({ status: "failed", lastError: TRACK_UNREACHABLE });
    vi.restoreAllMocks();
  });

  describe("against a server that refuses the login", () => {
    const ACCESS_DENIED = {
      jsonrpc: "2.0", id: 1,
      error: { code: 200, message: "Odoo Server Error", data: { name: "odoo.exceptions.AccessDenied", message: "Access Denied" } },
    };
    let logins: number;

    beforeEach(async () => {
      SecureStoragePlugin._store.clear();
      logins = 0;
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        if (new URL(url).pathname === "/web/session/authenticate") logins++;
        return new Response(JSON.stringify(ACCESS_DENIED), { status: 200 });
      }));
      vi.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    it("blocks the upload with the server's reason, and tries no more by itself", async () => {
      await db.addNote(trackNote("n1", "trk-1"));
      await linkTask(db, "n1", 41);
      const op = await queueUpload(svc, "trk-1");

      const result = await svc.outbox.drain(CREDS, CONFIG_ID);

      expect(result).toMatchObject({ failed: 0, blocked: 1 });
      const row = await db.getOutboxOp(op.id);
      expect(row).toMatchObject({ status: "blocked", attempts: 1 });
      expect(row!.params.blockedReason).toBe(TRACK_SERVER_REFUSED);
      expect(row!.lastError).toContain("Access Denied");
      expect(console.warn).toHaveBeenCalledWith("[track] upload blocked: the server refused the connection");
      expect(logins).toBe(1);

      await svc.outbox.drain(CREDS, CONFIG_ID, { force: true });
      expect(logins).toBe(1);
      expect(await svc.tracks.plan()).toBe(0);
    });

    it("blocks the delete the same way", async () => {
      const op = await queueDelete(svc, "gone-1");
      await svc.outbox.drain(CREDS, CONFIG_ID);
      const row = await db.getOutboxOp(op.id);
      expect(row).toMatchObject({ status: "blocked" });
      expect(row!.params.blockedReason).toBe(TRACK_SERVER_REFUSED);
    });

    it("a recheck that reaches the server, or « Envoyer maintenant », queues the blocked rows again", async () => {
      await db.addNote(trackNote("n1", "trk-1"));
      await linkTask(db, "n1", 41);
      const upload = await queueUpload(svc, "trk-1");
      const del = await queueDelete(svc, "gone-1");
      const other = await queueUpload(svc, "trk-1", OTHER_CONFIG_ID);
      await svc.outbox.drain(CREDS, CONFIG_ID);
      await db.updateOutboxOp(other.id, { status: "blocked", params: { noteId: "n1", blockedReason: TRACK_SERVER_REFUSED }, updatedAt: other.updatedAt });

      await svc.tracks.recheck(CONFIG_ID);
      expect((await db.getOutboxOp(upload.id))!.status).toBe("queued");
      expect((await db.getOutboxOp(del.id))!.status).toBe("queued");
      expect((await db.getOutboxOp(other.id))!.status).toBe("blocked");

      await svc.outbox.drain(CREDS, CONFIG_ID);
      expect((await db.getOutboxOp(upload.id))!.status).toBe("blocked");
      expect(await svc.tracks.sendNow("trk-1")).toBe(1);
      expect((await db.getOutboxOp(upload.id))!.status).toBe("queued");
    });
  });

  it("a recheck by hand that reaches the server sends a refused track again", async () => {
    await db.addNote(trackNote("n1", "trk-1"));
    await linkTask(db, "n1", 41);
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1");
    vi.stubGlobal("fetch", geoServer({
      refuse: { model: "geo.track", method: "search_read", name: "odoo.exceptions.AccessError" },
    }));
    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(await svc.tracks.plan()).toBe(0);

    // The user is granted the group; offline, the recheck changes nothing
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);
    await svc.recheckOptionalModels(CREDS, { online: false });
    expect(await svc.tracks.plan()).toBe(0);

    await svc.recheckOptionalModels(CREDS, { online: true });
    expect(await svc.tracks.plan()).toBe(1);
    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(1);
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toMatchObject({
      remoteId: 7, refusedSig: null, error: null,
    });
  });

  it("a recheck by hand keeps a « no line » record and the other server's refusals", async () => {
    const sig = trackSignature(trackParams());
    await db.addNote(trackNote("n1", "trk-1"));
    const refused = (configId: string, error: string) => svc.tracks.uploads.put({
      entryId: "trk-1", configId, remoteId: null, sig: null, refusedSig: sig, error,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await refused(CONFIG_ID, "no line");
    await refused(OTHER_CONFIG_ID, "refused");
    vi.stubGlobal("fetch", geoServer());

    await svc.recheckOptionalModels(CREDS, { online: true });

    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toMatchObject({ refusedSig: sig, error: "no line" });
    expect(await svc.tracks.uploads.get("trk-1", OTHER_CONFIG_ID)).toMatchObject({ refusedSig: sig, error: "refused" });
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

  it("a delete whose search the server refuses stays blocked, not failed", async () => {
    await svc.tracks.uploads.put({
      entryId: "trk-1", configId: CONFIG_ID, remoteId: null, sig: "s", refusedSig: "s",
      error: "nope", updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const op = await queueDelete(svc, "trk-1");
    const fetchMock = geoServer({
      refuse: { model: "geo.track", method: "search_read", name: "odoo.exceptions.AccessError" },
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(result).toMatchObject({ blocked: 1, failed: 0 });
    const row = await db.getOutboxOp(op.id);
    expect(row?.status).toBe("blocked");
    expect(row?.lastError).toContain("nope");
    expect(row?.params.blockedReason).toBe("refused");
    expect(sent(fetchMock, "geo.track", "unlink")).toHaveLength(0);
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

describe("TrackSyncService — plan", () => {
  let svc: SyncService;
  let db: DatabaseService;

  /** Every sync_outbox row of both configs: kind, entry id and config. */
  const queued = async (d: DatabaseService) => {
    const rows = [
      ...await d.getOutboxOpsForConfig(CONFIG_ID),
      ...await d.getOutboxOpsForConfig(OTHER_CONFIG_ID),
    ];
    return rows.map((op) => ({ kind: op.kind, noteId: op.noteId, configId: op.configId }));
  };

  /** The sync schema with `apps` as the applications, in that order, and a service over it. */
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

  /** A NoteService whose delete hooks run in the app.ts order: forget the tracks, then drop their points. */
  function notesWithHooks(between?: () => Promise<void>): NoteService {
    const noteService = new NoteService(new EventBus(), db);
    noteService.crud.onBeforeDelete((note) => svc.tracks.forgetNoteTracks(note));
    if (between) noteService.crud.onBeforeDelete(between);
    noteService.crud.onBeforeDelete(async (note) => {
      const store = new TrackStore(db);
      for (const e of note.entries) if (e.type === "track") await store.deletePoints(e.id);
    });
    return noteService;
  }

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("queues nothing without a server", async () => {
    await start([]);
    await db.addNote(trackNote("n-trk", "trk-1"));

    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);
  });

  it("queues nothing for a note linked to no server, one server or several", async () => {
    await start([OTHER_CREDS, CREDS]);
    await db.addNote(trackNote("n-trk", "trk-1"));
    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);

    db = new DatabaseService();
    await db.initialize();
    await start([CREDS]);
    await db.addNote(trackNote("n-trk", "trk-1"));
    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);
  });

  it("sends a linked note's track to the server of its link, once", async () => {
    await start([OTHER_CREDS, CREDS]);
    await db.addNote(trackNote("n-trk", "trk-1"));
    await linkTask(db, "n-trk", 41, CONFIG_ID);

    expect(await svc.tracks.plan()).toBe(1);
    expect(await queued(db)).toEqual([{ kind: TRACK_UPLOAD, noteId: "trk-1", configId: CONFIG_ID }]);
    const [op] = await db.getOutboxOpsForConfig(CONFIG_ID);
    expect(op.params).toEqual({ noteId: "n-trk" });

    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toHaveLength(1);
  });

  it("« Synchroniser toutes les notes » sends an unlinked note's track to the only server", async () => {
    await start([CREDS]);
    await db.addNote(trackNote("n-trk", "trk-1"));
    await writeSyncAll(db, { on: true, configId: null });

    expect(await svc.tracks.plan()).toBe(1);
    expect(await queued(db)).toEqual([{ kind: TRACK_UPLOAD, noteId: "trk-1", configId: CONFIG_ID }]);
  });

  it("« Synchroniser toutes les notes » among several servers sends to the chosen one only", async () => {
    await start([OTHER_CREDS, CREDS]);
    await db.addNote(trackNote("n-trk", "trk-1"));
    await writeSyncAll(db, { on: true, configId: null });
    expect(await svc.tracks.plan()).toBe(0);

    await writeSyncAll(db, { on: true, configId: CONFIG_ID });
    expect(await svc.tracks.plan()).toBe(1);
    expect(await queued(db)).toEqual([{ kind: TRACK_UPLOAD, noteId: "trk-1", configId: CONFIG_ID }]);
  });

  it("« Synchroniser toutes les notes » leaves an archived note on the phone", async () => {
    await start([CREDS]);
    await db.addNote({ ...trackNote("n-trk", "trk-1"), archived: true });
    await writeSyncAll(db, { on: true, configId: null });

    expect(await svc.tracks.plan()).toBe(0);
  });

  it("cancels the uploads queued to a server the note does not sync to, running ones aside", async () => {
    await start([OTHER_CREDS, CREDS]);
    await db.addNote(trackNote("n-trk", "trk-1"));
    await db.addNote(trackNote("n-two", "trk-2"));
    await linkTask(db, "n-trk", 41, CONFIG_ID);
    const failed = await queueUpload(svc, "trk-1", OTHER_CONFIG_ID, "n-trk");
    await db.updateOutboxOp(failed.id, { status: "failed", attempts: 32, lastError: "x", updatedAt: "2026-01-01T00:00:00.000Z" });
    const blocked = await queueUpload(svc, "trk-2", OTHER_CONFIG_ID, "n-two");
    await db.updateOutboxOp(blocked.id, { status: "blocked", updatedAt: "2026-01-01T00:00:00.000Z" });
    const running = await queueUpload(svc, "trk-2", CONFIG_ID, "n-two");
    await db.updateOutboxOp(running.id, { status: "running", attempts: 1, updatedAt: "2026-01-01T00:00:00.000Z" });
    const kept = await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");

    expect(await svc.tracks.plan()).toBe(0);

    expect(await db.getOutboxOpsForConfig(OTHER_CONFIG_ID)).toEqual([]);
    expect((await db.getOutboxOpsForConfig(CONFIG_ID)).map((op) => op.id).sort()).toEqual([kept.id, running.id].sort());
  });

  it("turning « Synchroniser toutes les notes » off cancels what it queued for unlinked notes", async () => {
    await start([CREDS]);
    await db.addNote(trackNote("n-trk", "trk-1"));
    await writeSyncAll(db, { on: true, configId: null });
    expect(await svc.tracks.plan()).toBe(1);

    await writeSyncAll(db, { on: false, configId: null });
    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);
  });

  it("skips recording tracks and tracks already sent unchanged", async () => {
    await start();
    const note = trackNote("n-trk", "trk-1");
    note.entries.push({ id: "trk-r", type: "track", params: trackParams({ state: "recording", endedAt: null }) });
    await db.addNote(note);
    await sentRow("trk-1", CONFIG_ID, trackSignature(note.entries[0].params as NoteEntryTrackParams));

    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);
  });

  it("queues no upload with the setting off, deletions still follow", async () => {
    await start();
    await new MapStore(db).setTrackUploadEnabled(false);
    await db.addNote(trackNote("n-trk", "trk-1"));
    await sentRow("gone-1", CONFIG_ID, "s");

    expect(await svc.tracks.plan()).toBe(1);
    expect(await queued(db)).toEqual([{ kind: TRACK_DELETE, noteId: "gone-1", configId: CONFIG_ID }]);
  });

  it("queues a delete for a sent track whose entry and points are gone", async () => {
    await start();
    await sentRow("gone-1", CONFIG_ID, "s");
    const upload = await queueUpload(svc, "gone-1");
    expect(upload.attempts).toBe(0);

    expect(await svc.tracks.plan()).toBe(1);
    expect(await queued(db)).toEqual([{ kind: TRACK_DELETE, noteId: "gone-1", configId: CONFIG_ID }]);
    expect(await db.getOutboxOp(upload.id)).toBeNull();

    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toHaveLength(1);
  });

  it("queues a delete for an upload that may have reached the server, without a row", async () => {
    await start();
    // n1, the note that queued both uploads, still exists; its track entry
    // also makes the plan read further than the notes
    await db.addNote(trackNote("n1", "trk-r", { state: "recording", endedAt: null }));
    const tried = await queueUpload(svc, "gone-1");
    await db.updateOutboxOp(tried.id, { attempts: 1, status: "failed", updatedAt: tried.updatedAt });
    const fresh = await queueUpload(svc, "gone-2");

    expect(await svc.tracks.plan()).toBe(1);
    expect(await queued(db)).toEqual([{ kind: TRACK_DELETE, noteId: "gone-1", configId: CONFIG_ID }]);
    expect(await db.getOutboxOp(tried.id)).toBeNull();
    expect(await db.getOutboxOp(fresh.id)).toBeNull();
  });

  it("a tried upload whose note is gone queues no delete", async () => {
    await start();
    // A track entry somewhere, so the plan reads further than the notes
    await db.addNote(trackNote("n-rec", "trk-r", { state: "recording", endedAt: null }));
    const tried = await queueUpload(svc, "gone-1", CONFIG_ID, "n-deleted");
    await db.updateOutboxOp(tried.id, { attempts: 1, status: "failed", updatedAt: tried.updatedAt });

    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);
    expect(await db.getOutboxOp(tried.id)).toBeNull();
  });

  it("an upload that fails after its note's deletion queues no delete after a restart", async () => {
    await start();
    await db.addNote(trackNote("n-rec", "trk-r", { state: "recording", endedAt: null }));
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    const upload = await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");
    const noteService = notesWithHooks();
    const server = geoServer();
    const fetchMock = vi.fn(async (url: string, opts: { body: string }) => {
      const { model, method } = JSON.parse(opts.body).params ?? {};
      if (model === "geo.track" && method === "create") {
        await noteService.crud.delete("n-trk");
        throw new TypeError("Failed to fetch");
      }
      return server(url, opts);
    });
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(sent(fetchMock as any, "geo.track", "create")).toHaveLength(1);
    expect(await db.getOutboxOp(upload.id)).toBeNull();

    const restarted = new SyncService(db);
    expect(await restarted.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);
    expect(await db.getOutboxOp(upload.id)).toBeNull();
  });

  it("never queues a delete while the entry's points are stored", async () => {
    await start();
    await sentRow("gone-1", CONFIG_ID, "s");
    const upload = await queueUpload(svc, "gone-1");
    await seedPoints(db, "gone-1");

    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([{ kind: TRACK_UPLOAD, noteId: "gone-1", configId: CONFIG_ID }]);
    expect(await db.getOutboxOp(upload.id)).not.toBeNull();
  });

  it("counts a failed read of the points as points stored", async () => {
    await start();
    await sentRow("gone-1", CONFIG_ID, "s");
    const original = db.rawQuery.bind(db);
    vi.spyOn(db, "rawQuery").mockImplementation(async (sql: string, values?: any[]) => {
      if (sql.includes("FROM track_points")) throw new Error("busy");
      return original(sql, values);
    });

    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);
  });

  it("keeps the track of an archived note", async () => {
    await start();
    const note = { ...trackNote("n-trk", "trk-1"), archived: true };
    await db.addNote(note);
    await sentRow("trk-1", CONFIG_ID, trackSignature(note.entries[0].params as NoteEntryTrackParams));

    await svc.tracks.plan();
    expect((await queued(db)).filter((r) => r.kind === TRACK_DELETE)).toEqual([]);
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).not.toBeNull();
  });

  it("deleting a note keeps its tracks in Odoo", async () => {
    await start();
    const noteService = notesWithHooks();
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    await linkTask(db, "n-trk", 41, CONFIG_ID);
    await sentRow("trk-1", CONFIG_ID, "s", 7);
    const upload = await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");

    await noteService.crud.delete("n-trk");

    expect(await svc.tracks.plan()).toBe(0);
    expect((await queued(db)).filter((r) => r.kind === TRACK_DELETE)).toEqual([]);
    expect(await db.getOutboxOp(upload.id)).toBeNull();
    expect(await svc.tracks.uploads.list()).toEqual([]);
    expect(await new TrackStore(db).lastSeq("trk-1")).toBe(-1);

    const fetchMock = geoServer({ found: [{ id: 7 }] });
    vi.stubGlobal("fetch", fetchMock);
    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(geoCalls(fetchMock)).toHaveLength(0);
    expect(rpcCalls(fetchMock).some((c) => c.body.params.method === "unlink")).toBe(false);
    expect(sent(fetchMock, "project.task", "write")).toHaveLength(0);
  });

  it("a flush during a note's deletion queues nothing for its tracks", async () => {
    await start();
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);
    let during = -1;
    const noteService = notesWithHooks(async () => {
      during = await svc.tracks.plan();
      await svc.outbox.drain(CREDS, CONFIG_ID);
    });
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    await sentRow("trk-1", CONFIG_ID, "old", 7);

    await noteService.crud.delete("n-trk");

    expect(during).toBe(0);
    expect(geoCalls(fetchMock)).toHaveLength(0);
    expect(await svc.tracks.plan()).toBe(0);
    expect((await queued(db)).filter((r) => r.kind === TRACK_DELETE)).toEqual([]);
  });

  it("deleting a track entry from a note that stays still deletes its copy", async () => {
    await start();
    const noteService = new NoteService(new EventBus(), db);
    const note = trackNote("n-trk", "trk-1");
    note.entries.push({ id: "txt-1", type: "text", params: { text: "kept" } } as any);
    await db.addNote(note);
    await sentRow("trk-1", CONFIG_ID, trackSignature(note.entries[0].params as NoteEntryTrackParams));

    await noteService.crud.edit("n-trk", { ...note, entries: note.entries.filter((e) => e.id !== "trk-1") });
    await new TrackStore(db).deletePoints("trk-1");

    expect(await svc.tracks.plan()).toBe(1);
    expect(await queued(db)).toEqual([{ kind: TRACK_DELETE, noteId: "trk-1", configId: CONFIG_ID }]);
  });

  it("does not queue again a track that draws no line", async () => {
    await start([CREDS, OTHER_CREDS]);
    await db.addNote(trackNote("n1", "trk-1"));
    await new TrackStore(db).appendPoints("trk-1", [point(0, 0, 45, 0), point(1, 0.010, 45.010, 1)]);
    await db.addNote(trackNote("n2", "trk-2"));
    await queueUpload(svc, "trk-1");
    await queueUpload(svc, "trk-2", CONFIG_ID, "n2");
    vi.stubGlobal("fetch", geoServer());
    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect((await svc.tracks.uploads.get("trk-1", CONFIG_ID))?.error).toBe("no line");

    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
  });

  it("queues nothing when the notes cannot be read", async () => {
    await start();
    await sentRow("gone-1", CONFIG_ID, "s");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(db, "getAllNotes").mockRejectedValue(new Error("busy"));

    expect(await svc.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);
    expect(warn).toHaveBeenCalledWith("[track] plan failed: Error");
  });

  it("skips a server known within 1 h to lack geo.track, asks again after", async () => {
    await start();
    await db.addNote(trackNote("n-trk", "trk-1"));
    await linkTask(db, "n-trk", 41);
    const lacking = (probedAt: Date) => db.setServerCapability({
      configId: CONFIG_ID, model: "geo.track", exists: false,
      canRead: null, canCreate: null, canWrite: null, hasActivities: false, hasChatter: false,
      fields: {}, odooVersion: 18, probedAt: probedAt.toISOString(), error: null,
    });

    await lacking(new Date());
    expect(await svc.tracks.plan()).toBe(0);

    await lacking(new Date(Date.now() - CAPABILITY_ABSENT_MAX_AGE_MS + 60 * 1000));
    expect(await svc.tracks.plan()).toBe(0);

    await lacking(new Date(Date.now() - CAPABILITY_ABSENT_MAX_AGE_MS - 60 * 1000));
    expect(await svc.tracks.plan()).toBe(1);
  });

  it("an automatic syncAll keeps a fresh absence; a recheck by hand sees the module installed since", async () => {
    await start();
    await db.addNote(trackNote("n-trk", "trk-1"));
    await linkTask(db, "n-trk", 41);
    await seedPoints(db, "trk-1");
    await db.setServerCapability({
      configId: CONFIG_ID, model: "geo.track", exists: false,
      canRead: null, canCreate: null, canWrite: null, hasActivities: false, hasChatter: false,
      fields: {}, odooVersion: 18, probedAt: new Date().toISOString(), error: null,
    });
    // The module is installed on the server after that probe
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.syncAll(CREDS);
    expect(geoCalls(fetchMock)).toEqual([]);

    await svc.recheckOptionalModels(CREDS, { online: true });
    expect(sent(fetchMock, "geo.track", "fields_get")).toHaveLength(1);
    await svc.syncAll(CREDS);
    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(1);
  });

  it("syncAll sends nothing of a note linked to no server, the only server included", async () => {
    await start();
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.syncAll(CREDS);

    expect(geoCalls(fetchMock)).toEqual([]);
    expect(sent(fetchMock, "project.task", "create")).toHaveLength(0);
    expect((await db.getNoteSyncInfo("n-trk")).syncStatus).toBe("local");
    expect(await queued(db)).toEqual([]);
  });

  it("syncAll with « Synchroniser toutes les notes » creates the note's task and its track", async () => {
    await start();
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    await writeSyncAll(db, { on: true, configId: null });
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.syncAll(CREDS);

    expect(sent(fetchMock, "project.task", "create")).toHaveLength(1);
    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(1);
    expect((await db.getNoteLinks("n-trk")).map((l) => [l.configId, l.model])).toEqual([[CONFIG_ID, "project.task"]]);
    expect((await db.getNoteSyncInfo("n-trk")).syncStatus).toBe("synced");
  });

  it("planSyncAll marks pending only the notes the « sync all » server does not know yet", async () => {
    await start([OTHER_CREDS, CREDS]);
    const plain = (id: string, over: Partial<Note> = {}): Note => ({
      id, title: id, done: false, archived: false, pinned: false, tags: [], entries: [], ...over,
    });
    for (const n of [plain("fresh"), plain("archived", { archived: true }), plain("linked"), plain("synced"),
      plain("elsewhere"), plain("stopped")]) await db.addNote(n);
    await linkTask(db, "linked", 41, CONFIG_ID);
    await db.setNotePerServerStatus("synced", CONFIG_ID, "synced");
    await linkTask(db, "elsewhere", 42, OTHER_CONFIG_ID);
    await db.addNoteSyncStoppedColumn();
    await db.setNoteSyncStop("stopped", { at: "2026-01-01T00:00:00.000Z", mode: "keep", removed: [] });

    expect(await svc.planSyncAll()).toBe(0);
    await writeSyncAll(db, { on: true, configId: null });
    expect(await svc.planSyncAll()).toBe(0);
    expect(await svc.pendingNoteIds(CONFIG_ID)).toEqual([]);

    await writeSyncAll(db, { on: true, configId: CONFIG_ID });
    expect(await svc.planSyncAll()).toBe(2);
    expect((await svc.pendingNoteIds(CONFIG_ID)).sort()).toEqual(["elsewhere", "fresh"]);
    expect(await svc.pendingNoteIds(OTHER_CONFIG_ID)).toEqual([]);
    expect(await svc.planSyncAll()).toBe(0);
  });

  it("planSyncAll with one server stores it as the setting's choice", async () => {
    await start([CREDS]);
    await writeSyncAll(db, { on: true, configId: null });
    await svc.planSyncAll();
    expect(await readSyncAll(db)).toEqual({ on: true, configId: CONFIG_ID });
  });

  it("lists the live configs in the order the applications were added", async () => {
    await start([OTHER_CREDS, CREDS]);
    expect([...await db.getLiveSyncConfigIds()]).toEqual([OTHER_CONFIG_ID, CONFIG_ID]);
  });

  it("leaves a running upload of a gone entry alone, its delete still queued", async () => {
    await start();
    await db.addNote(trackNote("n-rec", "trk-r", { state: "recording", endedAt: null }));
    await sentRow("gone-1", CONFIG_ID, "s");
    const running = await queueUpload(svc, "gone-1");
    await db.updateOutboxOp(running.id, { status: "running", attempts: 1, updatedAt: running.updatedAt });

    expect(await svc.tracks.plan()).toBe(1);
    expect(await db.getOutboxOp(running.id)).not.toBeNull();
    expect((await queued(db)).filter((r) => r.kind === TRACK_DELETE)).toEqual([
      { kind: TRACK_DELETE, noteId: "gone-1", configId: CONFIG_ID },
    ]);
  });

  it("an upload that ends after its note's deletion leaves its copy in Odoo", async () => {
    await start();
    const noteService = notesWithHooks();
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");
    const server = geoServer();
    // The note is deleted while the create is on the wire
    const fetchMock = vi.fn(async (url: string, opts: { body: string }) => {
      const { model, method } = JSON.parse(opts.body).params ?? {};
      if (model === "geo.track" && method === "create") await noteService.crud.delete("n-trk");
      return server(url, opts);
    });
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(1);
    expect(await svc.tracks.uploads.list()).toEqual([]);
    expect(await svc.tracks.plan()).toBe(0);
    // A restart: a new service over the same database, nothing forgotten in memory
    const restarted = new SyncService(db);
    expect(await restarted.tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);
  });

  it("a refusal that ends after its note's deletion records nothing", async () => {
    await start();
    const noteService = notesWithHooks();
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");
    const server = geoServer({
      refuse: { model: "geo.track", method: "create", name: "odoo.exceptions.ValidationError" },
    });
    const fetchMock = vi.fn(async (url: string, opts: { body: string }) => {
      const { model, method } = JSON.parse(opts.body).params ?? {};
      if (model === "geo.track" && method === "create") await noteService.crud.delete("n-trk");
      return server(url, opts);
    });
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(await svc.tracks.uploads.list()).toEqual([]);
    expect(await new SyncService(db).tracks.plan()).toBe(0);
    expect(await queued(db)).toEqual([]);
  });

  it("an upload queued while its note is being deleted sends nothing", async () => {
    await start();
    const note = trackNote("n-trk", "trk-1");
    await db.addNote(note);
    await seedPoints(db, "trk-1");
    await svc.tracks.forgetNoteTracks(note);
    await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(geoCalls(fetchMock)).toHaveLength(0);
    expect(await queued(db)).toEqual([]);
  });

  it("forgetting a note leaves a running upload alone and queues nothing", async () => {
    await start([CREDS, OTHER_CREDS]);
    const note = trackNote("n-trk", "trk-1");
    await sentRow("trk-1", CONFIG_ID, "s");
    await sentRow("trk-1", OTHER_CONFIG_ID, "s");
    const running = await queueUpload(svc, "trk-1");
    await db.updateOutboxOp(running.id, { status: "running", attempts: 1, updatedAt: running.updatedAt });
    const del = await queueDelete(svc, "trk-1", OTHER_CONFIG_ID);

    await svc.tracks.forgetNoteTracks(note);

    expect(await svc.tracks.uploads.list()).toEqual([]);
    expect(await db.getOutboxOp(running.id)).not.toBeNull();
    expect(await db.getOutboxOp(del.id)).toBeNull();
    expect(await svc.tracks.plan()).toBe(0);
  });
});

describe("TrackSyncService — note deleted everywhere", () => {
  let svc: SyncService;
  let db: DatabaseService;

  /** Every sync_outbox row of both configs: kind, entry id and config. */
  const queued = async () => {
    const rows = [
      ...await db.getOutboxOpsForConfig(CONFIG_ID),
      ...await db.getOutboxOpsForConfig(OTHER_CONFIG_ID),
    ];
    return rows.map((op) => ({ kind: op.kind, noteId: op.noteId, configId: op.configId }));
  };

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

  /**
   * A NoteService whose delete hooks run in the app.ts order: the mode
   * hook (delete the tracks' copies everywhere, or forget them), then
   * between, then one dropping the tracks' points.
   */
  function notes(between?: () => Promise<void>): NoteService {
    const noteService = new NoteService(new EventBus(), db);
    noteService.crud.onBeforeDelete((note, mode) => mode === "everywhere"
      ? svc.tracks.deleteNoteTracks(note).then(() => undefined)
      : svc.tracks.forgetNoteTracks(note));
    if (between) noteService.crud.onBeforeDelete(between);
    noteService.crud.onBeforeDelete(async (note) => {
      const store = new TrackStore(db);
      for (const e of note.entries) if (e.type === "track") await store.deletePoints(e.id);
    });
    return noteService;
  }

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("queues a delete for every copy, on every server", async () => {
    await start([CREDS, OTHER_CREDS]);
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    await sentRow("trk-1", CONFIG_ID, "s");
    await sentRow("trk-1", OTHER_CONFIG_ID, "s");
    const upload = await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");

    await notes().crud.delete("n-trk", "everywhere");

    expect(await queued()).toEqual(expect.arrayContaining([
      { kind: TRACK_DELETE, noteId: "trk-1", configId: CONFIG_ID },
      { kind: TRACK_DELETE, noteId: "trk-1", configId: OTHER_CONFIG_ID },
    ]));
    expect(await queued()).toHaveLength(2);
    expect(await db.getOutboxOp(upload.id)).toBeNull();
  });

  it("a tried upload without a row gets a delete", async () => {
    await start();
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    const upload = await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");
    await db.updateOutboxOp(upload.id, { attempts: 1, status: "failed", updatedAt: new Date().toISOString() });

    await notes().crud.delete("n-trk", "everywhere");

    expect(await queued()).toEqual([{ kind: TRACK_DELETE, noteId: "trk-1", configId: CONFIG_ID }]);
    expect(await db.getOutboxOp(upload.id)).toBeNull();
  });

  it("a delete drained before the note is gone still unlinks", async () => {
    await start();
    const fetchMock = geoServer({ found: [{ id: 7 }] });
    vi.stubGlobal("fetch", fetchMock);
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    await sentRow("trk-1", CONFIG_ID, "s");
    const noteService = notes(async () => {
      expect(await db.getNoteById("n-trk")).not.toBeNull();
      await svc.outbox.drain(CREDS, CONFIG_ID);
    });

    await noteService.crud.delete("n-trk", "everywhere");

    expect(sent(fetchMock, "geo.track", "unlink").map((c) => c.body.params.args)).toEqual([[[7]]]);
    expect(await queued()).toEqual([]);
    expect(await svc.tracks.uploads.list()).toEqual([]);
  });

  it("an upload running during the deletion gets its copy deleted after", async () => {
    await start();
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");
    const server = geoServer();
    let release!: () => void;
    const answer = new Promise<void>((resolve) => { release = resolve; });
    let reached!: () => void;
    const atCreate = new Promise<void>((resolve) => { reached = resolve; });
    const fetchMock = vi.fn(async (url: string, opts: { body: string }) => {
      const { model, method } = JSON.parse(opts.body).params ?? {};
      if (model === "geo.track" && method === "create") {
        reached();
        await answer;
      }
      return server(url, opts);
    });
    vi.stubGlobal("fetch", fetchMock);

    const draining = svc.outbox.drain(CREDS, CONFIG_ID);
    await atCreate;
    await notes().crud.delete("n-trk", "everywhere");
    release();
    await draining;

    expect((await svc.tracks.uploads.get("trk-1", CONFIG_ID))?.remoteId).toBe(7);
    expect(await svc.tracks.plan()).toBe(1);
    expect(await queued()).toEqual([{ kind: TRACK_DELETE, noteId: "trk-1", configId: CONFIG_ID }]);
  });

  it("no upload is queued again for a note being deleted", async () => {
    await start();
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    let during = -1;
    const noteService = notes(async () => {
      during = await svc.tracks.plan();
    });

    await noteService.crud.delete("n-trk", "everywhere");

    expect(during).toBe(0);
    expect(await queued()).toEqual([]);
  });

  it("an upload queued while its note is being deleted everywhere sends nothing", async () => {
    await start();
    const note = trackNote("n-trk", "trk-1");
    await db.addNote(note);
    await seedPoints(db, "trk-1");
    await svc.tracks.deleteNoteTracks(note);
    await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(geoCalls(fetchMock)).toHaveLength(0);
    expect(await queued()).toEqual([]);
  });

  it("an upload that fails after the deletion gets a delete from the next plan", async () => {
    await start();
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    const upload = await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");
    await db.updateOutboxOp(upload.id, { status: "running", attempts: 1, updatedAt: new Date().toISOString() });

    await notes().crud.delete("n-trk", "everywhere");
    expect(await queued()).toEqual([{ kind: TRACK_UPLOAD, noteId: "trk-1", configId: CONFIG_ID }]);
    // The running upload's answer is lost: the row turns failed, no track_uploads row
    await db.updateOutboxOp(upload.id, { status: "failed", updatedAt: new Date().toISOString() });

    expect(await svc.tracks.plan()).toBe(1);
    expect(await queued()).toEqual([{ kind: TRACK_DELETE, noteId: "trk-1", configId: CONFIG_ID }]);
  });
});

describe("TrackSyncService — linked to a task or opportunity", () => {
  let svc: SyncService;
  let db: DatabaseService;

  /** The writes of model that carry geo_track_ids, as their args. */
  const ties = (fetchMock: ReturnType<typeof routeFetch>, model: string) =>
    sent(fetchMock, model, "write")
      .map((c) => c.body.params.args!)
      .filter((args) => !!args[1] && "geo_track_ids" in args[1]);

  /** The params of the note's create link to model on CONFIG_ID. */
  const linkParams = async (model: string, noteId = "n-trk"): Promise<Record<string, any>> =>
    (await db.getNoteLinks(noteId)).find((l) => l.model === model && l.kind === "create")?.params ?? {};

  /** The note asks for a task and an opportunity on CONFIG_ID. */
  async function bothTargets(): Promise<void> {
    await svc.setTarget("n-trk", CONFIG_ID, "task", { projectId: null });
    await svc.setTarget("n-trk", CONFIG_ID, "lead", { partnerId: null });
  }

  /** The note's title changed, so its next push writes it. */
  async function editTitle(title: string): Promise<void> {
    const note = (await db.getNoteById("n-trk"))!;
    await db.updateNote("n-trk", { ...note, title });
  }

  const TIE_REFUSAL = (name: string): Refusal =>
    ({ model: "project.task", method: "write", name, field: "geo_track_ids" });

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
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("ties a finished track to the new task", async () => {
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "n-trk");

    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(1);
    expect(ties(fetchMock, "project.task")).toEqual([[[41], { geo_track_ids: [[4, 7]] }]]);
    const calls = rpcCalls(fetchMock);
    const createAt = calls.findIndex((c) => c.body.params.model === "geo.track" && c.body.params.method === "create");
    const tieAt = calls.findIndex((c) => c.body.params.model === "project.task" && c.body.params.method === "write");
    expect(createAt).toBeLessThan(tieAt);
    expect((await linkParams("project.task")).trackLinks).toEqual({ "trk-1": 7 });
  });

  it("shares one geo.track between the task, the opportunity and the autonomous upload", async () => {
    await bothTargets();
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "n-trk", { userInitiated: true });
    await svc.tracks.plan();
    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(1);
    expect(ties(fetchMock, "project.task")).toEqual([[[41], { geo_track_ids: [[4, 7]] }]]);
    expect(ties(fetchMock, "crm.lead")).toEqual([[[51], { geo_track_ids: [[4, 7]] }]]);
  });

  it("detaches with command 3 only when the track leaves the note", async () => {
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "n-trk");
    expect((await linkParams("project.task")).trackLinks).toEqual({ "trk-1": 7 });

    const note = (await db.getNoteById("n-trk"))!;
    await db.updateNote("n-trk", { ...note, entries: [] });
    fetchMock.mockClear();
    await svc.pushNote(CREDS, "n-trk");

    expect(ties(fetchMock, "project.task")).toEqual([[[41], { geo_track_ids: [[3, 7]] }]]);
    expect(rpcCalls(fetchMock).some((c) =>
      c.body.params.method === "unlink_orphans" || c.body.params.method === "unlink")).toBe(false);
    expect((await linkParams("project.task")).trackLinks).toEqual({});
  });

  it("ties linked tracks with the setting off", async () => {
    await new MapStore(db).setTrackUploadEnabled(false);
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "n-trk");

    expect(ties(fetchMock, "project.task")).toEqual([[[41], { geo_track_ids: [[4, 7]] }]]);
  });

  it("sends nothing to geo.track when the server has no geo_track_ids", async () => {
    const fetchMock = geoServer({ noLinkField: true });
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "n-trk");

    expect(geoCalls(fetchMock)).toHaveLength(0);
    expect((await db.getNoteSyncInfo("n-trk")).syncStatus).toBe("synced");
    expect(await linkParams("project.task")).not.toHaveProperty("trackLinks");
  });

  it("asks geo_track_ids again 1 h after the server lacked it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(START);
    vi.stubGlobal("fetch", geoServer({ noLinkField: true }));
    await svc.pushNote(CREDS, "n-trk");

    // The field appears on the server (group granted, module installed)
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);
    vi.setSystemTime(START + CAPABILITY_ABSENT_MAX_AGE_MS - 60 * 1000);
    await editTitle("Walk again");
    await svc.pushNote(CREDS, "n-trk");
    expect(geoCalls(fetchMock)).toHaveLength(0);

    vi.setSystemTime(START + CAPABILITY_ABSENT_MAX_AGE_MS + 60 * 1000);
    await editTitle("Walk once more");
    await svc.pushNote(CREDS, "n-trk");
    expect(ties(fetchMock, "project.task")).toEqual([[[41], { geo_track_ids: [[4, 7]] }]]);
  });

  it("a recheck by hand asks geo_track_ids again at the next push", async () => {
    vi.stubGlobal("fetch", geoServer({ noLinkField: true }));
    await svc.pushNote(CREDS, "n-trk");

    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);
    await svc.recheckOptionalModels(CREDS, { online: true });
    await editTitle("Walk again");
    await svc.pushNote(CREDS, "n-trk");

    expect(ties(fetchMock, "project.task")).toEqual([[[41], { geo_track_ids: [[4, 7]] }]]);
    expect((await linkParams("project.task")).trackLinks).toEqual({ "trk-1": 7 });
  });

  it("makes no extra call for a note without tracks", async () => {
    await db.addNote({ ...trackNote("n-plain", "unused"), entries: [] });
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "n-plain");

    expect(sent(fetchMock, "project.task", "create")).toHaveLength(1);
    expect(rpcCalls(fetchMock).some((c) => c.body.params.method === "fields_get"
      && JSON.stringify(c.body.params.args ?? []).includes("geo_track_ids"))).toBe(false);
    expect(geoCalls(fetchMock)).toHaveLength(0);
    expect(await linkParams("project.task", "n-plain")).not.toHaveProperty("trackLinks");
  });

  it("keeps the server pending after a network error on the tie and ties it next push without a second create", async () => {
    const server = geoServer();
    let failed = false;
    const fetchMock = vi.fn(async (url: string, opts: { body: string }) => {
      const { model, method, args } = JSON.parse(opts.body).params ?? {};
      if (!failed && model === "project.task" && method === "write" && args?.[1]?.geo_track_ids) {
        failed = true;
        throw new TypeError("Failed to fetch");
      }
      return server(url, opts);
    });
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "n-trk");

    expect(failed).toBe(true);
    expect(await db.getNotePerServerStatus("n-trk")).toEqual({ [CONFIG_ID]: "pending" });
    expect((await linkParams("project.task")).trackLinks ?? {}).toEqual({});
    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(1);

    fetchMock.mockClear();
    await svc.pushNote(CREDS, "n-trk");

    expect(sent(fetchMock, "geo.track", "create")).toHaveLength(0);
    expect(ties(fetchMock, "project.task")).toEqual([[[41], { geo_track_ids: [[4, 7]] }]]);
    expect((await linkParams("project.task")).trackLinks).toEqual({ "trk-1": 7 });
  });

  it("does not recreate a geo.track deleted in Odoo while the track is unchanged", async () => {
    const fetchMock = geoServer({ found: [[], []], refuse: TIE_REFUSAL("odoo.exceptions.ValidationError") });
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "n-trk");

    const calls = rpcCalls(fetchMock);
    const tieAt = calls.findIndex((c) => c.body.params.model === "project.task" && c.body.params.method === "write");
    expect(tieAt).toBeGreaterThan(-1);
    expect(calls.slice(tieAt + 1).filter((c) =>
      c.body.params.model === "geo.track" && c.body.params.method === "search_read")).toHaveLength(1);
    const row = await svc.tracks.uploads.get("trk-1", CONFIG_ID);
    expect(row?.refusedSig).toBe(trackSignature(trackParams()));
    expect(row?.error).toBeTruthy();

    fetchMock.mockClear();
    await editTitle("Walk again");
    await svc.pushNote(CREDS, "n-trk");
    await svc.tracks.plan();
    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(geoCalls(fetchMock)).toHaveLength(0);
  });

  it.each(["odoo.exceptions.ValidationError", "odoo.exceptions.AccessError"])(
    "a tie the task refuses stays on that link, the track still goes (%s)",
    async (name) => {
      await bothTargets();
      const fetchMock = geoServer({ found: [[], [{ id: 7 }]], refuse: TIE_REFUSAL(name) });
      vi.stubGlobal("fetch", fetchMock);

      await svc.pushNote(CREDS, "n-trk", { userInitiated: true });

      expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toMatchObject({ remoteId: 7, refusedSig: null });
      const task = await linkParams("project.task");
      expect(task.trackError?.["trk-1"]).toBeTruthy();
      expect(task.trackLinks).toEqual({});
      expect(ties(fetchMock, "crm.lead")).toEqual([[[51], { geo_track_ids: [[4, 7]] }]]);
      expect((await linkParams("crm.lead")).trackLinks).toEqual({ "trk-1": 7 });

      fetchMock.mockClear();
      await svc.tracks.plan();
      await svc.outbox.drain(CREDS, CONFIG_ID);

      expect(sent(fetchMock, "geo.track", "create")).toHaveLength(0);
      expect(sent(fetchMock, "geo.track", "write")).toHaveLength(0);
    },
  );

  it("ties the track at the next push once the task accepts it", async () => {
    await bothTargets();
    vi.stubGlobal("fetch", geoServer({
      found: [[], [{ id: 7 }]], refuse: TIE_REFUSAL("odoo.exceptions.ValidationError"),
    }));
    await svc.pushNote(CREDS, "n-trk", { userInitiated: true });
    expect((await linkParams("project.task")).trackError?.["trk-1"]).toBeTruthy();

    const fetchMock = geoServer({ found: [{ id: 7 }] });
    vi.stubGlobal("fetch", fetchMock);
    await editTitle("Walk again");
    await svc.pushNote(CREDS, "n-trk", { userInitiated: true });

    expect(ties(fetchMock, "project.task")).toEqual([[[41], { geo_track_ids: [[4, 7]] }]]);
    expect(ties(fetchMock, "crm.lead")).toEqual([]);
    const task = await linkParams("project.task");
    expect(task.trackLinks).toEqual({ "trk-1": 7 });
    expect(task.trackError ?? {}).not.toHaveProperty("trk-1");
  });
});

describe("TrackSyncService — a track held back from Odoo", () => {
  let svc: SyncService;
  let db: DatabaseService;
  const LINK_ID = `link-n-trk-${CONFIG_ID}`;

  /** Sets (or clears, with undefined) the odooHold of entry trk-1 in note n-trk. */
  async function setHold(hold: "keep" | "remove" | undefined): Promise<Note> {
    const note = (await db.getNoteById("n-trk"))!;
    const entries = note.entries.map((e) => {
      if (e.id !== "trk-1") return e;
      const params = { ...(e.params as NoteEntryTrackParams), odooHold: hold };
      if (hold === undefined) delete params.odooHold;
      return { ...e, params };
    });
    const updated = { ...note, entries };
    await db.updateNote("n-trk", updated);
    return updated;
  }

  const uploadsOf = async (entryId: string) =>
    (await db.getOutboxOpsForConfig(CONFIG_ID)).filter((op) => op.kind === TRACK_UPLOAD && op.noteId === entryId);

  /** A track_uploads row of trk-1 on CONFIG_ID holding remote id 7. */
  const copyRow = (over: Record<string, any> = {}) => svc.tracks.uploads.put({
    entryId: "trk-1", configId: CONFIG_ID, remoteId: 7, sig: trackSignature(trackParams()),
    refusedSig: null, error: null, updatedAt: "2026-01-01T00:00:00.000Z", ...over,
  });

  /** The note n-trk linked to project.task 5, trk-1 tied to geo.track 7. */
  async function tiedLink(): Promise<void> {
    await linkTask(db, "n-trk", 5);
    await db.setNoteLinkParams(LINK_ID, { trackLinks: { "trk-1": 7 } });
  }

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
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("plan queues no upload for a held track and cancels its queued one", async () => {
    await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");
    await setHold("keep");

    expect(await svc.tracks.plan()).toBe(0);
    expect(await uploadsOf("trk-1")).toEqual([]);
  });

  it("a held remove entry still in its note gets its copy unlinked", async () => {
    await copyRow();
    await setHold("remove");
    const fetchMock = geoServer({ found: [{ id: 7 }] });
    vi.stubGlobal("fetch", fetchMock);

    expect(await svc.tracks.plan()).toBe(1);
    expect((await db.getOutboxOpsForConfig(CONFIG_ID)).map((op) => op.kind)).toEqual([TRACK_DELETE]);
    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(sent(fetchMock, "geo.track", "unlink")).toHaveLength(1);
    expect(sent(fetchMock, "geo.track", "unlink")[0].body.params.args).toEqual([[7]]);
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toBeNull();
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
  });

  it("runUpload sends nothing for a held track", async () => {
    await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");
    await setHold("keep");
    const fetchMock = geoServer();
    vi.stubGlobal("fetch", fetchMock);

    await svc.outbox.drain(CREDS, CONFIG_ID);

    expect(sent(fetchMock, "geo.track", "create")).toEqual([]);
    expect(sent(fetchMock, "geo.track", "write")).toEqual([]);
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toBeNull();
  });

  it("a track held keep stays tied: no command 3, no upsert", async () => {
    // The copy was sent under an older name: an upsert would write it
    await copyRow({ sig: "older" });
    await tiedLink();
    const note = await setHold("keep");
    const fetchMock = geoServer({ found: [{ id: 7 }] });
    vi.stubGlobal("fetch", fetchMock);
    const call = (svc.tracks as any).callFor(CREDS.odooUrl, "fake-session");

    await svc.tracks.linkTracks(call, CONFIG_ID, LINK_ID, "project.task", 5, note);

    expect(sent(fetchMock, "project.task", "write")).toEqual([]);
    expect(sent(fetchMock, "geo.track", "write")).toEqual([]);
    expect(sent(fetchMock, "geo.track", "create")).toEqual([]);
    expect((await db.getNoteLinks(note.id))[0].params?.trackLinks).toEqual({ "trk-1": 7 });
  });

  it("a track held remove is detached from its record", async () => {
    await copyRow();
    await tiedLink();
    const note = await setHold("remove");
    const fetchMock = geoServer({ found: [{ id: 7 }] });
    vi.stubGlobal("fetch", fetchMock);
    const call = (svc.tracks as any).callFor(CREDS.odooUrl, "fake-session");

    await svc.tracks.linkTracks(call, CONFIG_ID, LINK_ID, "project.task", 5, note);

    expect(sent(fetchMock, "project.task", "write").map((c) => c.body.params.args))
      .toEqual([[[5], { geo_track_ids: [[3, 7]] }]]);
    expect(sent(fetchMock, "geo.track", "unlink")).toEqual([]);
    expect((await db.getNoteLinks(note.id))[0].params?.trackLinks).toEqual({});
  });

  it("sendNow drops this signature's refusal and queues the upload", async () => {
    await linkTask(db, "n-trk", 5);
    await copyRow({ remoteId: null, sig: null, refusedSig: trackSignature(trackParams()), error: "refused" });

    expect(await svc.tracks.plan()).toBe(0);
    expect(await svc.tracks.sendNow("trk-1")).toBe(1);

    const row = await svc.tracks.uploads.get("trk-1", CONFIG_ID);
    expect([row!.refusedSig, row!.error]).toEqual([null, null]);
    expect(await uploadsOf("trk-1")).toHaveLength(1);
  });

  it("sendNow makes a failed upload of the entry due now", async () => {
    await linkTask(db, "n-trk", 5);
    const op = await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");
    const later = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await db.updateOutboxOp(op.id, { status: "failed", attempts: 1, nextAttemptAt: later, updatedAt: later });

    expect(await svc.tracks.sendNow("trk-1")).toBe(1);

    const row = await db.getOutboxOp(op.id);
    expect(row!.status).toBe("failed");
    expect(new Date(row!.nextAttemptAt!).getTime()).toBeLessThanOrEqual(Date.now());
    expect(await uploadsOf("trk-1")).toHaveLength(1);
  });

  it("send again after remove creates a fresh copy", async () => {
    await linkTask(db, "n-trk", 5);
    await copyRow();
    await setHold("remove");
    const fetchMock = geoServer({ found: [{ id: 7 }] });
    vi.stubGlobal("fetch", fetchMock);
    await svc.tracks.plan();
    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(await svc.tracks.uploads.get("trk-1", CONFIG_ID)).toBeNull();

    await setHold(undefined);

    expect(await svc.tracks.plan()).toBe(1);
    expect(await uploadsOf("trk-1")).toHaveLength(1);
  });
});

describe("TrackSyncService — a track moved to another note", () => {
  let svc: SyncService;
  let db: DatabaseService;
  const OLD_LINK = `link-n-trk-${CONFIG_ID}`;

  const uploadsOn = async (configId: string) =>
    (await db.getOutboxOpsForConfig(configId)).filter((op) => op.kind === TRACK_UPLOAD && op.noteId === "trk-1");
  const deps = () => ({
    notes: new NoteService(new EventBus(), db), bus: { trigger: vi.fn() }, tracks: svc.tracks,
  });
  const other = (): Note => ({ id: "n-two", title: "Other", done: false, archived: false, pinned: false, tags: [], entries: [] });

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepare(db, [CREDS, OTHER_CREDS]);
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
    await db.addNote(trackNote("n-trk", "trk-1"));
    await seedPoints(db, "trk-1");
    await db.addNote(other());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps its geo.track: detached from the old task, tied to the new one, both notes pending", async () => {
    await svc.tracks.uploads.put({
      entryId: "trk-1", configId: CONFIG_ID, remoteId: 7, sig: trackSignature(trackParams()),
      refusedSig: null, error: null, updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await linkTask(db, "n-trk", 5);
    await db.setNoteLinkParams(OLD_LINK, { trackLinks: { "trk-1": 7 } });
    await linkTask(db, "n-two", 6);

    expect(await moveTrackEntry(deps(), "n-trk", "n-two", "trk-1")).toBe("moved");
    expect(await db.getNotePerServerStatus("n-trk")).toEqual({ [CONFIG_ID]: "pending" });
    expect(await db.getNotePerServerStatus("n-two")).toEqual({ [CONFIG_ID]: "pending" });

    const fetchMock = geoServer({ found: [{ id: 7 }] });
    vi.stubGlobal("fetch", fetchMock);
    const call = (svc.tracks as any).callFor(CREDS.odooUrl, "fake-session");
    await svc.tracks.linkTracks(call, CONFIG_ID, OLD_LINK, "project.task", 5, (await db.getNoteById("n-trk"))!);
    await svc.tracks.linkTracks(call, CONFIG_ID, `link-n-two-${CONFIG_ID}`, "project.task", 6, (await db.getNoteById("n-two"))!);

    expect(sent(fetchMock, "geo.track", "create")).toEqual([]);
    expect(sent(fetchMock, "project.task", "write").map((c) => c.body.params.args)).toEqual([
      [[5], { geo_track_ids: [[3, 7]] }],
      [[6], { geo_track_ids: [[4, 7]] }],
    ]);
    expect((await db.getNoteLinks("n-trk"))[0].params?.trackLinks).toEqual({});
    expect((await db.getNoteLinks("n-two"))[0].params?.trackLinks).toEqual({ "trk-1": 7 });
  });

  it("an untried upload is released and queued again for the new note's server; a tried one stays", async () => {
    await linkTask(db, "n-trk", 5);
    await linkTask(db, "n-two", 6, OTHER_CONFIG_ID);
    await queueUpload(svc, "trk-1", CONFIG_ID, "n-trk");

    expect(await moveTrackEntry(deps(), "n-trk", "n-two", "trk-1")).toBe("moved");
    expect(await uploadsOn(CONFIG_ID)).toEqual([]);
    expect(await svc.tracks.plan()).toBe(1);
    expect((await uploadsOn(OTHER_CONFIG_ID)).map((op) => op.params.noteId)).toEqual(["n-two"]);
    expect(await uploadsOn(CONFIG_ID)).toEqual([]);

    const tried = await queueUpload(svc, "trk-1", CONFIG_ID, "n-two");
    await db.updateOutboxOp(tried.id, { status: "failed", attempts: 1, updatedAt: tried.updatedAt });
    // Only the untried row plan() just queued on the other server goes
    expect(await svc.tracks.releaseQueuedUploads("trk-1")).toBe(1);
    expect(await uploadsOn(OTHER_CONFIG_ID)).toEqual([]);
    expect((await uploadsOn(CONFIG_ID)).map((op) => op.id)).toEqual([tried.id]);
  });
});

describe("TrackSyncService — console warnings", () => {
  let svc: SyncService;
  let db: DatabaseService;
  let warn: MockInstance<typeof console.warn>;
  const lines = () => warn.mock.calls.map((c) => c.map(String).join(" "));
  const leaks = () => JSON.stringify(warn.mock.calls);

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
    await db.addNote(trackNote("n1", "trk-1"));
    await seedPoints(db, "trk-1");
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a refused upload warns with Odoo's exception name only", async () => {
    vi.stubGlobal("fetch", geoServer({ refuse: { model: "geo.track", method: "create", name: "odoo.exceptions.AccessError" } }));
    await queueUpload(svc, "trk-1");
    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(lines()).toContain("[track] upload refused by Odoo: odoo.exceptions.AccessError");
    expect(leaks()).not.toContain("nope");             // Odoo's message
    expect(leaks()).not.toContain("trk-1");
    expect(leaks()).not.toContain("odoo.example.com");
  });

  it("a transport failure warns with the error class and the attempt", async () => {
    const inner = geoServer();
    vi.stubGlobal("fetch", vi.fn(async (url: string, opts: { body: string }) => {
      const b = JSON.parse(opts.body);
      if (b.params.model === "geo.track" && b.params.method === "create") throw new TypeError("Failed to fetch");
      return inner(url, opts);
    }));
    await queueUpload(svc, "trk-1");
    await svc.outbox.drain(CREDS, CONFIG_ID);
    // The RPC layer may wrap a fetch failure (RequestNotSentError…): the class name only, whichever it is
    expect(lines().filter((l) => /^\[track\] upload failed \(attempt 1\): \w+$/.test(l))).toHaveLength(1);
    expect(leaks()).not.toContain("Failed to fetch");
    expect(leaks()).not.toContain("trk-1");
    expect(leaks()).not.toContain("odoo.example.com");
  });

  it("an upload that ends unsent says why", async () => {
    vi.stubGlobal("fetch", geoServer());
    await new MapStore(db).setTrackUploadEnabled(false);
    await queueUpload(svc, "trk-1");
    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(lines()).toContain("[track] upload not sent: track upload is off");
  });

  it("a delete that ends unsent, its track in a note again, says why", async () => {
    vi.stubGlobal("fetch", geoServer());
    await queueDelete(svc, "trk-1");
    await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(lines()).toEqual(["[track] delete not sent: the track is in a note again"]);
  });

  it("errorClass names Odoo's exception, else the error's name", () => {
    expect(errorClass(new TypeError("x"))).toBe("TypeError");
    expect(errorClass("x")).toBe("string");
  });
});
