import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { SyncCredentials, syncConfigIdOf, TASK_CREATE } from "../services/syncService";
import { Note, NoteEntryTrackParams } from "../models/note";
import { MapStore } from "../services/map/mapStore";
import { TrackUploadStore } from "../services/map/trackUploadStore";
import { trackSignature } from "../services/map/trackOdoo";
import { CAPABILITY_ABSENT_MAX_AGE_MS } from "../services/odoo/capabilityService";
import { loadDataMapInput } from "../services/dataMap";
import { writeSyncAll } from "../services/syncAllNotes";

// ─── Helpers (copied from noteRemoteDelete.test.ts, never imported from it) ──

const CREDS: SyncCredentials = {
  odooUrl: "https://odoo.example.com",
  username: "admin",
  password: "secret",
  database: "mydb",
};
const A = syncConfigIdOf(CREDS);
const NOW = new Date("2026-01-02T12:00:00.000Z");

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
function trackNote(id: string, entryId: string): Note {
  return {
    id, title: "Walk", done: false, archived: false, pinned: false, tags: [],
    entries: [{ id: entryId, type: "track", params: trackParams() }],
  };
}

/** A geo.track capability of server A, probed at probedAt. */
async function probeGeoTrack(db: DatabaseService, exists: boolean, probedAt: Date): Promise<void> {
  await db.setServerCapability({
    configId: A, model: "geo.track", exists, canRead: null, canCreate: null, canWrite: null,
    hasActivities: false, hasChatter: false, fields: {}, odooVersion: 17,
    probedAt: probedAt.toISOString(), error: null,
  });
}

let db: DatabaseService;

beforeEach(async () => {
  SecureStoragePlugin._store.clear();
  db = new DatabaseService();
  await db.initialize();
  await prepare(db);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("loadDataMapInput", () => {
  it("loadDataMapInput reads the snapshot with one query per table", async () => {
    await db.addNote(trackNote("n1", "e1"));
    await db.setNotePerServerStatus("n1", A, "pending");
    await db.addNoteLink({
      id: "link-n1", noteId: "n1", configId: A, model: "project.task", resId: 41, kind: "create",
      remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: "2026-01-01T00:00:00.000Z",
    });
    await db.addOutboxOp({
      id: "op-1", clientUuid: "uuid-1", noteId: "n1", configId: A, kind: TASK_CREATE, params: {},
      status: "queued", attempts: 0, nextAttemptAt: null, lastError: null, dependsOn: null,
      createdAt: "2026-01-02T11:00:00.000Z", updatedAt: "2026-01-02T11:00:00.000Z",
    });
    await new TrackUploadStore(db).put({
      entryId: "e1", configId: A, remoteId: 7, sig: trackSignature(trackParams()),
      refusedSig: null, error: null, updatedAt: "2026-01-02T10:00:00.000Z",
    });
    await probeGeoTrack(db, false, new Date(NOW.getTime() - 60 * 1000));
    await new MapStore(db).setTrackUploadEnabled(false);
    const perNoteLinks = vi.spyOn(db, "getNoteLinks");
    const perNoteOps = vi.spyOn(db, "getOutboxOpsForNote");

    const loaded = await loadDataMapInput(db, NOW);

    expect(loaded).toMatchObject({
      liveConfigIds: [A],
      geoTrackMissing: [A],
      trackUploadEnabled: false,
      now: NOW.getTime(),
      syncRows: [{ id: "n1", perServer: { [A]: "pending" } }],
      links: [expect.objectContaining({ noteId: "n1" })],
      ops: [expect.objectContaining({ kind: TASK_CREATE })],
      uploads: [expect.objectContaining({ entryId: "e1", remoteId: 7 })],
    });
    expect(loaded.notes.map((n) => n.id)).toEqual(["n1"]);
    expect(perNoteLinks).not.toHaveBeenCalled();
    expect(perNoteOps).not.toHaveBeenCalled();
  });

  it("a geo.track absence older than CAPABILITY_ABSENT_MAX_AGE_MS is no longer missing", async () => {
    await probeGeoTrack(db, false, new Date(NOW.getTime() - CAPABILITY_ABSENT_MAX_AGE_MS + 60 * 1000));
    expect((await loadDataMapInput(db, NOW)).geoTrackMissing).toEqual([A]);
    await probeGeoTrack(db, false, new Date(NOW.getTime() - CAPABILITY_ABSENT_MAX_AGE_MS - 60 * 1000));
    expect((await loadDataMapInput(db, NOW)).geoTrackMissing).toEqual([]);
  });

  it("reads the outbox oldest first and archived notes too", async () => {
    await db.addNote({ ...trackNote("n1", "e1"), archived: true });
    for (const [id, at] of [["op-b", "2026-01-02T11:00:00.000Z"], ["op-a", "2026-01-02T10:00:00.000Z"]]) {
      await db.addOutboxOp({
        id, clientUuid: id, noteId: "n1", configId: A, kind: TASK_CREATE, params: {},
        status: "queued", attempts: 0, nextAttemptAt: null, lastError: null, dependsOn: null,
        createdAt: at, updatedAt: at,
      });
    }
    const loaded = await loadDataMapInput(db, NOW);
    expect(loaded.ops.map((o) => o.id)).toEqual(["op-a", "op-b"]);
    expect(loaded.notes.map((n) => n.id)).toEqual(["n1"]);
    expect(loaded.syncRows).toEqual([{ id: "n1", perServer: {} }]);
  });

  it("reads the stop of each stopped note, by note id", async () => {
    await db.addNoteSyncStoppedColumn();
    await db.addNote(trackNote("n1", "e1"));
    await db.addNote(trackNote("n2", "e2"));
    await db.setNoteSyncStop("n1", { at: "2026-01-02T11:00:00.000Z", mode: "remove", removed: [] });
    expect((await loadDataMapInput(db, NOW)).syncStopped).toEqual(new Map([["n1", "remove"]]));
  });

  it("before sync_stopped exists no note is stopped", async () => {
    await db.addNote(trackNote("n1", "e1"));
    expect((await loadDataMapInput(db, NOW)).syncStopped).toEqual(new Map());
  });

  it("reads the server of « Synchroniser toutes les notes », null while it is off", async () => {
    expect((await loadDataMapInput(db, NOW)).syncAllTarget).toBeNull();
    await writeSyncAll(db, { on: true, configId: null });
    expect((await loadDataMapInput(db, NOW)).syncAllTarget).toBe(A);
  });
});
