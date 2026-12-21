import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import {
  SyncService, SyncCredentials, syncSessionKey, syncConfigIdOf, RemoteRecordDeletedError,
  TASK_CREATE, LEAD_CREATE, ACTIVITY_CREATE, MESSAGE_POST, INVOICE_CREATE, clientMarker, SyncConflictError, ConflictChangedError,
  KeyUnavailableError, PingResult, SessionRequiredError, textHash, pushErrorCode,
} from "../services/syncService";
import { hiddenMarkerParagraph, visibleMarkerParagraph } from "../services/outboxMarker";
import { Application, PASSWORD_MODE } from "../models/application";
import { OutboxBlockedError, OutboxHeldError, OutboxRetryLaterError } from "../services/outboxService";
import { Note, NoteEntry } from "../models/note";
import { syncConfigIdFor } from "../models/syncConfig";
import { addNoteLinksTable } from "../services/migrations/addNoteLinksTable";
import { LAST_SYNC_RUN_KEY, LAST_SYNC_RUNS_KEY } from "../services/lastSyncRun";
import { RequestNotSentError, ServerUnreachableError } from "../services/odoo/odooRpcClient";
import { entrySlots, localValues } from "../services/noteMirror";
import { SYNC_LINK_MODEL } from "../services/syncTrace";
import { restorePulled } from "../services/syncHistory";
import { NoteService } from "../services/note/noteService";
import { EventBus } from "@odoo/owl";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CREDS: SyncCredentials = {
  odooUrl: "https://odoo.example.com",
  username: "admin",
  password: "secret",
  database: "mydb",
};

const BASE_NOTE: Note = {
  id: "note-uuid-1",
  title: "Test note",
  done: false,
  archived: false,
  pinned: false,
  tags: [],
  entries: [],
};

function makeNote(overrides: Partial<Note> = {}): Note {
  return { ...BASE_NOTE, ...overrides };
}

const CONFIG_ID = syncConfigIdOf(CREDS);
/** The same url and user, on the database the application used before. */
const OLD_DB_CONFIG_ID = syncConfigIdFor(CREDS.odooUrl, CREDS.username, "olddb");

/** Schema a migrated install has for sync: columns, links, outbox, probes, targets. */
async function prepareSyncDb(db: DatabaseService, apps: SyncCredentials[] = [CREDS]): Promise<void> {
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
  for (const c of apps) await addApp(db, c);
}

/** Registers the application behind a set of credentials (a live sync config). */
async function addApp(db: DatabaseService, c: SyncCredentials): Promise<void> {
  await db.addApplication({
    url: c.odooUrl, username: c.username, password: c.password, database: c.database,
    odooVersion: "", autoSync: false, pollIntervalMinutes: 5, ntfyUrl: "", ntfyTopic: "", ntfyToken: "",
  } as any);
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

function mockFetch(responseBody: object, status = 200, extraHeaders: Record<string, string> = {}) {
  // The CapacitorHttp mock in @capacitor/core delegates to fetch,
  // then parses the body as JSON. So we still mock global.fetch here.
  const bodyText = JSON.stringify(responseBody);
  // Provide a Headers-like forEach so rawPost()'s fetch fallback path doesn't crash.
  const headerMap = new Map(Object.entries(extraHeaders));
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    text: async () => bodyText,
    headers: { forEach: (cb: (value: string, key: string) => void) => headerMap.forEach((v, k) => cb(v, k)) },
  } as unknown as Response);
}

// ─── buildHtml ────────────────────────────────────────────────────────────────

describe("SyncService.buildHtml", () => {
  let svc: SyncService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    svc = new SyncService(db);
  });

  it("writes a file entry's line, with its link once sent", () => {
    const entries = [{ id: "f", type: "file", params: { path: "x", name: "a.pdf", mimeType: "application/pdf" } }] as NoteEntry[];
    expect(svc.buildHtml(entries)).toBe("<p>📎 Fichier</p>");
    expect(svc.buildHtml(entries, { f: { id: 7, name: "a.pdf" } }))
      .toBe('<p>📎 Fichier : <a href="/web/content/7?download=true">a.pdf</a></p>');
  });

  it("returns empty string for empty entries", () => {
    expect(svc.buildHtml([])).toBe("");
  });

  it("wraps each text entry in a <p>", () => {
    const entries: NoteEntry[] = [
      { id: "e1", type: "text", params: { text: "Hello world", readonly: false } },
      { id: "e2", type: "text", params: { text: "Second line", readonly: false } },
    ];
    const html = svc.buildHtml(entries);
    expect(html).toContain("<p>Hello world</p>");
    expect(html).toContain("<p>Second line</p>");
  });

  it("skips blank text entries", () => {
    const entries: NoteEntry[] = [
      { id: "e1", type: "text", params: { text: "   ", readonly: false } },
    ];
    expect(svc.buildHtml(entries)).toBe("");
  });

  it("escapes HTML special characters in text entries", () => {
    const entries: NoteEntry[] = [
      { id: "e1", type: "text", params: { text: "<script>alert('xss')</script>", readonly: false } },
    ];
    const html = svc.buildHtml(entries);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("renders date entry as emoji paragraph", () => {
    const entries: NoteEntry[] = [
      { id: "e1", type: "date", params: { date: "2026-03-30T10:00:00.000Z" } },
    ];
    const html = svc.buildHtml(entries);
    expect(html).toContain("📅");
    expect(html).toContain("2026-03-30T10:00:00.000Z");
  });

  it("escapes HTML special characters in date entries", () => {
    const entries: NoteEntry[] = [
      { id: "e1", type: "date", params: { date: '2026-01-05 (<a href="https://example.invalid/x">x</a>)' } },
    ];
    const html = svc.buildHtml(entries);
    expect(html).not.toContain("<a ");
    expect(html).toContain("&lt;a href=");
  });

  it("renders geolocation entry with coordinates and text", () => {
    const entries: NoteEntry[] = [
      {
        id: "e1",
        type: "geolocation",
        params: { text: "Bureau", latitude: 45.5017, longitude: -73.5673, timestamp: 1743000000000 },
      },
    ];
    const html = svc.buildHtml(entries);
    expect(html).toContain("📍");
    expect(html).toContain("45.5017");
    expect(html).toContain("-73.5673");
    expect(html).toContain("Bureau");
  });

  it("renders audio, photo, video entries as emoji lines", () => {
    const entries: NoteEntry[] = [
      { id: "e1", type: "audio", params: { path: "/audio.m4a" } },
      { id: "e2", type: "photo", params: { path: "/photo.jpg" } },
      { id: "e3", type: "video", params: { path: "/video.mp4" } },
    ];
    const html = svc.buildHtml(entries);
    expect(html).toContain("🎙️");
    expect(html).toContain("📷");
    expect(html).toContain("🎥");
  });

  it("shows the files the record has: a photo as its image, an audio or video as a download link", () => {
    const entries: NoteEntry[] = [
      { id: "p", type: "photo", params: { path: "/IMG_1.jpg" } },
      { id: "a", type: "audio", params: { path: "/rec.m4a" } },
      { id: "v", type: "video", params: { path: "/clip.mp4" } },
      { id: "q", type: "photo", params: { path: "/IMG_2.jpg" } },
    ];
    const files = { p: { id: 41, name: "IMG_1.jpg" }, a: { id: 42, name: "rec.m4a" }, v: { id: 43, name: "clip.mp4" } };
    expect(svc.buildHtml(entries, files).split("\n")).toEqual([
      '<p><img src="/web/image/41" alt="IMG_1.jpg" style="max-width:100%"></p>',
      '<p>🎙️ Enregistrement audio : <a href="/web/content/42?download=true">rec.m4a</a></p>',
      '<p>🎥 Vidéo : <a href="/web/content/43?download=true">clip.mp4</a></p>',
      "<p>📷 Photo</p>",
    ]);
    // Without files, every entry keeps its placeholder
    expect(svc.buildHtml(entries)).toBe("<p>📷 Photo</p>\n<p>🎙️ Enregistrement audio</p>\n<p>🎥 Vidéo</p>\n<p>📷 Photo</p>");
  });

  it("escapes a file's name and puts only a numeric id in a URL", () => {
    const entries: NoteEntry[] = [
      { id: "p", type: "photo", params: { path: "/x.jpg" } },
      { id: "a", type: "audio", params: { path: "/y.m4a" } },
      { id: "b", type: "audio", params: { path: "/z.m4a" } },
    ];
    const html = svc.buildHtml(entries, {
      p: { id: 7, name: '"><script>x</script>.jpg' },
      a: { id: 8, name: "<b>&.m4a" },
      b: { id: "9\" onclick=\"x" as any, name: "z.m4a" },
    });
    expect(html).toContain('alt="&quot;&gt;&lt;script&gt;x&lt;/script&gt;.jpg"');
    expect(html).toContain(">&lt;b&gt;&amp;.m4a</a>");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("onclick");
    expect(html).toContain("<p>🎙️ Enregistrement audio</p>");
  });

  it("renders a track entry as one paragraph with name, km and elapsed time", () => {
    const entries: NoteEntry[] = [
      {
        id: "e1",
        type: "track",
        params: {
          name: "Trajet <matin>",
          state: "done",
          startedAt: 1_000,
          endedAt: 3_726_000,
          distanceM: 12_345.6,
          elapsedS: 3725,
          movingS: 3600,
          pointCount: 900,
          bbox: [20, 10, 20.1, 10.1],
        },
      },
    ];
    const html = svc.buildHtml(entries);
    expect(html.match(/<p>/g)).toHaveLength(1);
    expect(html).toMatch(/^<p>.*<\/p>$/);
    expect(html).toContain("Trajet &lt;matin&gt;");
    expect(html).toContain("12.35 km");
    expect(html).toContain("1:02:05");
  });

  it("pads minutes and seconds of a short track", () => {
    const entries: NoteEntry[] = [
      {
        id: "e1",
        type: "track",
        params: {
          name: "Court",
          state: "recording",
          startedAt: 1_000,
          endedAt: null,
          distanceM: 0,
          elapsedS: 65,
          movingS: 60,
          pointCount: 3,
          bbox: null,
        },
      },
    ];
    const html = svc.buildHtml(entries);
    expect(html).toContain("0.00 km");
    expect(html).toContain("0:01:05");
  });

  const track = (name: string): NoteEntry[] => [
    {
      id: "e1",
      type: "track",
      params: {
        name,
        state: "done",
        startedAt: 1_000,
        endedAt: 3_726_000,
        distanceM: 12_345.6,
        elapsedS: 3725,
        movingS: 3600,
        pointCount: 900,
        bbox: [20, 10, 20.1, 10.1],
      },
    },
  ];

  it("writes a named track as one exact line, its name escaped", () => {
    expect(svc.buildHtml(track("A <&> B")))
      .toBe("<p>🗺️ Trace : A &lt;&amp;&gt; B — 12.35 km — 1:02:05</p>");
  });

  it("leaves a blank track name out, with no stray separator", () => {
    expect(svc.buildHtml(track("   ")))
      .toBe("<p>🗺️ Trace : 12.35 km — 1:02:05</p>");
  });

  it("entrySlots reads the entries as buildHtml renders them", () => {
    const entries = [
      { id: "d", type: "date", params: { date: "2026-11-05T09:00:00.000Z" } },
      { id: "g", type: "geolocation", params: { latitude: 1.5, longitude: 2.5, text: "Here", timestamp: 1_000 } },
      { id: "p", type: "photo", params: { path: "p.jpg" } },
      { id: "a", type: "audio", params: { path: "a.m4a" } },
      { id: "v", type: "video", params: { path: "v.mp4" } },
      { id: "f", type: "file", params: { path: "f", name: "f.pdf", mimeType: "application/pdf" } },
      ...track("Walk"),
      { id: "t1", type: "text", params: { text: "a\nb", readonly: false } },
      { id: "t2", type: "text", params: { text: "", readonly: false } },
    ] as NoteEntry[];
    expect(entrySlots(entries)).toBe("AAAAAAATT");
    expect(entrySlots(entries)).toBe(localValues(makeNote({ entries }), svc.buildHtml(entries)).order);
  });

  it("renders mixed entries in order", () => {
    const entries: NoteEntry[] = [
      { id: "e1", type: "text", params: { text: "First", readonly: false } },
      { id: "e2", type: "audio", params: { path: "/audio.m4a" } },
      { id: "e3", type: "text", params: { text: "Last", readonly: false } },
    ];
    const html = svc.buildHtml(entries);
    const firstIdx = html.indexOf("First");
    const audioIdx = html.indexOf("🎙️");
    const lastIdx = html.indexOf("Last");
    expect(firstIdx).toBeLessThan(audioIdx);
    expect(audioIdx).toBeLessThan(lastIdx);
  });
});

// ─── buildGeoMultiPoint ───────────────────────────────────────────────────────

describe("SyncService.buildGeoMultiPoint", () => {
  let svc: SyncService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    svc = new SyncService(db);
  });

  it("returns null when there are no geolocation entries", () => {
    const entries: NoteEntry[] = [
      { id: "e1", type: "text", params: { text: "no geo", readonly: false } },
    ];
    expect(svc.buildGeoMultiPoint(entries)).toBeNull();
  });

  it("returns null for empty entries", () => {
    expect(svc.buildGeoMultiPoint([])).toBeNull();
  });

  it("returns a GeoJSON MultiPoint for a single geolocation entry", () => {
    const entries: NoteEntry[] = [
      {
        id: "e1",
        type: "geolocation",
        params: { text: "Home", latitude: 45.5, longitude: -73.5, timestamp: 1000 },
      },
    ];
    const result = svc.buildGeoMultiPoint(entries);
    expect(result).not.toBeNull();
    const geo = JSON.parse(result!);
    expect(geo.type).toBe("MultiPoint");
    expect(geo.coordinates).toHaveLength(1);
    expect(geo.coordinates[0]).toEqual([-73.5, 45.5]); // [lon, lat] per GeoJSON spec
  });

  it("collects all geolocation entries into one MultiPoint", () => {
    const entries: NoteEntry[] = [
      {
        id: "e1",
        type: "geolocation",
        params: { text: "A", latitude: 45.0, longitude: -73.0, timestamp: 1000 },
      },
      { id: "e2", type: "text", params: { text: "between", readonly: false } },
      {
        id: "e3",
        type: "geolocation",
        params: { text: "B", latitude: 46.0, longitude: -74.0, timestamp: 2000 },
      },
    ];
    const geo = JSON.parse(svc.buildGeoMultiPoint(entries)!);
    expect(geo.coordinates).toHaveLength(2);
    expect(geo.coordinates[0]).toEqual([-73.0, 45.0]);
    expect(geo.coordinates[1]).toEqual([-74.0, 46.0]);
  });

  it("uses [longitude, latitude] order per GeoJSON spec", () => {
    const entries: NoteEntry[] = [
      {
        id: "e1",
        type: "geolocation",
        params: { text: "X", latitude: 10, longitude: 20, timestamp: 0 },
      },
    ];
    const geo = JSON.parse(svc.buildGeoMultiPoint(entries)!);
    const [lon, lat] = geo.coordinates[0];
    expect(lon).toBe(20);
    expect(lat).toBe(10);
  });
});

// ─── SyncService — authenticate ───────────────────────────────────────────────

describe("SyncService.authenticate", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    svc = new SyncService(db);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stores session ID in SecureStorage on success", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({ result: { uid: 1, session_id: "sess-abc123", server_version_info: [18, 0] } })
    );
    const stored = await svc.authenticate(CREDS);
    expect(stored.sessionId).toBe("sess-abc123");
    expect(stored.odooMajorVersion).toBe(18);
    // Session stored as JSON in SecureStorage
    const allValues = Array.from(SecureStoragePlugin._store.values()) as string[];
    expect(allValues.some((v) => v.includes("sess-abc123"))).toBe(true);
  });

  it("throws when uid is falsy (wrong credentials)", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({ result: { uid: false, session_id: "" } })
    );
    await expect(svc.authenticate(CREDS)).rejects.toThrow(/Authentication failed/);
  });

  it("throws when Odoo returns a JSON-RPC error", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({ error: { message: "Access denied", data: { message: "Wrong password" } } })
    );
    await expect(svc.authenticate(CREDS)).rejects.toThrow(/Wrong password/);
  });
});

// ─── SyncService — pushNote ───────────────────────────────────────────────────

describe("SyncService.pushNote", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    svc = new SyncService(db);
    // Pre-store a session so authenticate is not called
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls project.task.create on first push and links the task to this server", async () => {
    const note = makeNote({ id: "note-1", title: "My Note" });
    await db.addNote(note);

    vi.stubGlobal("fetch", mockFetch({ result: 42 }));

    await svc.pushNote(CREDS, "note-1");

    const links = await db.getNoteLinks("note-1");
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ configId: CONFIG_ID, model: "project.task", resId: 42, kind: "create" });
    const info = await db.getNoteSyncInfo("note-1");
    expect(info.syncStatus).toBe("synced");
    expect(info.lastSyncedAt).not.toBeNull();
    expect(await db.getNotePerServerStatus("note-1")).toEqual({ [CONFIG_ID]: "synced" });
  });

  it("calls project.task.write on subsequent push (task linked on this server)", async () => {
    const note = makeNote({ id: "note-2", title: "Existing" });
    await db.addNote(note);
    await linkTask(db, "note-2", 99);

    const fetchMock = mockFetch({ result: true });
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "note-2");

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.params.method).toBe("write");
    expect(body.params.args[0]).toEqual([99]);
  });

  it("sets sync_status to error when RPC fails", async () => {
    const note = makeNote({ id: "note-3" });
    await db.addNote(note);

    vi.stubGlobal("fetch", mockFetch({ error: { message: "Server error", data: { message: "boom" } } }));

    await expect(svc.pushNote(CREDS, "note-3")).rejects.toThrow();
  });

  it("throws when note does not exist in DB", async () => {
    vi.stubGlobal("fetch", mockFetch({ result: 1 }));
    await expect(svc.pushNote(CREDS, "ghost-id")).rejects.toThrow(/not found/);
  });

  it("sets project_id to false (project_todo)", async () => {
    const note = makeNote({ id: "note-4" });
    await db.addNote(note);

    const fetchMock = mockFetch({ result: 77 });
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "note-4");

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.params.args[0].project_id).toBe(false);
  });

  it("maps pinned=true to priority='1'", async () => {
    const note = makeNote({ id: "note-5", pinned: true });
    await db.addNote(note);

    const fetchMock = mockFetch({ result: 55 });
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "note-5");

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.params.args[0].priority).toBe("1");
  });

  it("maps done=true to state='1_done' (Odoo 17+ closed state)", async () => {
    const note = makeNote({ id: "note-6", done: true });
    await db.addNote(note);

    const fetchMock = mockFetch({ result: 66 });
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "note-6");

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.params.args[0].state).toBe("1_done");
  });
});

// ─── SyncService — pullNotes ──────────────────────────────────────────────────

describe("SyncService.pullNotes", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("updates title and pinned from Odoo task", async () => {
    const note = makeNote({ id: "pull-1", title: "Old Title", pinned: false });
    await db.addNote(note);
    await linkTask(db, "pull-1", 10);

    vi.stubGlobal("fetch", mockFetch({
      result: [{ id: 10, name: "New Title", priority: "1", active: true, tag_ids: [], date_deadline: null, write_date: "2026-04-10" }],
    }));

    const updated = await svc.pullNotes(CREDS, new Date(0));
    expect(updated).toBe(1);

    const refreshed = await db.getNoteById("pull-1");
    expect(refreshed!.title).toBe("New Title");
    expect(refreshed!.pinned).toBe(true);
  });

  it("skips tasks not linked on this server", async () => {
    const note = makeNote({ id: "pull-2", title: "Local" });
    await db.addNote(note);
    await linkTask(db, "pull-2", 99);

    vi.stubGlobal("fetch", mockFetch({
      result: [{ id: 55, name: "Remote Only", priority: "0", active: true, tag_ids: [], write_date: "2026-04-10" }],
    }));

    const updated = await svc.pullNotes(CREDS, new Date(0));
    expect(updated).toBe(0);

    const refreshed = await db.getNoteById("pull-2");
    expect(refreshed!.title).toBe("Local");
  });

  it("maps archived state from active=false", async () => {
    const note = makeNote({ id: "pull-3", archived: false });
    await db.addNote(note);
    await linkTask(db, "pull-3", 20);

    vi.stubGlobal("fetch", mockFetch({
      result: [{ id: 20, name: "Test note", priority: "0", active: false, tag_ids: [], write_date: "2026-04-10" }],
    }));

    await svc.pullNotes(CREDS, new Date(0));
    const refreshed = await db.getNoteById("pull-3");
    expect(refreshed!.archived).toBe(true);
  });

  it("sets done from state='1_done' on Odoo 17+", async () => {
    SecureStoragePlugin._store.clear();
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 17 }),
    });

    const note = makeNote({ id: "pull-4", done: false });
    await db.addNote(note);
    await linkTask(db, "pull-4", 30);

    vi.stubGlobal("fetch", mockFetch({
      result: [{ id: 30, name: "Test note", priority: "0", active: true, state: "1_done", tag_ids: [], write_date: "2026-04-10" }],
    }));

    await svc.pullNotes(CREDS, new Date(0));
    const refreshed = await db.getNoteById("pull-4");
    expect(refreshed!.done).toBe(true);
  });

  it("returns 0 when Odoo returns no changes", async () => {
    vi.stubGlobal("fetch", mockFetch({ result: [] }));
    const updated = await svc.pullNotes(CREDS, new Date());
    expect(updated).toBe(0);
  });
});

// ─── SyncService — listDatabases ─────────────────────────────────────────────

describe("SyncService.listDatabases", () => {
  let svc: SyncService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    svc = new SyncService(db);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("returns an array of database names on success", async () => {
    vi.stubGlobal("fetch", mockFetch({ result: ["mydb", "testdb"] }));
    const dbs = await svc.listDatabases(CREDS.odooUrl);
    expect(dbs).toEqual(["mydb", "testdb"]);
  });

  it("returns an empty array when result is not an array", async () => {
    vi.stubGlobal("fetch", mockFetch({ result: null }));
    const dbs = await svc.listDatabases(CREDS.odooUrl);
    expect(dbs).toEqual([]);
  });

  it("returns an empty array when result is missing", async () => {
    vi.stubGlobal("fetch", mockFetch({}));
    const dbs = await svc.listDatabases(CREDS.odooUrl);
    expect(dbs).toEqual([]);
  });

  it("throws when server returns a JSON-RPC error", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({ error: { message: "Access denied", data: { message: "Not allowed" } } })
    );
    await expect(svc.listDatabases(CREDS.odooUrl)).rejects.toThrow(/Not allowed/);
  });
});

// ─── SyncService — getServerVersion ──────────────────────────────────────────

describe("SyncService.getServerVersion", () => {
  let svc: SyncService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    svc = new SyncService(db);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("returns the version string on success", async () => {
    vi.stubGlobal("fetch", mockFetch({ result: { server_version: "17.0+e" } }));
    const version = await svc.getServerVersion(CREDS.odooUrl);
    expect(version).toBe("17.0+e");
  });

  it("returns null when result is missing server_version", async () => {
    vi.stubGlobal("fetch", mockFetch({ result: {} }));
    const version = await svc.getServerVersion(CREDS.odooUrl);
    expect(version).toBeNull();
  });

  it("returns null when the response has an error", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({ error: { message: "Not found", data: { message: "404" } } })
    );
    const version = await svc.getServerVersion(CREDS.odooUrl);
    expect(version).toBeNull();
  });

  it("returns null on network error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));
    const version = await svc.getServerVersion(CREDS.odooUrl);
    expect(version).toBeNull();
  });
});

// ─── SyncService — getOdooExplorer ───────────────────────────────────────────

describe("SyncService.getOdooExplorer", () => {
  let svc: SyncService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("returns version string and model list", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        result: [
          { name: "Task", model: "project.task" },
          { name: "Contact", model: "res.partner" },
        ],
      })
    );
    const explorer = await svc.getOdooExplorer(CREDS);
    expect(explorer.version).toBe("Odoo 18");
    expect(explorer.models).toHaveLength(2);
    expect(explorer.models[0].model).toBe("project.task");
  });

  it("returns empty model list when RPC returns empty array", async () => {
    vi.stubGlobal("fetch", mockFetch({ result: [] }));
    const explorer = await svc.getOdooExplorer(CREDS);
    expect(explorer.models).toHaveLength(0);
    expect(explorer.modelsRefused).toBe(false);
  });

  it("keeps the version when a user without admin rights is refused the model list", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        error: {
          code: 200,
          message: "Odoo Server Error",
          data: { name: "odoo.exceptions.AccessError", message: "You are not allowed to access 'Models' (ir.model) records." },
        },
      })
    );
    const explorer = await svc.getOdooExplorer(CREDS);
    expect(explorer.version).toBe("Odoo 18");
    expect(explorer.models).toEqual([]);
    expect(explorer.modelsRefused).toBe(true);
  });

  it("still throws any other server error", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({ error: { code: 200, message: "Odoo Server Error", data: { name: "builtins.ValueError", message: "boom" } } })
    );
    await expect(svc.getOdooExplorer(CREDS)).rejects.toThrow(/boom/);
  });
});

describe("SyncService.searchPartners", () => {
  let svc: SyncService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  function answer(body: object) {
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(body),
      headers: { forEach: () => undefined },
    } as unknown as Response;
  }

  function stubTwoAnswers(rows: object[]) {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        answer({ result: { name: { type: "char" }, email: { type: "char" }, phone: { type: "char" } } })
      )
      .mockResolvedValueOnce(answer({ result: rows }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  function searchParams(fetchMock: ReturnType<typeof vi.fn>) {
    return JSON.parse(fetchMock.mock.calls[1][1].body).params;
  }

  it("searchPartners asks only for fields the server has", async () => {
    const rows = [{ id: 1, name: "Ana Roy", email: "ana@example.org" }];
    const fetchMock = stubTwoAnswers(rows);
    const result = await svc.searchPartners(CREDS, "ana");
    const fields: string[] = searchParams(fetchMock).kwargs.fields;
    expect(fields).not.toContain("mobile");
    expect(fields).toContain("email");
    expect(result).toEqual(rows);
  });

  it("searchPartners searches name or email", async () => {
    const fetchMock = stubTwoAnswers([]);
    await svc.searchPartners(CREDS, "ana");
    const params = searchParams(fetchMock);
    expect(params.model).toBe("res.partner");
    expect(params.kwargs.domain).toEqual(["|", ["name", "ilike", "ana"], ["email", "ilike", "ana"]]);
    expect(params.kwargs.limit).toBe(20);
    expect(params.kwargs.order).toBe("name asc");
  });

  it("searchPartners by email matches the whole address, wildcards escaped", async () => {
    const fetchMock = stubTwoAnswers([]);
    await svc.searchPartners(CREDS, "a_b%c@example.org", 1, "email");
    const params = searchParams(fetchMock);
    expect(params.kwargs.domain).toEqual([["email", "=ilike", "a\\_b\\%c@example.org"]]);
    expect(params.kwargs.limit).toBe(1);
  });

  it("searchPartners by phone searches mobile only where the server has it", async () => {
    const pattern = "4%1%8%0%1%9%9";
    let fetchMock = stubTwoAnswers([]);
    await svc.searchPartners(CREDS, "+1 (514) 541-8019 9", 1, "phone");
    expect(searchParams(fetchMock).kwargs.domain).toEqual([["phone", "ilike", pattern]]);

    fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer({ result: { phone: { type: "char" }, mobile: { type: "char" } } }))
      .mockResolvedValueOnce(answer({ result: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await svc.searchPartners(CREDS, "514-541-80199", 1, "phone");
    expect(searchParams(fetchMock).kwargs.domain).toEqual(["|", ["phone", "ilike", pattern], ["mobile", "ilike", pattern]]);
  });

  it("searchPartners by phone keeps only the same number, written any way", async () => {
    const rows = [
      { id: 1, name: "Autre", phone: "5 1 4 9 5 4 1 8 0 1 9 9" },
      { id: 2, name: "Ana", phone: false, mobile: "514.541.8019" },
      { id: 3, name: "Bea", phone: "+1 514 541-8019" },
    ];
    const fetchMock = stubTwoAnswers(rows);
    const found = await svc.searchPartners(CREDS, "(514) 541-8019", 1, "phone");
    expect(searchParams(fetchMock).kwargs.limit).toBe(50);
    expect(found.map((p) => p.id)).toEqual([2]);
  });

  it("searchPartners by phone sends nothing for a number of too few digits", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const query of ["%", "_", "1", "555 01%9", "\\"]) {
      expect(await svc.searchPartners(CREDS, query, 1, "phone")).toEqual([]);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("createPartner writes only the fields the server has and returns the id", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer({ result: { name: { type: "char" }, email: { type: "char" }, phone: { type: "char" } } }))
      .mockResolvedValueOnce(answer({ result: 42 }));
    vi.stubGlobal("fetch", fetchMock);
    const id = await svc.createPartner(CREDS, { name: "Ana", email: "ana@example.org", mobile: "555", website: "https://example.org" });
    const params = searchParams(fetchMock);
    expect(id).toBe(42);
    expect(params.model).toBe("res.partner");
    expect(params.method).toBe("create");
    expect(params.args).toEqual([{ name: "Ana", email: "ana@example.org", phone: "555" }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("createPartner throws the server's refusal once, without trying again", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer({ result: { name: { type: "char" } } }))
      .mockResolvedValueOnce(answer({ error: { code: 200, message: "Odoo Server Error", data: { name: "odoo.exceptions.AccessError", message: "no" } } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(svc.createPartner(CREDS, { name: "Ana" })).rejects.toMatchObject({ odooName: "odoo.exceptions.AccessError" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

// ─── SyncService — getOdooModelInfo ──────────────────────────────────────────

describe("SyncService.getOdooModelInfo", () => {
  let svc: SyncService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("returns field definitions and record count", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true, status: 200,
        text: async () => JSON.stringify({
          result: [
            { name: "name", field_description: "Task Title", ttype: "char" },
            { name: "state", field_description: "State", ttype: "selection" },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true, status: 200,
        text: async () => JSON.stringify({ result: 42 }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const info = await svc.getOdooModelInfo(CREDS, "project.task");
    expect(info.count).toBe(42);
    expect(info.fields).toHaveLength(2);
    expect(info.fields[0].name).toBe("name");
    expect(info.fields[0].fieldDescription).toBe("Task Title");
    expect(info.fields[0].ttype).toBe("char");
  });

  it("returns count=-1 when search_count fails", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true, status: 200,
        text: async () => JSON.stringify({ result: [] }),
      })
      .mockResolvedValueOnce({
        ok: true, status: 200,
        text: async () => JSON.stringify({ error: { message: "forbidden", data: { message: "no access" } } }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const info = await svc.getOdooModelInfo(CREDS, "private.model");
    expect(info.count).toBe(-1);
    expect(info.fields).toHaveLength(0);
  });
});

// ─── SyncService — syncAll ────────────────────────────────────────────────────

describe("SyncService.syncAll", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("pushes pending notes and returns pushed count", async () => {
    const note = makeNote({ id: "sa-1", title: "Pending" });
    await db.addNote(note);
    await db.markNotePendingForConfigs("sa-1", [CONFIG_ID]);

    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ result: 7 }) })
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ result: [] }) });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.syncAll(CREDS);
    expect(result.pushed).toBe(1);
    expect(result.pulled).toBe(0);
    expect(result.errors).toEqual([]);
  });

  it("does not push notes with status other than pending", async () => {
    const note = makeNote({ id: "sa-2" });
    await db.addNote(note);
    await linkTask(db, "sa-2", 2);
    await db.setNotePerServerStatus("sa-2", CONFIG_ID, "synced");
    await db.setNoteSyncInfo("sa-2", { syncStatus: "synced" });

    vi.stubGlobal("fetch", mockFetch({ result: [] }));

    const result = await svc.syncAll(CREDS);
    expect(result.pushed).toBe(0);
  });

  it("records error when a push fails and continues", async () => {
    await db.addNote(makeNote({ id: "sa-3", title: "Fail" }));
    await db.markNotePendingForConfigs("sa-3", [CONFIG_ID]);
    await db.addNote(makeNote({ id: "sa-4", title: "Ok" }));
    await db.markNotePendingForConfigs("sa-4", [CONFIG_ID]);

    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ error: { message: "boom", data: { message: "Server exploded" } } }) })
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ result: 9 }) })
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ result: [] }) });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.syncAll(CREDS);
    expect(result.pushed).toBe(1);
    expect(result.errors).toHaveLength(1);
  });

  it("stops at the first note whose fetch failed and leaves the notes pending", async () => {
    await db.addNote(makeNote({ id: "ur-1" }));
    await db.markNotePendingForConfigs("ur-1", [CONFIG_ID]);
    await db.addNote(makeNote({ id: "ur-2" }));
    await db.markNotePendingForConfigs("ur-2", [CONFIG_ID]);

    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.syncAll(CREDS);
    expect(result.unreachable).toBe(true);
    expect(result.errors.length).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await db.getNotePerServerStatus("ur-1")).toEqual({ [CONFIG_ID]: "pending" });
    expect((await db.getNoteSyncInfo("ur-1")).syncStatus).toBe("pending");
    expect(await db.getNotePerServerStatus("ur-2")).toEqual({ [CONFIG_ID]: "pending" });
    expect((await db.getNoteSyncInfo("ur-2")).syncStatus).toBe("pending");
  });

  it("a note the server does not answer stays pending, the next note is still pushed", async () => {
    await db.addNote(makeNote({ id: "ur-a" }));
    await db.markNotePendingForConfigs("ur-a", [CONFIG_ID]);
    await db.addNote(makeNote({ id: "ur-b" }));
    await db.markNotePendingForConfigs("ur-b", [CONFIG_ID]);
    const [stuck, next] = await db.getNoteIdsPendingForConfig(CONFIG_ID);
    const pushNote = vi.spyOn(svc, "pushNote").mockImplementation(async (_c, noteId) => {
      if (noteId === stuck) throw new ServerUnreachableError("HTTP 502 depuis /x — y");
    });
    vi.stubGlobal("fetch", mockFetch({ result: [] }));

    const result = await svc.syncAll(CREDS);
    expect(pushNote.mock.calls.map((c) => c[1])).toEqual([stuck, next]);
    expect(result.pushed).toBe(1);
    expect(result.unreachable).toBe(true);
    expect(await db.getNotePerServerStatus(stuck)).toEqual({ [CONFIG_ID]: "pending" });
  });

  it("stops at the second unreachable note in a row, a push in between resets the count", async () => {
    for (const id of ["ur-c", "ur-d", "ur-e", "ur-f", "ur-g"]) {
      await db.addNote(makeNote({ id }));
      await db.markNotePendingForConfigs(id, [CONFIG_ID]);
    }
    const order = await db.getNoteIdsPendingForConfig(CONFIG_ID);
    // unreachable, pushed, unreachable, unreachable: the run stops, the 5th is never tried
    const pushNote = vi.spyOn(svc, "pushNote").mockImplementation(async (_c, noteId) => {
      if (noteId !== order[1]) throw new ServerUnreachableError("timeout");
    });
    const fetchMock = mockFetch({ result: [] });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.syncAll(CREDS);
    expect(pushNote.mock.calls.map((c) => c[1])).toEqual(order.slice(0, 4));
    expect(result.unreachable).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await db.getNotePerServerStatus(order[4])).toEqual({ [CONFIG_ID]: "pending" });
  });

  it("stops at once on a request that never left", async () => {
    await db.addNote(makeNote({ id: "ur-h" }));
    await db.markNotePendingForConfigs("ur-h", [CONFIG_ID]);
    await db.addNote(makeNote({ id: "ur-i" }));
    await db.markNotePendingForConfigs("ur-i", [CONFIG_ID]);
    const pushNote = vi.spyOn(svc, "pushNote").mockRejectedValue(new RequestNotSentError("unsent"));
    vi.stubGlobal("fetch", mockFetch({ result: [] }));

    const result = await svc.syncAll(CREDS);
    expect(pushNote).toHaveBeenCalledTimes(1);
    expect(result.unreachable).toBe(true);
  });

  it("stores the end of a sync without error, not of one with an error", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => { stored.set(k, v); },
    });
    vi.stubGlobal("fetch", mockFetch({ result: [] }));
    await svc.syncAll(CREDS);
    expect(Number.isNaN(Date.parse(stored.get(LAST_SYNC_RUN_KEY) ?? ""))).toBe(false);
    // The same time is kept for this server, which the home page's sync card reads
    expect(Object.values(JSON.parse(stored.get(LAST_SYNC_RUNS_KEY) ?? "{}"))).toEqual([stored.get(LAST_SYNC_RUN_KEY)]);

    stored.clear();
    await db.addNote(makeNote({ id: "sa-run" }));
    await db.markNotePendingForConfigs("sa-run", [CONFIG_ID]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      { ok: true, status: 200, text: async () => JSON.stringify({ error: { message: "boom", data: { message: "Server exploded" } } }) }));
    const result = await svc.syncAll(CREDS);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(stored.has(LAST_SYNC_RUN_KEY)).toBe(false);
    expect(stored.has(LAST_SYNC_RUNS_KEY)).toBe(false);
  });

  it("uses syncConfigId to filter notes when provided", async () => {
    const configId = `${CREDS.odooUrl}|${CREDS.username}`;
    await db.addNote(makeNote({ id: "sa-5" }));
    await db.markNotePendingForConfigs("sa-5", [configId]);
    await db.addNote(makeNote({ id: "sa-6" }));
    await db.markNotePendingForConfigs("sa-6", ["https://other.example.com|admin|otherdb"]);

    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ result: 5 }) })
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ result: [] }) });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.syncAll(CREDS, configId);
    expect(result.pushed).toBe(1);
  });
});

// ─── Per-server binding, pending queue, session handling ─────────────────────

const OTHER_CREDS: SyncCredentials = {
  odooUrl: "https://other.example.com",
  username: "admin",
  password: "secret",
  database: "otherdb",
};
const OTHER_CONFIG_ID = syncConfigIdOf(OTHER_CREDS);

type RpcBody = { params: { model?: string; method?: string; args?: any[]; login?: string } };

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


/** Moves the clock past the quiet window a create retry waits (3 min). */
function afterQuietWindow(): void {
  vi.setSystemTime(Date.now() + 4 * 60 * 1000);
}

const rpcCalls = (fetchMock: ReturnType<typeof routeFetch>) =>
  fetchMock.mock.calls.map(([url, opts]) => ({ url, body: JSON.parse(opts.body) as RpcBody }));
/**
 * rpcCalls without those of the trace in Odoo (its probe and mobile_trace
 * on SYNC_LINK_MODEL), which a push or a pull sends at its end.
 */
const appCalls = (fetchMock: ReturnType<typeof routeFetch>) =>
  rpcCalls(fetchMock).filter((c) => c.body.params.model !== SYNC_LINK_MODEL);

describe("SyncService — per-server binding", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db, [CREDS, OTHER_CREDS]);
    svc = new SyncService(db);
    for (const creds of [CREDS, OTHER_CREDS]) {
      await SecureStoragePlugin.set({
        key: syncSessionKey(creds),
        value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
      });
    }
  });

  afterEach(() => vi.unstubAllGlobals());

  it("creates a new task on a second server instead of writing the first server's id", async () => {
    await db.addNote(makeNote({ id: "ps-1" }));
    await linkTask(db, "ps-1", 42);

    const fetchMock = routeFetch(() => ({ result: 7 }));
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(OTHER_CREDS, "ps-1");

    const [call] = rpcCalls(fetchMock);
    expect(call.url).toContain("other.example.com");
    expect(call.body.params.method).toBe("create");
    const links = await db.getNoteLinks("ps-1");
    expect(links.map((l) => [l.configId, l.resId]).sort()).toEqual(
      [[CONFIG_ID, 42], [OTHER_CONFIG_ID, 7]].sort()
    );
  });

  it("writes each server's own task id", async () => {
    await db.addNote(makeNote({ id: "ps-2" }));
    await linkTask(db, "ps-2", 42);
    await linkTask(db, "ps-2", 7, OTHER_CONFIG_ID);

    const fetchMock = routeFetch(() => ({ result: true }));
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "ps-2");
    await svc.pushNote(OTHER_CREDS, "ps-2");

    const writes = rpcCalls(fetchMock).map((c) => [c.url.includes("other") ? "other" : "main", c.body.params.args![0]]);
    expect(writes).toEqual([["main", [42]], ["other", [7]]]);
  });

  it("pulls only into notes linked on the pulled server", async () => {
    await db.addNote(makeNote({ id: "ps-3", title: "Mine" }));
    await linkTask(db, "ps-3", 10, OTHER_CONFIG_ID);

    vi.stubGlobal("fetch", routeFetch(() => ({
      result: [{ id: 10, name: "From main", priority: "0", active: true, tag_ids: [], write_date: "2026-04-10" }],
    })));

    expect(await svc.pullNotes(CREDS, new Date(0))).toBe(0);
    expect((await db.getNoteById("ps-3"))!.title).toBe("Mine");
  });
});

describe("SyncService — pull scope and cursor", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  const task = (id: number, name: string, writeDate = "2026-04-10 10:00:00") =>
    ({ id, name, priority: "0", active: true, tag_ids: [], write_date: writeDate });

  it("leaves a note pending for this server untouched", async () => {
    await db.addNote(makeNote({ id: "pl-1", title: "Local edit" }));
    await linkTask(db, "pl-1", 10);
    await db.markNotePendingForConfigs("pl-1", [CONFIG_ID]);

    vi.stubGlobal("fetch", routeFetch(() => ({ result: [task(10, "Server title")] })));
    expect(await svc.pullNotes(CREDS, new Date(0))).toBe(0);

    expect((await db.getNoteById("pl-1"))!.title).toBe("Local edit");
    expect(await db.getNotePerServerStatus("pl-1")).toEqual({ [CONFIG_ID]: "pending" });
  });

  it("does not map tasks of another database onto links of the old one", async () => {
    await db.addNote(makeNote({ id: "pl-2", title: "Mine" }));
    await linkTask(db, "pl-2", 10, OLD_DB_CONFIG_ID);

    vi.stubGlobal("fetch", routeFetch(() => ({ result: [task(10, "Unrelated")] })));
    expect(await svc.pullNotes(CREDS, new Date(0))).toBe(0);
    expect((await db.getNoteById("pl-2"))!.title).toBe("Mine");
  });

  it("creates a new task after the application switched database", async () => {
    await db.addNote(makeNote({ id: "pl-3" }));
    await linkTask(db, "pl-3", 10, OLD_DB_CONFIG_ID);
    const fetchMock = routeFetch(() => ({ result: 77 }));
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "pl-3");
    expect(rpcCalls(fetchMock)[0].body.params.method).toBe("create");
  });

  it("reads archived tasks, so archiving on the server reaches the note", async () => {
    await db.addNote(makeNote({ id: "pl-4" }));
    await linkTask(db, "pl-4", 10);
    const fetchMock = routeFetch(() => ({ result: [{ ...task(10, "T"), active: false }] }));
    vi.stubGlobal("fetch", fetchMock);

    await svc.pullNotes(CREDS, new Date(0));
    expect((rpcCalls(fetchMock)[0].body.params as any).kwargs.context).toEqual({ active_test: false });
    expect((await db.getNoteById("pl-4"))!.archived).toBe(true);
  });

  it("pages from the last write_date read, excluding the ids already read at it", async () => {
    await db.addNote(makeNote({ id: "pl-5" }));
    await linkTask(db, "pl-5", 150);
    const fetchMock = routeFetch((_url, body) => {
      const domain = (body.params as any).kwargs.domain;
      const ids = domain.length > 2 ? [150] : Array.from({ length: 100 }, (_, i) => i + 1);
      return { result: ids.map((id) => task(id, `T${id}`)) };
    });
    vi.stubGlobal("fetch", fetchMock);

    expect(await svc.pullNotes(CREDS, new Date(0))).toBe(1);
    const domains = rpcCalls(fetchMock).map((c) => (c.body.params as any).kwargs.domain);
    expect(domains[1]).toEqual([
      ["id", "in", [150]],
      ["write_date", ">=", "2026-04-10 10:00:00"],
      ["id", "not in", Array.from({ length: 100 }, (_, i) => i + 1)],
    ]);
  });

  it("starts the next pull at the highest write_date already read", async () => {
    await db.addNote(makeNote({ id: "pl-6" }));
    await linkTask(db, "pl-6", 10);
    const fetchMock = routeFetch(() => ({ result: [task(10, "T", "2026-05-01 08:00:00")] }));
    vi.stubGlobal("fetch", fetchMock);

    await svc.syncAll(CREDS);
    await svc.syncAll(CREDS);

    const sinces = rpcCalls(fetchMock).map((c) => (c.body.params as any).kwargs.domain[1][2]);
    // First pull: a day before the oldest link's (device-clock) sync
    expect(sinces).toEqual(["2025-12-31T00:00:00.000Z", "2026-05-01 08:00:00"]);
  });
});

describe("SyncService — concurrent edits, deleted tasks, several servers", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db, [CREDS, OTHER_CREDS]);
    svc = new SyncService(db);
    for (const creds of [CREDS, OTHER_CREDS]) {
      await SecureStoragePlugin.set({
        key: syncSessionKey(creds),
        value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
      });
    }
  });

  afterEach(() => vi.unstubAllGlobals());

  it("keeps the server pending when the note changed while its push ran", async () => {
    await db.addNote(makeNote({ id: "ce-1", title: "A" }));
    await linkTask(db, "ce-1", 5);
    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      if (body.params.method === "write") {
        // The user edits the note while write() is on the wire
        void db.updateNote("ce-1", makeNote({ id: "ce-1", title: "B" }));
      }
      return { result: true };
    }));

    await svc.pushNote(CREDS, "ce-1");
    expect(await db.getNotePerServerStatus("ce-1")).toEqual({ [CONFIG_ID]: "pending" });
  });

  it("does not lose a pending mark written while another status write is in flight", async () => {
    await db.addNote(makeNote({ id: "ce-2" }));
    await Promise.all([
      db.setNotePerServerStatus("ce-2", CONFIG_ID, "synced"),
      db.markNotePendingForConfigs("ce-2", [OTHER_CONFIG_ID]),
    ]);
    expect(await db.getNotePerServerStatus("ce-2")).toEqual({ [CONFIG_ID]: "synced", [OTHER_CONFIG_ID]: "pending" });
  });

  it("marks a link deleted when its task is gone, drops the queue and never recreates it unasked", async () => {
    await db.addNote(makeNote({ id: "ce-3" }));
    await linkTask(db, "ce-3", 42);
    await db.markNotePendingForConfigs("ce-3", [CONFIG_ID]);
    const fetchMock = routeFetch((_url, body) => body.params.method === "write"
      ? { error: { code: 200, message: "Odoo Server Error", data: { name: "odoo.exceptions.MissingError", message: "Record does not exist" } } }
      : { result: [] });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.syncAll(CREDS);
    expect(result.errors).toHaveLength(1);
    expect((await db.getNoteLinks("ce-3"))[0].remoteState).toBe("deleted");
    expect(await db.getNoteIdsPendingForConfig(CONFIG_ID)).toEqual([]);

    await expect(svc.pushNote(CREDS, "ce-3")).rejects.toThrow(/supprimée/);
    expect(rpcCalls(fetchMock).filter((c) => c.body.params.method === "create")).toHaveLength(0);
  });

  it("reports a deleted task as such after a re-authentication", async () => {
    await db.addNote(makeNote({ id: "ce-9" }));
    await linkTask(db, "ce-9", 42);
    let expired = true;
    vi.stubGlobal("fetch", routeFetch((url) => {
      if (url.endsWith("/web/session/authenticate")) {
        return { result: { uid: 1, session_id: "renewed", server_version_info: [18, 0] } };
      }
      if (expired) {
        expired = false;
        return { error: { code: 100, message: "Odoo Session Expired" } };
      }
      return { error: { code: 200, message: "x", data: { name: "odoo.exceptions.MissingError", message: "gone" } } };
    }));

    await expect(svc.pushNote(CREDS, "ce-9")).rejects.toBeInstanceOf(RemoteRecordDeletedError);
  });

  it("does not let a pull overwrite an edit saved during it", async () => {
    await db.addNote(makeNote({ id: "ce-10", title: "Old" }));
    await linkTask(db, "ce-10", 10);
    // The edit lands while search_read is on the wire
    vi.stubGlobal("fetch", routeFetch(() => {
      void db.updateNotePerServerStatus("ce-10", async (perServer) => {
        await db.updateNote("ce-10", makeNote({ id: "ce-10", title: "Local edit" }));
        perServer[CONFIG_ID] = "pending";
      });
      return { result: [{ id: 10, name: "Server", priority: "0", active: true, tag_ids: [], write_date: "2026-04-10 10:00:00" }] };
    }));

    await svc.pullNotes(CREDS, new Date(0));
    expect((await db.getNoteById("ce-10"))!.title).toBe("Local edit");
    expect(await db.getNotePerServerStatus("ce-10")).toEqual({ [CONFIG_ID]: "pending" });
  });

  it("reports each note a pull changed", async () => {
    await db.addNote(makeNote({ id: "ce-11", title: "Old" }));
    await linkTask(db, "ce-11", 10);
    const pulled: string[] = [];
    svc.onNotePulled = (id) => pulled.push(id);
    vi.stubGlobal("fetch", routeFetch(() => ({
      result: [{ id: 10, name: "New", priority: "0", active: true, tag_ids: [], write_date: "2026-04-10 10:00:00" }],
    })));

    await svc.pullNotes(CREDS, new Date(0));
    expect(pulled).toEqual(["ce-11"]);
  });

  it("writes no link for a note deleted while its first push ran", async () => {
    await db.addNote(makeNote({ id: "ce-12" }));
    vi.stubGlobal("fetch", routeFetch(() => {
      void db.deleteNote("ce-12");
      return { result: 99 };
    }));

    await svc.pushNote(CREDS, "ce-12");
    expect(await db.getNoteLinks("ce-12")).toEqual([]);
  });

  it("recreates a deleted task when explicitly asked", async () => {
    await db.addNote(makeNote({ id: "ce-4" }));
    await linkTask(db, "ce-4", 42);
    await db.setNoteLinkRemoteDeleted(`link-ce-4-${CONFIG_ID}`);
    vi.stubGlobal("fetch", routeFetch(() => ({ result: 43 })));

    await svc.pushNote(CREDS, "ce-4", { recreateDeleted: true });
    const live = (await db.getNoteLinks("ce-4")).filter((l) => l.remoteState === "ok");
    expect(live.map((l) => l.resId)).toEqual([43]);
  });

  it("queues the note's other servers when a pull changes it", async () => {
    await db.addNote(makeNote({ id: "ce-5", title: "Old" }));
    await linkTask(db, "ce-5", 10);
    await linkTask(db, "ce-5", 70, OTHER_CONFIG_ID);
    vi.stubGlobal("fetch", routeFetch(() => ({
      result: [{ id: 10, name: "Renamed", priority: "0", active: true, tag_ids: [], write_date: "2026-04-10 10:00:00" }],
    })));

    await svc.pullNotes(CREDS, new Date(0));
    expect(await db.getNotePerServerStatus("ce-5")).toEqual({ [CONFIG_ID]: "synced", [OTHER_CONFIG_ID]: "pending" });
  });

  it("does not count a re-read unchanged task as a change", async () => {
    await db.addNote(makeNote({ id: "ce-6", title: "Same" }));
    await linkTask(db, "ce-6", 10);
    await linkTask(db, "ce-6", 70, OTHER_CONFIG_ID);
    vi.stubGlobal("fetch", routeFetch(() => ({
      result: [{ id: 10, name: "Same", priority: "0", active: true, tag_ids: [], write_date: "2026-04-10 10:00:00" }],
    })));

    expect(await svc.pullNotes(CREDS, new Date(0))).toBe(0);
    expect(await db.getNotePerServerStatus("ce-6")).toEqual({ [CONFIG_ID]: "synced" });
  });

  it("falls back to local once the only target application is gone", async () => {
    await db.addNote(makeNote({ id: "ce-7" }));
    await db.markNotePendingForConfigs("ce-7", [OTHER_CONFIG_ID]);
    await db.deleteApplication(OTHER_CREDS.odooUrl, OTHER_CREDS.username);
    expect(await db.refreshNoteSyncStatus("ce-7")).toBe("local");
  });

  it("does not queue a link to a database its application left", async () => {
    await db.addNote(makeNote({ id: "ce-8" }));
    await linkTask(db, "ce-8", 10, OLD_DB_CONFIG_ID);
    expect(await db.getLiveLinkConfigIds("ce-8")).toEqual([]);
  });
});

describe("SyncService — pending notes", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db, [CREDS, OTHER_CREDS]);
    svc = new SyncService(db);
    for (const creds of [CREDS, OTHER_CREDS]) {
      await SecureStoragePlugin.set({
        key: syncSessionKey(creds),
        value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
      });
    }
  });

  afterEach(() => vi.unstubAllGlobals());

  const createThenEmptyPull = () => routeFetch((_url, body) =>
    body.params.method === "create" ? { result: 11 } : { result: [] });

  it("pushes a never-synced note queued offline when the network returns (no config id passed)", async () => {
    await db.addNote(makeNote({ id: "pd-1" }));
    await db.markNotePendingForConfigs("pd-1", [CONFIG_ID]);

    vi.stubGlobal("fetch", createThenEmptyPull());
    const result = await svc.syncAll(CREDS);

    expect(result.pushed).toBe(1);
    expect((await db.getNoteLinks("pd-1"))[0].resId).toBe(11);
    expect((await db.getNoteSyncInfo("pd-1")).syncStatus).toBe("synced");
  });

  it("keeps a note pending while another targeted server has not received it", async () => {
    await db.addNote(makeNote({ id: "pd-2" }));
    await db.markNotePendingForConfigs("pd-2", [CONFIG_ID, OTHER_CONFIG_ID]);

    vi.stubGlobal("fetch", createThenEmptyPull());
    await svc.syncAll(CREDS);

    expect((await db.getNoteSyncInfo("pd-2")).syncStatus).toBe("pending");
    expect(await db.getNoteIdsPendingForConfig(OTHER_CONFIG_ID)).toEqual(["pd-2"]);
    expect(await db.getNoteIdsPendingForConfig(CONFIG_ID)).toEqual([]);
  });

  it("marks only the failing server in error and leaves the note in error", async () => {
    await db.addNote(makeNote({ id: "pd-3" }));
    await db.markNotePendingForConfigs("pd-3", [CONFIG_ID]);

    vi.stubGlobal("fetch", routeFetch((_url, body) =>
      body.params.method === "create" ? { error: { code: 200, message: "boom" } } : { result: [] }));
    const result = await svc.syncAll(CREDS);

    expect(result.errors).toHaveLength(1);
    expect(await db.getNotePerServerStatus("pd-3")).toEqual({ [CONFIG_ID]: "error" });
    expect((await db.getNoteSyncInfo("pd-3")).syncStatus).toBe("error");
  });

  it("migrates a legacy global-pending note to pending on every server it targets", async () => {
    await db.addNote(makeNote({ id: "pd-4" }));
    await linkTask(db, "pd-4", 4);
    await db.setNotePerServerStatus("pd-4", CONFIG_ID, "synced");
    await db.setNoteSyncInfo("pd-4", { syncStatus: "pending", selectedSyncConfigIds: [OTHER_CONFIG_ID] });

    expect(await db.convertLegacyPendingToPerServer(await db.getLegacyPendingNoteIds())).toBe(1);
    expect(await db.getLegacyPendingNoteIds()).toEqual([]);
    expect(await db.getNotePerServerStatus("pd-4")).toEqual({ [CONFIG_ID]: "pending", [OTHER_CONFIG_ID]: "pending" });

    // Syncing the first server no longer hides the note from the second
    vi.stubGlobal("fetch", routeFetch(() => ({ result: [] })));
    await svc.syncAll(CREDS);
    expect(await db.getNoteIdsPendingForConfig(OTHER_CONFIG_ID)).toEqual(["pd-4"]);
    expect((await db.getNoteSyncInfo("pd-4")).syncStatus).toBe("pending");
  });

  it("retries a note whose creation failed once its retry delay is over, or at once when forced", async () => {
    await db.addNote(makeNote({ id: "pd-5" }));
    await db.markNotePendingForConfigs("pd-5", [CONFIG_ID]);

    vi.stubGlobal("fetch", routeFetch(() => ({ error: { code: 200, message: "502 Bad Gateway" } })));
    await svc.syncAll(CREDS);
    expect(await db.getNotePerServerStatus("pd-5")).toEqual({ [CONFIG_ID]: "error" });

    // Without force the failed creation waits out its retry delay
    vi.stubGlobal("fetch", createThenEmptyPull());
    expect((await svc.syncAll(CREDS)).pushed).toBe(0);
    vi.useFakeTimers({ toFake: ["Date"] });
    afterQuietWindow();
    const result = await svc.syncAll(CREDS, undefined, { force: true });
    vi.useRealTimers();
    expect(result.pushed).toBe(1);
    expect((await db.getNoteSyncInfo("pd-5")).syncStatus).toBe("synced");
  });

  it("leaves the other server untouched when one server fails", async () => {
    await db.addNote(makeNote({ id: "pd-6" }));
    await db.markNotePendingForConfigs("pd-6", [CONFIG_ID, OTHER_CONFIG_ID]);

    vi.stubGlobal("fetch", routeFetch(() => ({ error: { code: 200, message: "boom" } })));
    await svc.syncAll(CREDS);
    expect(await db.getNotePerServerStatus("pd-6")).toEqual({ [CONFIG_ID]: "error", [OTHER_CONFIG_ID]: "pending" });
  });

  it("ignores per-server entries of applications that no longer exist", async () => {
    await db.addNote(makeNote({ id: "pd-7" }));
    await db.markNotePendingForConfigs("pd-7", [CONFIG_ID, "https://gone.example.com|admin|mydb"]);

    vi.stubGlobal("fetch", createThenEmptyPull());
    await svc.syncAll(CREDS);
    expect((await db.getNoteSyncInfo("pd-7")).syncStatus).toBe("synced");
  });

  it("creates a never-linked note once when two pushes race", async () => {
    await db.addNote(makeNote({ id: "pd-8" }));
    const fetchMock = routeFetch(() => ({ result: 21 }));
    vi.stubGlobal("fetch", fetchMock);

    await Promise.all([svc.pushNote(CREDS, "pd-8"), svc.pushNote(CREDS, "pd-8")]);

    const methods = appCalls(fetchMock).map((c) => c.body.params.method);
    // The second push reads the task back before writing it: no second create
    expect(methods).toEqual(["create", "search_read", "write"]);
    expect(await db.getNoteLinks("pd-8")).toHaveLength(1);
  });
});

describe("SyncService — geo_task_point probe", () => {
  let svc: SyncService;
  let db: DatabaseService;
  const GEO_NOTE = makeNote({
    id: "geo-1",
    entries: [{ id: "g", type: "geolocation", params: { text: "", latitude: 1, longitude: 2, timestamp: 0 } }],
  });

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
    await db.addNote(GEO_NOTE);
  });

  afterEach(() => vi.unstubAllGlobals());

  const serverWith = (fields: object) => routeFetch((_url, body) =>
    body.params.method === "fields_get" ? { result: fields } : { result: 5 });
  const createPayload = (fetchMock: ReturnType<typeof routeFetch>) =>
    rpcCalls(fetchMock).find((c) => c.body.params.method === "create")!.body.params.args![0];

  it("omits geo_task_point when the server has no such field", async () => {
    const fetchMock = serverWith({});
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "geo-1");
    expect(createPayload(fetchMock)).not.toHaveProperty("geo_task_point");
  });

  it("sends geo_task_point when the server has the field, probing once", async () => {
    const fetchMock = serverWith({ geo_task_point: { type: "geo_multi_point" } });
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "geo-1");
    await svc.pushNote(CREDS, "geo-1");
    expect(JSON.parse(createPayload(fetchMock).geo_task_point).type).toBe("MultiPoint");
    expect(appCalls(fetchMock).filter((c) => c.body.params.method === "fields_get")).toHaveLength(1);
  });

  it("does not probe for a note without positions", async () => {
    await db.addNote(makeNote({ id: "geo-2" }));
    const fetchMock = serverWith({});
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "geo-2");
    expect(appCalls(fetchMock).map((c) => c.body.params.method)).toEqual(["create"]);
  });
});

describe("SyncService — session handling", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
    await db.addNote(makeNote({ id: "ss-1" }));
  });

  afterEach(() => vi.unstubAllGlobals());

  const authCalls = (fetchMock: ReturnType<typeof routeFetch>) =>
    rpcCalls(fetchMock).filter((c) => c.url.endsWith("/web/session/authenticate"));

  it("does not re-authenticate on an ordinary error whose text contains 100", async () => {
    const fetchMock = routeFetch(() => ({
      error: { code: 200, message: "Odoo Server Error", data: { message: "Value 100 exceeds the session limit" } },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(svc.pushNote(CREDS, "ss-1")).rejects.toThrow(/Value 100/);
    expect(authCalls(fetchMock)).toHaveLength(0);
  });

  it("re-authenticates once on JSON-RPC code 100 and retries", async () => {
    let expired = true;
    const fetchMock = routeFetch((url) => {
      if (url.endsWith("/web/session/authenticate")) {
        return { result: { uid: 1, session_id: "renewed", server_version_info: [18, 0] } };
      }
      if (expired) {
        expired = false;
        return { error: { code: 100, message: "Odoo Session Expired" } };
      }
      return { result: 3 };
    });
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "ss-1");
    expect(authCalls(fetchMock)).toHaveLength(1);
    expect((await db.getNoteLinks("ss-1"))[0].resId).toBe(3);
  });

  it("re-authenticates once on HTTP 401 and retries", async () => {
    let unauthorized = true;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/web/session/authenticate")) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ result: { uid: 1, session_id: "renewed", server_version_info: [18, 0] } }), headers: { forEach: () => {} } };
      }
      if (unauthorized) {
        unauthorized = false;
        return { ok: false, status: 401, text: async () => "Unauthorized", headers: { forEach: () => {} } };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ result: 4 }), headers: { forEach: () => {} } };
    });
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "ss-1");
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/web/session/authenticate"))).toHaveLength(1);
    expect((await db.getNoteLinks("ss-1"))[0].resId).toBe(4);
  });

  it("keys sessions by database as well as url and user", () => {
    expect(syncSessionKey(CREDS)).not.toBe(syncSessionKey({ ...CREDS, database: "otherdb" }));
  });

  it("accepts non-Latin-1 characters in the session key", () => {
    expect(() => syncSessionKey({ ...CREDS, username: "rené@exemple.org" })).not.toThrow();
  });

  it("removes the session stored under the key that had no database", async () => {
    const legacyKey = `odoo_sync_session_${btoa(`${CREDS.odooUrl}|${CREDS.username}`)}`;
    await SecureStoragePlugin.set({ key: legacyKey, value: "{}" });
    vi.stubGlobal("fetch", routeFetch(() => ({ result: { uid: 1, session_id: "s", server_version_info: [18, 0] } })));

    await svc.authenticate(CREDS);
    expect(SecureStoragePlugin._store.has(legacyKey)).toBe(false);
  });
});

describe("DatabaseService — legacy binding backfill", () => {
  let db: DatabaseService;
  let n = 0;
  const newId = () => `bf-${++n}`;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
  });

  it("links the legacy task to the configs recorded at its url, once", async () => {
    await db.addNote(makeNote({ id: "bf-note" }));
    await db.setNoteSyncInfo("bf-note", { odooId: 42, odooUrl: CREDS.odooUrl, syncConfigId: CONFIG_ID });
    await db.setNotePerServerStatus("bf-note", OTHER_CONFIG_ID, "synced");

    expect(await db.backfillNoteLinksFromLegacyColumns(newId)).toBe(1);
    expect(await db.backfillNoteLinksFromLegacyColumns(newId)).toBe(0);

    const links = await db.getNoteLinks("bf-note");
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ configId: CONFIG_ID, model: "project.task", resId: 42 });
  });

  it("falls back to the one application at that url when the note recorded no config", async () => {
    await db.addNote(makeNote({ id: "bf-orphan" }));
    await db.setNoteSyncInfo("bf-orphan", { odooId: 8, odooUrl: CREDS.odooUrl });

    await db.backfillNoteLinksFromLegacyColumns(newId);
    expect((await db.getNoteLinks("bf-orphan")).map((l) => l.configId)).toEqual([CONFIG_ID]);
  });

  it("writes no link when several applications share that url", async () => {
    await addApp(db, { ...CREDS, username: "someone", database: "otherdb" });
    await db.addNote(makeNote({ id: "bf-ambiguous" }));
    await db.setNoteSyncInfo("bf-ambiguous", { odooId: 8, odooUrl: CREDS.odooUrl });

    expect(await db.backfillNoteLinksFromLegacyColumns(newId)).toBe(0);
  });

  it("links nothing and queues the targets when the url serves several databases", async () => {
    const userB = { ...CREDS, username: "bob", database: "otherdb" };
    await addApp(db, userB);
    await db.addNote(makeNote({ id: "bf-two-db" }));
    await db.setNoteSyncInfo("bf-two-db", { odooId: 42, odooUrl: CREDS.odooUrl, syncConfigId: CONFIG_ID });
    await db.setNotePerServerStatus("bf-two-db", syncConfigIdOf(userB), "synced");

    expect(await db.backfillNoteLinksFromLegacyColumns(newId)).toBe(0);
    expect(await db.getNotePerServerStatus("bf-two-db")).toEqual({
      [CONFIG_ID]: "pending", [syncConfigIdOf(userB)]: "pending",
    });
  });

  it("gives stored url|username ids the application's database", async () => {
    await db.addNote(makeNote({ id: "bf-ids" }));
    const legacy = `${CREDS.odooUrl}|${CREDS.username}`;
    await db.setNoteSyncInfo("bf-ids", { syncConfigId: legacy, selectedSyncConfigIds: [legacy] });
    await db.setNotePerServerStatus("bf-ids", legacy, "synced");

    expect(await db.addDatabaseToLegacySyncConfigIds()).toBe(1);
    const info = await db.getNoteSyncInfo("bf-ids");
    expect([info.syncConfigId, info.selectedSyncConfigIds]).toEqual([CONFIG_ID, [CONFIG_ID]]);
    expect(await db.getNotePerServerStatus("bf-ids")).toEqual({ [CONFIG_ID]: "synced" });
  });

  it("migrates a note pushed to two users of one database, then edited, without duplicating", async () => {
    const bob = { ...CREDS, username: "bob" };
    await addApp(db, bob);
    await db.addNote(makeNote({ id: "bf-full" }));
    await db.setNoteSyncInfo("bf-full", { odooId: 42, odooUrl: CREDS.odooUrl, syncStatus: "pending" });
    await db.setNotePerServerStatus("bf-full", `${CREDS.odooUrl}|${CREDS.username}`, "synced");
    await db.setNotePerServerStatus("bf-full", `${CREDS.odooUrl}|bob`, "synced");

    await addNoteLinksTable(db);

    const links = await db.getNoteLinks("bf-full");
    expect(links.map((l) => [l.configId, l.resId]).sort()).toEqual([[CONFIG_ID, 42], [syncConfigIdOf(bob), 42]].sort());
    expect(await db.getNotePerServerStatus("bf-full")).toEqual({ [CONFIG_ID]: "pending", [syncConfigIdOf(bob)]: "pending" });
  });

  it("ignores applications without a database when judging the url's databases", async () => {
    await addApp(db, { ...CREDS, username: "viewer", database: "" });
    await db.addNote(makeNote({ id: "bf-nodb" }));
    await db.setNoteSyncInfo("bf-nodb", { odooId: 9, odooUrl: CREDS.odooUrl, syncConfigId: CONFIG_ID });

    expect(await db.backfillNoteLinksFromLegacyColumns(newId)).toBe(1);
  });

  it("matches a legacy id whose url was respelled since", async () => {
    await db.addNote(makeNote({ id: "bf-respelled" }));
    const legacy = `HTTP://odoo.example.com/|${CREDS.username}`;
    await db.setNoteSyncInfo("bf-respelled", { odooId: 5, odooUrl: "HTTP://odoo.example.com/", syncConfigId: legacy });

    await addNoteLinksTable(db);
    expect((await db.getNoteLinks("bf-respelled")).map((l) => l.configId)).toEqual([CONFIG_ID]);
  });

  it("re-keys links, selection and statuses when an application's url changes", async () => {
    const newConfig = "https://renamed.example.com|admin|mydb";
    await db.addNote(makeNote({ id: "bf-rename" }));
    await linkTask(db, "bf-rename", 3);
    await db.setNoteSyncInfo("bf-rename", { syncConfigId: CONFIG_ID, selectedSyncConfigIds: [CONFIG_ID] });
    await db.setNotePerServerStatus("bf-rename", CONFIG_ID, "synced");

    await db.renameSyncConfigId(CONFIG_ID, newConfig);

    expect((await db.getNoteLinks("bf-rename"))[0].configId).toBe(newConfig);
    const info = await db.getNoteSyncInfo("bf-rename");
    expect([info.syncConfigId, info.selectedSyncConfigIds]).toEqual([newConfig, [newConfig]]);
    expect(await db.getNotePerServerStatus("bf-rename")).toEqual({ [newConfig]: "synced" });
  });

  it("drops a note's links when the note is deleted", async () => {
    await db.addNote(makeNote({ id: "bf-del" }));
    await linkTask(db, "bf-del", 1);
    await db.deleteNote("bf-del");
    expect(await db.getNoteLinks("bf-del")).toEqual([]);
  });
});

// ─── Outbox: task creation, idempotence ───────────────────────────────────────

describe("SyncService — task creation through the outbox", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db, [CREDS, OTHER_CREDS]);
    svc = new SyncService(db);
    for (const creds of [CREDS, OTHER_CREDS]) {
      await SecureStoragePlugin.set({
        key: syncSessionKey(creds),
        value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
      });
    }
  });

  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  /** Answers create with 50, the marker search with searchResult, the rest with []. */
  const serverWith = (searchResult: Array<{ id: number }>, failCreate = false) =>
    routeFetch((_url, body: any) => {
      const method = body.params.method;
      if (method === "create") return failCreate ? { error: { code: 200, message: "boom" } } : { result: 50 };
      if (method === "search_read" && body.params.model === "project.task"
        && JSON.stringify(body.params.kwargs.domain).includes("erplibre-mobile:")) {
        return { result: searchResult };
      }
      return { result: method === "write" ? true : [] };
    });

  it("writes the operation's marker in the new task and keeps it on the link", async () => {
    await db.addNote(makeNote({ id: "ob-1", entries: [{ id: "e", type: "text", params: { text: "hello" } } as any] }));
    const fetchMock = serverWith([]);
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "ob-1");

    const create = rpcCalls(fetchMock).find((c) => c.body.params.method === "create")!;
    const [link] = await db.getNoteLinks("ob-1");
    expect(link.clientUuid).toBeTruthy();
    expect(create.body.params.args![0].description).toContain("<p>hello</p>");
    expect(create.body.params.args![0].description).toContain(clientMarker(link.clientUuid!));
    expect(await db.getOutboxOpsForNote("ob-1")).toEqual([]);
  });

  it("does not search the marker on a first attempt", async () => {
    await db.addNote(makeNote({ id: "ob-2" }));
    const fetchMock = serverWith([]);
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ob-2");
    expect(appCalls(fetchMock).map((c) => c.body.params.method)).toEqual(["create"]);
  });

  it("keeps a failed creation queued with its attempt counted and a retry delay", async () => {
    await db.addNote(makeNote({ id: "ob-3" }));
    vi.stubGlobal("fetch", serverWith([], true));
    await expect(svc.pushNote(CREDS, "ob-3")).rejects.toThrow("boom");

    const [op] = await db.getOutboxOpsForNote("ob-3");
    expect(op).toMatchObject({ kind: TASK_CREATE, configId: CONFIG_ID, status: "failed", attempts: 1 });
    expect(op.nextAttemptAt! > new Date().toISOString()).toBe(true);
    expect(await db.getNoteLinks("ob-3")).toEqual([]);
  });

  it("adopts the task an earlier attempt created instead of creating a second one", async () => {
    await db.addNote(makeNote({ id: "ob-4" }));
    vi.stubGlobal("fetch", serverWith([], true));
    await expect(svc.pushNote(CREDS, "ob-4")).rejects.toThrow();
    const [op] = await db.getOutboxOpsForNote("ob-4");
    afterQuietWindow();

    const fetchMock = serverWith([{ id: 77 }]);
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ob-4");

    const calls = appCalls(fetchMock).map((c) => c.body.params as any);
    expect(calls.map((c) => c.method)).toEqual(["search_read", "write"]);
    expect(calls[0].kwargs.domain).toEqual([["description", "ilike", clientMarker(op.clientUuid)]]);
    expect(calls[0].kwargs.context).toEqual({ active_test: false });
    expect(calls[1].args[0]).toEqual([77]);
    const [link] = await db.getNoteLinks("ob-4");
    expect([link.resId, link.clientUuid]).toEqual([77, op.clientUuid]);
    expect(await db.getOutboxOpsForNote("ob-4")).toEqual([]);
    expect((await db.getNoteSyncInfo("ob-4")).syncStatus).toBe("synced");
  });

  it("creates on a retry when the marker is found nowhere", async () => {
    await db.addNote(makeNote({ id: "ob-5" }));
    vi.stubGlobal("fetch", serverWith([], true));
    await expect(svc.pushNote(CREDS, "ob-5")).rejects.toThrow();
    afterQuietWindow();

    const fetchMock = serverWith([]);
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ob-5");
    expect(appCalls(fetchMock).map((c) => c.body.params.method)).toEqual(["search_read", "create"]);
    expect((await db.getNoteLinks("ob-5"))[0].resId).toBe(50);
  });

  it("blocks the creation when several tasks carry the marker, until the user retries", async () => {
    await db.addNote(makeNote({ id: "ob-6" }));
    await db.markNotePendingForConfigs("ob-6", [CONFIG_ID]);
    vi.stubGlobal("fetch", serverWith([], true));
    await svc.syncAll(CREDS);

    afterQuietWindow();
    vi.stubGlobal("fetch", serverWith([{ id: 1 }, { id: 2 }]));
    await svc.syncAll(CREDS, undefined, { force: true });
    const [op] = await db.getOutboxOpsForNote("ob-6");
    expect(op.status).toBe("blocked");
    expect(await db.getNotePerServerStatus("ob-6")).toEqual({ [CONFIG_ID]: "error" });

    // Blocked: neither an automatic sync nor a background push reaches the server
    const quiet = serverWith([{ id: 1 }, { id: 2 }]);
    vi.stubGlobal("fetch", quiet);
    await svc.syncAll(CREDS, undefined, { force: true });
    await svc.pushNote(CREDS, "ob-6");
    expect(appCalls(quiet).some((c) => c.body.params.method === "create" || c.body.params.method === "search_read"
      && JSON.stringify((c.body.params as any).kwargs.domain).includes("erplibre-mobile:"))).toBe(false);

    // The block keeps the candidates; a tap on sync runs the search again
    const [waiting] = await db.getOutboxOpsForNote("ob-6");
    expect([waiting.status, waiting.params.blockedReason, waiting.params.candidates]).toEqual(["blocked", "ambiguous", [1, 2]]);
    const fetchMock = serverWith([{ id: 9 }]);
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ob-6", { userInitiated: true });
    expect((await db.getNoteLinks("ob-6"))[0].resId).toBe(9);
    expect(await db.getOutboxOpsForNote("ob-6")).toEqual([]);
  });

  it("links the task the user picked among ambiguous matches, without searching again", async () => {
    await db.addNote(makeNote({ id: "ob-6b" }));
    vi.stubGlobal("fetch", serverWith([], true));
    await expect(svc.pushNote(CREDS, "ob-6b")).rejects.toThrow();
    afterQuietWindow();
    vi.stubGlobal("fetch", serverWith([{ id: 1 }, { id: 2 }]));
    await expect(svc.pushNote(CREDS, "ob-6b")).rejects.toBeInstanceOf(OutboxBlockedError);

    const fetchMock = serverWith([{ id: 1 }, { id: 2 }]);
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ob-6b", { userInitiated: true, adoptTaskId: 2 });

    const calls = appCalls(fetchMock).map((c) => c.body.params as any);
    expect(calls.map((c) => c.method)).toEqual(["write"]);
    expect(calls[0].args[0]).toEqual([2]);
    expect((await db.getNoteLinks("ob-6b"))[0].resId).toBe(2);
    expect(await db.getOutboxOpsForNote("ob-6b")).toEqual([]);
  });

  it("keeps the marker of a linked task on every write", async () => {
    await db.addNote(makeNote({ id: "ob-7" }));
    vi.stubGlobal("fetch", serverWith([]));
    await svc.pushNote(CREDS, "ob-7");
    const [link] = await db.getNoteLinks("ob-7");

    await db.updateNote("ob-7", makeNote({ id: "ob-7", entries: [{ id: "e", type: "text", params: { text: "More", readonly: false } } as any] }));
    const fetchMock = serverWith([]);
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ob-7");
    const write = rpcCalls(fetchMock).find((c) => c.body.params.method === "write")!;
    expect(write.body.params.args![1].description).toContain(clientMarker(link.clientUuid!));
  });

  it("writes no marker on a task linked before markers existed", async () => {
    await db.addNote(makeNote({ id: "ob-8" }));
    await linkTask(db, "ob-8", 42);
    const fetchMock = serverWith([]);
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ob-8");
    const write = rpcCalls(fetchMock).find((c) => c.body.params.method === "write")!;
    expect(write.body.params.args![1].description).not.toContain("erplibre-mobile:");
  });

  it("drops a creation row left behind once its task is linked", async () => {
    await db.addNote(makeNote({ id: "ob-9" }));
    await linkTask(db, "ob-9", 42);
    await svc.outbox.enqueue({ noteId: "ob-9", configId: CONFIG_ID, kind: TASK_CREATE });
    const fetchMock = serverWith([]);
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "ob-9");

    expect(rpcCalls(fetchMock).map((c) => c.body.params.method)).toEqual(["write"]);
    expect(await db.getOutboxOpsForNote("ob-9")).toEqual([]);
  });

  it("retries a confirmed recreation of a deleted task without asking again", async () => {
    await db.addNote(makeNote({ id: "ob-10" }));
    await linkTask(db, "ob-10", 42);
    await db.setNoteLinkRemoteDeleted("link-ob-10-" + CONFIG_ID);
    vi.stubGlobal("fetch", serverWith([], true));
    await expect(svc.pushNote(CREDS, "ob-10", { recreateDeleted: true })).rejects.toThrow("boom");
    afterQuietWindow();

    vi.stubGlobal("fetch", serverWith([]));
    await svc.pushNote(CREDS, "ob-10");
    const links = await db.getNoteLinks("ob-10");
    expect(links.find((l) => l.remoteState === "ok")!.resId).toBe(50);
  });

  it("still refuses to recreate a deleted task nobody asked for", async () => {
    await db.addNote(makeNote({ id: "ob-11" }));
    await linkTask(db, "ob-11", 42);
    await db.setNoteLinkRemoteDeleted("link-ob-11-" + CONFIG_ID);
    const fetchMock = serverWith([]);
    vi.stubGlobal("fetch", fetchMock);
    await expect(svc.pushNote(CREDS, "ob-11")).rejects.toBeInstanceOf(RemoteRecordDeletedError);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await db.getOutboxOpsForNote("ob-11")).toEqual([]);
  });

  it("deletes a note's queued operations with the note", async () => {
    await db.addNote(makeNote({ id: "ob-12" }));
    await svc.outbox.enqueue({ noteId: "ob-12", configId: CONFIG_ID, kind: TASK_CREATE });
    await db.deleteNote("ob-12");
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
  });

  it("moves queued operations to the new id when an application url is respelled", async () => {
    await db.addNote(makeNote({ id: "ob-13" }));
    await svc.outbox.enqueue({ noteId: "ob-13", configId: CONFIG_ID, kind: TASK_CREATE });
    await db.renameSyncConfigId(CONFIG_ID, OTHER_CONFIG_ID);
    expect((await db.getOutboxOpsForNote("ob-13"))[0].configId).toBe(OTHER_CONFIG_ID);
  });

  it("runs the server's other due operations after the pending notes, once each", async () => {
    await db.addNote(makeNote({ id: "ob-14" }));
    await db.addNote(makeNote({ id: "ob-15" }));
    await db.markNotePendingForConfigs("ob-14", [CONFIG_ID]);
    const ran: string[] = [];
    svc.outbox.registerHandler("test.kind", (_c, op) => svc.outbox.attempt(op.id, async () => { ran.push(op.noteId); }));
    await svc.outbox.enqueue({ noteId: "ob-15", configId: CONFIG_ID, kind: "test.kind" });
    await svc.outbox.enqueue({ noteId: "ob-15", configId: OTHER_CONFIG_ID, kind: "test.kind" });
    const fetchMock = serverWith([]);
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.syncAll(CREDS);

    expect(ran).toEqual(["ob-15"]);
    expect(rpcCalls(fetchMock).filter((c) => c.body.params.method === "create")).toHaveLength(1);
    expect(result.pushed).toBe(2);
    expect(await db.getOutboxOpsForConfig(CONFIG_ID)).toEqual([]);
    expect(await db.getOutboxOpsForConfig(OTHER_CONFIG_ID)).toHaveLength(1);
  });

  it("tells whether a server has due work", async () => {
    await db.addNote(makeNote({ id: "ob-16" }));
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
    await db.markNotePendingForConfigs("ob-16", [CONFIG_ID]);
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(true);

    // The creation of that note waits out its retry delay: nothing due
    vi.stubGlobal("fetch", serverWith([], true));
    await svc.syncAll(CREDS);
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
    expect(await svc.hasDueWork(OTHER_CONFIG_ID)).toBe(false);
  });

  it("does not search nor create again within the quiet window after a failed create, even forced or tapped", async () => {
    await db.addNote(makeNote({ id: "ob-18" }));
    await db.markNotePendingForConfigs("ob-18", [CONFIG_ID]);
    vi.stubGlobal("fetch", serverWith([], true));
    await expect(svc.pushNote(CREDS, "ob-18")).rejects.toThrow("boom");

    vi.setSystemTime(Date.now() + 60 * 1000);
    const quiet = serverWith([]);
    vi.stubGlobal("fetch", quiet);
    await svc.syncAll(CREDS, undefined, { force: true });
    await expect(svc.pushNote(CREDS, "ob-18", { userInitiated: true })).rejects.toThrow("peut encore être en cours");
    expect(appCalls(quiet).filter((c) => c.body.params.method !== "search_read" || (c.body.params as any).model !== "project.task")
      .map((c) => c.body.params.method)).not.toContain("create");
    expect(appCalls(quiet).some((c) => JSON.stringify((c.body.params as any).kwargs?.domain ?? []).includes("erplibre-mobile:"))).toBe(false);
    const [op] = await db.getOutboxOpsForNote("ob-18");
    expect(op.attempts).toBe(1);

    afterQuietWindow();
    const later = serverWith([]);
    vi.stubGlobal("fetch", later);
    await svc.pushNote(CREDS, "ob-18", { userInitiated: true });
    expect(appCalls(later).map((c) => c.body.params.method)).toEqual(["search_read", "create"]);
  });

  it("restarts the quiet window from now when the clock was set back after a create", async () => {
    await db.addNote(makeNote({ id: "ob-19" }));
    vi.setSystemTime(Date.now() + 2 * 3600 * 1000);
    vi.stubGlobal("fetch", serverWith([], true));
    await expect(svc.pushNote(CREDS, "ob-19")).rejects.toThrow("boom");

    vi.setSystemTime(Date.now() - 2 * 3600 * 1000);
    await expect(svc.pushNote(CREDS, "ob-19", { userInitiated: true })).rejects.toThrow("peut encore être en cours");
    afterQuietWindow();
    const fetchMock = serverWith([]);
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ob-19", { userInitiated: true });
    expect(appCalls(fetchMock).map((c) => c.body.params.method)).toEqual(["search_read", "create"]);
  });

  it("creates once when a reconnect and a resume sync the same server together", async () => {
    await db.addNote(makeNote({ id: "ob-17" }));
    await db.markNotePendingForConfigs("ob-17", [CONFIG_ID]);
    const fetchMock = serverWith([]);
    vi.stubGlobal("fetch", fetchMock);

    await Promise.all([svc.syncAll(CREDS, undefined, { force: true }), svc.syncAll(CREDS)]);

    expect(rpcCalls(fetchMock).filter((c) => c.body.params.method === "create")).toHaveLength(1);
    expect(await db.getNoteLinks("ob-17")).toHaveLength(1);
  });
});

// ─── Task project ─────────────────────────────────────────────────────────────

describe("SyncService — task project", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Server with projects 7 and 8; create answers 900. */
  function server(options: { createError?: string; projectsError?: string } = {}) {
    return routeFetch((_url, body) => {
      const { model, method } = body.params as any;
      if (model === "project.project" && method === "search_read") {
        if (options.projectsError) {
          return { error: { code: 200, message: "Odoo Server Error", data: { name: options.projectsError, message: "denied" } } };
        }
        const domain = (body.params as any).kwargs.domain;
        const known = [7, 8];
        return { result: known.filter((id) => domain[0][2] === id).map((id) => ({ id })) };
      }
      if (method === "create" && options.createError) {
        return { error: { code: 200, message: "Odoo Server Error", data: { name: options.createError, message: "nope" } } };
      }
      if (method === "create") return { result: 900 };
      return { result: [] };
    });
  }

  const sent = (fetchMock: ReturnType<typeof routeFetch>, method: string) =>
    rpcCalls(fetchMock).filter((c) => c.body.params.model === "project.task" && c.body.params.method === method);

  it("creates the task in the chosen project and remembers it for the server", async () => {
    await db.addNote(makeNote({ id: "tp-1" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    await svc.setTaskTarget("tp-1", CONFIG_ID, { projectId: 7, projectName: "Chantier" });
    await svc.pushNote(CREDS, "tp-1", { userInitiated: true });

    expect(sent(fetchMock, "create")[0].body.params.args![0].project_id).toBe(7);
    expect((await db.findNoteLink("tp-1", CONFIG_ID, "project.task", "create"))!.resId).toBe(900);
    expect(await svc.lastTaskTarget(CONFIG_ID)).toEqual({ projectId: 7, projectName: "Chantier" });
  });

  it("never sends project_id on a write: a task moved on the server stays in its project", async () => {
    await db.addNote(makeNote({ id: "tp-2" }));
    await linkTask(db, "tp-2", 55);
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "tp-2");

    const write = sent(fetchMock, "write")[0].body.params.args!;
    expect(write[0]).toEqual([55]);
    expect(write[1]).not.toHaveProperty("project_id");
  });

  it("creates a personal task when no project was chosen, else the server's last project", async () => {
    await db.addNote(makeNote({ id: "tp-3" }));
    await db.addNote(makeNote({ id: "tp-4" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "tp-3");
    expect(sent(fetchMock, "create")[0].body.params.args![0].project_id).toBe(false);

    await db.setSyncTargetPref({ configId: CONFIG_ID, kind: TASK_CREATE, params: { projectId: 8, projectName: "B" }, updatedAt: "" });
    await svc.pushNote(CREDS, "tp-4");
    expect(sent(fetchMock, "create")[1].body.params.args![0].project_id).toBe(8);
  });

  it("blocks a creation whose project is gone, sends no create, and asks for a project again", async () => {
    await db.addNote(makeNote({ id: "tp-5" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    await svc.setTaskTarget("tp-5", CONFIG_ID, { projectId: 99, projectName: "Gone" });
    const err = await svc.pushNote(CREDS, "tp-5", { userInitiated: true }).catch((e) => e);
    expect(err).toBeInstanceOf(OutboxBlockedError);
    expect(err.reason).toBe("project_missing");
    expect(sent(fetchMock, "create")).toHaveLength(0);

    const state = await svc.taskTargetState("tp-5", CONFIG_ID);
    expect(state).toMatchObject({ state: "choose", reason: "project_missing", target: { projectId: 99 } });
    // Not run again by a sync: it waits for the user
    await svc.syncAll(CREDS);
    expect(sent(fetchMock, "create")).toHaveLength(0);

    await svc.setTaskTarget("tp-5", CONFIG_ID, { projectId: 7, projectName: "A" });
    expect((await svc.taskTargetState("tp-5", CONFIG_ID)).state).toBe("queued");
    await svc.pushNote(CREDS, "tp-5", { userInitiated: true });
    expect(sent(fetchMock, "create")[0].body.params.args![0].project_id).toBe(7);
  });

  it("takes a project the user cannot read for a missing one", async () => {
    await db.addNote(makeNote({ id: "tp-6" }));
    const fetchMock = server({ projectsError: "odoo.exceptions.AccessError" });
    vi.stubGlobal("fetch", fetchMock);

    await svc.setTaskTarget("tp-6", CONFIG_ID, { projectId: 7 });
    const err = await svc.pushNote(CREDS, "tp-6", { userInitiated: true }).catch((e) => e);
    expect(err.reason).toBe("project_missing");
  });

  it("blocks a create the server refuses instead of retrying it", async () => {
    await db.addNote(makeNote({ id: "tp-7" }));
    const fetchMock = server({ createError: "odoo.exceptions.AccessError" });
    vi.stubGlobal("fetch", fetchMock);

    await svc.setTaskTarget("tp-7", CONFIG_ID, { projectId: 7 });
    const err = await svc.pushNote(CREDS, "tp-7", { userInitiated: true }).catch((e) => e);
    expect(err).toBeInstanceOf(OutboxBlockedError);
    expect(err.reason).toBe("refused");
    expect(await svc.taskTargetState("tp-7", CONFIG_ID)).toMatchObject({ state: "choose", reason: "refused" });
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
  });

  it("keeps a creation left to choose later off the server, even on a tap", async () => {
    await db.addNote(makeNote({ id: "tp-8" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    const op = await svc.setTaskTarget("tp-8", CONFIG_ID, "later");
    expect(op!.status).toBe("incomplete");
    expect(await svc.lastTaskTarget(CONFIG_ID)).toBeNull();
    await db.markNotePendingForConfigs("tp-8", [CONFIG_ID]);

    const err = await svc.pushNote(CREDS, "tp-8", { userInitiated: true }).catch((e) => e);
    expect(err).toBeInstanceOf(OutboxBlockedError);
    expect(err.reason).toBe("incomplete");
    await svc.syncAll(CREDS, undefined, { force: true });
    expect(sent(fetchMock, "create")).toHaveLength(0);
    expect(await svc.taskTargetState("tp-8", CONFIG_ID)).toMatchObject({ state: "choose", reason: "incomplete" });

    await svc.setTaskTarget("tp-8", CONFIG_ID, { projectId: null });
    await svc.syncAll(CREDS);
    expect(sent(fetchMock, "create")).toHaveLength(1);
  });

  it("reports linked and queued notes, and leaves them alone", async () => {
    await db.addNote(makeNote({ id: "tp-9" }));
    await linkTask(db, "tp-9", 12);
    expect(await svc.taskTargetState("tp-9", CONFIG_ID)).toEqual({ state: "linked", resId: 12 });
    expect(await svc.setTaskTarget("tp-9", CONFIG_ID, { projectId: 7 })).toBeNull();

    await db.addNote(makeNote({ id: "tp-10" }));
    await svc.outbox.enqueue({ noteId: "tp-10", configId: CONFIG_ID, kind: TASK_CREATE, params: { projectId: 7 } });
    expect((await svc.taskTargetState("tp-10", CONFIG_ID)).state).toBe("queued");
    expect(await svc.setTaskTarget("tp-10", CONFIG_ID, { projectId: 8 })).toBeNull();
  });

  it("recreates a task deleted on the server in the project chosen for it", async () => {
    await db.addNote(makeNote({ id: "tp-12" }));
    await linkTask(db, "tp-12", 12);
    const link = await db.findNoteLink("tp-12", CONFIG_ID, "project.task", "create");
    await db.setNoteLinkRemoteDeleted(link!.id);
    await db.setSyncTargetPref({ configId: CONFIG_ID, kind: TASK_CREATE, params: { projectId: 8, projectName: "B" }, updatedAt: "" });
    expect(await svc.taskTargetState("tp-12", CONFIG_ID)).toMatchObject({
      state: "choose", reason: "deleted", deletedResId: 12, target: { projectId: 8 },
    });
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    await svc.setTaskTarget("tp-12", CONFIG_ID, { projectId: 7, projectName: "A" });
    await svc.pushNote(CREDS, "tp-12", { userInitiated: true });

    expect(sent(fetchMock, "create")[0].body.params.args![0].project_id).toBe(7);
    expect((await db.findNoteLink("tp-12", CONFIG_ID, "project.task", "create"))!.resId).toBe(900);
  });

  it("names the task deleted last when a recreated task is deleted again", async () => {
    await db.addNote(makeNote({ id: "tp-17" }));
    for (const [id, resId, createdAt] of [["l-old", 10, "2026-01-01T00:00:00.000Z"], ["l-new", 11, "2026-02-01T00:00:00.000Z"]] as const) {
      await db.addNoteLink({
        id, noteId: "tp-17", configId: CONFIG_ID, model: "project.task", resId, kind: "create",
        remoteState: "deleted", createdAt, lastSyncedAt: createdAt,
      });
    }
    expect(await svc.taskTargetState("tp-17", CONFIG_ID)).toMatchObject({ reason: "deleted", deletedResId: 11 });
  });

  it("creates at once in the project chosen again after a refused create", async () => {
    await db.addNote(makeNote({ id: "tp-13" }));
    vi.stubGlobal("fetch", server({ createError: "odoo.exceptions.ValidationError" }));
    await svc.setTaskTarget("tp-13", CONFIG_ID, { projectId: 7 });
    await svc.pushNote(CREDS, "tp-13", { userInitiated: true }).catch(() => {});

    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTaskTarget("tp-13", CONFIG_ID, { projectId: 8 });
    await svc.pushNote(CREDS, "tp-13", { userInitiated: true });
    expect(sent(fetchMock, "create")[0].body.params.args![0].project_id).toBe(8);
  });

  it("checks the project among the active ones and forgets it as the server's last choice when gone", async () => {
    await db.addNote(makeNote({ id: "tp-14" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTaskTarget("tp-14", CONFIG_ID, { projectId: 99, projectName: "Gone" });
    await svc.pushNote(CREDS, "tp-14", { userInitiated: true }).catch(() => {});

    const check = rpcCalls(fetchMock).find((c) => c.body.params.model === "project.project")!;
    expect((check.body.params as any).kwargs.context).toBeUndefined();
    expect(await svc.lastTaskTarget(CONFIG_ID)).toEqual({ projectId: null, projectName: null });
  });

  it("parks a refused creation left for later without its old reason, then waits for a project", async () => {
    await db.addNote(makeNote({ id: "tp-15" }));
    vi.stubGlobal("fetch", server({ createError: "odoo.exceptions.AccessError" }));
    await svc.setTaskTarget("tp-15", CONFIG_ID, { projectId: 7 });
    await svc.pushNote(CREDS, "tp-15", { userInitiated: true }).catch(() => {});

    const op = await svc.setTaskTarget("tp-15", CONFIG_ID, "later");
    expect(op).toMatchObject({ status: "incomplete", lastError: null, params: { blockedReason: null, projectId: 7 } });
    const err = await svc.pushNote(CREDS, "tp-15", { userInitiated: true }).catch((e) => e);
    expect(err.reason).toBe("incomplete");
  });

  it("drops a missing project from a creation left for later", async () => {
    await db.addNote(makeNote({ id: "tp-16" }));
    vi.stubGlobal("fetch", server());
    await svc.setTaskTarget("tp-16", CONFIG_ID, { projectId: 99 });
    await svc.pushNote(CREDS, "tp-16", { userInitiated: true }).catch(() => {});

    await svc.setTaskTarget("tp-16", CONFIG_ID, "later");
    expect(await svc.taskTargetState("tp-16", CONFIG_ID)).toMatchObject({
      state: "choose", reason: "incomplete", target: { projectId: null },
    });
  });

  it("offers the server's last project to a note never pushed there", async () => {
    await db.addNote(makeNote({ id: "tp-11" }));
    expect(await svc.taskTargetState("tp-11", CONFIG_ID)).toEqual({ state: "choose", op: null, reason: null, target: null });
    await db.setSyncTargetPref({ configId: CONFIG_ID, kind: TASK_CREATE, params: { projectId: 8, projectName: "B" }, updatedAt: "" });
    expect(await svc.taskTargetState("tp-11", CONFIG_ID)).toMatchObject({ state: "choose", target: { projectId: 8, projectName: "B" } });
  });
});

// ─── Opportunity ──────────────────────────────────────────────────────────────

describe("SyncService — opportunity", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 17 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Server with partner 5; creates answer 700 (lead) and 900 (task); tags exist. */
  function server(options: { leadCreateError?: string; markerHits?: number[] } = {}) {
    return routeFetch((_url, body) => {
      const { model, method } = body.params as any;
      const kwargs = (body.params as any).kwargs ?? {};
      if (model === "res.partner" && method === "search_read") {
        return { result: kwargs.domain[0][2] === 5 ? [{ id: 5 }] : [] };
      }
      if (method === "search_read" && kwargs.domain?.[0]?.[0] === "description") {
        return { result: (options.markerHits ?? []).map((id) => ({ id })) };
      }
      if ((model === "crm.tag" || model === "project.tags") && method === "search_read") {
        return { result: [{ id: 31, name: "urgent" }] };
      }
      if (model === "crm.lead" && method === "create") {
        if (options.leadCreateError) {
          return { error: { code: 200, message: "Odoo Server Error", data: { name: options.leadCreateError, message: "nope" } } };
        }
        return { result: 700 };
      }
      if (method === "create") return { result: 900 };
      return { result: method === "search_read" ? [] : true };
    });
  }

  const sent = (fetchMock: ReturnType<typeof routeFetch>, model: string, method: string) =>
    rpcCalls(fetchMock).filter((c) => c.body.params.model === model && c.body.params.method === method);

  it("creates an opportunity with its client, revenue, crm tags and the day of its first date", async () => {
    await db.addNote(makeNote({
      id: "ld-1", title: "Lead", tags: ["urgent"],
      entries: [{ id: "e1", type: "date", params: { date: "2026-11-05T14:30:00.000Z" } } as any],
    }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    await svc.setTarget("ld-1", CONFIG_ID, "lead", { partnerId: 5, partnerName: "Acme", expectedRevenue: 1500 });
    await svc.pushNote(CREDS, "ld-1", { userInitiated: true });

    const values = sent(fetchMock, "crm.lead", "create")[0].body.params.args![0];
    expect(values).toMatchObject({
      name: "Lead", type: "opportunity", partner_id: 5, expected_revenue: 1500,
      tag_ids: [[6, 0, [31]]], date_deadline: "2026-11-05", active: true,
    });
    expect(values.description).toContain("erplibre-mobile:");
    expect(values).not.toHaveProperty("project_id");
    expect(values).not.toHaveProperty("state");
    expect(sent(fetchMock, "project.task", "create")).toHaveLength(0);
    expect((await db.findNoteLink("ld-1", CONFIG_ID, "crm.lead", "create"))!.resId).toBe(700);
  });

  it("writes a linked opportunity without type, client or revenue", async () => {
    await db.addNote(makeNote({ id: "ld-2", title: "B" }));
    await db.addNoteLink({
      id: "lk-2", noteId: "ld-2", configId: CONFIG_ID, model: "crm.lead", resId: 70, kind: "create",
      remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: "2026-01-01T00:00:00.000Z",
    });
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    await svc.pushNote(CREDS, "ld-2");

    const [ids, values] = sent(fetchMock, "crm.lead", "write")[0].body.params.args!;
    expect(ids).toEqual([70]);
    expect(values).toMatchObject({ name: "B" });
    for (const key of ["type", "partner_id", "expected_revenue", "project_id"]) expect(values).not.toHaveProperty(key);
    expect(sent(fetchMock, "project.task", "create")).toHaveLength(0);
  });

  it("pushes a task and an opportunity of one note to the same server", async () => {
    await db.addNote(makeNote({ id: "ld-3" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    await svc.setTarget("ld-3", CONFIG_ID, "task", { projectId: null });
    await svc.setTarget("ld-3", CONFIG_ID, "lead", { partnerId: null });
    expect(await svc.noteKinds("ld-3", CONFIG_ID)).toEqual(["task", "lead"]);
    await svc.pushNote(CREDS, "ld-3", { userInitiated: true });

    expect(sent(fetchMock, "project.task", "create")).toHaveLength(1);
    expect(sent(fetchMock, "crm.lead", "create")[0].body.params.args![0]).not.toHaveProperty("partner_id");
    expect((await db.getNoteSyncInfo("ld-3")).syncStatus).toBe("synced");
  });

  it("blocks an opportunity whose client is gone, without creating it", async () => {
    await db.addNote(makeNote({ id: "ld-4" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    await svc.setTarget("ld-4", CONFIG_ID, "lead", { partnerId: 99 });
    const err = await svc.pushNote(CREDS, "ld-4", { userInitiated: true }).catch((e) => e);
    expect(err).toBeInstanceOf(OutboxBlockedError);
    expect(err).toMatchObject({ reason: "partner_missing", opKind: LEAD_CREATE });
    expect(sent(fetchMock, "crm.lead", "create")).toHaveLength(0);
    expect(await svc.targetState("ld-4", CONFIG_ID, "lead")).toMatchObject({ state: "choose", reason: "partner_missing" });
  });

  it("adopts the opportunity a lost create made, found by its marker", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await db.addNote(makeNote({ id: "ld-5" }));
    // The create is sent, its answer lost
    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      if ((body.params as any).method === "create") throw new TypeError("Failed to fetch");
      return { result: [] };
    }));
    await svc.setTarget("ld-5", CONFIG_ID, "lead", { partnerId: null });
    await svc.pushNote(CREDS, "ld-5", { userInitiated: true }).catch(() => {});

    afterQuietWindow();
    const fetchMock = server({ markerHits: [701] });
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ld-5", { userInitiated: true });
    vi.useRealTimers();

    expect(sent(fetchMock, "crm.lead", "create")).toHaveLength(0);
    expect(sent(fetchMock, "crm.lead", "write")[0].body.params.args![0]).toEqual([701]);
    expect((await db.findNoteLink("ld-5", CONFIG_ID, "crm.lead", "create"))!.resId).toBe(701);
  });

  it("adopts the record whose hidden paragraph holds the marker", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await db.addNote(makeNote({ id: "ld-5h" }));
    // The create is sent, its answer lost
    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      if ((body.params as any).method === "create") throw new TypeError("Failed to fetch");
      return { result: [] };
    }));
    await svc.setTarget("ld-5h", CONFIG_ID, "lead", { partnerId: null });
    await svc.pushNote(CREDS, "ld-5h", { userInitiated: true }).catch(() => {});

    afterQuietWindow();
    const fetchMock = server({ markerHits: [701] });
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ld-5h", { userInitiated: true });
    vi.useRealTimers();

    const link = (await db.findNoteLink("ld-5h", CONFIG_ID, "crm.lead", "create"))!;
    const [search] = sent(fetchMock, "crm.lead", "search_read")
      .filter((c) => (c.body.params as any).kwargs.domain?.[0]?.[0] === "description");
    expect((search.body.params as any).kwargs.domain).toEqual([["description", "ilike", `erplibre-mobile:${link.clientUuid}`]]);
    expect(sent(fetchMock, "crm.lead", "create")).toHaveLength(0);
    const [write] = sent(fetchMock, "crm.lead", "write");
    expect(write.body.params.args![0]).toEqual([701]);
    expect(write.body.params.args![1].description).toMatch(new RegExp(`${hiddenMarkerParagraph(link.clientUuid!)}$`));
    expect(link.resId).toBe(701);
  });

  it("does not remember a client as the server's next choice", async () => {
    await db.addNote(makeNote({ id: "ld-6" }));
    await svc.setTarget("ld-6", CONFIG_ID, "lead", { partnerId: 5, partnerName: "Acme" });
    expect(await svc.lastTarget(CONFIG_ID, "lead")).toBeNull();
    await db.addNote(makeNote({ id: "ld-7" }));
    expect(await svc.targetState("ld-7", CONFIG_ID, "lead")).toMatchObject({ state: "choose", target: null });
  });

  async function linkLead(noteId: string, resId: number, state: "ok" | "deleted" = "ok") {
    await db.addNoteLink({
      id: `lead-${noteId}`, noteId, configId: CONFIG_ID, model: "crm.lead", resId, kind: "create",
      remoteState: state, createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: "2026-01-01T00:00:00.000Z",
    });
  }

  it("keeps writing a linked task while the note's opportunity waits for a choice", async () => {
    await db.addNote(makeNote({ id: "ld-10" }));
    await linkTask(db, "ld-10", 10);
    await svc.setTarget("ld-10", CONFIG_ID, "lead", "later");
    await db.markNotePendingForConfigs("ld-10", [CONFIG_ID]);
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    expect(await svc.hasDueWork(CONFIG_ID)).toBe(true);
    const result = await svc.syncAll(CREDS);

    expect(sent(fetchMock, "project.task", "write")[0].body.params.args![0]).toEqual([10]);
    expect(sent(fetchMock, "crm.lead", "create")).toHaveLength(0);
    expect(result.errors).toEqual([]);
    expect(await db.getNotePerServerStatus("ld-10")).toEqual({ [CONFIG_ID]: "synced" });
  });

  it("has no due work for a note whose only kind waits for the user", async () => {
    await db.addNote(makeNote({ id: "ld-11" }));
    await svc.setTarget("ld-11", CONFIG_ID, "lead", "later");
    await db.markNotePendingForConfigs("ld-11", [CONFIG_ID]);
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
  });

  it("stays pending when the note changes while one of its kinds is written", async () => {
    await db.addNote(makeNote({ id: "ld-12", title: "A" }));
    await linkTask(db, "ld-12", 10);
    await linkLead("ld-12", 70);
    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      if ((body.params as any).model === "project.task" && (body.params as any).method === "write") {
        void db.updateNote("ld-12", makeNote({ id: "ld-12", title: "B" }));
      }
      return { result: (body.params as any).method === "search_read" ? [] : true };
    }));
    await svc.pushNote(CREDS, "ld-12");
    await new Promise((r) => setTimeout(r, 0));
    expect(await db.getNotePerServerStatus("ld-12")).toEqual({ [CONFIG_ID]: "pending" });
  });

  it("leaves a deleted opportunity alone in background next to a live task, and keeps the status", async () => {
    await db.addNote(makeNote({ id: "ld-13" }));
    await linkTask(db, "ld-13", 10);
    await linkLead("ld-13", 70, "deleted");
    await db.markNotePendingForConfigs("ld-13", [CONFIG_ID]);
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.syncAll(CREDS);
    expect(result.errors).toEqual([]);
    expect(sent(fetchMock, "project.task", "write")).toHaveLength(1);
    expect(await db.getNotePerServerStatus("ld-13")).toEqual({ [CONFIG_ID]: "synced" });

    // A tap still reports it, without taking the server out of the queue
    await expect(svc.pushNote(CREDS, "ld-13", { userInitiated: true })).rejects.toBeInstanceOf(RemoteRecordDeletedError);
    expect(await db.getNotePerServerStatus("ld-13")).toEqual({ [CONFIG_ID]: "synced" });
  });

  it("stops asking about a kind the user dropped", async () => {
    await db.addNote(makeNote({ id: "ld-14" }));
    await linkTask(db, "ld-14", 10);
    await linkLead("ld-14", 70, "deleted");
    expect(await svc.targetState("ld-14", CONFIG_ID, "lead")).toMatchObject({ reason: "deleted" });

    await svc.dropTarget("ld-14", CONFIG_ID, "lead");

    expect(await svc.noteKinds("ld-14", CONFIG_ID)).toEqual(["task"]);
    expect(await svc.targetState("ld-14", CONFIG_ID, "lead")).toMatchObject({ state: "choose", op: null, reason: null });
    expect((await db.getNoteLinks("ld-14")).find((l) => l.model === "crm.lead")!.remoteState).toBe("dismissed");
  });

  it("cancels a waiting creation the user dropped", async () => {
    await db.addNote(makeNote({ id: "ld-16" }));
    await svc.setTarget("ld-16", CONFIG_ID, "lead", "later");
    await svc.dropTarget("ld-16", CONFIG_ID, "lead");
    expect(await db.getOutboxOpsForNote("ld-16")).toEqual([]);
  });

  it("queues the opportunity when a pull changes a note that also has a task there", async () => {
    await db.addNote(makeNote({ id: "ld-17", title: "Old" }));
    await linkTask(db, "ld-17", 10);
    await linkLead("ld-17", 70);
    vi.stubGlobal("fetch", routeFetch(() => ({
      result: [{ id: 10, name: "New", priority: "0", active: true, tag_ids: [], date_deadline: false,
        write_date: "2026-05-01 08:00:00", state: "01_in_progress" }],
    })));
    await svc.pullNotes(CREDS, new Date(0));
    expect((await db.getNoteById("ld-17"))!.title).toBe("New");
    expect(await db.getNotePerServerStatus("ld-17")).toEqual({ [CONFIG_ID]: "pending" });
  });

  it("sends active on create only, and date_deadline false for a note without a date", async () => {
    await db.addNote(makeNote({ id: "ld-18", archived: false }));
    await linkLead("ld-18", 70);
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ld-18");
    const values = sent(fetchMock, "crm.lead", "write")[0].body.params.args![1];
    expect(values).not.toHaveProperty("active");
    // false clears a date removed in the app
    expect(values.date_deadline).toBe(false);
  });

  it("takes the device's local day for the opportunity's date", async () => {
    const local = new Date(2026, 10, 5, 23, 30);
    await db.addNote(makeNote({ id: "ld-19", entries: [{ id: "e", type: "date", params: { date: local.toISOString() } } as any] }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("ld-19", CONFIG_ID, "lead", { partnerId: null });
    await svc.pushNote(CREDS, "ld-19", { userInitiated: true });
    expect(sent(fetchMock, "crm.lead", "create")[0].body.params.args![0].date_deadline).toBe("2026-11-05");
  });

  it("finds or creates the opportunity's tags in crm.tag", async () => {
    await db.addNote(makeNote({ id: "ld-20", tags: ["urgent"] }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("ld-20", CONFIG_ID, "lead", { partnerId: null });
    await svc.pushNote(CREDS, "ld-20", { userInitiated: true });
    expect(sent(fetchMock, "crm.tag", "search_read")).toHaveLength(1);
    expect(sent(fetchMock, "project.tags", "search_read")).toHaveLength(0);
  });

  it("still writes the opportunity when the task write fails, then raises the failure", async () => {
    await db.addNote(makeNote({ id: "ld-21" }));
    await linkTask(db, "ld-21", 10);
    await linkLead("ld-21", 70);
    const fetchMock = routeFetch((_url, body) => {
      if ((body.params as any).model === "project.task" && (body.params as any).method === "write") {
        return { error: { code: 200, message: "Odoo Server Error", data: { name: "odoo.exceptions.UserError", message: "locked" } } };
      }
      return { result: (body.params as any).method === "search_read" ? [] : true };
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(svc.pushNote(CREDS, "ld-21")).rejects.toThrow("locked");
    expect(sent(fetchMock, "crm.lead", "write")).toHaveLength(1);
  });

  it("runs only the operation's kind from the outbox, leaving the other kind's delay alone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // A tag: the first request (tag search) fails, before any create is sent
    await db.addNote(makeNote({ id: "ld-22", tags: ["x"] }));
    vi.stubGlobal("fetch", routeFetch(() => { throw new TypeError("Failed to fetch"); }));
    await svc.setTarget("ld-22", CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, "ld-22", { userInitiated: true }).catch(() => {});
    const taskOp = (await db.getOutboxOpsForNote("ld-22"))[0];
    expect(taskOp.status).toBe("failed");
    expect(taskOp.params.createSentAt).toBeUndefined();

    await svc.setTarget("ld-22", CONFIG_ID, "lead", { partnerId: null });
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.outbox.drain(CREDS, CONFIG_ID);
    vi.useRealTimers();

    expect(sent(fetchMock, "crm.lead", "create")).toHaveLength(1);
    expect(sent(fetchMock, "project.task", "create")).toHaveLength(0);
    expect((await db.getOutboxOp(taskOp.id))!.attempts).toBe(taskOp.attempts);
  });

  it("keeps the typed revenue when a missing client is left for later", async () => {
    await db.addNote(makeNote({ id: "ld-23" }));
    vi.stubGlobal("fetch", server());
    await svc.setTarget("ld-23", CONFIG_ID, "lead", { partnerId: 99, expectedRevenue: 1500 });
    await svc.pushNote(CREDS, "ld-23", { userInitiated: true }).catch(() => {});
    await svc.setTarget("ld-23", CONFIG_ID, "lead", "later");
    expect(await svc.targetState("ld-23", CONFIG_ID, "lead")).toMatchObject({
      reason: "incomplete", target: { partnerId: null, expectedRevenue: 1500 },
    });
  });

  it("dismisses every deleted link of a dropped kind", async () => {
    await db.addNote(makeNote({ id: "ld-30" }));
    await linkTask(db, "ld-30", 5);
    for (const [id, resId, at] of [["d1", 70, "2026-01-01T00:00:00.000Z"], ["d2", 71, "2026-02-01T00:00:00.000Z"]] as const) {
      await db.addNoteLink({ id, noteId: "ld-30", configId: CONFIG_ID, model: "crm.lead", resId, kind: "create",
        remoteState: "deleted", createdAt: at, lastSyncedAt: at });
    }
    await svc.dropTarget("ld-30", CONFIG_ID, "lead");
    expect(await svc.targetState("ld-30", CONFIG_ID, "lead")).toMatchObject({ reason: null });
    expect(await svc.noteKinds("ld-30", CONFIG_ID)).toEqual(["task"]);
  });

  it("shows a note pending while one of its creations waits, even when its other kind is synced", async () => {
    await db.addNote(makeNote({ id: "ld-31" }));
    await linkTask(db, "ld-31", 10);
    await db.setNotePerServerStatus("ld-31", CONFIG_ID, "synced");
    await svc.setTarget("ld-31", CONFIG_ID, "lead", "later");
    expect(await db.refreshNoteSyncStatus("ld-31")).toBe("pending");
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
  });

  it("keeps the revenue typed with a first 'later' choice", async () => {
    await db.addNote(makeNote({ id: "ld-32" }));
    await svc.setTarget("ld-32", CONFIG_ID, "lead", "later", { expectedRevenue: 800 });
    expect(await svc.targetState("ld-32", CONFIG_ID, "lead")).toMatchObject({
      reason: "incomplete", target: { expectedRevenue: 800 },
    });
  });

  it("derives statuses before the outbox table exists, as migration 2026102201 does", async () => {
    await db.addNote(makeNote({ id: "ld-40" }));
    vi.spyOn(db, "getOutboxOpsForNote").mockRejectedValue(new Error("no such table: sync_outbox"));
    await expect(addNoteLinksTable(db)).resolves.toBeDefined();
    expect(await db.refreshNoteSyncStatus("ld-40")).toBe("local");
    vi.restoreAllMocks();
  });

  it("remembers the kinds last checked per server, a task by default", async () => {
    expect(await svc.lastKinds(CONFIG_ID)).toEqual(["task"]);
    await svc.setLastKinds(CONFIG_ID, ["lead"]);
    expect(await svc.lastKinds(CONFIG_ID)).toEqual(["lead"]);
  });
});

describe("SyncService — activities", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    await db.addParamsToNoteLinks();
    await db.createSyncHistoryTable();
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 17 }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const ON_PARTNER = {
    resModel: "res.partner", resId: 5, resName: "Acme", typeId: 2, typeName: "Call",
    deadline: "2026-11-02", userId: 8, userName: "Lee",
  };

  /**
   * Server with partner 5, activity type 2 and user 8; activity creates
   * answer 500, 501, …, every activity from 500 exists (archived: those
   * archived); activityError makes writes and action_feedback answer that
   * exception. fields_get gives every model activities, except noActivities.
   */
  function server(options: {
    createError?: string; activityError?: string; markerHits?: number[]; archived?: number[]; noActivities?: string[];
  } = {}) {
    let next = 500;
    const known: Record<string, number> = { "res.partner": 5, "mail.activity.type": 2, "res.users": 8 };
    const fail = (name: string) => ({ error: { code: 200, message: "Odoo Server Error", data: { name, message: "nope" } } });
    return routeFetch((_url, body) => {
      const { model, method, args } = body.params as any;
      const kwargs = (body.params as any).kwargs ?? {};
      if (method === "fields_get") {
        return { result: options.noActivities?.includes(model) ? { name: {} } : { name: {}, activity_ids: {} } };
      }
      if (model === "mail.activity" && method === "search_read" && kwargs.domain?.[0]?.[0] === "id") {
        const id = kwargs.domain[0][2];
        const stored = activities.get(id) ?? {};
        // A deleted activity is not read back
        if (options.activityError === "odoo.exceptions.MissingError") return { result: [] };
        return { result: id >= 500 ? [{ id, active: !(options.archived ?? []).includes(id), ...stored }] : [] };
      }
      if (model === "mail.activity" && method === "write" && !options.activityError) {
        activities.set(args[0][0], { ...(activities.get(args[0][0]) ?? {}), ...args[1] });
      }
      if (model === "mail.activity" && method === "create" && !options.createError) {
        activities.set(next, { summary: args[0].summary, note: args[0].note, date_deadline: args[0].date_deadline ?? false });
      }
      if (method === "search_read" && kwargs.domain?.[0]?.[0] === "note") {
        return { result: (options.markerHits ?? []).map((id) => ({ id })) };
      }
      if (method === "search_read" && kwargs.domain?.[0]?.[0] === "id" && model in known) {
        return { result: kwargs.domain[0][2] === known[model] ? [{ id: known[model] }] : [] };
      }
      if (model === "mail.activity" && method === "create") {
        return options.createError ? fail(options.createError) : { result: next++ };
      }
      if (model === "mail.activity" && options.activityError) return fail(options.activityError);
      if (method === "create") return { result: 900 };
      return { result: method === "search_read" ? [] : true };
    });
  }

  /** What the fake server holds of each activity it created or wrote, by id. */
  let activities: Map<number, Record<string, any>>;
  beforeEach(() => { activities = new Map(); });

  const sent = (fetchMock: ReturnType<typeof routeFetch>, model: string, method: string) =>
    rpcCalls(fetchMock).filter((c) => c.body.params.model === model && c.body.params.method === method);

  const activityLinks = async (noteId: string) =>
    (await db.getNoteLinks(noteId)).filter((l) => l.kind === "activity");

  it("creates an activity on the chosen record, its model passed as a default, without a task", async () => {
    await db.addNote(makeNote({ id: "ac-1", title: "Call back", entries: [{ id: "e", type: "text", params: { text: "Ask for the quote", readonly: false } } as any] }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);

    await svc.setActivity("ac-1", CONFIG_ID, ON_PARTNER);
    expect(await svc.noteKinds("ac-1", CONFIG_ID)).toEqual([]);
    await svc.pushNote(CREDS, "ac-1", { userInitiated: true });

    const [create] = sent(fetchMock, "mail.activity", "create");
    const values = create.body.params.args![0];
    expect(values).toMatchObject({
      res_id: 5, activity_type_id: 2, date_deadline: "2026-11-02", user_id: 8, summary: "Call back",
    });
    expect(values.note).toContain("Ask for the quote");
    expect(values.note).toContain("erplibre-mobile:");
    expect(values).not.toHaveProperty("res_model");
    expect((create.body.params as any).kwargs.context).toEqual({ default_res_model: "res.partner" });
    expect(sent(fetchMock, "project.task", "create")).toHaveLength(0);
    const [link] = await activityLinks("ac-1");
    expect(link).toMatchObject({ model: "mail.activity", resId: 500, remoteState: "ok", params: ON_PARTNER });
    expect((await db.getNoteSyncInfo("ac-1")).syncStatus).toBe("synced");
  });

  it("an activity's creation and each write go to the history", async () => {
    await db.addNote(makeNote({ id: "ac-h" }));
    vi.stubGlobal("fetch", server());
    await svc.setActivity("ac-h", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-h", { userInitiated: true });
    let rows = await db.getSyncHistory("ac-h");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "pushed", action: "create", model: "mail.activity", resId: 500, configId: CONFIG_ID });

    await db.updateNote("ac-h", makeNote({ id: "ac-h", title: "Renamed" }));
    await svc.pushNote(CREDS, "ac-h");
    rows = await db.getSyncHistory("ac-h");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ kind: "pushed", action: "update", model: "mail.activity", resId: 500, fields: ["title"] });

    // Nothing to send: no row
    await svc.pushNote(CREDS, "ac-h");
    expect(await db.getSyncHistory("ac-h")).toHaveLength(2);

    await db.updateNote("ac-h", makeNote({ id: "ac-h", title: "Renamed", done: true }));
    await svc.pushNote(CREDS, "ac-h");
    rows = await db.getSyncHistory("ac-h");
    expect(rows[0]).toMatchObject({ kind: "pushed", action: "update", fields: ["done"] });
  });

  it("leaves the server's defaults when no type, deadline or user is chosen", async () => {
    await db.addNote(makeNote({ id: "ac-2" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setActivity("ac-2", CONFIG_ID, { ...ON_PARTNER, typeId: null, deadline: null, userId: null });
    await svc.pushNote(CREDS, "ac-2", { userInitiated: true });
    const values = sent(fetchMock, "mail.activity", "create")[0].body.params.args![0];
    for (const key of ["activity_type_id", "user_id"]) expect(values).not.toHaveProperty(key);
    // Due today on the device, sent so the base knows the day the server holds
    expect(values.date_deadline).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("keeps several activities of one note on one server apart", async () => {
    await db.addNote(makeNote({ id: "ac-3" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setActivity("ac-3", CONFIG_ID, ON_PARTNER);
    await svc.setActivity("ac-3", CONFIG_ID, { ...ON_PARTNER, typeId: null });
    await svc.pushNote(CREDS, "ac-3", { userInitiated: true });
    expect((await activityLinks("ac-3")).map((l) => l.resId).sort()).toEqual([500, 501]);
    const states = await svc.activityStates("ac-3", CONFIG_ID);
    expect(states.map((s) => s.state)).toEqual(["linked", "linked"]);
  });

  it("writes the summary and note of a live activity, never its record, type, deadline or user", async () => {
    await db.addNote(makeNote({ id: "ac-4" }));
    vi.stubGlobal("fetch", server());
    await svc.setActivity("ac-4", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-4", { userInitiated: true });
    await db.updateNote("ac-4", makeNote({ id: "ac-4", title: "Renamed" }));

    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ac-4");
    const [ids, values] = sent(fetchMock, "mail.activity", "write")[0].body.params.args!;
    expect(ids).toEqual([500]);
    // Only the title changed: only the summary is written
    expect(Object.keys(values)).toEqual(["summary"]);
    expect(values.summary).toBe("Renamed");
    expect(sent(fetchMock, "mail.activity", "create")).toHaveLength(0);
  });

  it("marks a live activity done once the note is done, then never writes it again", async () => {
    await db.addNote(makeNote({ id: "ac-5" }));
    vi.stubGlobal("fetch", server());
    await svc.setActivity("ac-5", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-5", { userInitiated: true });
    await db.updateNote("ac-5", makeNote({ id: "ac-5", done: true }));

    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ac-5");
    expect(sent(fetchMock, "mail.activity", "action_feedback")[0].body.params.args).toEqual([[500]]);
    expect(sent(fetchMock, "mail.activity", "write")).toHaveLength(0);
    expect((await activityLinks("ac-5"))[0].remoteState).toBe("done");
    expect((await svc.activityStates("ac-5", CONFIG_ID))[0].state).toBe("done");

    const later = server();
    vi.stubGlobal("fetch", later);
    await svc.pushNote(CREDS, "ac-5", { userInitiated: true });
    expect(sent(later, "mail.activity", "action_feedback")).toHaveLength(0);
    expect(sent(later, "project.task", "create")).toHaveLength(0);
  });

  it("marks done at once an activity created for a note already done", async () => {
    await db.addNote(makeNote({ id: "ac-6", done: true }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setActivity("ac-6", CONFIG_ID, ON_PARTNER);
    await svc.syncAll(CREDS);
    expect(sent(fetchMock, "mail.activity", "create")).toHaveLength(1);
    expect(sent(fetchMock, "mail.activity", "action_feedback")[0].body.params.args).toEqual([[500]]);
    expect((await activityLinks("ac-6"))[0].remoteState).toBe("done");
  });

  it("keeps as history an activity gone on the server, and lets the note leave that server's queue", async () => {
    await db.addNote(makeNote({ id: "ac-7" }));
    vi.stubGlobal("fetch", server());
    await svc.setActivity("ac-7", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-7", { userInitiated: true });
    await db.setNotePerServerStatus("ac-7", CONFIG_ID, "pending");

    vi.stubGlobal("fetch", server({ activityError: "odoo.exceptions.MissingError" }));
    await expect(svc.pushNote(CREDS, "ac-7", { userInitiated: true })).resolves.toBeUndefined();
    expect((await activityLinks("ac-7"))[0].remoteState).toBe("deleted");
    expect(await db.getNotePerServerStatus("ac-7")).toEqual({});
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
  });

  it("raises any other failure of a write", async () => {
    await db.addNote(makeNote({ id: "ac-8" }));
    vi.stubGlobal("fetch", server());
    await svc.setActivity("ac-8", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-8", { userInitiated: true });
    await db.updateNote("ac-8", makeNote({ id: "ac-8", title: "Changed" }));
    vi.stubGlobal("fetch", server({ activityError: "odoo.exceptions.AccessError" }));
    await expect(svc.pushNote(CREDS, "ac-8")).rejects.toThrow("nope");
    expect((await activityLinks("ac-8"))[0].remoteState).toBe("ok");
  });

  it("blocks, without creating it, an activity whose record, type or user is gone", async () => {
    for (const [i, [over, reason]] of ([
      [{ resId: 99 }, "record_missing"], [{ typeId: 99 }, "type_missing"], [{ userId: 99 }, "user_missing"],
    ] as const).entries()) {
      const noteId = `ac-9-${i}`;
      await db.addNote(makeNote({ id: noteId }));
      const fetchMock = server();
      vi.stubGlobal("fetch", fetchMock);
      const op = (await svc.setActivity(noteId, CONFIG_ID, { ...ON_PARTNER, ...over }))!;
      const err = await svc.pushNote(CREDS, noteId, { userInitiated: true }).catch((e) => e);
      expect(err).toBeInstanceOf(OutboxBlockedError);
      expect(err).toMatchObject({ reason, opKind: ACTIVITY_CREATE, opId: op.id });
      expect(sent(fetchMock, "mail.activity", "create")).toHaveLength(0);
      expect((await svc.activityStates(noteId, CONFIG_ID))[0]).toMatchObject({ state: "choose", reason });
    }
  });

  it("checks the record archived ones included, as a done task's note is archived", async () => {
    await db.addNote(makeNote({ id: "ac-10" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setActivity("ac-10", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-10", { userInitiated: true });
    const check = sent(fetchMock, "res.partner", "search_read")[0];
    expect((check.body.params as any).kwargs.context).toEqual({ active_test: false });
    const typeCheck = sent(fetchMock, "mail.activity.type", "search_read")[0];
    expect((typeCheck.body.params as any).kwargs).not.toHaveProperty("context");
  });

  it("blocks an activity on a model the server does not have", async () => {
    await db.addNote(makeNote({ id: "ac-11" }));
    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      const { model } = body.params as any;
      if (model === "x.gone") return { error: { code: 200, message: "Odoo Server Error", data: { name: "builtins.KeyError", message: "x.gone" } } };
      return { result: [] };
    }));
    await svc.setActivity("ac-11", CONFIG_ID, { ...ON_PARTNER, resModel: "x.gone", typeId: null, userId: null });
    const err = await svc.pushNote(CREDS, "ac-11", { userInitiated: true }).catch((e) => e);
    expect(err).toMatchObject({ reason: "model_unusable" });
    expect((await svc.activityStates("ac-11", CONFIG_ID))[0]).toMatchObject({ state: "choose", reason: "model_unusable" });
  });

  it("blocks, without creating it, an activity on a model that takes none", async () => {
    await db.addNote(makeNote({ id: "ac-23" }));
    const fetchMock = server({ noActivities: ["res.country"] });
    vi.stubGlobal("fetch", fetchMock);
    await svc.setActivity("ac-23", CONFIG_ID, { ...ON_PARTNER, resModel: "res.country" });
    const err = await svc.pushNote(CREDS, "ac-23", { userInitiated: true }).catch((e) => e);
    expect(err).toMatchObject({ reason: "model_unusable", opKind: ACTIVITY_CREATE });
    expect(sent(fetchMock, "mail.activity", "create")).toHaveLength(0);
  });

  it("blocks as refused a create the model fails with AttributeError, when the probe let it through", async () => {
    await db.addNote(makeNote({ id: "ac-24" }));
    vi.stubGlobal("fetch", server({ createError: "builtins.AttributeError" }));
    await svc.setActivity("ac-24", CONFIG_ID, ON_PARTNER);
    const err = await svc.pushNote(CREDS, "ac-24", { userInitiated: true }).catch((e) => e);
    expect(err).toMatchObject({ reason: "refused" });
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
  });

  it("leaves untouched, as done, an activity archived on the server (Odoo 17+)", async () => {
    await db.addNote(makeNote({ id: "ac-25" }));
    vi.stubGlobal("fetch", server());
    await svc.setActivity("ac-25", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-25", { userInitiated: true });
    await db.updateNote("ac-25", makeNote({ id: "ac-25", done: true }));

    const fetchMock = server({ archived: [500] });
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ac-25");
    const read = sent(fetchMock, "mail.activity", "search_read")[0];
    expect((read.body.params as any).kwargs).toMatchObject({ fields: expect.arrayContaining(["active"]), context: { active_test: false } });
    expect(sent(fetchMock, "mail.activity", "action_feedback")).toHaveLength(0);
    expect(sent(fetchMock, "mail.activity", "write")).toHaveLength(0);
    expect((await activityLinks("ac-25"))[0].remoteState).toBe("done");
  });

  it("does not read active on Odoo 16, whose activities have none", async () => {
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 16 }),
    });
    await db.addNote(makeNote({ id: "ac-26" }));
    vi.stubGlobal("fetch", server());
    await svc.setActivity("ac-26", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-26", { userInitiated: true });
    await db.updateNote("ac-26", makeNote({ id: "ac-26", title: "Changed" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ac-26");
    for (const read of sent(fetchMock, "mail.activity", "search_read")) {
      expect((read.body.params as any).kwargs.fields).not.toContain("active");
    }
    expect(sent(fetchMock, "mail.activity", "write")).toHaveLength(1);
  });

  it("cancels, without running it, a creation whose activity was linked before its row was deleted", async () => {
    await db.addNote(makeNote({ id: "ac-27" }));
    const op = (await svc.setActivity("ac-27", CONFIG_ID, ON_PARTNER))!;
    await db.addNoteLink({
      id: "lk-27", noteId: "ac-27", configId: CONFIG_ID, model: "mail.activity", resId: 505, kind: "activity",
      remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null, clientUuid: op.clientUuid,
      params: ON_PARTNER,
    });
    expect((await svc.activityStates("ac-27", CONFIG_ID)).map((a) => a.state)).toEqual(["linked"]);
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ac-27", { userInitiated: true });
    expect(await db.getOutboxOp(op.id)).toBeNull();
    expect(sent(fetchMock, "mail.activity", "create")).toHaveLength(0);
    expect(await activityLinks("ac-27")).toHaveLength(1);
  });

  it("blocks a create the server refuses until chosen again", async () => {
    await db.addNote(makeNote({ id: "ac-12" }));
    vi.stubGlobal("fetch", server({ createError: "odoo.exceptions.AccessError" }));
    const op = (await svc.setActivity("ac-12", CONFIG_ID, ON_PARTNER))!;
    const err = await svc.pushNote(CREDS, "ac-12", { userInitiated: true }).catch((e) => e);
    expect(err).toMatchObject({ reason: "refused", opId: op.id });
    expect((await db.getOutboxOp(op.id))!.params.createSentAt).toBeNull();
    expect((await svc.activityStates("ac-12", CONFIG_ID))[0]).toMatchObject({ state: "choose", reason: "refused" });

    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setActivity("ac-12", CONFIG_ID, { ...ON_PARTNER, userId: null }, op.id);
    await svc.pushNote(CREDS, "ac-12", { userInitiated: true });
    expect(sent(fetchMock, "mail.activity", "create")[0].body.params.args![0]).not.toHaveProperty("user_id");
  });

  it("waits, without a request, for the record of an activity chosen offline", async () => {
    await db.addNote(makeNote({ id: "ac-13" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    const op = (await svc.setActivity("ac-13", CONFIG_ID, { ...ON_PARTNER, resId: null }))!;
    expect(op.status).toBe("incomplete");
    const err = await svc.pushNote(CREDS, "ac-13", { userInitiated: true }).catch((e) => e);
    expect(err).toMatchObject({ reason: "incomplete", opKind: ACTIVITY_CREATE });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
    expect(await db.refreshNoteSyncStatus("ac-13")).toBe("pending");

    await svc.setActivity("ac-13", CONFIG_ID, ON_PARTNER, op.id);
    expect((await db.getOutboxOp(op.id))!.status).toBe("queued");
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(true);
  });

  it("changes nothing for an opId that does not wait for a choice", async () => {
    await db.addNote(makeNote({ id: "ac-14" }));
    const op = (await svc.setActivity("ac-14", CONFIG_ID, ON_PARTNER))!;
    expect(await svc.setActivity("ac-14", CONFIG_ID, { ...ON_PARTNER, resId: 6 }, op.id)).toBeNull();
    expect((await db.getOutboxOp(op.id))!.params.resId).toBe(5);
  });

  it("drops a creation removed in the picker, and only the note's own", async () => {
    await db.addNote(makeNote({ id: "ac-15" }));
    await db.addNote(makeNote({ id: "ac-16" }));
    const op = (await svc.setActivity("ac-15", CONFIG_ID, ON_PARTNER))!;
    await svc.dropAttached("ac-16", op.id);
    expect(await db.getOutboxOp(op.id)).not.toBeNull();
    await svc.dropAttached("ac-15", op.id);
    expect(await db.getOutboxOp(op.id)).toBeNull();
    expect(await db.refreshNoteSyncStatus("ac-15")).toBe("local");
  });

  it("adopts the activity a lost create made, found by its marker in note", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await db.addNote(makeNote({ id: "ac-17" }));
    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      const { model, method } = body.params as any;
      if (model === "mail.activity" && method === "create") throw new TypeError("Failed to fetch");
      const kwargs = (body.params as any).kwargs ?? {};
      return { result: kwargs.domain?.[0]?.[0] === "id" ? [{ id: kwargs.domain[0][2] }] : [] };
    }));
    await svc.setActivity("ac-17", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-17", { userInitiated: true }).catch(() => {});

    afterQuietWindow();
    const fetchMock = server({ markerHits: [777] });
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ac-17", { userInitiated: true });
    const search = rpcCalls(fetchMock).find((c) => (c.body.params as any).kwargs?.domain?.[0]?.[0] === "note")!;
    expect(search.body.params.model).toBe("mail.activity");
    expect(sent(fetchMock, "mail.activity", "create")).toHaveLength(0);
    expect(sent(fetchMock, "mail.activity", "write")[0].body.params.args![0]).toEqual([777]);
    expect((await activityLinks("ac-17"))[0].resId).toBe(777);
  });

  it("asks which activity is the note's when several carry its marker, then adopts the one picked", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await db.addNote(makeNote({ id: "ac-18" }));
    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      if ((body.params as any).method === "create") throw new TypeError("Failed to fetch");
      const kwargs = (body.params as any).kwargs ?? {};
      return { result: kwargs.domain?.[0]?.[0] === "id" ? [{ id: kwargs.domain[0][2] }] : [] };
    }));
    const op = (await svc.setActivity("ac-18", CONFIG_ID, ON_PARTNER))!;
    await svc.pushNote(CREDS, "ac-18", { userInitiated: true }).catch(() => {});
    afterQuietWindow();
    vi.stubGlobal("fetch", server({ markerHits: [701, 702] }));
    const err = await svc.pushNote(CREDS, "ac-18", { userInitiated: true }).catch((e) => e);
    expect(err).toMatchObject({ reason: "ambiguous", candidates: [701, 702], opKind: ACTIVITY_CREATE, opId: op.id });

    vi.stubGlobal("fetch", server({ markerHits: [701, 702] }));
    await svc.pushNote(CREDS, "ac-18", { userInitiated: true, adopt: { kind: "activity", opId: op.id, resId: 702 } });
    expect((await activityLinks("ac-18"))[0].resId).toBe(702);
  });

  it("runs a due activity creation from the outbox, and a task beside it as before", async () => {
    await db.addNote(makeNote({ id: "ac-19" }));
    await linkTask(db, "ac-19", 10);
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setActivity("ac-19", CONFIG_ID, ON_PARTNER);
    const result = await svc.outbox.drain(CREDS, CONFIG_ID);
    expect(result.done).toBe(1);
    expect(sent(fetchMock, "mail.activity", "create")).toHaveLength(1);
    expect(sent(fetchMock, "project.task", "write")).toHaveLength(0);
    expect(await svc.noteKinds("ac-19", CONFIG_ID)).toEqual(["task"]);
  });

  it("pushes in the background a pending note whose only target is a live activity", async () => {
    await db.addNote(makeNote({ id: "ac-21" }));
    vi.stubGlobal("fetch", server());
    await svc.setActivity("ac-21", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-21", { userInitiated: true });
    await db.updateNote("ac-21", makeNote({ id: "ac-21", title: "Changed" }));
    await db.setNotePerServerStatus("ac-21", CONFIG_ID, "pending");
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(true);

    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    expect((await svc.syncAll(CREDS)).pushed).toBe(1);
    expect(sent(fetchMock, "mail.activity", "write")).toHaveLength(1);
  });

  it("skips silently in the background a deleted task beside a live activity", async () => {
    await db.addNote(makeNote({ id: "ac-22" }));
    await linkTask(db, "ac-22", 10);
    await db.setNoteLinkRemoteDeleted(`link-ac-22-${CONFIG_ID}`);
    vi.stubGlobal("fetch", server());
    await svc.setActivity("ac-22", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-22", { userInitiated: true }).catch(() => {});
    await db.updateNote("ac-22", makeNote({ id: "ac-22", title: "Changed" }));
    await db.setNotePerServerStatus("ac-22", CONFIG_ID, "pending");

    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await expect(svc.pushNote(CREDS, "ac-22")).resolves.toBeUndefined();
    expect(sent(fetchMock, "mail.activity", "write")).toHaveLength(1);
    expect((await db.getNotePerServerStatus("ac-22"))[CONFIG_ID]).toBe("synced");
  });

  it("keeps the note queued on a server where its task is gone but an activity lives", async () => {
    await db.addNote(makeNote({ id: "ac-20" }));
    await linkTask(db, "ac-20", 10);
    vi.stubGlobal("fetch", server());
    await svc.setActivity("ac-20", CONFIG_ID, ON_PARTNER);
    await svc.pushNote(CREDS, "ac-20", { userInitiated: true });
    await db.setNotePerServerStatus("ac-20", CONFIG_ID, "pending");

    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      const { model } = body.params as any;
      if (model === "project.task") {
        return { error: { code: 200, message: "Odoo Server Error", data: { name: "odoo.exceptions.MissingError", message: "gone" } } };
      }
      return { result: true };
    }));
    await expect(svc.pushNote(CREDS, "ac-20")).rejects.toBeInstanceOf(RemoteRecordDeletedError);
    expect((await db.getNotePerServerStatus("ac-20"))[CONFIG_ID]).toBe("synced");
    expect((await activityLinks("ac-20"))[0].remoteState).toBe("ok");
  });
});

describe("SyncService — messages in a record's chatter", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    await db.addParamsToNoteLinks();
    await db.createSyncHistoryTable();
    svc = new SyncService(db);
    await session(17);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const session = (version: number) => SecureStoragePlugin.set({
    key: syncSessionKey(CREDS),
    value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: version }),
  });

  const ON_LEAD = {
    resModel: "crm.lead", resId: 7, resName: "Big deal", typeId: null, deadline: null, userId: null,
  };

  /**
   * Server with lead 7; message_post answers 600, 601, …, each message
   * read back with attachments (emptied: deleted in the chatter);
   * updateError makes the edit route answer that exception; noChatter
   * models have no message_ids.
   */
  function server(options: {
    updateError?: string; markerHits?: number[]; noChatter?: string[]; attachments?: number[]; emptied?: boolean;
  } = {}) {
    let next = 600;
    const fail = (name: string) => ({ error: { code: 200, message: "Odoo Server Error", data: { name, message: "nope" } } });
    return routeFetch((url, body) => {
      if (url.endsWith("/mail/message/update_content")) {
        return options.updateError ? fail(options.updateError) : { result: { id: (body.params as any).message_id } };
      }
      const { model, method } = body.params as any;
      const kwargs = (body.params as any).kwargs ?? {};
      if (method === "fields_get") {
        return { result: options.noChatter?.includes(model) ? { name: {} } : { name: {}, message_ids: {} } };
      }
      if (model === "mail.message" && method === "search_read" && kwargs.domain?.[0]?.[0] === "id") {
        const id = kwargs.domain[0][2];
        if (options.emptied) return { result: [{ id, body: "", attachment_ids: [] }] };
        return { result: [{ id, body: "<p>posted</p>", attachment_ids: options.attachments ?? [] }] };
      }
      if (model === "mail.message" && method === "search_read") {
        return { result: (options.markerHits ?? []).map((id) => ({ id })) };
      }
      if (method === "search_read" && kwargs.domain?.[0]?.[0] === "id") {
        return { result: kwargs.domain[0][2] === 7 ? [{ id: 7 }] : [] };
      }
      if (method === "message_post") return { result: next++ };
      return { result: method === "search_read" ? [] : true };
    });
  }

  const sent = (fetchMock: ReturnType<typeof routeFetch>, model: string, method: string) =>
    rpcCalls(fetchMock).filter((c) => c.body.params.model === model && c.body.params.method === method);
  const edits = (fetchMock: ReturnType<typeof routeFetch>) =>
    rpcCalls(fetchMock).filter((c) => c.url.endsWith("/mail/message/update_content"));
  const messageLinks = async (noteId: string) => (await db.getNoteLinks(noteId)).filter((l) => l.kind === "message");

  it("posts the note as a logged note on the chosen record, without a task", async () => {
    await db.addNote(makeNote({ id: "ms-1", title: "Call <summary>", entries: [{ id: "e", type: "text", params: { text: "They agree", readonly: false } } as any] }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setMessage("ms-1", CONFIG_ID, { ...ON_LEAD, typeId: 3, deadline: "2026-11-02", userId: 8 });
    expect(await svc.noteKinds("ms-1", CONFIG_ID)).toEqual([]);
    await svc.pushNote(CREDS, "ms-1", { userInitiated: true });

    const [post] = sent(fetchMock, "crm.lead", "message_post");
    expect(post.body.params.args).toEqual([[7]]);
    const kwargs = (post.body.params as any).kwargs;
    expect(kwargs).toMatchObject({ body_is_html: true, message_type: "comment", subtype_xmlid: "mail.mt_note" });
    expect(kwargs.body).toContain("<p><b>Call &lt;summary&gt;</b></p>");
    expect(kwargs.body).toContain("They agree");
    expect(kwargs.body).toContain("erplibre-mobile:");
    expect(sent(fetchMock, "project.task", "create")).toHaveLength(0);
    const [link] = await messageLinks("ms-1");
    expect(link).toMatchObject({ model: "mail.message", resId: 600, remoteState: "ok" });
    expect(link.params).toMatchObject({ resModel: "crm.lead", resId: 7, typeId: null, deadline: null, userId: null });
    expect(link.params!.bodyHash).toMatch(/^[0-9a-f]+$/);
    expect((await db.getNoteSyncInfo("ms-1")).syncStatus).toBe("synced");
  });

  it("a message's posting and its edit go to the history", async () => {
    await db.addNote(makeNote({ id: "ms-h" }));
    vi.stubGlobal("fetch", server());
    await svc.setMessage("ms-h", CONFIG_ID, ON_LEAD);
    await svc.pushNote(CREDS, "ms-h", { userInitiated: true });
    let rows = await db.getSyncHistory("ms-h");
    // The write that follows the post sends nothing and adds no row
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "pushed", action: "create", model: "mail.message", resId: 600 });

    await svc.pushNote(CREDS, "ms-h", { userInitiated: true });
    expect(await db.getSyncHistory("ms-h")).toHaveLength(1);

    await db.updateNote("ms-h", makeNote({ id: "ms-h", title: "Renamed" }));
    await svc.pushNote(CREDS, "ms-h");
    rows = await db.getSyncHistory("ms-h");
    expect(rows[0]).toMatchObject({ kind: "pushed", action: "update", model: "mail.message", resId: 600, fields: ["text"] });
  });

  it("sends no body_is_html to Odoo 16, which does not know it", async () => {
    await session(16);
    await db.addNote(makeNote({ id: "ms-2" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setMessage("ms-2", CONFIG_ID, ON_LEAD);
    await svc.pushNote(CREDS, "ms-2", { userInitiated: true });
    expect((sent(fetchMock, "crm.lead", "message_post")[0].body.params as any).kwargs).not.toHaveProperty("body_is_html");
  });

  it("edits the posted message when the note's text changes, and only then", async () => {
    await db.addNote(makeNote({ id: "ms-3" }));
    vi.stubGlobal("fetch", server());
    await svc.setMessage("ms-3", CONFIG_ID, ON_LEAD);
    await svc.pushNote(CREDS, "ms-3", { userInitiated: true });

    const unchanged = server();
    vi.stubGlobal("fetch", unchanged);
    await svc.pushNote(CREDS, "ms-3", { userInitiated: true });
    expect(edits(unchanged)).toHaveLength(0);
    expect(sent(unchanged, "crm.lead", "message_post")).toHaveLength(0);

    await db.updateNote("ms-3", makeNote({ id: "ms-3", title: "Renamed" }));
    const changed = server();
    vi.stubGlobal("fetch", changed);
    await svc.pushNote(CREDS, "ms-3");
    const [edit] = edits(changed);
    expect(edit.body.params).toMatchObject({ message_id: 600, attachment_ids: [] });
    expect((edit.body.params as any).body).toContain("Renamed");

    const again = server();
    vi.stubGlobal("fetch", again);
    await svc.pushNote(CREDS, "ms-3");
    expect(edits(again)).toHaveLength(0);
  });

  /** Posts the note's message, then stores the hash of its body in the visible form: a message posted before this version. */
  async function olderMessage(noteId: string) {
    await db.addNote(makeNote({ id: noteId }));
    const first = server();
    vi.stubGlobal("fetch", first);
    await svc.setMessage(noteId, CONFIG_ID, ON_LEAD);
    await svc.pushNote(CREDS, noteId, { userInitiated: true });
    const posted: string = (sent(first, "crm.lead", "message_post")[0].body.params as any).kwargs.body;
    const [link] = await messageLinks(noteId);
    const uuid = link.clientUuid!;
    expect(posted).toContain(hiddenMarkerParagraph(uuid));
    const legacy = textHash(posted.replace(hiddenMarkerParagraph(uuid), visibleMarkerParagraph(uuid)));
    await db.setNoteLinkParams(link.id, { ...(link.params ?? {}), bodyHash: legacy });
    return { uuid, legacy };
  }

  it("a message differing only by the marker form is not edited", async () => {
    const { legacy } = await olderMessage("ms-h1");
    await db.setNotePerServerStatus("ms-h1", CONFIG_ID, "pending");
    const again = server();
    vi.stubGlobal("fetch", again);
    await svc.pushNote(CREDS, "ms-h1", { userInitiated: true });
    expect(edits(again)).toHaveLength(0);
    const [link] = await messageLinks("ms-h1");
    expect(link.remoteState).toBe("ok");
    expect(link.params!.bodyHash).toBe(legacy);
  });

  it("a message edited for its text is sent with the hidden form", async () => {
    const { uuid } = await olderMessage("ms-h2");
    await db.updateNote("ms-h2", makeNote({ id: "ms-h2", title: "Renamed" }));
    const changed = server();
    vi.stubGlobal("fetch", changed);
    await svc.pushNote(CREDS, "ms-h2");
    const [edit] = edits(changed);
    const body: string = (edit.body.params as any).body;
    expect(body).toContain("Renamed");
    expect(body).toContain(hiddenMarkerParagraph(uuid));
    expect(body).not.toContain(visibleMarkerParagraph(uuid));
    expect((await messageLinks("ms-h2"))[0].params!.bodyHash).toBe(textHash(body));
  });

  it("keeps as history a message deleted on the server, without raising", async () => {
    await db.addNote(makeNote({ id: "ms-4" }));
    vi.stubGlobal("fetch", server());
    await svc.setMessage("ms-4", CONFIG_ID, ON_LEAD);
    await svc.pushNote(CREDS, "ms-4", { userInitiated: true });
    await db.updateNote("ms-4", makeNote({ id: "ms-4", title: "Changed" }));
    await db.setNotePerServerStatus("ms-4", CONFIG_ID, "pending");

    vi.stubGlobal("fetch", server({ updateError: "werkzeug.exceptions.NotFound" }));
    await expect(svc.pushNote(CREDS, "ms-4")).resolves.toBeUndefined();
    expect((await messageLinks("ms-4"))[0].remoteState).toBe("deleted");
    expect(await db.getNotePerServerStatus("ms-4")).toEqual({});
    expect((await svc.attachedStates("ms-4", CONFIG_ID))[0]).toMatchObject({ kind: "message", state: "deleted" });
  });

  it("raises an edit the server refuses for another reason", async () => {
    await db.addNote(makeNote({ id: "ms-5" }));
    vi.stubGlobal("fetch", server());
    await svc.setMessage("ms-5", CONFIG_ID, ON_LEAD);
    await svc.pushNote(CREDS, "ms-5", { userInitiated: true });
    await db.updateNote("ms-5", makeNote({ id: "ms-5", title: "Changed" }));
    vi.stubGlobal("fetch", server({ updateError: "odoo.exceptions.UserError" }));
    await expect(svc.pushNote(CREDS, "ms-5")).rejects.toThrow("nope");
    expect((await messageLinks("ms-5"))[0].remoteState).toBe("ok");
  });

  it("adopts the message a lost post made, searched by its marker on its record only", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await db.addNote(makeNote({ id: "ms-6" }));
    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      const { method } = body.params as any;
      if (method === "message_post") throw new TypeError("Failed to fetch");
      const kwargs = (body.params as any).kwargs ?? {};
      if (method === "fields_get") return { result: { message_ids: {} } };
      return { result: kwargs.domain?.[0]?.[0] === "id" ? [{ id: 7 }] : [] };
    }));
    await svc.setMessage("ms-6", CONFIG_ID, ON_LEAD);
    await svc.pushNote(CREDS, "ms-6", { userInitiated: true }).catch(() => {});

    afterQuietWindow();
    const fetchMock = server({ markerHits: [650] });
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ms-6", { userInitiated: true });
    const search = sent(fetchMock, "mail.message", "search_read")[0];
    const domain = (search.body.params as any).kwargs.domain;
    expect(domain.slice(0, 2)).toEqual([["model", "=", "crm.lead"], ["res_id", "=", 7]]);
    expect(domain[2][0]).toBe("body");
    expect(sent(fetchMock, "crm.lead", "message_post")).toHaveLength(0);
    // Found as it was posted: not edited, so not marked edited
    expect(edits(fetchMock)).toHaveLength(0);
    const [link] = await messageLinks("ms-6");
    expect(link.resId).toBe(650);
    expect(link.params!.bodyHash).toMatch(/^[0-9a-f]+$/);
  });

  it("edits a message found again by its marker when the note changed since it was posted", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await db.addNote(makeNote({ id: "ms-9" }));
    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      const { method } = body.params as any;
      if (method === "message_post") throw new TypeError("Failed to fetch");
      const kwargs = (body.params as any).kwargs ?? {};
      if (method === "fields_get") return { result: { message_ids: {} } };
      return { result: kwargs.domain?.[0]?.[0] === "id" ? [{ id: 7 }] : [] };
    }));
    await svc.setMessage("ms-9", CONFIG_ID, ON_LEAD);
    await svc.pushNote(CREDS, "ms-9", { userInitiated: true }).catch(() => {});
    await db.updateNote("ms-9", makeNote({ id: "ms-9", title: "Edited offline" }));

    afterQuietWindow();
    const fetchMock = server({ markerHits: [650], attachments: [41] });
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ms-9", { userInitiated: true });
    const [edit] = edits(fetchMock);
    expect(edit.body.params).toMatchObject({ message_id: 650, attachment_ids: [41] });
    expect((edit.body.params as any).body).toContain("Edited offline");
  });

  it("reads the message through call_kw before editing it, and passes its attachments back", async () => {
    await db.addNote(makeNote({ id: "ms-10" }));
    vi.stubGlobal("fetch", server());
    await svc.setMessage("ms-10", CONFIG_ID, ON_LEAD);
    await svc.pushNote(CREDS, "ms-10", { userInitiated: true });
    await db.updateNote("ms-10", makeNote({ id: "ms-10", title: "Changed" }));

    const fetchMock = server({ attachments: [41, 42] });
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ms-10");
    const calls = rpcCalls(fetchMock);
    const read = calls.findIndex((c) => c.body.params.model === "mail.message" && c.body.params.method === "search_read");
    const edit = calls.findIndex((c) => c.url.endsWith("/mail/message/update_content"));
    expect(read).toBeGreaterThanOrEqual(0);
    expect(read).toBeLessThan(edit);
    expect(calls[edit].body.params).toMatchObject({ attachment_ids: [41, 42] });
  });

  it("keeps as history, without editing it, a message deleted in the chatter", async () => {
    await db.addNote(makeNote({ id: "ms-11" }));
    vi.stubGlobal("fetch", server());
    await svc.setMessage("ms-11", CONFIG_ID, ON_LEAD);
    await svc.pushNote(CREDS, "ms-11", { userInitiated: true });
    await db.updateNote("ms-11", makeNote({ id: "ms-11", title: "Changed" }));

    const fetchMock = server({ emptied: true });
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "ms-11");
    expect(edits(fetchMock)).toHaveLength(0);
    expect((await messageLinks("ms-11"))[0].remoteState).toBe("deleted");
  });

  it("keeps the HTML of an unchanged note with media the same from one push to the next", async () => {
    const entries = [
      { id: "a", type: "audio", params: { path: "a.m4a" } },
      { id: "p", type: "photo", params: { path: "p.jpg" } },
      { id: "v", type: "video", params: { path: "v.mp4" } },
    ] as any;
    vi.useFakeTimers({ toFake: ["Date"] });
    const first = svc.buildHtml(entries);
    vi.setSystemTime(Date.now() + 60_000);
    expect(svc.buildHtml(entries)).toBe(first);
  });

  it("blocks a message on a model without a chatter, without posting it", async () => {
    await db.addNote(makeNote({ id: "ms-7" }));
    const fetchMock = server({ noChatter: ["res.country"] });
    vi.stubGlobal("fetch", fetchMock);
    const op = (await svc.setMessage("ms-7", CONFIG_ID, { ...ON_LEAD, resModel: "res.country" }))!;
    const err = await svc.pushNote(CREDS, "ms-7", { userInitiated: true }).catch((e) => e);
    expect(err).toMatchObject({ reason: "model_unusable", opKind: MESSAGE_POST, opId: op.id });
    expect(rpcCalls(fetchMock).some((c) => (c.body.params as any).method === "message_post")).toBe(false);
  });

  it("does not mark a message done with the note, and posts several apart", async () => {
    await db.addNote(makeNote({ id: "ms-8", done: true }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setMessage("ms-8", CONFIG_ID, ON_LEAD);
    await svc.setMessage("ms-8", CONFIG_ID, ON_LEAD);
    await svc.syncAll(CREDS);
    expect(sent(fetchMock, "crm.lead", "message_post")).toHaveLength(2);
    expect(rpcCalls(fetchMock).some((c) => (c.body.params as any).method === "action_feedback")).toBe(false);
    expect((await messageLinks("ms-8")).map((l) => [l.resId, l.remoteState]).sort()).toEqual([[600, "ok"], [601, "ok"]]);
  });
});

describe("SyncService — draft invoice", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    await db.addParamsToNoteLinks();
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 17 }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const INVOICE = {
    moveType: "out_invoice" as const, partnerId: 5, partnerName: "Acme", invoiceDate: "2026-11-01", ref: "PO-4",
    lines: [{ name: "Work", quantity: 2, priceUnit: 50, productId: 3, productName: "Hour" }, { name: "Trip", quantity: 1, priceUnit: 20, productId: null }],
    extra: { x_site: 9 }, linkKind: null,
  };

  /**
   * Server with partner 5; invoice creates answer 800, task creates 900;
   * tieField: account.move has a settable many2one of that name to
   * project.task; postError makes message_post fail.
   */
  function server(options: { tieField?: string; postError?: boolean; createError?: string; markerHits?: number[]; posted?: number } = {}) {
    const fail = (name: string) => ({ error: { code: 200, message: "Odoo Server Error", data: { name, message: "nope" } } });
    return routeFetch((_url, body) => {
      const { model, method } = body.params as any;
      const kwargs = (body.params as any).kwargs ?? {};
      if (model === "account.move" && method === "fields_get") {
        return { result: {
          name: { type: "char" },
          ...(options.tieField ? { [options.tieField]: { type: "many2one", relation: "project.task", depends: [] } } : {}),
          x_computed_task: { type: "many2one", relation: "project.task", depends: ["line_ids"] },
        } };
      }
      if (model === "res.partner" && method === "search_read") return { result: kwargs.domain[0][2] === 5 ? [{ id: 5 }] : [] };
      if (method === "message_post") return options.postError ? fail("odoo.exceptions.AccessError") : { result: 77 };
      if (model === "mail.message" && method === "search_count") return { result: options.posted ?? 0 };
      if (model === "account.move" && method === "search_read" && kwargs.domain?.[0]?.[0] === "narration") {
        return { result: (options.markerHits ?? []).map((id) => ({ id })) };
      }
      if (model === "account.move" && method === "create") return options.createError ? fail(options.createError) : { result: 800 };
      if (method === "create") return { result: 900 };
      return { result: method === "search_read" ? [] : true };
    });
  }

  const sent = (fetchMock: ReturnType<typeof routeFetch>, model: string, method: string) =>
    rpcCalls(fetchMock).filter((c) => c.body.params.model === model && c.body.params.method === method);

  it("creates the draft with its type, partner, date, reference, lines and extra fields, without a task", async () => {
    await db.addNote(makeNote({ id: "iv-1", title: "Job", tags: ["urgent"], entries: [{ id: "e", type: "text", params: { text: "Done on site", readonly: false } } as any] }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("iv-1", CONFIG_ID, "invoice", INVOICE);
    expect(await svc.noteKinds("iv-1", CONFIG_ID)).toEqual(["invoice"]);
    await svc.pushNote(CREDS, "iv-1", { userInitiated: true });

    const [create] = sent(fetchMock, "account.move", "create");
    const values = create.body.params.args![0];
    expect(values).toMatchObject({
      move_type: "out_invoice", partner_id: 5, invoice_date: "2026-11-01", ref: "PO-4", x_site: 9,
      invoice_line_ids: [
        [0, 0, { name: "Work", quantity: 2, price_unit: 50, product_id: 3 }],
        [0, 0, { name: "Trip", quantity: 1, price_unit: 20 }],
      ],
    });
    expect(values.narration).toContain("<p><b>Job</b></p>");
    expect(values.narration).toContain("Done on site");
    expect(values.narration).toContain("erplibre-mobile:");
    expect(values).not.toHaveProperty("tag_ids");
    expect((create.body.params as any).kwargs.context).toEqual({ default_move_type: "out_invoice" });
    expect(sent(fetchMock, "project.task", "create")).toHaveLength(0);
    expect((await db.findNoteLink("iv-1", CONFIG_ID, "account.move", "create"))!.resId).toBe(800);
  });

  it("writes only the narration of a linked invoice", async () => {
    await db.addNote(makeNote({ id: "iv-2", title: "Renamed" }));
    await db.addNoteLink({
      id: "lk-iv-2", noteId: "iv-2", configId: CONFIG_ID, model: "account.move", resId: 80, kind: "create",
      remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null,
    });
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "iv-2");
    const [ids, values] = sent(fetchMock, "account.move", "write")[0].body.params.args!;
    expect(ids).toEqual([80]);
    expect(Object.keys(values)).toEqual(["narration"]);
    expect(values.narration).toContain("Renamed");
  });

  it("ties the invoice to the note's task through a settable field when the server has one", async () => {
    await db.addNote(makeNote({ id: "iv-3" }));
    await linkTask(db, "iv-3", 10);
    const fetchMock = server({ tieField: "x_task_id" });
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("iv-3", CONFIG_ID, "invoice", { ...INVOICE, linkKind: "task" });
    await svc.pushNote(CREDS, "iv-3", { userInitiated: true });
    const values = sent(fetchMock, "account.move", "create")[0].body.params.args![0];
    expect(values.x_task_id).toBe(10);
    expect(values).not.toHaveProperty("x_computed_task");
    expect(rpcCalls(fetchMock).some((c) => (c.body.params as any).method === "message_post")).toBe(false);
  });

  it("ties it by a message in each chatter when there is no such field", async () => {
    await db.addNote(makeNote({ id: "iv-4" }));
    await linkTask(db, "iv-4", 10);
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("iv-4", CONFIG_ID, "invoice", { ...INVOICE, linkKind: "task" });
    await svc.pushNote(CREDS, "iv-4", { userInitiated: true });
    const onInvoice = sent(fetchMock, "account.move", "message_post")[0];
    const onTask = sent(fetchMock, "project.task", "message_post")[0];
    expect(onInvoice.body.params.args).toEqual([[800]]);
    expect((onInvoice.body.params as any).kwargs.body).toContain('data-oe-model="project.task" data-oe-id="10"');
    expect(onTask.body.params.args).toEqual([[10]]);
    expect((onTask.body.params as any).kwargs.body).toContain('data-oe-model="account.move" data-oe-id="800"');
    expect((await db.findNoteLink("iv-4", CONFIG_ID, "account.move", "create"))!.params).toMatchObject({ crossLinked: true });
  });

  it("keeps the invoice when the cross messages fail, with the reason", async () => {
    await db.addNote(makeNote({ id: "iv-5" }));
    await linkTask(db, "iv-5", 10);
    vi.stubGlobal("fetch", server({ postError: true }));
    await svc.setTarget("iv-5", CONFIG_ID, "invoice", { ...INVOICE, linkKind: "task" });
    await expect(svc.pushNote(CREDS, "iv-5", { userInitiated: true })).resolves.toBeUndefined();
    const link = (await db.findNoteLink("iv-5", CONFIG_ID, "account.move", "create"))!;
    expect(link.resId).toBe(800);
    expect(link.params).toMatchObject({ crossLinked: false, crossError: expect.stringContaining("nope") });
  });

  it("waits for the task it is tied to when both are created together", async () => {
    await db.addNote(makeNote({ id: "iv-6" }));
    const task = (await svc.setTarget("iv-6", CONFIG_ID, "task", { projectId: null }))!;
    const invoice = (await svc.setTarget("iv-6", CONFIG_ID, "invoice", { ...INVOICE, linkKind: "task" }))!;
    expect(invoice.dependsOn).toBe(task.id);
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "iv-6", { userInitiated: true });
    expect(sent(fetchMock, "project.task", "message_post")[0].body.params.args).toEqual([[900]]);
  });

  it("blocks an invoice whose partner is gone, and one the server refuses", async () => {
    await db.addNote(makeNote({ id: "iv-7" }));
    vi.stubGlobal("fetch", server());
    await svc.setTarget("iv-7", CONFIG_ID, "invoice", { ...INVOICE, partnerId: 99 });
    const gone = await svc.pushNote(CREDS, "iv-7", { userInitiated: true }).catch((e) => e);
    expect(gone).toMatchObject({ reason: "partner_missing", opKind: INVOICE_CREATE });

    await db.addNote(makeNote({ id: "iv-8" }));
    vi.stubGlobal("fetch", server({ createError: "odoo.exceptions.ValidationError" }));
    await svc.setTarget("iv-8", CONFIG_ID, "invoice", INVOICE);
    const refused = await svc.pushNote(CREDS, "iv-8", { userInitiated: true }).catch((e) => e);
    expect(refused).toMatchObject({ reason: "refused" });
    expect(await svc.targetState("iv-8", CONFIG_ID, "invoice")).toMatchObject({ state: "choose", reason: "refused", target: { ref: "PO-4" } });
  });

  it("does not create an invoice before the task it is tied to, which waits for its project", async () => {
    await db.addNote(makeNote({ id: "iv-10" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("iv-10", CONFIG_ID, "task", "later");
    await svc.setTarget("iv-10", CONFIG_ID, "invoice", { ...INVOICE, linkKind: "task" });
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
    await svc.syncAll(CREDS, undefined, { force: true });
    const err = await svc.pushNote(CREDS, "iv-10", { userInitiated: true }).catch((e) => e);
    expect(err).toMatchObject({ reason: "incomplete" });
    expect(sent(fetchMock, "account.move", "create")).toHaveLength(0);

    await svc.setTarget("iv-10", CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, "iv-10", { userInitiated: true });
    expect(sent(fetchMock, "account.move", "create")).toHaveLength(1);
    expect(sent(fetchMock, "project.task", "message_post")[0].body.params.args).toEqual([[900]]);
  });

  it("counts as not due an invoice queued before the task it is tied to", async () => {
    await db.addNote(makeNote({ id: "iv-15" }));
    const invoice = (await svc.setTarget("iv-15", CONFIG_ID, "invoice", { ...INVOICE, linkKind: "task" }))!;
    expect(invoice.dependsOn).toBeNull();
    await svc.setTarget("iv-15", CONFIG_ID, "task", "later");
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
  });

  it("ties an invoice found again after a lost create, posting only the messages missing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await db.addNote(makeNote({ id: "iv-11" }));
    await linkTask(db, "iv-11", 10);
    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      if ((body.params as any).method === "create") throw new TypeError("Failed to fetch");
      return { result: (body.params as any).method === "fields_get" ? {} : [] };
    }));
    await svc.setTarget("iv-11", CONFIG_ID, "invoice", { ...INVOICE, partnerId: null, linkKind: "task" });
    await svc.pushNote(CREDS, "iv-11", { userInitiated: true }).catch(() => {});
    afterQuietWindow();
    const fetchMock = server({ markerHits: [811] });
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "iv-11", { userInitiated: true });
    expect(sent(fetchMock, "account.move", "create")).toHaveLength(0);
    expect(sent(fetchMock, "mail.message", "search_count")).toHaveLength(2);
    expect(sent(fetchMock, "account.move", "message_post")[0].body.params.args).toEqual([[811]]);
    expect((await db.findNoteLink("iv-11", CONFIG_ID, "account.move", "create"))!.params).toMatchObject({ crossLinked: true });

    await db.addNote(makeNote({ id: "iv-12" }));
    await linkTask(db, "iv-12", 10);
    vi.stubGlobal("fetch", server({ markerHits: [812], posted: 1 }));
    await svc.setTarget("iv-12", CONFIG_ID, "invoice", { ...INVOICE, partnerId: null, linkKind: "task" });
    const already = server({ markerHits: [812], posted: 1 });
    vi.stubGlobal("fetch", already);
    const op = (await svc.targetState("iv-12", CONFIG_ID, "invoice")) as any;
    await svc.pushNote(CREDS, "iv-12", { userInitiated: true, adopt: { kind: "invoice", resId: 812 } });
    expect(op.state).toBe("queued");
    expect(rpcCalls(already).some((c) => (c.body.params as any).method === "message_post")).toBe(false);
  });

  it("leaves the price of a line to the server when none was typed, and refuses a malformed value", async () => {
    await db.addNote(makeNote({ id: "iv-13" }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("iv-13", CONFIG_ID, "invoice", { ...INVOICE, lines: [{ name: "Hour", quantity: 1, priceUnit: null, productId: 3 }] });
    await svc.pushNote(CREDS, "iv-13", { userInitiated: true });
    const line = sent(fetchMock, "account.move", "create")[0].body.params.args![0].invoice_line_ids[0][2];
    expect(line).toEqual({ name: "Hour", quantity: 1, product_id: 3 });

    await db.addNote(makeNote({ id: "iv-14" }));
    vi.stubGlobal("fetch", server({ createError: "builtins.ValueError" }));
    await svc.setTarget("iv-14", CONFIG_ID, "invoice", INVOICE);
    const err = await svc.pushNote(CREDS, "iv-14", { userInitiated: true }).catch((e) => e);
    expect(err).toMatchObject({ reason: "refused" });
  });

  it("searches its marker in the narration on a retry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await db.addNote(makeNote({ id: "iv-9" }));
    vi.stubGlobal("fetch", routeFetch((_url, body) => {
      if ((body.params as any).method === "create") throw new TypeError("Failed to fetch");
      const kwargs = (body.params as any).kwargs ?? {};
      return { result: kwargs.domain?.[0]?.[0] === "id" ? [{ id: kwargs.domain[0][2] }] : [] };
    }));
    await svc.setTarget("iv-9", CONFIG_ID, "invoice", INVOICE);
    await svc.pushNote(CREDS, "iv-9", { userInitiated: true }).catch(() => {});
    afterQuietWindow();
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "iv-9", { userInitiated: true });
    const search = rpcCalls(fetchMock).find((c) => c.body.params.model === "account.move" && c.body.params.method === "search_read")!;
    expect((search.body.params as any).kwargs.domain[0][0]).toBe("narration");
  });
});

describe("SyncService — two-way sync and conflicts", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    await db.addParamsToNoteLinks();
    await db.addNotePulledChangesColumn();
    await db.createSyncHistoryTable();
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 17 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  /**
   * A small Odoo keeping its records: create and write (tag commands 6, 4
   * and 3 included) change them, search_read reads them back by id or
   * write_date; edit() changes one as another user would.
   */
  function odoo() {
    const records: Record<string, Map<number, any>> = {
      "project.task": new Map(), "crm.lead": new Map(), "account.move": new Map(), "mail.activity": new Map(),
    };
    const tags: Record<string, Map<number, string>> = { "project.tags": new Map(), "crm.tag": new Map() };
    let nextId = 100;
    let clock = 0;
    const stamp = () => `2099-01-01 00:00:${String(++clock).padStart(2, "0")}`;
    const applyTags = (current: number[], commands: any[]): number[] => {
      let ids = [...current];
      for (const c of commands ?? []) {
        if (c[0] === 6) ids = [...c[2]];
        if (c[0] === 4 && !ids.includes(c[1])) ids.push(c[1]);
        if (c[0] === 3) ids = ids.filter((id) => id !== c[1]);
      }
      return ids;
    };
    const tagId = (model: string, name: string) => {
      for (const [id, n] of tags[model]) if (n === name) return id;
      const id = nextId++;
      tags[model].set(id, name);
      return id;
    };
    const writeValues = (rec: any, values: any) => {
      const { tag_ids, ...rest } = values;
      Object.assign(rec, rest);
      if (tag_ids) rec.tag_ids = applyTags(rec.tag_ids ?? [], tag_ids);
      rec.write_date = stamp();
    };
    const fetchMock = routeFetch((_url, body) => {
      const { model, method, args } = body.params as any;
      const kwargs = (body.params as any).kwargs ?? {};
      const domain: any[] = kwargs.domain ?? [];
      if (method === "fields_get") return { result: { name: {}, message_ids: {}, activity_ids: {} } };
      if (model === "res.partner" && method === "search_read") return { result: [{ id: 5 }] };
      if (model in tags) {
        if (method === "create") return { result: tagId(model, args[0].name) };
        if (method === "search_read") {
          const [field, , value] = domain[0];
          const rows = [...tags[model]].map(([id, name]) => ({ id, name }));
          return { result: rows.filter((r) => (field === "id" ? value.includes(r.id) : value.includes(r.name))) };
        }
      }
      if (model in records) {
        const table = records[model];
        if (method === "create") {
          const id = nextId++;
          const rec = { id, state: "01_in_progress", active: true, tag_ids: [] as number[], ...args[0] };
          rec.tag_ids = applyTags([], args[0].tag_ids ?? []);
          rec.write_date = stamp();
          table.set(id, rec);
          return { result: id };
        }
        if (method === "write") {
          for (const id of args[0]) if (table.has(id)) writeValues(table.get(id), args[1]);
          return { result: true };
        }
        if (method === "search_read") {
          let rows = [...table.values()];
          for (const [field, op, value] of domain) {
            if (field === "id" && op === "=") rows = rows.filter((r) => r.id === value);
            if (field === "id" && op === "in") rows = rows.filter((r) => value.includes(r.id));
            if (field === "id" && op === "not in") rows = rows.filter((r) => !value.includes(r.id));
            if (field === "write_date") rows = rows.filter((r) => r.write_date >= value);
            if (op === "ilike") rows = [];
          }
          return { result: rows.map((r) => ({ ...r })) };
        }
      }
      if (method === "message_post") return { result: 1 };
      return { result: method === "search_read" ? [] : true };
    });
    return {
      fetchMock,
      records,
      tags,
      tagId,
      edit: (model: string, id: number, values: any) => writeValues(records[model].get(id), values),
    };
  }

  /** The names of the app's tags of ids, a value no tag has as id kept as a name. */
  const tagNames = async (ids: string[]) => {
    const byId = new Map((await db.getAllTags()).map((t) => [t.id, t.name]));
    return ids.map((id) => byId.get(id) ?? id).sort();
  };

  const writes = (fetchMock: ReturnType<typeof routeFetch>, model: string) =>
    rpcCalls(fetchMock).filter((c) => c.body.params.model === model && c.body.params.method === "write")
      .map((c) => c.body.params.args![1]);

  /** A note sent once as a task: created, linked, its base set. */
  async function sentTask(server: ReturnType<typeof odoo>, id: string, over: Partial<Note> = {}) {
    await db.addNote(makeNote({ id, title: "Plan", tags: ["a"], entries: [{ id: "e", type: "text", params: { text: "First", readonly: false } } as any], ...over }));
    vi.stubGlobal("fetch", server.fetchMock);
    await svc.setTarget(id, CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, id, { userInitiated: true });
    return (await db.findNoteLink(id, CONFIG_ID, "project.task", "create"))!;
  }

  it("brings back into the note the title, text and tags changed on the server, and proposes its date", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-1");
    expect(link.params!.base).toBeTruthy();
    server.edit("project.task", link.resId, {
      name: "Plan v2", description: "<p>Second</p><p>Third</p>", tag_ids: [[4, server.tagId("project.tags", "b")]],
      date_deadline: "2026-11-05 12:00:00",
    });
    await svc.syncAll(CREDS);
    const note = (await db.getNoteById("tw-1"))!;
    expect(note.title).toBe("Plan v2");
    expect(await tagNames(note.tags)).toEqual(["a", "b"]);
    expect(note.entries.filter((e) => e.type === "text").map((e) => (e.params as any).text)).toEqual(["Second", "Third"]);
    expect(note.entries.some((e) => e.type === "date")).toBe(false);
    const [proposal] = await svc.dateProposals("tw-1");
    expect(proposal).toMatchObject({ linkId: link.id, configId: CONFIG_ID, to: "2026-11-05" });
    expect((await db.getNotePerServerStatus("tw-1"))[CONFIG_ID]).toBe("synced");
    // Proposed again at each pull until answered; accepted, it reaches the note and is not proposed again
    await svc.syncAll(CREDS);
    expect(await svc.dateProposals("tw-1")).toHaveLength(1);
    await svc.answerDateProposal("tw-1", link.id, true);
    const day = (await db.getNoteById("tw-1"))!.entries.find((e) => e.type === "date");
    expect(new Date((day!.params as any).date).getDate()).toBe(5);
    server.fetchMock.mockClear();
    await svc.pushNote(CREDS, "tw-1", { userInitiated: true });
    await svc.syncAll(CREDS);
    expect(await svc.dateProposals("tw-1")).toEqual([]);
    expect(writes(server.fetchMock, "project.task").some((v) => "date_deadline" in v)).toBe(false);
  });

  it("takes the note's date as written when an accepted removal leaves another date entry, and sends it nowhere", async () => {
    const server = odoo();
    const day = (d: number) => ({ id: `d${d}`, type: "date", params: { date: new Date(2026, 10, d, 9).toISOString() } } as any);
    const link = await sentTask(server, "tw-rm", { entries: [day(1), { id: "e", type: "text", params: { text: "First", readonly: false } } as any, day(3)] });
    server.edit("project.task", link.resId, { date_deadline: false });
    await svc.syncAll(CREDS);
    expect((await svc.dateProposals("tw-rm")).map((p) => p.to)).toEqual([null]);
    await svc.answerDateProposal("tw-rm", link.id, true);
    server.fetchMock.mockClear();
    await svc.pushNote(CREDS, "tw-rm", { userInitiated: true });
    expect(writes(server.fetchMock, "project.task").some((v) => "date_deadline" in v)).toBe(false);
    expect(server.records["project.task"].get(link.resId).date_deadline).toBe(false);
  });

  it("sends the record's text with the accepted date line at the next push", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-line", { entries: [
      { id: "d", type: "date", params: { date: new Date(2026, 10, 1, 9).toISOString() } } as any,
      { id: "e", type: "text", params: { text: "First", readonly: false } } as any,
    ] });
    server.edit("project.task", link.resId, { date_deadline: "2026-11-09" });
    await svc.syncAll(CREDS);
    await svc.answerDateProposal("tw-line", link.id, true);
    expect((await db.getNotePerServerStatus("tw-line"))[CONFIG_ID]).toBe("pending");
    await svc.syncAll(CREDS);
    const record = server.records["project.task"].get(link.resId);
    expect(record.description).toContain(new Date(2026, 10, 9, 9).toISOString().slice(0, 10));
    expect(record.date_deadline).toBe("2026-11-09");
  });

  it("proposes nothing for a deadline the app's calendar just wrote, the note keeping its date", async () => {
    const server = odoo();
    vi.stubGlobal("fetch", server.fetchMock);
    await db.createActivitiesCacheTable();
    await db.addNote(makeNote({ id: "tw-cal", entries: [{ id: "d", type: "date", params: { date: new Date(2026, 10, 2, 9).toISOString() } } as any] }));
    await svc.setActivity("tw-cal", CONFIG_ID, { resModel: "res.partner", resId: 5, typeId: null, deadline: "2026-11-02", userId: null });
    await svc.pushNote(CREDS, "tw-cal", { userInitiated: true });
    const link = (await db.getNoteLinks("tw-cal")).find((l) => l.kind === "activity")!;
    const activity = {
      configId: CONFIG_ID, resId: link.resId, resModel: "res.partner", recordId: 5, recordName: "x", typeId: null,
      typeName: null, summary: "", deadline: "2026-11-02", userId: 2, userName: "me", done: false, dateDone: null,
      pending: false, fetchedAt: "t",
    } as any;
    await svc.calendar.reschedule(CREDS, activity, "2026-11-20", { online: true });
    expect(server.records["mail.activity"].get(link.resId).date_deadline).toBe("2026-11-20");
    await svc.syncAll(CREDS);
    expect(await svc.dateProposals("tw-cal")).toEqual([]);
    expect(new Date(((await db.getNoteById("tw-cal"))!.entries[0].params as any).date).getDate()).toBe(2);
  });

  it("leaves a note synced when a background sync pulls a change while pushing it", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-bg");
    server.edit("project.task", link.resId, { name: "Server title" });
    await db.updateNote("tw-bg", { ...(await db.getNoteById("tw-bg"))!, pinned: true });
    await db.setNotePerServerStatus("tw-bg", CONFIG_ID, "pending");
    await svc.syncAll(CREDS);
    expect((await db.getNoteById("tw-bg"))!.title).toBe("Server title");
    expect(server.records["project.task"].get(link.resId)).toMatchObject({ name: "Server title", priority: "1" });
    expect((await db.getNotePerServerStatus("tw-bg"))[CONFIG_ID]).toBe("synced");
  });

  it("keeps the note's date when a proposed one is refused, until the server's changes again", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-1b");
    server.edit("project.task", link.resId, { date_deadline: "2026-11-05" });
    await svc.syncAll(CREDS);
    await svc.answerDateProposal("tw-1b", link.id, false);
    expect((await db.getNoteById("tw-1b"))!.entries.some((e) => e.type === "date")).toBe(false);
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    expect(await svc.dateProposals("tw-1b")).toEqual([]);
    expect(writes(server.fetchMock, "project.task")).toEqual([]);
    server.edit("project.task", link.resId, { date_deadline: "2026-11-07" });
    await svc.syncAll(CREDS);
    expect((await svc.dateProposals("tw-1b")).map((p) => p.to)).toEqual(["2026-11-07"]);
  });

  it("merges a field changed on the server with another changed in the app, writing only the app's", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-2");
    server.edit("project.task", link.resId, { name: "Server title" });
    await db.updateNote("tw-2", { ...(await db.getNoteById("tw-2"))!, pinned: true });
    await db.setNotePerServerStatus("tw-2", CONFIG_ID, "pending");
    server.fetchMock.mockClear();
    await svc.pushNote(CREDS, "tw-2", { userInitiated: true });
    expect(writes(server.fetchMock, "project.task")).toEqual([{ priority: "1" }]);
    expect(server.records["project.task"].get(link.resId)).toMatchObject({ name: "Server title", priority: "1" });
    expect((await db.getNoteById("tw-2"))!.title).toBe("Server title");
  });

  it("reports the note's files a live link left out, once each, with the servers concerned", async () => {
    const photo = { id: "p", type: "photo", params: { path: "file:///x/IMG_1.jpg" } } as any;
    const audio = { id: "a", type: "audio", params: { path: "rec-2.aac" } } as any;
    await db.addNote(makeNote({ id: "sk-1", entries: [photo, audio] }));
    const link = (id: string, configId: string, remoteState: string, skipped: Record<string, any>) => db.addNoteLink({
      id, noteId: "sk-1", configId, model: "project.task", resId: 1, kind: "create", remoteState,
      createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null, params: { attachmentsSkipped: skipped },
    } as any);
    await link("l1", CONFIG_ID, "ok", { p: 3 * 1024 * 1024, gone: "missing" });
    await link("l2", OTHER_CONFIG_ID, "ok", { p: 3 * 1024 * 1024, a: "refused" });
    await link("l3", OLD_DB_CONFIG_ID, "deleted", { a: "missing" });
    const files = await svc.skippedFiles("sk-1");
    expect(files).toEqual([
      { entryId: "p", name: "IMG_1.jpg", reason: 3 * 1024 * 1024, configIds: [CONFIG_ID, OTHER_CONFIG_ID] },
      { entryId: "a", name: "rec-2.aac", reason: "refused", configIds: [OTHER_CONFIG_ID] },
    ]);
  });

  it("names the note's files not yet sent to a record or message that takes them", async () => {
    const photo = { id: "p", type: "photo", params: { path: "file:///x/IMG_1.jpg" } } as any;
    const audio = { id: "a", type: "audio", params: { path: "rec-2.aac" } } as any;
    const video = { id: "v", type: "video", params: { path: "file:///x/VID_3.mp4" } } as any;
    await db.addNote(makeNote({ id: "us-1", entries: [photo, audio, video] }));
    const link = (id: string, kind: string, remoteState: string, params: Record<string, any>) => db.addNoteLink({
      id, noteId: "us-1", configId: CONFIG_ID, model: "project.task", resId: 1, kind, remoteState,
      createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null, params,
    } as any);
    await link("u1", "create", "ok", { attachments: { p: { id: 1, path: "file:///x/IMG_1.jpg" } }, attachmentsSkipped: { v: 99 } });
    await link("u2", "activity", "ok", {});
    await link("u3", "create", "deleted", {});
    expect(await svc.unsentFiles("us-1")).toEqual(["rec-2.aac"]);
  });

  describe("pushEach", () => {
    const credsOf: Record<string, SyncCredentials> = { [CONFIG_ID]: CREDS, [OTHER_CONFIG_ID]: OTHER_CREDS };

    /** A note sent as a task to two servers, each a fake Odoo of its own. */
    async function sentToTwo(id: string) {
      await addApp(db, OTHER_CREDS);
      await SecureStoragePlugin.set({
        key: syncSessionKey(OTHER_CREDS),
        value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 17 }),
      });
      const a = odoo();
      const b = odoo();
      vi.stubGlobal("fetch", vi.fn((url: string, opts: any) => (url.startsWith(OTHER_CREDS.odooUrl) ? b : a).fetchMock(url, opts)));
      await db.addNote(makeNote({ id, title: "Plan", entries: [{ id: "e", type: "text", params: { text: "First", readonly: false } } as any] }));
      for (const configId of [CONFIG_ID, OTHER_CONFIG_ID]) {
        await svc.setTarget(id, configId, "task", { projectId: null });
        await svc.pushNote(credsOf[configId], id, { userInitiated: true });
      }
      const resId = async (configId: string) => (await db.findNoteLink(id, configId, "project.task", "create"))!.resId;
      return { a, b, resA: await resId(CONFIG_ID), resB: await resId(OTHER_CONFIG_ID) };
    }

    it("pushes again a server pushed before another whose pull changed the note", async () => {
      const { a, b, resA, resB } = await sentToTwo("pe-1");
      b.edit("project.task", resB, { name: "Plan from B" });
      const pushed: string[] = [];
      await svc.pushEach("pe-1", [CONFIG_ID, OTHER_CONFIG_ID], async (configId) => {
        pushed.push(configId);
        await svc.pushNote(credsOf[configId], "pe-1", { userInitiated: true });
        return true;
      });
      expect(a.records["project.task"].get(resA).name).toBe("Plan from B");
      expect(await db.getNotePerServerStatus("pe-1")).toEqual({ [CONFIG_ID]: "synced", [OTHER_CONFIG_ID]: "synced" });
      expect(pushed).toEqual([CONFIG_ID, OTHER_CONFIG_ID, CONFIG_ID, OTHER_CONFIG_ID]);
    });

    it("sends an accepted server date to the note's other servers, not back to its own", async () => {
      const { a, b, resA, resB } = await sentToTwo("pe-4");
      b.edit("project.task", resB, { date_deadline: "2026-11-05" });
      await svc.pullNotes(OTHER_CREDS, new Date(0));
      const [proposal] = await svc.dateProposals("pe-4");
      await svc.answerDateProposal("pe-4", proposal.linkId, true);
      expect(await db.getNotePerServerStatus("pe-4")).toMatchObject({ [CONFIG_ID]: "pending" });
      b.fetchMock.mockClear();
      await svc.pushEach("pe-4", [CONFIG_ID, OTHER_CONFIG_ID], async (configId) => {
        await svc.pushNote(credsOf[configId], "pe-4", { userInitiated: true });
        return true;
      });
      expect(String(a.records["project.task"].get(resA).date_deadline)).toContain("2026-11-05");
      expect(writes(b.fetchMock, "project.task").some((v) => "date_deadline" in v)).toBe(false);
    });

    it("pushes each server once when the note does not change", async () => {
      await sentToTwo("pe-2");
      const pushed: string[] = [];
      await svc.pushEach("pe-2", [CONFIG_ID, OTHER_CONFIG_ID], async (configId) => {
        pushed.push(configId);
        await svc.pushNote(credsOf[configId], "pe-2", { userInitiated: true });
        return true;
      });
      expect(pushed).toEqual([CONFIG_ID, OTHER_CONFIG_ID]);
    });

    it("does not push again a server whose push did not end normally", async () => {
      const { b, resB } = await sentToTwo("pe-3");
      b.edit("project.task", resB, { name: "Plan from B" });
      const pushed: string[] = [];
      await svc.pushEach("pe-3", [CONFIG_ID, OTHER_CONFIG_ID], async (configId) => {
        pushed.push(configId);
        await svc.pushNote(credsOf[configId], "pe-3", { userInitiated: true });
        return configId !== CONFIG_ID;
      });
      expect(pushed).toEqual([CONFIG_ID, OTHER_CONFIG_ID, OTHER_CONFIG_ID]);
    });
  });

  it("stops on a field changed on both sides, then sends the version kept", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-3");
    server.edit("project.task", link.resId, { name: "Theirs" });
    await db.updateNote("tw-3", { ...(await db.getNoteById("tw-3"))!, title: "Mine" });
    await db.setNotePerServerStatus("tw-3", CONFIG_ID, "pending");
    server.fetchMock.mockClear();
    await expect(svc.pushNote(CREDS, "tw-3", { userInitiated: true })).rejects.toBeInstanceOf(SyncConflictError);
    expect(writes(server.fetchMock, "project.task")).toEqual([]);
    expect((await db.getNoteSyncInfo("tw-3")).syncStatus).toBe("conflict");
    const [conflict] = await svc.conflictsOf("tw-3");
    expect(conflict.fields).toEqual({ title: { mine: "Mine", theirs: "Theirs" } });
    expect(await svc.pendingNoteIds(CONFIG_ID)).not.toContain("tw-3");

    await svc.resolveConflict("tw-3", conflict.linkId, { title: "mine" });
    expect(await svc.conflictsOf("tw-3")).toEqual([]);
    await svc.pushNote(CREDS, "tw-3", { userInitiated: true });
    expect(server.records["project.task"].get(link.resId).name).toBe("Mine");
    expect((await db.getNoteSyncInfo("tw-3")).syncStatus).toBe("synced");
  });

  it("takes the server's version of a conflict when chosen", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-4");
    server.edit("project.task", link.resId, { name: "Theirs" });
    await db.updateNote("tw-4", { ...(await db.getNoteById("tw-4"))!, title: "Mine" });
    await svc.syncAll(CREDS);
    const [conflict] = await svc.conflictsOf("tw-4");
    await svc.resolveConflict("tw-4", conflict.linkId, { title: "theirs" });
    expect((await db.getNoteById("tw-4"))!.title).toBe("Theirs");
    server.fetchMock.mockClear();
    await svc.pushNote(CREDS, "tw-4", { userInitiated: true });
    expect(writes(server.fetchMock, "project.task")).toEqual([]);
  });

  it("gives each conflicting field's base, the app's and the server's", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-c1");
    server.edit("project.task", link.resId, { name: "Theirs" });
    await db.updateNote("tw-c1", { ...(await db.getNoteById("tw-c1"))!, title: "Mine" });
    await svc.syncAll(CREDS);
    const [conflict] = await svc.conflictsOf("tw-c1");
    expect(conflict.base).toEqual({ title: { mine: "Plan", theirs: "Plan" } });
  });

  it("gives the note's value now as mine, an edit made since the conflict included", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-c5");
    server.edit("project.task", link.resId, { name: "Theirs" });
    await db.updateNote("tw-c5", { ...(await db.getNoteById("tw-c5"))!, title: "Mine" });
    await svc.syncAll(CREDS);
    expect((await svc.conflictsOf("tw-c5"))[0].fields).toEqual({ title: { mine: "Mine", theirs: "Theirs" } });
    // Typed again while the conflict waits: the sheet shows that, not the pull's copy
    await db.updateNote("tw-c5", { ...(await db.getNoteById("tw-c5"))!, title: "Mine, edited" });
    const [conflict] = await svc.conflictsOf("tw-c5");
    expect(conflict.fields).toEqual({ title: { mine: "Mine, edited", theirs: "Theirs" } });
    await svc.resolveConflict("tw-c5", conflict.linkId, { title: "mine" }, { title: "Theirs" });
    await svc.pushNote(CREDS, "tw-c5", { userInitiated: true });
    expect(server.records["project.task"].get(link.resId).name).toBe("Mine, edited");
  });

  it("refuses a resolution whose server value changed since it was shown, writing nothing", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-c2");
    server.edit("project.task", link.resId, { name: "Theirs" });
    await db.updateNote("tw-c2", { ...(await db.getNoteById("tw-c2"))!, title: "Mine" });
    await svc.syncAll(CREDS);
    const [shown] = await svc.conflictsOf("tw-c2");
    // A pull while the choice is on screen rewrites the conflict with the newer value,
    // and says so though the note itself does not change
    server.edit("project.task", link.resId, { name: "Theirs again" });
    const pulled: string[] = [];
    svc.onNotePulled = (id) => pulled.push(id);
    await svc.syncAll(CREDS);
    expect(pulled).toEqual(["tw-c2"]);
    const before = await db.getNoteLinks("tw-c2");
    await expect(svc.resolveConflict("tw-c2", shown.linkId, { title: "theirs" }, { title: "Theirs" }))
      .rejects.toBeInstanceOf(ConflictChangedError);
    expect((await db.getNoteById("tw-c2"))!.title).toBe("Mine");
    expect(await db.getNoteLinks("tw-c2")).toEqual(before);
    expect((await db.getNotePerServerStatus("tw-c2"))[CONFIG_ID]).toBe("conflict");

    const [fresh] = await svc.conflictsOf("tw-c2");
    expect(fresh.fields).toEqual({ title: { mine: "Mine", theirs: "Theirs again" } });
    await svc.resolveConflict("tw-c2", fresh.linkId, { title: "theirs" }, { title: "Theirs again" });
    expect((await db.getNoteById("tw-c2"))!.title).toBe("Theirs again");
    expect(await svc.conflictsOf("tw-c2")).toEqual([]);
  });

  it("refuses a resolution shown for a conflict that is gone, or that gained a field", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-c3");
    server.edit("project.task", link.resId, { name: "Theirs" });
    await db.updateNote("tw-c3", { ...(await db.getNoteById("tw-c3"))!, title: "Mine" });
    await svc.syncAll(CREDS);
    const [shown] = await svc.conflictsOf("tw-c3");
    // A field the user has not seen joins the conflict
    const params = (await db.getNoteLinks("tw-c3"))[0].params!;
    await db.setNoteLinkParams(shown.linkId, {
      ...params, conflict: { fields: { ...params.conflict.fields, pinned: { mine: false, theirs: true } } },
    });
    await expect(svc.resolveConflict("tw-c3", shown.linkId, { title: "mine" }, { title: "Theirs" }))
      .rejects.toBeInstanceOf(ConflictChangedError);
    await db.setNoteLinkParams(shown.linkId, { ...params, conflict: null });
    await expect(svc.resolveConflict("tw-c3", shown.linkId, { title: "mine" }, { title: "Theirs" }))
      .rejects.toBeInstanceOf(ConflictChangedError);
  });

  it("keeps a server in conflict when the note is edited in the app", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-c4");
    server.edit("project.task", link.resId, { name: "Theirs" });
    await db.updateNote("tw-c4", { ...(await db.getNoteById("tw-c4"))!, title: "Mine" });
    await svc.syncAll(CREDS);
    expect((await db.getNotePerServerStatus("tw-c4"))[CONFIG_ID]).toBe("conflict");
    const notes = new NoteService(new EventBus(), db);
    const note = (await db.getNoteById("tw-c4"))!;
    await notes.crud.edit("tw-c4", { ...note, title: "Mine 2" });
    expect((await db.getNotePerServerStatus("tw-c4"))[CONFIG_ID]).toBe("conflict");
    const edited = (await db.getNoteById("tw-c4"))!;
    await notes.crud.editSince("tw-c4", { ...edited, done: true }, edited);
    expect((await db.getNotePerServerStatus("tw-c4"))[CONFIG_ID]).toBe("conflict");
    expect((await db.getNoteSyncInfo("tw-c4")).syncStatus).toBe("conflict");
  });

  it("says how many of the note's records on the server hold a conflict after « Ramener »", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-c5");
    expect(await svc.pullNote(CREDS, "tw-c5")).toMatchObject({ conflicts: 0 });
    server.edit("project.task", link.resId, { name: "Theirs" });
    await db.updateNote("tw-c5", { ...(await db.getNoteById("tw-c5"))!, title: "Mine" });
    await db.setNotePerServerStatus("tw-c5", CONFIG_ID, "pending");
    expect(await svc.pullNote(CREDS, "tw-c5")).toEqual({ changed: false, read: 1, conflicts: 1 });
  });

  it("adds and removes only the app's tags, leaving those others set", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-5", { tags: ["a", "b"] });
    server.edit("project.task", link.resId, { tag_ids: [[4, server.tagId("project.tags", "theirs")]] });
    await svc.syncAll(CREDS);
    // The pull turned every tag into the app's own; "b" is removed, "c" added
    const tagged = (await db.getNoteById("tw-5"))!;
    const idOf = async (name: string) => (await db.getAllTags()).find((t) => t.name === name)!.id;
    await db.updateNote("tw-5", { ...tagged, tags: [await idOf("a"), "c", await idOf("theirs")] });
    await db.setNotePerServerStatus("tw-5", CONFIG_ID, "pending");
    server.fetchMock.mockClear();
    await svc.pushNote(CREDS, "tw-5");
    const [values] = writes(server.fetchMock, "project.task");
    expect(values.tag_ids.map((c: any[]) => c[0]).sort()).toEqual([3, 4]);
    const names = server.records["project.task"].get(link.resId).tag_ids.map((id: number) => server.tags["project.tags"].get(id)).sort();
    expect(names).toEqual(["a", "c", "theirs"]);
  });

  it("writes a task's state only when done changes in the app, keeping one another user set", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-6");
    server.edit("project.task", link.resId, { state: "03_approved" });
    await svc.syncAll(CREDS);
    await db.updateNote("tw-6", { ...(await db.getNoteById("tw-6"))!, title: "Renamed" });
    await db.setNotePerServerStatus("tw-6", CONFIG_ID, "pending");
    await svc.pushNote(CREDS, "tw-6");
    expect(server.records["project.task"].get(link.resId)).toMatchObject({ name: "Renamed", state: "03_approved" });
    await db.updateNote("tw-6", { ...(await db.getNoteById("tw-6"))!, done: true });
    await db.setNotePerServerStatus("tw-6", CONFIG_ID, "pending");
    await svc.pushNote(CREDS, "tw-6");
    expect(server.records["project.task"].get(link.resId).state).toBe("1_done");
  });

  it("brings back an opportunity's, an invoice's and an activity's changes", async () => {
    const server = odoo();
    vi.stubGlobal("fetch", server.fetchMock);
    await db.addNote(makeNote({ id: "tw-7", title: "Deal" }));
    await svc.setTarget("tw-7", CONFIG_ID, "lead", { partnerId: null });
    await svc.pushNote(CREDS, "tw-7", { userInitiated: true });
    const lead = (await db.findNoteLink("tw-7", CONFIG_ID, "crm.lead", "create"))!;
    server.edit("crm.lead", lead.resId, { name: "Deal 2", tag_ids: [[4, server.tagId("crm.tag", "hot")]] });

    await db.addNote(makeNote({ id: "tw-8", title: "Bill" }));
    await svc.setTarget("tw-8", CONFIG_ID, "invoice", {
      moveType: "out_invoice", partnerId: null, invoiceDate: null, ref: null, lines: [], extra: {}, linkKind: null,
    });
    await svc.pushNote(CREDS, "tw-8", { userInitiated: true });
    const invoice = (await db.findNoteLink("tw-8", CONFIG_ID, "account.move", "create"))!;
    server.edit("account.move", invoice.resId, { narration: "<p><b>Bill 2</b></p><p>Net 30</p>" });

    await svc.syncAll(CREDS);
    const deal = (await db.getNoteById("tw-7"))!;
    expect(deal.title).toBe("Deal 2");
    expect(await tagNames(deal.tags)).toEqual(["hot"]);
    const bill = (await db.getNoteById("tw-8"))!;
    expect(bill.title).toBe("Bill 2");
    expect(bill.entries.map((e) => (e.params as any).text)).toEqual(["Net 30"]);
  });

  it("brings back an activity's summary, note and deadline, and its archiving as done", async () => {
    const server = odoo();
    vi.stubGlobal("fetch", server.fetchMock);
    await db.addNote(makeNote({ id: "tw-9", title: "Call" }));
    await svc.setActivity("tw-9", CONFIG_ID, {
      resModel: "res.partner", resId: 5, typeId: null, deadline: "2026-11-02", userId: null,
    });
    await svc.pushNote(CREDS, "tw-9", { userInitiated: true });
    const link = (await db.getNoteLinks("tw-9")).find((l) => l.kind === "activity")!;
    expect(link.params!.base.remote.date).toBe("2026-11-02");
    server.edit("mail.activity", link.resId, { summary: "Call back", date_deadline: "2026-11-09" });
    await svc.syncAll(CREDS);
    expect((await db.getNoteById("tw-9"))!.title).toBe("Call back");
    await svc.answerDateProposal("tw-9", link.id, true);
    const n = (await db.getNoteById("tw-9"))!;
    const date = n.entries.find((e) => e.type === "date");
    expect(new Date((date!.params as any).date).getDate()).toBe(9);
    server.edit("mail.activity", link.resId, { active: false });
    await svc.syncAll(CREDS);
    expect((await db.getNoteLinks("tw-9")).find((l) => l.kind === "activity")!.remoteState).toBe("done");
  });

  it("keeps one pull cursor per model, so a record written during another model's pull is not skipped", async () => {
    const server = odoo();
    const task = await sentTask(server, "tw-11");
    await db.addNote(makeNote({ id: "tw-12", title: "Deal" }));
    await svc.setTarget("tw-12", CONFIG_ID, "lead", { partnerId: null });
    await svc.pushNote(CREDS, "tw-12", { userInitiated: true });
    const lead = (await db.findNoteLink("tw-12", CONFIG_ID, "crm.lead", "create"))!;
    await svc.syncAll(CREDS);
    server.edit("project.task", task.resId, { name: "Moved on" });
    await svc.syncAll(CREDS);
    // Written while the task was read, with a write_date before the task's cursor
    server.edit("crm.lead", lead.resId, { name: "Deal 2" });
    const taskStamp: string = server.records["project.task"].get(task.resId).write_date;
    server.records["crm.lead"].get(lead.resId).write_date = taskStamp.replace(/(\d\d)$/, (n) => `${String(Number(n) - 1).padStart(2, "0")}.5`);
    await svc.syncAll(CREDS);
    expect((await db.getNoteById("tw-12"))!.title).toBe("Deal 2");
  });

  it("sends a tag's name, not the app's id of it", async () => {
    const server = odoo();
    await db.addTag({ id: "tag-uuid-1", name: "urgent", color: "#000" });
    const link = await sentTask(server, "tw-13", { tags: ["tag-uuid-1"] });
    const names = server.records["project.task"].get(link.resId).tag_ids.map((id: number) => server.tags["project.tags"].get(id));
    expect(names).toEqual(["urgent"]);
  });

  it("writes a task's date so it reads back as the same day, and clears an opportunity's", async () => {
    const server = odoo();
    const evening = new Date(2026, 10, 5, 21, 30).toISOString();
    const link = await sentTask(server, "tw-14", { entries: [{ id: "d", type: "date", params: { date: evening } } as any] });
    const sentDate: string = server.records["project.task"].get(link.resId).date_deadline;
    expect(sentDate).toBe(evening.slice(0, 19).replace("T", " "));
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    const date = (await db.getNoteById("tw-14"))!.entries.find((e) => e.type === "date")!;
    expect((date.params as any).date).toBe(evening);

    await db.addNote(makeNote({ id: "tw-15", entries: [{ id: "d", type: "date", params: { date: evening } } as any] }));
    await svc.setTarget("tw-15", CONFIG_ID, "lead", { partnerId: null });
    await svc.pushNote(CREDS, "tw-15", { userInitiated: true });
    const lead = (await db.findNoteLink("tw-15", CONFIG_ID, "crm.lead", "create"))!;
    await db.updateNote("tw-15", { ...(await db.getNoteById("tw-15"))!, entries: [] });
    await db.setNotePerServerStatus("tw-15", CONFIG_ID, "pending");
    await svc.pushNote(CREDS, "tw-15");
    expect(server.records["crm.lead"].get(lead.resId).date_deadline).toBe(false);
    await svc.syncAll(CREDS);
    expect((await db.getNoteById("tw-15"))!.entries).toEqual([]);
  });

  it("never sends an activity's deadline, and does not stay pending for it", async () => {
    const server = odoo();
    vi.stubGlobal("fetch", server.fetchMock);
    await db.addNote(makeNote({ id: "tw-16", entries: [{ id: "d", type: "date", params: { date: new Date(2026, 10, 5, 9).toISOString() } } as any] }));
    await svc.setActivity("tw-16", CONFIG_ID, { resModel: "res.partner", resId: 5, typeId: null, deadline: "2026-11-02", userId: null });
    await svc.pushNote(CREDS, "tw-16", { userInitiated: true });
    await svc.syncAll(CREDS);
    expect((await db.getNotePerServerStatus("tw-16"))[CONFIG_ID]).toBe("synced");
    expect(await svc.hasDueWork(CONFIG_ID)).toBe(false);
    await db.updateNote("tw-16", { ...(await db.getNoteById("tw-16"))!, entries: [] });
    await db.setNotePerServerStatus("tw-16", CONFIG_ID, "pending");
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    for (const values of writes(server.fetchMock, "mail.activity")) expect(values).not.toHaveProperty("date_deadline");
    // The note's date changed, the activity's deadline did not: nothing left to send
    expect((await db.getNotePerServerStatus("tw-16"))[CONFIG_ID]).toBe("synced");
    // And a deadline moved on the server while the note's date changed is no conflict
    const link = (await db.getNoteLinks("tw-16")).find((l) => l.kind === "activity")!;
    server.edit("mail.activity", link.resId, { date_deadline: "2026-11-20" });
    await db.updateNote("tw-16", { ...(await db.getNoteById("tw-16"))!, entries: [
      { id: "d2", type: "date", params: { date: new Date(2026, 10, 12, 9).toISOString() } } as any,
    ] });
    await db.setNotePerServerStatus("tw-16", CONFIG_ID, "pending");
    await svc.syncAll(CREDS);
    // The deadline only comes back, proposed: the note keeps its date until the user takes it
    expect(new Date(((await db.getNoteById("tw-16"))!.entries[0].params as any).date).getDate()).toBe(12);
    expect((await svc.dateProposals("tw-16")).map((p) => p.to)).toEqual(["2026-11-20"]);
    expect(await svc.conflictsOf("tw-16")).toEqual([]);
  });

  it("does not take an activity's deadline as a server change on a link with no base", async () => {
    const server = odoo();
    vi.stubGlobal("fetch", server.fetchMock);
    const day = new Date(2026, 10, 5, 9).toISOString();
    server.records["mail.activity"].set(60, { id: 60, summary: "Call", note: "", date_deadline: "2026-11-02", active: true, write_date: "2099-01-01 00:00:00" });
    await db.addNote(makeNote({ id: "tw-17", title: "Call", entries: [{ id: "d", type: "date", params: { date: day } } as any] }));
    await db.addNoteLink({
      id: "lk-17", noteId: "tw-17", configId: CONFIG_ID, model: "mail.activity", resId: 60, kind: "activity",
      remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: "2026-01-01T00:00:00.000Z",
    });
    await svc.syncAll(CREDS);
    expect(((await db.getNoteById("tw-17"))!.entries[0].params as any).date).toBe(day);
  });

  it("keeps the note in conflict while a link holds one, whatever writes the server's status", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-18");
    server.edit("project.task", link.resId, { name: "Theirs" });
    await db.updateNote("tw-18", { ...(await db.getNoteById("tw-18"))!, title: "Mine" });
    await db.setNotePerServerStatus("tw-18", CONFIG_ID, "pending");
    const result = await svc.syncAll(CREDS);
    expect(result.errors).toEqual([]);
    expect((await db.getNoteSyncInfo("tw-18")).syncStatus).toBe("conflict");
    // An edit, or another record's push, writes "pending" or "synced" there
    await db.setNotePerServerStatus("tw-18", CONFIG_ID, "synced");
    expect(await db.refreshNoteSyncStatus("tw-18")).toBe("conflict");
  });

  it("writes a media change alone, and a date change does not touch the text", async () => {
    const server = odoo();
    const link = await sentTask(server, "tw-19");
    await db.updateNote("tw-19", { ...(await db.getNoteById("tw-19"))!, entries: [
      ...(await db.getNoteById("tw-19"))!.entries, { id: "p", type: "photo", params: { path: "p.jpg" } } as any,
    ] });
    await db.setNotePerServerStatus("tw-19", CONFIG_ID, "pending");
    server.fetchMock.mockClear();
    await svc.pushNote(CREDS, "tw-19");
    expect(Object.keys(writes(server.fetchMock, "project.task")[0])).toEqual(["description"]);
    // The server changes the text while the app changes the date: no conflict
    server.edit("project.task", link.resId, { description: server.records["project.task"].get(link.resId).description.replace("First", "Edited") });
    await db.updateNote("tw-19", { ...(await db.getNoteById("tw-19"))!, entries: [
      { id: "d", type: "date", params: { date: new Date(2026, 10, 5, 9).toISOString() } } as any,
      ...(await db.getNoteById("tw-19"))!.entries,
    ] });
    await db.setNotePerServerStatus("tw-19", CONFIG_ID, "pending");
    await svc.pushNote(CREDS, "tw-19", { userInitiated: true });
    expect(await svc.conflictsOf("tw-19")).toEqual([]);
    expect((await db.getNoteById("tw-19"))!.entries.some((e) => e.type === "text" && (e.params as any).text === "Edited")).toBe(true);
  });

  /** A finished track entry, rendered as one « 🗺️ Trace » line (see buildHtml). */
  const trackEntry = (id: string) => ({
    id, type: "track",
    params: {
      name: "Walk", state: "done", startedAt: 1_000, endedAt: 3_726_000, distanceM: 12_345.6,
      elapsedS: 3725, movingS: 3600, pointCount: 900, bbox: [20, 10, 20.1, 10.1],
    },
  } as any);
  const textEntry = (id: string, text: string) => ({ id, type: "text", params: { text, readonly: false } } as any);
  const mamanEntry = textEntry("m", "Maman");
  /** The line the track entry renders as, once read back. */
  const TRACE = "🗺️ Trace : Walk — 12.35 km — 1:02:05";
  const entryIds = async (id: string) => (await db.getNoteById(id))!.entries.map((e) => e.id);
  const linkOf = async (id: string) => (await db.findNoteLink(id, CONFIG_ID, "project.task", "create"))!;
  /** The record's body paragraphs as the app wrote them, one per line, the marker last. */
  const bodyLines = (server: ReturnType<typeof odoo>, resId: number): string[] =>
    String(server.records["project.task"].get(resId).description).split("\n");
  /** A link's base rewritten to the form kept before the order: no order, the track line in the text. */
  const oldBase = async (id: string, text: string) => {
    const link = await linkOf(id);
    const side = (values: any) => {
      const { order: _order, ...rest } = values;
      return { ...rest, text, media: "" };
    };
    await db.setNoteLinkParams(link.id, {
      ...link.params, base: { local: side(link.params!.base.local), remote: side(link.params!.base.remote) },
    });
  };

  it("takes a paragraph moved above the track in Odoo, and writes nothing back", async () => {
    const server = odoo();
    const link = await sentTask(server, "ord-1", { entries: [trackEntry("k"), mamanEntry] });
    const [trace, maman, marker] = bodyLines(server, link.resId);
    expect(trace).toContain("🗺️ Trace");
    server.edit("project.task", link.resId, { description: [maman, trace, marker].join("\n") });
    await svc.syncAll(CREDS);
    expect(await entryIds("ord-1")).toEqual(["m", "k"]);
    expect((await db.getNoteById("ord-1"))!.entries[0]).toEqual(mamanEntry);
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    expect(writes(server.fetchMock, "project.task").some((v) => "description" in v)).toBe(false);
    expect((await db.getNotePerServerStatus("ord-1"))[CONFIG_ID]).toBe("synced");
  });

  it("an undone pull goes back to Odoo at the next sync", async () => {
    const server = odoo();
    const link = await sentTask(server, "ord-1u", { entries: [trackEntry("k"), mamanEntry] });
    const before = (await db.getNoteById("ord-1u"))!;
    const [trace, maman, marker] = bodyLines(server, link.resId);
    server.edit("project.task", link.resId, { description: [maman, trace, marker].join("\n") });
    await svc.syncAll(CREDS);
    expect(await entryIds("ord-1u")).toEqual(["m", "k"]);
    // What « Annuler » saves: the note before the pull, marked pending as any edit
    await db.updateNote("ord-1u", before);
    await db.setNotePerServerStatus("ord-1u", CONFIG_ID, "pending");
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    const description: string = writes(server.fetchMock, "project.task").filter((v) => "description" in v).at(-1)!.description;
    expect(description.indexOf("🗺️ Trace")).toBeGreaterThanOrEqual(0);
    expect(description.indexOf("🗺️ Trace")).toBeLessThan(description.indexOf("Maman"));
    expect(await entryIds("ord-1u")).toEqual(["k", "m"]);
    expect(await svc.conflictsOf("ord-1u")).toEqual([]);
    expect((await linkOf("ord-1u")).params!.base.local.order).toBe("AT");
  });

  it("sends a paragraph moved above the track on the phone", async () => {
    const server = odoo();
    await sentTask(server, "ord-2", { entries: [trackEntry("k"), mamanEntry] });
    await db.updateNote("ord-2", { ...(await db.getNoteById("ord-2"))!, entries: [mamanEntry, trackEntry("k")] });
    await db.setNotePerServerStatus("ord-2", CONFIG_ID, "pending");
    server.fetchMock.mockClear();
    await svc.pushNote(CREDS, "ord-2");
    const description: string = writes(server.fetchMock, "project.task").filter((v) => "description" in v).at(-1)!.description;
    expect(description.startsWith("<p>Maman</p>")).toBe(true);
    expect(description.split("🗺️ Trace")).toHaveLength(2);
  });

  it("upgrades a base kept before the order without counting it as a change", async () => {
    const server = odoo();
    await sentTask(server, "ord-3", { entries: [trackEntry("k"), mamanEntry] });
    await oldBase("ord-3", `${TRACE}\nMaman`);
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    await svc.syncAll(CREDS);
    expect(writes(server.fetchMock, "project.task")).toEqual([]);
    expect(await svc.conflictsOf("ord-3")).toEqual([]);
    expect(await entryIds("ord-3")).toEqual(["k", "m"]);
    const base = (await linkOf("ord-3")).params!.base;
    expect(base.local.order).toBe("AT");
    expect(base.remote.order).toBe("AT");
    expect((await db.getNotePerServerStatus("ord-3"))[CONFIG_ID]).toBe("synced");

    // A text the server changed meanwhile is taken, not turned into a conflict
    const other = await sentTask(server, "ord-3b", { entries: [trackEntry("k"), mamanEntry] });
    await oldBase("ord-3b", `${TRACE}\nMaman`);
    const [trace, maman, marker] = bodyLines(server, other.resId);
    server.edit("project.task", other.resId, { description: [trace, maman, "<p>Papa</p>", marker].join("\n") });
    await svc.syncAll(CREDS);
    expect(await svc.conflictsOf("ord-3b")).toEqual([]);
    const texts = (await db.getNoteById("ord-3b"))!.entries.filter((e) => e.type === "text").map((e) => (e.params as any).text);
    expect(texts).toEqual(["Maman", "Papa"]);
  });

  it("drops the track line copied by an earlier pull, and does not read the doubled body as a move", async () => {
    const server = odoo();
    const link = await sentTask(server, "ord-4", { entries: [trackEntry("k"), textEntry("c", TRACE), mamanEntry] });
    expect(bodyLines(server, link.resId).filter((l) => l.includes("🗺️ Trace"))).toHaveLength(2);
    await oldBase("ord-4", `${TRACE}\n${TRACE}\nMaman`);
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    const note = (await db.getNoteById("ord-4"))!;
    expect(note.entries.some((e) => e.type === "text" && String((e.params as any).text).startsWith("🗺️"))).toBe(false);
    expect(note.entries.map((e) => e.id)).toEqual(["k", "m"]);
    expect(await svc.conflictsOf("ord-4")).toEqual([]);
    // The pull comes after the run's pushes: the body is rewritten at the next one
    expect((await db.getNotePerServerStatus("ord-4"))[CONFIG_ID]).toBe("pending");
    await svc.syncAll(CREDS);
    const description: string = writes(server.fetchMock, "project.task").find((v) => "description" in v)!.description;
    expect(description.split("🗺️ Trace")).toHaveLength(2);
  });

  it("puts an order changed on both sides in conflict, settled by the server's choice", async () => {
    const server = odoo();
    const papa = textEntry("p", "Papa");
    const link = await sentTask(server, "ord-5", { entries: [trackEntry("k"), mamanEntry, papa] });
    expect(link.params!.base.local.order).toBe("ATT");
    await db.updateNote("ord-5", { ...(await db.getNoteById("ord-5"))!, entries: [mamanEntry, trackEntry("k"), papa] });
    await db.setNotePerServerStatus("ord-5", CONFIG_ID, "pending");
    const [trace, maman, papaLine, marker] = bodyLines(server, link.resId);
    server.edit("project.task", link.resId, { description: [maman, papaLine, trace, marker].join("\n") });
    await svc.syncAll(CREDS);
    const [conflict] = await svc.conflictsOf("ord-5");
    expect(conflict.fields.order).toEqual({ mine: "TAT", theirs: "TTA" });
    await svc.resolveConflict("ord-5", conflict.linkId, { order: "theirs" });
    expect(await entryIds("ord-5")).toEqual(["m", "p", "k"]);
  });

  it("an app line deleted in Odoo moves no paragraph and raises no conflict", async () => {
    const server = odoo();
    const photo = { id: "p", type: "photo", params: { path: "p.jpg" } } as any;
    const link = await sentTask(server, "ord-6", { entries: [photo, mamanEntry, trackEntry("k")] });
    expect(link.params!.base.remote.order).toBe("ATA");
    const dropPhoto = (resId: number) => server.edit("project.task", resId, {
      description: bodyLines(server, resId).filter((l) => !l.includes("📷 Photo")).join("\n"),
    });
    dropPhoto(link.resId);
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    expect(await entryIds("ord-6")).toEqual(["p", "m", "k"]);
    expect(await svc.conflictsOf("ord-6")).toEqual([]);
    expect((await linkOf("ord-6")).params!.base.remote.order).toBe("ATA");
    expect(writes(server.fetchMock, "project.task").some((v) => "description" in v)).toBe(false);
    expect((await db.getNotePerServerStatus("ord-6"))[CONFIG_ID]).toBe("synced");

    // With a paragraph added on the phone meanwhile: no order conflict, the body goes back whole
    const other = await sentTask(server, "ord-6b", { entries: [photo, mamanEntry, trackEntry("k")] });
    dropPhoto(other.resId);
    const papa = textEntry("pp", "Papa");
    await db.updateNote("ord-6b", { ...(await db.getNoteById("ord-6b"))!, entries: [photo, mamanEntry, trackEntry("k"), papa] });
    await db.setNotePerServerStatus("ord-6b", CONFIG_ID, "pending");
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    expect(await svc.conflictsOf("ord-6b")).toEqual([]);
    const description: string = writes(server.fetchMock, "project.task").filter((v) => "description" in v).at(-1)!.description;
    expect(description).toContain("📷 Photo");
    expect(description).toContain("Papa");
    expect(await entryIds("ord-6b")).toEqual(["p", "m", "k", "pp"]);
  });

  /** The record's body with paragraph inserted before the marker. */
  const withParagraph = (server: ReturnType<typeof odoo>, resId: number, paragraph: string) => {
    const lines = bodyLines(server, resId);
    return [...lines.slice(0, -1), paragraph, lines[lines.length - 1]].join("\n");
  };
  const thirdId = async (id: string) =>
    (await db.getNoteById(id))!.entries.find((e) => e.type === "text" && (e.params as any).text === "Third")!.id;

  it("keeps what a pull changed with the note, and names the note in the run's result", async () => {
    const server = odoo();
    const link = await sentTask(server, "pv-1");
    server.edit("project.task", link.resId, { description: withParagraph(server, link.resId, "<p>Third</p>") });
    const result = await svc.syncAll(CREDS);
    expect(result.pulledNoteIds).toEqual(["pv-1"]);
    const pulled = (await db.getNotePulledChanges("pv-1"))!;
    expect(pulled).toMatchObject({ added: 1 });
    expect(pulled.entryIds).toContain(await thirdId("pv-1"));
  });

  it("a pull merged by the read before the push still names the note in the run's result", async () => {
    const server = odoo();
    const link = await sentTask(server, "pv-2");
    await db.updateNote("pv-2", { ...(await db.getNoteById("pv-2"))!, title: "Plan phone" });
    await db.setNotePerServerStatus("pv-2", CONFIG_ID, "pending");
    server.edit("project.task", link.resId, { description: withParagraph(server, link.resId, "<p>Third</p>") });
    const result = await svc.syncAll(CREDS);
    // The read before the push merged it: the pull phase found nothing new
    expect(result.pulled).toBe(0);
    expect(result.pulledNoteIds).toEqual(["pv-2"]);
    expect(await db.getNotePulledChanges("pv-2")).toMatchObject({ added: 1 });
    expect(server.records["project.task"].get(link.resId).name).toBe("Plan phone");
  });

  it("counts a conflict new to the run, found by the read before a push, a conflict alone included", async () => {
    const server = odoo();
    const link = await sentTask(server, "cn-1");
    server.edit("project.task", link.resId, { name: "Server" });
    await db.updateNote("cn-1", { ...(await db.getNoteById("cn-1"))!, title: "Phone" });
    await db.setNotePerServerStatus("cn-1", CONFIG_ID, "pending");
    const result = await svc.syncAll(CREDS);
    // Nothing of the note changed: it is in conflict only
    expect(result.conflictNoteIds).toEqual(["cn-1"]);
    expect(result.pulledNoteIds).toEqual([]);
    // Found again while it waits for the user: not new
    server.edit("project.task", link.resId, { name: "Server again" });
    const again = await svc.syncAll(CREDS);
    expect(again.conflictNoteIds).toEqual([]);
    expect((await db.getNoteSyncInfo("cn-1")).syncStatus).toBe("conflict");
  });

  it("counts a conflict new to the pull phase, and a note both changed and in conflict in both lists", async () => {
    const server = odoo();
    const alone = await sentTask(server, "cn-2");
    const both = await sentTask(server, "cn-3");
    server.edit("project.task", alone.resId, { name: "Server" });
    await db.updateNote("cn-2", { ...(await db.getNoteById("cn-2"))!, title: "Phone" });
    server.edit("project.task", both.resId, {
      name: "Server", description: withParagraph(server, both.resId, "<p>Third</p>"),
    });
    await db.updateNote("cn-3", { ...(await db.getNoteById("cn-3"))!, title: "Phone" });
    const result = await svc.syncAll(CREDS);
    expect([...result.conflictNoteIds].sort()).toEqual(["cn-2", "cn-3"]);
    expect(result.pulledNoteIds).toEqual(["cn-3"]);
    expect(await thirdId("cn-3")).toBeTruthy();
  });

  it("a run that finds no conflict counts none", async () => {
    const server = odoo();
    const link = await sentTask(server, "cn-4");
    server.edit("project.task", link.resId, { name: "Server" });
    const result = await svc.syncAll(CREDS);
    expect(result.pulledNoteIds).toEqual(["cn-4"]);
    expect(result.conflictNoteIds).toEqual([]);
  });

  it("pullNotesReport names the notes a pull changed", async () => {
    const server = odoo();
    const link = await sentTask(server, "pv-3");
    server.edit("project.task", link.resId, { description: withParagraph(server, link.resId, "<p>Third</p>") });
    expect(await svc.pullNotesReport(CREDS, new Date(0))).toEqual({ updated: 1, noteIds: ["pv-3"] });
    expect(await svc.pullNotesReport(CREDS, new Date(0))).toEqual({ updated: 0, noteIds: [] });
    expect(typeof await svc.pullNotes(CREDS, new Date(0))).toBe("number");
  });

  it("an app line deleted in Odoo leaves no pulled changes", async () => {
    const server = odoo();
    const photo = { id: "p", type: "photo", params: { path: "p.jpg" } } as any;
    const link = await sentTask(server, "pv-4", { entries: [photo, mamanEntry, trackEntry("k")] });
    server.edit("project.task", link.resId, {
      description: bodyLines(server, link.resId).filter((l) => !l.includes("📷 Photo")).join("\n"),
    });
    const result = await svc.syncAll(CREDS);
    expect(result.pulledNoteIds).toEqual([]);
    expect(await db.getNotePulledChanges("pv-4")).toBeNull();
  });

  it("a date proposal alone leaves no pulled changes", async () => {
    const server = odoo();
    const link = await sentTask(server, "pv-5");
    server.edit("project.task", link.resId, { date_deadline: "2026-11-05 12:00:00" });
    const result = await svc.syncAll(CREDS);
    expect(await svc.dateProposals("pv-5")).toHaveLength(1);
    expect(result.pulledNoteIds).toEqual([]);
    expect(await db.getNotePulledChanges("pv-5")).toBeNull();
  });

  it("a duplicated app line on the server is no change", async () => {
    const server = odoo();
    const link = await sentTask(server, "pv-6", { entries: [trackEntry("k"), mamanEntry] });
    const before = (await db.getNoteById("pv-6"))!.entries;
    const [trace, maman, marker] = bodyLines(server, link.resId);
    server.edit("project.task", link.resId, { description: [trace, trace, maman, marker].join("\n") });
    const result = await svc.syncAll(CREDS);
    expect(result.pulledNoteIds).toEqual([]);
    expect(await db.getNotePulledChanges("pv-6")).toBeNull();
    expect((await db.getNoteById("pv-6"))!.entries).toEqual(before);
  });

  // ─── The pull-only run (pullDue) ───────────────────────────────────────────

  /**
   * server's fetch, its first call held until release(): a run started
   * first stays in its first request while the test queues another.
   */
  const heldFetch = (server: ReturnType<typeof odoo>) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    const fetchMock = vi.fn(async (url: string, opts: { body: string }) => {
      if (calls++ === 0) await gate;
      return server.fetchMock(url, opts);
    });
    vi.stubGlobal("fetch", fetchMock);
    return { fetchMock, release };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const sentMethods = (fetchMock: ReturnType<typeof routeFetch>) =>
    appCalls(fetchMock).map((c) => c.body.params.method)
      .filter((m) => m !== "search_read" && m !== "fields_get" && m !== "authenticate");

  it("pullDue pulls from the cursor syncAll moved, naming the notes it changed and its new conflicts", async () => {
    const server = odoo();
    const changed = await sentTask(server, "pu-1");
    const conflicted = await sentTask(server, "pu-2");
    await svc.syncAll(CREDS);
    const cursor = await db.getSyncPullCursor(CONFIG_ID);
    expect(cursor).toBeTruthy();
    server.edit("project.task", changed.resId, { name: "Server" });
    server.edit("project.task", conflicted.resId, { name: "Server" });
    await db.updateNote("pu-2", { ...(await db.getNoteById("pu-2"))!, title: "Phone" });
    server.fetchMock.mockClear();

    const result = await svc.pullDue(CREDS);
    expect(result).toMatchObject({ pushed: 0, errors: [], pulledNoteIds: ["pu-1"], conflictNoteIds: ["pu-2"] });
    const pulls = appCalls(server.fetchMock).filter((c) =>
      c.body.params.model === "project.task" && c.body.params.method === "search_read");
    expect(pulls.map((c) => (c.body.params as any).kwargs.domain[1])).toEqual([["write_date", ">=", cursor]]);
    expect(await db.getSyncPullCursor(CONFIG_ID)).toBe(server.records["project.task"].get(conflicted.resId).write_date);
    expect((await db.getNoteById("pu-1"))!.title).toBe("Server");
  });

  it("pullDue sends nothing: a note pending for the server stays pending and unsent", async () => {
    const server = odoo();
    const link = await sentTask(server, "pu-3");
    await db.updateNote("pu-3", { ...(await db.getNoteById("pu-3"))!, title: "Phone" });
    await db.setNotePerServerStatus("pu-3", CONFIG_ID, "pending");
    server.fetchMock.mockClear();

    await svc.pullDue(CREDS);
    expect(sentMethods(server.fetchMock)).toEqual([]);
    expect(server.records["project.task"].get(link.resId).name).toBe("Plan");
    expect((await db.getNoteById("pu-3"))!.title).toBe("Phone");
    expect((await db.getNotePerServerStatus("pu-3"))[CONFIG_ID]).toBe("pending");
  });

  it("pullDue waits for a syncAll running on the same server", async () => {
    const server = odoo();
    const link = await sentTask(server, "pu-4");
    server.edit("project.task", link.resId, { name: "Server" });
    const { fetchMock, release } = heldFetch(server);
    const order: string[] = [];
    const sync = svc.syncAll(CREDS).then(() => order.push("syncAll"));
    const pull = svc.pullDue(CREDS).then(() => order.push("pullDue"));
    await settle();
    // Only the held first request of syncAll has left
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([sync, pull]);
    expect(order).toEqual(["syncAll", "pullDue"]);
  });

  it("pullDue is skipped without a request when the run before it in the queue pulled within the delay", async () => {
    const server = odoo();
    const link = await sentTask(server, "pu-5");
    server.edit("project.task", link.resId, { name: "Server" });
    expect(svc.lastPullAt(CONFIG_ID)).toBeNull();
    const { fetchMock, release } = heldFetch(server);
    const sync = svc.syncAll(CREDS);
    // Queued while nothing was pulled yet: the delay is read at its turn
    const pull = svc.pullDue(CREDS, { skipIfPulledWithinMs: 60_000 });
    await settle();
    release();
    await sync;
    const callsAfterSync = fetchMock.mock.calls.length;
    expect(svc.lastPullAt(CONFIG_ID)).not.toBeNull();
    expect(await pull).toEqual({ pushed: 0, pulled: 0, errors: [], pulledNoteIds: [], conflictNoteIds: [] });
    expect(fetchMock.mock.calls.length).toBe(callsAfterSync);
  });

  it("pullDue with skipIfPulledSince is skipped only when the last pull began at or after that time", async () => {
    const server = odoo();
    const link = await sentTask(server, "pu-9");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const noticeAt = Date.now();
      vi.setSystemTime(noticeAt + 1_000);
      await svc.syncAll(CREDS);
      server.edit("project.task", link.resId, { name: "Server" });
      server.fetchMock.mockClear();
      // The last pull began after the notice: it read what the notice told
      expect((await svc.pullDue(CREDS, { skipIfPulledSince: noticeAt })).pulledNoteIds).toEqual([]);
      expect(server.fetchMock).not.toHaveBeenCalled();
      // A notice after the last pull began, however soon: pulled
      const later = svc.lastPullAt(CONFIG_ID)! + 1;
      expect((await svc.pullDue(CREDS, { skipIfPulledSince: later })).pulledNoteIds).toEqual(["pu-9"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pullNote waits for a syncAll running on the same server", async () => {
    const server = odoo();
    await sentTask(server, "pu-10");
    const { fetchMock, release } = heldFetch(server);
    const order: string[] = [];
    const sync = svc.syncAll(CREDS).then(() => order.push("syncAll"));
    const pull = svc.pullNote(CREDS, "pu-10").then(() => order.push("pullNote"));
    await settle();
    // Only the held first request of syncAll has left
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([sync, pull]);
    expect(order).toEqual(["syncAll", "pullNote"]);
  });

  it("pushNoteQueued waits for a pullDue running on the same server, then pushes", async () => {
    const server = odoo();
    const link = await sentTask(server, "pu-11");
    await db.updateNote("pu-11", { ...(await db.getNoteById("pu-11"))!, title: "Phone" });
    await db.setNotePerServerStatus("pu-11", CONFIG_ID, "pending");
    const { fetchMock, release } = heldFetch(server);
    const order: string[] = [];
    const pull = svc.pullDue(CREDS).then(() => order.push("pullDue"));
    const push = svc.pushNoteQueued(CREDS, "pu-11").then(() => order.push("push"));
    await settle();
    // Only the held first request of pullDue has left
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([pull, push]);
    expect(order).toEqual(["pullDue", "push"]);
    expect(server.records["project.task"].get(link.resId).name).toBe("Phone");
  });

  it("lastPullAt moves only on a pull where no kind failed, and pullDue pulls again once the delay is over", async () => {
    const server = odoo();
    const link = await sentTask(server, "pu-6");
    const failing = vi.fn(async (url: string, opts: { body: string }) => {
      const params = JSON.parse(opts.body).params;
      if (params.model === "project.task" && params.method === "search_read") {
        const body = JSON.stringify({ error: { message: "Server error", data: { message: "boom" } } });
        return { ok: true, status: 200, text: async () => body, headers: { forEach: () => {} } } as unknown as Response;
      }
      return server.fetchMock(url, opts);
    });
    vi.stubGlobal("fetch", failing);
    const failed = await svc.pullDue(CREDS, { skipIfPulledWithinMs: 60_000 });
    expect(failed.errors).toHaveLength(1);
    expect(svc.lastPullAt(CONFIG_ID)).toBeNull();

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.stubGlobal("fetch", server.fetchMock);
      expect((await svc.pullDue(CREDS, { skipIfPulledWithinMs: 60_000 })).errors).toEqual([]);
      const pulledAt = svc.lastPullAt(CONFIG_ID);
      expect(pulledAt).not.toBeNull();
      server.edit("project.task", link.resId, { name: "Server" });
      server.fetchMock.mockClear();
      expect((await svc.pullDue(CREDS, { skipIfPulledWithinMs: 60_000 })).pulledNoteIds).toEqual([]);
      expect(server.fetchMock).not.toHaveBeenCalled();
      vi.setSystemTime(Date.now() + 61_000);
      expect((await svc.pullDue(CREDS, { skipIfPulledWithinMs: 60_000 })).pulledNoteIds).toEqual(["pu-6"]);
      expect(svc.lastPullAt(CONFIG_ID)!).toBeGreaterThan(pulledAt!);
    } finally {
      vi.useRealTimers();
    }
  });

  it("syncAll with skipIfPulledWithinMs is skipped, read at its turn, sending and pulling nothing", async () => {
    const server = odoo();
    const link = await sentTask(server, "pu-7");
    server.edit("project.task", link.resId, { name: "Server" });
    const { fetchMock, release } = heldFetch(server);
    const pull = svc.pullDue(CREDS);
    // Queued while nothing was pulled yet: the delay is read at its turn
    const resume = svc.syncAll(CREDS, undefined, { force: false, skipIfPulledWithinMs: 60_000 });
    await settle();
    release();
    await pull;
    const callsAfterPull = fetchMock.mock.calls.length;
    expect(await resume).toEqual({ pushed: 0, pulled: 0, errors: [], pulledNoteIds: [], conflictNoteIds: [] });
    expect(fetchMock.mock.calls.length).toBe(callsAfterPull);
  });

  it("syncAll with skipIfPulledWithinMs runs in full once the delay is over", async () => {
    const server = odoo();
    const link = await sentTask(server, "pu-8");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await svc.pullDue(CREDS);
      await db.updateNote("pu-8", { ...(await db.getNoteById("pu-8"))!, title: "Phone" });
      await db.setNotePerServerStatus("pu-8", CONFIG_ID, "pending");
      server.fetchMock.mockClear();
      expect(await svc.syncAll(CREDS, undefined, { skipIfPulledWithinMs: 60_000 })).toMatchObject({ pushed: 0 });
      expect(server.fetchMock).not.toHaveBeenCalled();
      vi.setSystemTime(Date.now() + 61_000);
      expect(await svc.syncAll(CREDS, undefined, { skipIfPulledWithinMs: 60_000 })).toMatchObject({ pushed: 1 });
      expect(server.records["project.task"].get(link.resId).name).toBe("Phone");
    } finally {
      vi.useRealTimers();
    }
  });

  it("syncAll with skipIfPulledSince is skipped only when the last pull began at or after that time", async () => {
    const server = odoo();
    const link = await sentTask(server, "pu-12");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const noticeAt = Date.now();
      vi.setSystemTime(noticeAt + 1_000);
      await svc.pullDue(CREDS);
      await db.updateNote("pu-12", { ...(await db.getNoteById("pu-12"))!, title: "Phone" });
      await db.setNotePerServerStatus("pu-12", CONFIG_ID, "pending");
      server.fetchMock.mockClear();
      expect(await svc.syncAll(CREDS, undefined, { skipIfPulledSince: noticeAt })).toMatchObject({ pushed: 0 });
      expect(server.fetchMock).not.toHaveBeenCalled();
      const later = svc.lastPullAt(CONFIG_ID)! + 1;
      expect(await svc.syncAll(CREDS, undefined, { skipIfPulledSince: later })).toMatchObject({ pushed: 1 });
      expect(server.records["project.task"].get(link.resId).name).toBe("Phone");
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies the server's values to a link sent before bases existed, then keeps a base", async () => {
    const server = odoo();
    vi.stubGlobal("fetch", server.fetchMock);
    server.records["project.task"].set(50, { id: 50, name: "Server", description: "<p>Body</p>", tag_ids: [], active: true, state: "01_in_progress", write_date: "2099-01-01 00:00:00" });
    await db.addNote(makeNote({ id: "tw-10", title: "Old" }));
    await linkTask(db, "tw-10", 50);
    await svc.syncAll(CREDS);
    expect((await db.getNoteById("tw-10"))!.title).toBe("Server");
    expect((await db.findNoteLink("tw-10", CONFIG_ID, "project.task", "create"))!.params!.base).toBeTruthy();
  });

  // ─── The history of the syncs ──────────────────────────────────────────────

  it("a pull writes one history row with the note before and after", async () => {
    const server = odoo();
    const link = await sentTask(server, "hi-1");
    server.edit("project.task", link.resId, { name: "Plan v2" });
    await svc.syncAll(CREDS);
    const pulled = (await db.getSyncHistory("hi-1")).filter((e) => e.kind === "pulled");
    expect(pulled).toHaveLength(1);
    expect(pulled[0]).toMatchObject({ configId: CONFIG_ID, model: "project.task", resId: link.resId, noteTitle: "Plan v2" });
    expect(pulled[0].before!.title).toBe("Plan");
    expect(pulled[0].after!.title).toBe("Plan v2");
    expect(pulled[0].changes!.fields).toEqual(["title"]);
    await svc.syncAll(CREDS);
    expect((await db.getSyncHistory("hi-1")).filter((e) => e.kind === "pulled")).toHaveLength(1);
  });

  it("a note deleted while its pull is applied keeps no snapshot in the pulled row", async () => {
    const server = odoo();
    const link = await sentTask(server, "hi-1d");
    server.edit("project.task", link.resId, { name: "Plan v2" });
    // The deletion starts right before the pulled row is written and gets
    // up to 50 ms: done by then, it ran ahead of the row
    let deletion: Promise<void> | null = null;
    const add = db.addSyncHistory.bind(db);
    vi.spyOn(db, "addSyncHistory").mockImplementation(async (entry, now) => {
      if (entry.kind === "pulled" && !deletion) {
        deletion = db.deleteNote("hi-1d");
        await Promise.race([deletion, new Promise((r) => setTimeout(r, 50))]);
      }
      return add(entry, now);
    });
    await svc.syncAll(CREDS);
    expect(deletion).not.toBeNull();
    await deletion;
    expect(await db.getNoteById("hi-1d")).toBeNull();
    const pulled = (await db.getSyncHistory("hi-1d")).filter((e) => e.kind === "pulled");
    expect(pulled).toHaveLength(1);
    expect(pulled[0]).toMatchObject({ noteDeleted: true, before: null, after: null });
  });

  it("the creation writes a create row", async () => {
    const server = odoo();
    const link = await sentTask(server, "hi-2");
    const rows = await db.getSyncHistory("hi-2");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "pushed", action: "create", model: "project.task", resId: link.resId });
  });

  it("a push of a change writes an update row naming the fields sent", async () => {
    const server = odoo();
    const link = await sentTask(server, "hi-3");
    await db.updateNote("hi-3", { ...(await db.getNoteById("hi-3"))!, title: "Plan v3" });
    await db.setNotePerServerStatus("hi-3", CONFIG_ID, "pending");
    await svc.pushNote(CREDS, "hi-3");
    const rows = await db.getSyncHistory("hi-3");
    expect(rows[0]).toMatchObject({ kind: "pushed", action: "update", resId: link.resId });
    expect(rows[0].fields).toContain("title");
    const count = rows.length;
    await svc.pushNote(CREDS, "hi-3");
    expect(await db.getSyncHistory("hi-3")).toHaveLength(count);
  });

  it("a write the server keeps refusing writes one error row, a server out of reach none", async () => {
    const server = odoo();
    await sentTask(server, "hi-4");
    await db.updateNote("hi-4", { ...(await db.getNoteById("hi-4"))!, title: "Plan v4" });
    await db.setNotePerServerStatus("hi-4", CONFIG_ID, "pending");
    const refusal = routeFetch(() => ({
      error: { code: 200, message: "Odoo Server Error", data: { name: "odoo.exceptions.UserError", message: "nope" } },
    }));
    vi.stubGlobal("fetch", vi.fn(async (url: string, opts: { body: string }) =>
      JSON.parse(opts.body).params?.method === "write" ? refusal(url, opts) : server.fetchMock(url, opts)));
    await svc.syncAll(CREDS);
    await svc.syncAll(CREDS);
    const errors = async () => (await db.getSyncHistory("hi-4")).filter((e) => e.kind === "error");
    expect(await errors()).toHaveLength(1);
    expect((await errors())[0]).toMatchObject({ action: "failed", configId: CONFIG_ID });
    expect((await errors())[0].reason).toContain("nope");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await svc.syncAll(CREDS);
    expect(await errors()).toHaveLength(1);
  });

  it("a conflict writes one error row naming its fields", async () => {
    const server = odoo();
    const link = await sentTask(server, "hi-5");
    server.edit("project.task", link.resId, { name: "Server" });
    await db.updateNote("hi-5", { ...(await db.getNoteById("hi-5"))!, title: "Phone" });
    await db.setNotePerServerStatus("hi-5", CONFIG_ID, "pending");
    await svc.syncAll(CREDS);
    await svc.syncAll(CREDS);
    const errors = (await db.getSyncHistory("hi-5")).filter((e) => e.kind === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ kind: "error", action: "conflict", fields: ["title"], reason: null });
  });

  it("a history that cannot be written fails no sync", async () => {
    const server = odoo();
    const link = await sentTask(server, "hi-6");
    vi.spyOn(db, "addSyncHistory").mockRejectedValue(new Error("disk full"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      server.edit("project.task", link.resId, { name: "Plan v2" });
      const result = await svc.syncAll(CREDS);
      expect(result.errors).toEqual([]);
      expect((await db.getNoteById("hi-6"))!.title).toBe("Plan v2");
      expect(warn).toHaveBeenCalledWith("[sync] history not written:", "Error");
    } finally {
      warn.mockRestore();
    }
  });

  it("a restored pull goes back to Odoo at the next sync, the link's base untouched", async () => {
    const server = odoo();
    const link = await sentTask(server, "hi-7");
    server.edit("project.task", link.resId, { name: "Plan v2" });
    await svc.syncAll(CREDS);
    const entry = (await db.getSyncHistory("hi-7")).find((e) => e.kind === "pulled")!;
    const base = (await linkOf("hi-7")).params!.base;
    const notes = new NoteService(new EventBus(), db);
    await restorePulled(db, (id, mine, since) => notes.crud.editSince(id, mine, since), entry);
    expect((await db.getNoteById("hi-7"))!.title).toBe("Plan");
    expect((await db.getNotePerServerStatus("hi-7"))[CONFIG_ID]).toBe("pending");
    expect((await linkOf("hi-7")).params!.base).toEqual(base);
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    expect(server.records["project.task"].get(link.resId).name).toBe("Plan");
    expect((await db.getSyncHistory("hi-7")).some((e) => e.kind === "restored" && e.sourceId === entry.id)).toBe(true);
  });
});

describe("SyncService — companies", () => {
  let svc: SyncService;
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    await db.addParamsToNoteLinks();
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 17 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Server whose user works in companies 1 (current) and 2, or only 1. */
  function server(companies: number[] = [1, 2]) {
    return routeFetch((url, body) => {
      if (url.endsWith("/web/session/get_session_info")) {
        return { result: {
          uid: 2,
          user_companies: {
            current_company: 1,
            allowed_companies: Object.fromEntries(companies.map((id) => [id, { id, name: `Company ${id}` }])),
          },
        } };
      }
      const { method } = body.params as any;
      if (method === "create") return { result: 900 };
      return { result: method === "search_read" ? [] : true };
    });
  }

  it("reads the user's companies, current first, and keeps them for offline", async () => {
    vi.stubGlobal("fetch", server([2, 1]));
    expect(await svc.serverCompanies(CREDS, { online: true })).toEqual({
      companies: [{ id: 1, name: "Company 1" }, { id: 2, name: "Company 2" }], last: null,
    });
    vi.stubGlobal("fetch", routeFetch(() => { throw new TypeError("Failed to fetch"); }));
    expect((await new SyncService(db).serverCompanies(CREDS, { online: false })).companies).toHaveLength(2);
  });

  it("makes every call in the user's companies, and a creation in the one chosen first", async () => {
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.serverCompanies(CREDS, { online: true });
    await db.addNote(makeNote({ id: "co-1" }));
    await svc.setTarget("co-1", CONFIG_ID, "task", { projectId: null });
    await svc.setCreationCompany("co-1", CONFIG_ID, 2);
    await svc.pushNote(CREDS, "co-1", { userInitiated: true });
    const create = appCalls(fetchMock).find((c) => (c.body.params as any).method === "create")!;
    expect((create.body.params as any).kwargs.context.allowed_company_ids).toEqual([2, 1]);
    const others = appCalls(fetchMock).filter((c) => c.body.params.model && (c.body.params as any).method !== "create");
    for (const c of others) expect((c.body.params as any).kwargs.context?.allowed_company_ids).toEqual([1, 2]);
    expect((await svc.serverCompanies(CREDS, { online: false })).last).toBe(2);
  });

  it("reads the kept companies again once per run, dropping one the user lost", async () => {
    vi.stubGlobal("fetch", server([1, 2, 3]));
    await svc.serverCompanies(CREDS, { online: true });
    const fresh = new SyncService(db);
    const fetchMock = server([1, 2]);
    vi.stubGlobal("fetch", fetchMock);
    await db.addNote(makeNote({ id: "co-3" }));
    await linkTask(db, "co-3", 10);
    await fresh.pushNote(CREDS, "co-3");
    const write = rpcCalls(fetchMock).find((c) => (c.body.params as any).method === "write")!;
    expect((write.body.params as any).kwargs.context.allowed_company_ids).toEqual([1, 2]);
  });

  it("creates in the server's last chosen company a record queued before the choice", async () => {
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.serverCompanies(CREDS, { online: true });
    await db.addNote(makeNote({ id: "co-4" }));
    await svc.setCreationCompany("co-4", CONFIG_ID, 2);
    await svc.setTarget("co-4", CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, "co-4", { userInitiated: true });
    const create = rpcCalls(fetchMock).find((c) => (c.body.params as any).method === "create")!;
    expect((create.body.params as any).kwargs.context.allowed_company_ids).toEqual([2, 1]);
  });

  it("tells after each push and sync that statuses may have changed", async () => {
    vi.stubGlobal("fetch", server([1]));
    const after = vi.fn();
    svc.onAfterSync = after;
    await db.addNote(makeNote({ id: "co-5" }));
    await svc.pushNote(CREDS, "co-5", { userInitiated: true }).catch(() => {});
    await svc.syncAll(CREDS);
    expect(after).toHaveBeenCalledTimes(2);
  });

  it("adds no company context for a user of one company", async () => {
    const fetchMock = server([1]);
    vi.stubGlobal("fetch", fetchMock);
    await svc.serverCompanies(CREDS, { online: true });
    await db.addNote(makeNote({ id: "co-2" }));
    await svc.setTarget("co-2", CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, "co-2", { userInitiated: true });
    for (const c of rpcCalls(fetchMock).filter((c) => c.body.params.model)) {
      expect((c.body.params as any).kwargs?.context?.allowed_company_ids).toBeUndefined();
    }
  });
});

describe("SyncService — attachments", () => {
  let svc: SyncService;
  let db: DatabaseService;
  let storage: Map<string, string>;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    storage = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, String(v)); },
      removeItem: (k: string) => { storage.delete(k); },
    });
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    await db.addParamsToNoteLinks();
    svc = new SyncService(db);
    svc.attachmentIO = { size: async () => 1000, read: async () => "QUJD", onWifi: async () => true };
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 17 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  function server(options: { attachmentError?: boolean; refuse?: string; lost?: string; found?: number } = {}) {
    let next = 300;
    return routeFetch((url, body) => {
      if (url.endsWith("/mail/message/update_content")) return { result: {} };
      const { model, method, args } = body.params as any;
      const kwargs = (body.params as any).kwargs ?? {};
      if (model === "ir.attachment" && method === "search_read") return { result: options.found ? [{ id: options.found }] : [] };
      if (model === "ir.attachment" && method === "create") {
        if (options.attachmentError || args[0].name === options.refuse) {
          return { error: { code: 200, message: "x", data: { name: "odoo.exceptions.AccessError", message: "no" } } };
        }
        if (args[0].name === options.lost) throw new TypeError("Failed to fetch");
        return { result: next++ };
      }
      if (method === "fields_get") return { result: { message_ids: {} } };
      if (model === "mail.message" && method === "search_read" && kwargs.domain?.[0]?.[0] === "id") {
        return { result: [{ id: kwargs.domain[0][2], body: "<p>x</p>", attachment_ids: [7] }] };
      }
      // The record checks find what they look for; the task is not read back, so a push writes it whole
      const recordCheck = kwargs.fields?.length === 1 && kwargs.fields[0] === "id";
      if (method === "search_read" && kwargs.domain?.[0]?.[0] === "id" && (model !== "project.task" || recordCheck)) {
        return { result: [{ id: kwargs.domain[0][2] }] };
      }
      if (method === "message_post") return { result: 600 };
      if (method === "create") return { result: 900 };
      return { result: method === "search_read" ? [] : true };
    });
  }

  const photo = (id = "p1") => ({ id, type: "photo", params: { path: `file:///data/${id}.jpg` } } as any);
  const attachments = (fetchMock: ReturnType<typeof routeFetch>) =>
    rpcCalls(fetchMock).filter((c) => c.body.params.model === "ir.attachment" && c.body.params.method === "create")
      .map((c) => c.body.params.args![0]);

  it("sends a new task's photos to it once, then a photo added later", async () => {
    await db.addNote(makeNote({ id: "at-1", entries: [photo("p1")] }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("at-1", CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, "at-1", { userInitiated: true });
    expect(attachments(fetchMock)).toEqual([{ name: "p1.jpg", datas: "QUJD", res_model: "project.task", res_id: 900, mimetype: "image/jpeg" }]);
    const link = (await db.findNoteLink("at-1", CONFIG_ID, "project.task", "create"))!;
    expect(link.params!.attachments).toEqual({ p1: { id: 300, path: "file:///data/p1.jpg" } });

    await db.updateNote("at-1", makeNote({ id: "at-1", entries: [photo("p1"), photo("p2")] }));
    fetchMock.mockClear();
    await svc.pushNote(CREDS, "at-1");
    expect(attachments(fetchMock).map((a) => a.name)).toEqual(["p2.jpg"]);
  });

  it("holds the files for Wi-Fi, and leaves out one over the size limit", async () => {
    storage.set("options.sync.attachments", JSON.stringify({ wifiOnly: true, maxMb: 1 }));
    svc.attachmentIO = { size: async (p) => (p.includes("big") ? 5 * 1024 * 1024 : 10), read: async () => "QUJD", onWifi: async () => false };
    await db.addNote(makeNote({ id: "at-2", entries: [photo("small"), photo("big")] }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("at-2", CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, "at-2", { userInitiated: true });
    expect(attachments(fetchMock)).toEqual([]);

    svc.attachmentIO = { ...svc.attachmentIO, onWifi: async () => true };
    await db.updateNote("at-2", makeNote({ id: "at-2", title: "Wifi now", entries: [photo("small"), photo("big")] }));
    await svc.pushNote(CREDS, "at-2");
    expect(attachments(fetchMock).map((a) => a.name)).toEqual(["small.jpg"]);
    const link = (await db.findNoteLink("at-2", CONFIG_ID, "project.task", "create"))!;
    expect(link.params!.attachmentsSkipped).toEqual({ big: 5 * 1024 * 1024 });
  });

  it("leaves out a link of unknown size without reading it, sending the others", async () => {
    const read = vi.fn(async () => "QUJD");
    svc.attachmentIO = { size: async (p) => (p.startsWith("content://") ? null : 10), read, onWifi: async () => true };
    const link = { id: "v1", type: "video", params: { path: "content://com.example.docs/document/42", name: "VID_20260101120000.mp4", linked: true } } as any;
    await db.addNote(makeNote({ id: "at-u", entries: [photo("p1"), link] }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("at-u", CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, "at-u", { userInitiated: true });
    expect(attachments(fetchMock).map((a) => a.name)).toEqual(["p1.jpg"]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith("file:///data/p1.jpg");
    const saved = (await db.findNoteLink("at-u", CONFIG_ID, "project.task", "create"))!;
    expect(saved.params!.attachmentsSkipped).toEqual({ v1: "unknown" });
  });

  it("adds a message's files to it, beside those it has", async () => {
    await db.addNote(makeNote({ id: "at-3", entries: [photo("p1")] }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setMessage("at-3", CONFIG_ID, { resModel: "crm.lead", resId: 7, typeId: null, deadline: null, userId: null });
    await svc.pushNote(CREDS, "at-3", { userInitiated: true });
    expect(attachments(fetchMock)[0]).toMatchObject({ res_model: "crm.lead", res_id: 7 });
    const edit = rpcCalls(fetchMock).find((c) => c.url.endsWith("/mail/message/update_content"))!;
    expect(edit.body.params).toMatchObject({ message_id: 600, attachment_ids: [7, 300] });
  });

  it("sends a replaced photo again, and reuses a file sent to the same record by another link", async () => {
    await db.addNote(makeNote({ id: "at-5", entries: [photo("p1")] }));
    const fetchMock = server();
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("at-5", CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, "at-5", { userInitiated: true });
    // A message posted on the note's own task: the photo is there already
    await svc.setMessage("at-5", CONFIG_ID, { resModel: "project.task", resId: 900, typeId: null, deadline: null, userId: null });
    fetchMock.mockClear();
    await svc.pushNote(CREDS, "at-5", { userInitiated: true });
    expect(attachments(fetchMock)).toEqual([]);
    const edit = rpcCalls(fetchMock).find((c) => c.url.endsWith("/mail/message/update_content"))!;
    expect(edit.body.params).toMatchObject({ attachment_ids: [7, 300] });

    await db.updateNote("at-5", makeNote({ id: "at-5", entries: [{ id: "p1", type: "photo", params: { path: "file:///data/retake.jpg" } } as any] }));
    fetchMock.mockClear();
    await svc.pushNote(CREDS, "at-5");
    expect(attachments(fetchMock).map((a) => [a.name, a.res_model])).toContainEqual(["retake.jpg", "project.task"]);
  });

  it("goes on past a file the server refuses, and keeps waiting for Wi-Fi as pending", async () => {
    await db.addNote(makeNote({ id: "at-6", entries: [photo("bad"), photo("good")] }));
    const fetchMock = server({ refuse: "bad.jpg" });
    vi.stubGlobal("fetch", fetchMock);
    await svc.setTarget("at-6", CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, "at-6", { userInitiated: true });
    const link = (await db.findNoteLink("at-6", CONFIG_ID, "project.task", "create"))!;
    expect(Object.keys(link.params!.attachments)).toEqual(["good"]);
    expect(link.params!.attachmentsSkipped).toEqual({ bad: "refused" });
    expect((await db.getNotePerServerStatus("at-6"))[CONFIG_ID]).toBe("synced");

    storage.set("options.sync.attachments", JSON.stringify({ wifiOnly: true, maxMb: null }));
    svc.attachmentIO = { ...svc.attachmentIO, onWifi: async () => false };
    await db.updateNote("at-6", makeNote({ id: "at-6", entries: [photo("bad"), photo("good"), photo("new")] }));
    await db.setNotePerServerStatus("at-6", CONFIG_ID, "pending");
    await svc.pushNote(CREDS, "at-6");
    expect((await db.getNotePerServerStatus("at-6"))[CONFIG_ID]).toBe("pending");
  });

  it("looks for a file whose create got no answer before sending it again", async () => {
    await db.addNote(makeNote({ id: "at-7", entries: [photo("p1")] }));
    vi.stubGlobal("fetch", server({ lost: "p1.jpg" }));
    await svc.setTarget("at-7", CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, "at-7", { userInitiated: true });
    expect((await db.getNotePerServerStatus("at-7"))[CONFIG_ID]).toBe("pending");
    const fetchMock = server({ found: 444 });
    vi.stubGlobal("fetch", fetchMock);
    await svc.pushNote(CREDS, "at-7");
    expect(attachments(fetchMock)).toEqual([]);
    const link = (await db.findNoteLink("at-7", CONFIG_ID, "project.task", "create"))!;
    expect(link.params!.attachments.p1.id).toBe(444);
  });

  it("never fails the push for a file the server refuses, keeping the reason", async () => {
    await db.addNote(makeNote({ id: "at-4", entries: [photo("p1")] }));
    vi.stubGlobal("fetch", server({ attachmentError: true }));
    await svc.setTarget("at-4", CONFIG_ID, "task", { projectId: null });
    await expect(svc.pushNote(CREDS, "at-4", { userInitiated: true })).resolves.toBeUndefined();
    const link = (await db.findNoteLink("at-4", CONFIG_ID, "project.task", "create"))!;
    expect(link.params!.attachmentError).toContain("no");
    expect(link.params!.attachments).toEqual({});
    expect(link.params!.attachmentsSkipped).toEqual({ p1: "refused" });
  });
});

describe("SyncService — files shown in the record's body", () => {
  let svc: SyncService;
  let db: DatabaseService;
  let storage: Map<string, string>;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    storage = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, String(v)); },
      removeItem: (k: string) => { storage.delete(k); },
    });
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    await db.addParamsToNoteLinks();
    svc = new SyncService(db);
    svc.attachmentIO = { size: async () => 1000, read: async () => "QUJD", onWifi: async () => true };
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 17 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  /** A small Odoo keeping its tasks and leads: create and write change them, search_read reads them back. */
  function odoo() {
    const records: Record<string, Map<number, any>> = { "project.task": new Map(), "crm.lead": new Map() };
    let nextId = 900;
    let nextFile = 300;
    let clock = 0;
    const stamp = () => `2099-01-01 00:00:${String(++clock).padStart(2, "0")}`;
    const fetchMock = routeFetch((_url, body) => {
      const { model, method, args } = body.params as any;
      const kwargs = (body.params as any).kwargs ?? {};
      const domain: any[] = kwargs.domain ?? [];
      if (method === "fields_get") return { result: { name: {}, message_ids: {}, activity_ids: {} } };
      if (model === "ir.attachment") return { result: method === "create" ? nextFile++ : [] };
      if (model in records) {
        const table = records[model];
        if (method === "create") {
          const id = nextId++;
          table.set(id, { id, state: "01_in_progress", active: true, ...args[0], tag_ids: [], write_date: stamp() });
          return { result: id };
        }
        if (method === "write") {
          for (const id of args[0]) {
            const { tag_ids: _tags, ...rest } = args[1];
            if (table.has(id)) Object.assign(table.get(id), rest, { write_date: stamp() });
          }
          return { result: true };
        }
        if (method === "search_read") {
          let rows = [...table.values()];
          for (const [field, op, value] of domain) {
            if (field === "id" && op === "=") rows = rows.filter((r) => r.id === value);
            if (field === "id" && op === "in") rows = rows.filter((r) => value.includes(r.id));
            if (field === "id" && op === "not in") rows = rows.filter((r) => !value.includes(r.id));
            if (field === "write_date") rows = rows.filter((r) => r.write_date >= value);
            if (op === "ilike") rows = [];
          }
          return { result: rows.map((r) => ({ ...r })) };
        }
      }
      return { result: method === "search_read" ? [] : true };
    });
    const edit = (model: string, id: number, values: any) =>
      Object.assign(records[model].get(id), values, { write_date: stamp() });
    return { fetchMock, records, edit };
  }

  const writes = (fetchMock: ReturnType<typeof routeFetch>, model: string) =>
    rpcCalls(fetchMock).filter((c) => c.body.params.model === model && c.body.params.method === "write")
      .map((c) => c.body.params.args![1]);
  /** The search_reads of a task's description alone: the one a push makes to find an old visible marker. */
  const bodyReads = (fetchMock: ReturnType<typeof routeFetch>) =>
    rpcCalls(fetchMock).filter((c) => c.body.params.model === "project.task" && c.body.params.method === "search_read"
      && JSON.stringify((c.body.params as any).kwargs?.fields) === JSON.stringify(["description"]));
  const text = (t: string) => ({ id: `t-${t}`, type: "text", params: { text: t, readonly: false } } as any);
  const photo = (id = "p1") => ({ id, type: "photo", params: { path: `file:///data/${id}.jpg` } } as any);
  const audio = (id = "r1") => ({ id, type: "audio", params: { path: `file:///data/${id}.m4a` } } as any);

  /** A note with entries pushed once as a new task. */
  async function sentTask(server: ReturnType<typeof odoo>, id: string, entries: NoteEntry[]) {
    await db.addNote(makeNote({ id, entries }));
    vi.stubGlobal("fetch", server.fetchMock);
    await svc.setTarget(id, CONFIG_ID, "task", { projectId: null });
    await svc.pushNote(CREDS, id, { userInitiated: true });
    return (await db.findNoteLink(id, CONFIG_ID, "project.task", "create"))!;
  }

  it("writes a new task's description again with the photo sent, then nothing at the next push or pull", async () => {
    const server = odoo();
    const link = await sentTask(server, "img-1", [text("Hello"), photo()]);
    const [write] = writes(server.fetchMock, "project.task");
    expect(writes(server.fetchMock, "project.task")).toHaveLength(1);
    expect(Object.keys(write)).toEqual(["description"]);
    expect(write.description).toContain('<p><img src="/web/image/300" alt="p1.jpg" style="max-width:100%"></p>');
    expect(write.description).not.toContain("📷 Photo");
    expect(write.description).toContain("erplibre-mobile:");
    expect(server.records["project.task"].get(link.resId).description).toBe(write.description);
    expect(link.params!.base.local).toMatchObject({ text: "Hello", media: "erplibre-file:300" });
    expect(link.params!.base.remote).toMatchObject({ text: "Hello", media: "erplibre-file:300" });

    server.fetchMock.mockClear();
    await svc.pushNote(CREDS, "img-1", { userInitiated: true });
    expect(writes(server.fetchMock, "project.task")).toEqual([]);
    expect(rpcCalls(server.fetchMock).some((c) => c.body.params.model === "ir.attachment")).toBe(false);

    const entries = (await db.getNoteById("img-1"))!.entries;
    expect(await svc.pullNotes(CREDS, new Date(0))).toBe(0);
    const after = (await db.findNoteLink("img-1", CONFIG_ID, "project.task", "create"))!;
    expect(after.params!.conflict ?? null).toBeNull();
    expect((await db.getNoteById("img-1"))!.entries).toEqual(entries);
    expect((await db.getNotePerServerStatus("img-1"))[CONFIG_ID]).toBe("synced");
  });

  it("keeps the placeholder for a photo waiting for Wi-Fi, then shows it in the push that sends it", async () => {
    storage.set("options.sync.attachments", JSON.stringify({ wifiOnly: true, maxMb: null }));
    svc.attachmentIO = { ...svc.attachmentIO, onWifi: async () => false };
    const server = odoo();
    const link = await sentTask(server, "img-2", [text("Hello"), photo()]);
    expect(writes(server.fetchMock, "project.task")).toEqual([]);
    expect(server.records["project.task"].get(link.resId).description).toContain("<p>📷 Photo</p>");
    expect((await db.getNotePerServerStatus("img-2"))[CONFIG_ID]).toBe("pending");

    svc.attachmentIO = { ...svc.attachmentIO, onWifi: async () => true };
    server.fetchMock.mockClear();
    await svc.pushNote(CREDS, "img-2");
    const sent = writes(server.fetchMock, "project.task");
    expect(sent).toHaveLength(1);
    expect(sent[0].description).toContain('<img src="/web/image/300"');
    expect((await db.getNotePerServerStatus("img-2"))[CONFIG_ID]).toBe("synced");
    server.fetchMock.mockClear();
    await svc.pushNote(CREDS, "img-2", { userInitiated: true });
    expect(writes(server.fetchMock, "project.task")).toEqual([]);
  });

  it("reads an image Odoo reworked as the note's photo, and one removed on the server leaves the photo in the note", async () => {
    const server = odoo();
    const link = await sentTask(server, "img-3", [text("Hello"), photo()]);
    server.edit("project.task", link.resId, {
      description: '<p>Hello again</p><p>See <img class="img-fluid" alt="p1.jpg" src="/web/image/300-1a2b3c/p1.jpg?access_token=x"> here</p>',
    });
    expect(await svc.pullNotes(CREDS, new Date(0))).toBe(1);
    let note = (await db.getNoteById("img-3"))!;
    expect(note.entries.filter((e) => e.type === "text").map((e) => (e.params as any).text)).toEqual(["Hello again", "See here"]);
    expect(note.entries.filter((e) => e.type === "photo")).toHaveLength(1);

    // Removed on the server: as a placeholder line removed there, never read back
    server.edit("project.task", link.resId, { description: "<p>Hello again</p><p>See here</p>" });
    expect(await svc.pullNotes(CREDS, new Date(0))).toBe(0);
    note = (await db.getNoteById("img-3"))!;
    expect(note.entries.filter((e) => e.type === "photo")).toHaveLength(1);
    const after = (await db.findNoteLink("img-3", CONFIG_ID, "project.task", "create"))!;
    expect(after.params!.conflict ?? null).toBeNull();
  });

  it("links an audio sent, and reads its link moved apart by Odoo as the entry; another file's link stays text", async () => {
    const server = odoo();
    const link = await sentTask(server, "aud-1", [text("Call"), audio()]);
    const [write] = writes(server.fetchMock, "project.task");
    expect(write.description).toContain('<p>🎙️ Enregistrement audio : <a href="/web/content/300?download=true">r1.m4a</a></p>');
    server.edit("project.task", link.resId, {
      description: '<p>Call back</p><p>🎙️ Enregistrement audio :</p><p><a href="/web/content/300?download=true">r1.m4a</a></p>'
        + '<p><a href="/web/content/999">quote.pdf</a></p>',
    });
    await svc.pullNotes(CREDS, new Date(0));
    const note = (await db.getNoteById("aud-1"))!;
    expect(note.entries.filter((e) => e.type === "text").map((e) => (e.params as any).text)).toEqual(["Call back", "quote.pdf"]);
    expect(note.entries.filter((e) => e.type === "audio")).toHaveLength(1);
  });

  it("shows the photo in a new opportunity's description too", async () => {
    const server = odoo();
    await db.addNote(makeNote({ id: "ld-img", entries: [photo()] }));
    vi.stubGlobal("fetch", server.fetchMock);
    await svc.setTarget("ld-img", CONFIG_ID, "lead", { partnerId: null });
    await svc.pushNote(CREDS, "ld-img", { userInitiated: true });
    const sent = writes(server.fetchMock, "crm.lead");
    expect(sent).toHaveLength(1);
    expect(sent[0].description).toContain('<img src="/web/image/300" alt="p1.jpg"');
  });

  it("creates a task whose description ends with the hidden marker, link marked", async () => {
    const server = odoo();
    const link = await sentTask(server, "hm-1", [text("Hello")]);
    const desc = server.records["project.task"].get(link.resId).description;
    expect(desc).toMatch(/<p class="d-none"><small>erplibre-mobile:[0-9a-f-]+<\/small><\/p>$/);
    expect(desc).not.toContain("<p><small>erplibre-mobile:");
    expect(link.params!.markerHidden).toBe(true);
  });

  /** A link written before this version: its server body ends with the visible marker, its params have no markerHidden. */
  async function olderLink(server: ReturnType<typeof odoo>, noteId: string, body: (uuid: string) => string) {
    const link = await sentTask(server, noteId, [text("Hello")]);
    server.edit("project.task", link.resId, { description: body(link.clientUuid!) });
    const { markerHidden: _gone, ...older } = link.params!;
    await db.setNoteLinkParams(link.id, older);
    return link;
  }
  async function pushChanged(noteId: string, change: Partial<Note>) {
    await db.updateNote(noteId, { ...(await db.getNoteById(noteId))!, ...change });
    await db.setNotePerServerStatus(noteId, CONFIG_ID, "pending");
    await svc.pushNote(CREDS, noteId, { userInitiated: true });
  }

  it("hides an old visible signature at the next push, even a title-only one", async () => {
    const server = odoo();
    const formatted = "<p><b>Bold</b></p><ul><li>x</li></ul>";
    const link = await olderLink(server, "hm-2", (uuid) => `${formatted}\n<p><small>erplibre-mobile:${uuid}</small></p>`);
    const uuid = link.clientUuid!;
    server.fetchMock.mockClear();
    await pushChanged("hm-2", { title: "Renamed" });
    const [write] = writes(server.fetchMock, "project.task");
    expect(Object.keys(write).sort()).toEqual(["description", "name"]);
    // Odoo's formatting kept: only the marker paragraph swapped
    expect(write.description).toBe(`${formatted}\n<p class="d-none"><small>erplibre-mobile:${uuid}</small></p>`);
    expect((await db.findNoteLink("hm-2", CONFIG_ID, "project.task", "create"))!.params!.markerHidden).toBe(true);
    expect(bodyReads(server.fetchMock)).toHaveLength(1);
    server.fetchMock.mockClear();
    await pushChanged("hm-2", { title: "Renamed again" });
    expect(writes(server.fetchMock, "project.task").map((w) => Object.keys(w))).toEqual([["name"]]);
    // One read per old link: the body, now hidden, is not read again
    expect(bodyReads(server.fetchMock)).toHaveLength(0);
  });

  it("an old link whose server body has no visible marker is not rewritten", async () => {
    const server = odoo();
    await olderLink(server, "hm-4", () => "<p><b>Hello</b></p>");    // marker removed in Odoo
    server.fetchMock.mockClear();
    await pushChanged("hm-4", { title: "Renamed" });
    expect(writes(server.fetchMock, "project.task").map((w) => Object.keys(w))).toEqual([["name"]]);
    expect((await db.findNoteLink("hm-4", CONFIG_ID, "project.task", "create"))!.params!.markerHidden).toBe(true);
  });

  it("a text change on an old link rebuilds the body with the hidden form", async () => {
    const server = odoo();
    const link = await olderLink(server, "hm-5", (uuid) => `<p>Hello</p>\n<p><small>erplibre-mobile:${uuid}</small></p>`);
    server.fetchMock.mockClear();
    await pushChanged("hm-5", { entries: [text("Changed")] });
    const [write] = writes(server.fetchMock, "project.task");
    expect(write.description).toContain("Changed");
    expect(write.description).toMatch(new RegExp(`<p class="d-none"><small>erplibre-mobile:${link.clientUuid}</small></p>$`));
    expect(write.description).not.toContain("<p><small>erplibre-mobile:");
    expect((await db.findNoteLink("hm-5", CONFIG_ID, "project.task", "create"))!.params!.markerHidden).toBe(true);
  });

  it("a link created by this version never rewrites its body for the marker", async () => {
    const server = odoo();
    await sentTask(server, "hm-3", [text("Hello")]);
    await db.updateNote("hm-3", { ...(await db.getNoteById("hm-3"))!, title: "Renamed" });
    await db.setNotePerServerStatus("hm-3", CONFIG_ID, "pending");
    server.fetchMock.mockClear();
    await svc.pushNote(CREDS, "hm-3", { userInitiated: true });
    expect(writes(server.fetchMock, "project.task").map((w) => Object.keys(w))).toEqual([["name"]]);
    // Nor reads it: the link is marked hidden from its creation
    expect(bodyReads(server.fetchMock)).toHaveLength(0);
  });
});

// ─── SyncService — trace in Odoo ─────────────────────────────────────────────

describe("SyncService — trace in Odoo", () => {
  let svc: SyncService;
  let db: DatabaseService;
  let storage: Map<string, string>;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    storage = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, String(v)); },
      removeItem: (k: string) => { storage.delete(k); },
    });
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db);
    await db.addParamsToNoteLinks();
    svc = new SyncService(db);
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 17 }),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  /**
   * The store of « files shown in the record's body », with the sync link
   * model of erplibre_mobile_sync when traced: its fields_get answers
   * client_uuid, else KeyError as for a model the server does not have;
   * detail is what mobile_trace_settings answers.
   */
  function odoo(traced: boolean, detail = false) {
    const records: Record<string, Map<number, any>> = { "project.task": new Map(), "crm.lead": new Map() };
    let nextId = 900;
    let clock = 0;
    const stamp = () => `2099-01-01 00:00:${String(++clock).padStart(2, "0")}`;
    const fetchMock = routeFetch((_url, body) => {
      const { model, method, args } = body.params as any;
      const kwargs = (body.params as any).kwargs ?? {};
      const domain: any[] = kwargs.domain ?? [];
      if (model === "erplibre.mobile.sync.link") {
        if (method === "fields_get") {
          return traced
            ? { result: { client_uuid: {}, res_model: {} } }
            : { error: { code: 200, message: "Odoo Server Error", data: { name: "builtins.KeyError", message: model } } };
        }
        if (method === "mobile_trace") return { result: args[0].length };
        if (method === "mobile_trace_settings") return { result: { detail } };
      }
      if (method === "fields_get") return { result: { name: {}, message_ids: {}, activity_ids: {} } };
      if (model in records) {
        const table = records[model];
        if (method === "create") {
          const id = nextId++;
          table.set(id, { id, state: "01_in_progress", active: true, ...args[0], tag_ids: [], write_date: stamp() });
          return { result: id };
        }
        if (method === "write") {
          for (const id of args[0]) {
            const { tag_ids: _tags, ...rest } = args[1];
            if (table.has(id)) Object.assign(table.get(id), rest, { write_date: stamp() });
          }
          return { result: true };
        }
        if (method === "search_read") {
          let rows = [...table.values()];
          for (const [field, op, value] of domain) {
            if (field === "id" && op === "=") rows = rows.filter((r) => r.id === value);
            if (field === "id" && op === "in") rows = rows.filter((r) => value.includes(r.id));
            if (field === "id" && op === "not in") rows = rows.filter((r) => !value.includes(r.id));
            if (field === "write_date") rows = rows.filter((r) => r.write_date >= value);
            if (op === "ilike") rows = [];
          }
          return { result: rows.map((r) => ({ ...r })) };
        }
      }
      return { result: method === "search_read" ? [] : true };
    });
    const edit = (model: string, id: number, values: any) =>
      Object.assign(records[model].get(id), values, { write_date: stamp() });
    return { fetchMock, records, edit };
  }

  const traces = (fetchMock: ReturnType<typeof routeFetch>) =>
    rpcCalls(fetchMock).filter((c) => c.body.params.method === "mobile_trace");
  const text = (t: string) => ({ id: `t-${t}`, type: "text", params: { text: t, readonly: false } } as any);

  /** A note with a task target on CONFIG_ID, created by one syncAll; its link. */
  async function createdBySync(server: ReturnType<typeof odoo>, id: string) {
    await db.addNote(makeNote({ id, entries: [text("Hello")] }));
    vi.stubGlobal("fetch", server.fetchMock);
    await svc.setTarget(id, CONFIG_ID, "task", { projectId: null });
    await db.markNotePendingForConfigs(id, [CONFIG_ID]);
    const result = await svc.syncAll(CREDS);
    return { result, link: (await db.findNoteLink(id, CONFIG_ID, "project.task", "create"))! };
  }

  it("records a send for a created task and flushes it once at the end of the run", async () => {
    const server = odoo(true);
    const { result, link } = await createdBySync(server, "tr-1");

    expect(result.errors).toEqual([]);
    expect(link.clientUuid).toBeTruthy();
    const sent = traces(server.fetchMock);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.params.args![0]).toEqual([{
      model: "project.task", res_id: link.resId, client_uuid: link.clientUuid, event: "send", at: expect.any(String),
    }]);
    // Password mode: no ping after it
    expect(rpcCalls(server.fetchMock).at(-1)!.body.params.method).toBe("mobile_trace");
    expect(svc.trace.hasPending(CONFIG_ID)).toBe(false);
  });

  it("a write of a linked task records a send", async () => {
    const server = odoo(true);
    await createdBySync(server, "tr-w");
    await db.updateNote("tr-w", { ...(await db.getNoteById("tr-w"))!, title: "Renamed" });
    await db.setNotePerServerStatus("tr-w", CONFIG_ID, "pending");
    server.fetchMock.mockClear();

    await svc.syncAll(CREDS);

    const sent = traces(server.fetchMock);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.params.args![0].map((e: any) => e.event)).toEqual(["send"]);
  });

  it("a pull that changes the note records a receive, one that changes nothing none", async () => {
    const server = odoo(true);
    const { link } = await createdBySync(server, "tr-2");
    server.edit("project.task", link.resId, { name: "Renamed in Odoo" });
    server.fetchMock.mockClear();

    await svc.syncAll(CREDS);

    expect((await db.getNoteById("tr-2"))!.title).toBe("Renamed in Odoo");
    const sent = traces(server.fetchMock);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.params.args![0]).toEqual([{
      model: "project.task", res_id: link.resId, client_uuid: link.clientUuid, event: "receive", at: expect.any(String),
    }]);

    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    expect(traces(server.fetchMock)).toEqual([]);
  });

  it("a server without the module syncs as before: no mobile_trace, no error", async () => {
    const server = odoo(false);
    const { result } = await createdBySync(server, "tr-3");

    expect(result.errors).toEqual([]);
    expect(rpcCalls(server.fetchMock).some((c) => c.body.params.method === "mobile_trace")).toBe(false);
    expect(svc.trace.hasPending(CONFIG_ID)).toBe(false);

    await db.updateNote("tr-3", { ...(await db.getNoteById("tr-3"))!, title: "Renamed" });
    await db.setNotePerServerStatus("tr-3", CONFIG_ID, "pending");
    const again = await svc.syncAll(CREDS);

    expect(again.errors).toEqual([]);
    expect(rpcCalls(server.fetchMock).some((c) => c.body.params.method === "mobile_trace")).toBe(false);
    const probes = rpcCalls(server.fetchMock).filter((c) =>
      c.body.params.model === "erplibre.mobile.sync.link" && c.body.params.method === "fields_get");
    expect(probes).toHaveLength(1);
  });

  it("an unreachable server flushes nothing: the entries wait", async () => {
    const server = odoo(true);
    await createdBySync(server, "tr-4");
    svc.trace.note(CONFIG_ID, { model: "project.task", resId: 5, clientUuid: "c-5" }, "send");
    const offline = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    vi.stubGlobal("fetch", offline);
    await db.updateNote("tr-4", { ...(await db.getNoteById("tr-4"))!, title: "Renamed" });
    await db.setNotePerServerStatus("tr-4", CONFIG_ID, "pending");

    const result = await svc.syncAll(CREDS);

    expect(result.unreachable).toBe(true);
    expect(svc.trace.pending(CONFIG_ID)).toHaveLength(1);
  });

  /** Edits the note's title and marks it pending on CONFIG_ID, as an edit on the phone does. */
  async function editOnPhone(id: string, title: string) {
    await db.updateNote(id, { ...(await db.getNoteById(id))!, title });
    await db.setNotePerServerStatus(id, CONFIG_ID, "pending");
  }

  it("a push of one note alone sends its trace at its end, each push its own call", async () => {
    const server = odoo(true);
    const { link } = await createdBySync(server, "tr-p");

    for (const title of ["First edit", "Second edit"]) {
      await editOnPhone("tr-p", title);
      server.fetchMock.mockClear();

      await svc.pushNote(CREDS, "tr-p", { userInitiated: true });

      const sent = traces(server.fetchMock);
      expect(sent).toHaveLength(1);
      expect(sent[0].body.params.args![0]).toEqual([{
        model: "project.task", res_id: link.resId, client_uuid: link.clientUuid, event: "send", at: expect.any(String),
      }]);
      expect(rpcCalls(server.fetchMock).at(-1)!.body.params.method).toBe("mobile_trace");
      expect(svc.trace.hasPending(CONFIG_ID)).toBe(false);
    }
  });

  it("a note created by a push alone sends the creation's trace", async () => {
    const server = odoo(true);
    vi.stubGlobal("fetch", server.fetchMock);
    await db.addNote(makeNote({ id: "tr-c", entries: [text("Hello")] }));
    await svc.setTarget("tr-c", CONFIG_ID, "task", { projectId: null });
    await db.markNotePendingForConfigs("tr-c", [CONFIG_ID]);

    await svc.pushNote(CREDS, "tr-c", { userInitiated: true });

    const link = (await db.findNoteLink("tr-c", CONFIG_ID, "project.task", "create"))!;
    expect(traces(server.fetchMock).map((c) => c.body.params.args![0])).toEqual([[{
      model: "project.task", res_id: link.resId, client_uuid: link.clientUuid, event: "send", at: expect.any(String),
    }]]);
  });

  it("pushes inside a syncAll leave the trace to the run: one call for two notes", async () => {
    const server = odoo(true);
    await createdBySync(server, "tr-a");
    await createdBySync(server, "tr-b");
    await editOnPhone("tr-a", "A");
    await editOnPhone("tr-b", "B");
    server.fetchMock.mockClear();

    await svc.syncAll(CREDS);

    const sent = traces(server.fetchMock);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.params.args![0].map((e: any) => e.event)).toEqual(["send", "send"]);
  });

  it("a pull of one note sends the receive at its end", async () => {
    const server = odoo(true);
    const { link } = await createdBySync(server, "tr-pn");
    server.edit("project.task", link.resId, { name: "Renamed in Odoo" });
    server.fetchMock.mockClear();

    const res = await svc.pullNote(CREDS, "tr-pn");

    expect(res.changed).toBe(true);
    const sent = traces(server.fetchMock);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.params.args![0]).toEqual([{
      model: "project.task", res_id: link.resId, client_uuid: link.clientUuid, event: "receive", at: expect.any(String),
    }]);
  });

  it("a pull of the linked records (pullNotesReport) sends the receives at its end", async () => {
    const server = odoo(true);
    const { link } = await createdBySync(server, "tr-pr");
    server.edit("project.task", link.resId, { name: "Renamed in Odoo" });
    server.fetchMock.mockClear();

    const { noteIds } = await svc.pullNotesReport(CREDS, new Date(0));

    expect(noteIds).toEqual(["tr-pr"]);
    expect(traces(server.fetchMock).map((c) => c.body.params.args![0].map((e: any) => e.event))).toEqual([["receive"]]);
  });

  it("a deletion everywhere sends its delete in the call of the run that unlinks", async () => {
    const server = odoo(true);
    const { link } = await createdBySync(server, "tr-d");
    await svc.remoteDelete.queueRecords((await db.getNoteById("tr-d"))!);
    server.fetchMock.mockClear();

    const result = await svc.syncAll(CREDS);

    expect(result.errors).toEqual([]);
    expect(rpcCalls(server.fetchMock).some((c) => c.body.params.method === "unlink")).toBe(true);
    const sent = traces(server.fetchMock);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.params.args![0]).toEqual([{
      model: "project.task", res_id: link.resId, client_uuid: link.clientUuid, event: "delete", at: expect.any(String),
    }]);
  });

  it("a push the server does not answer sends no trace: the entries wait", async () => {
    const server = odoo(true);
    await createdBySync(server, "tr-u");
    svc.trace.note(CONFIG_ID, { model: "project.task", resId: 5, clientUuid: "c-5" }, "send");
    const offline = vi.fn(async (_url: string, _opts: { body: string }) => { throw new TypeError("Failed to fetch"); });
    vi.stubGlobal("fetch", offline);
    await editOnPhone("tr-u", "Renamed");

    await expect(svc.pushNote(CREDS, "tr-u")).rejects.toThrow();

    expect(offline.mock.calls.some(([, opts]) => JSON.parse(opts.body).params?.model === "erplibre.mobile.sync.link")).toBe(false);
    expect(svc.trace.pending(CONFIG_ID)).toHaveLength(1);
  });

  it("entries waiting survive a restart of the app: the next service sends them", async () => {
    const server = odoo(true);
    await createdBySync(server, "tr-r");
    svc.trace.note(CONFIG_ID, { model: "project.task", resId: 5, clientUuid: "c-5" }, "send");

    const restarted = new SyncService(db);
    expect(restarted.trace.pending(CONFIG_ID)).toEqual(svc.trace.pending(CONFIG_ID));
    server.fetchMock.mockClear();
    await restarted.syncAll(CREDS);

    expect(traces(server.fetchMock).map((c) => c.body.params.args![0].map((e: any) => e.client_uuid))).toEqual([["c-5"]]);
    expect(restarted.trace.hasPending(CONFIG_ID)).toBe(false);
    expect(new SyncService(db).trace.hasPending(CONFIG_ID)).toBe(false);
  });

  const settingsRead = (fetchMock: ReturnType<typeof routeFetch>) =>
    rpcCalls(fetchMock).some((c) => c.body.params.method === "mobile_trace_settings");

  it("detail on: a created task's send carries what the create wrote", async () => {
    const server = odoo(true, true);
    const { link } = await createdBySync(server, "tr-dc");

    expect(traces(server.fetchMock)[0].body.params.args![0]).toEqual([{
      model: "project.task", res_id: link.resId, client_uuid: link.clientUuid, event: "send", at: expect.any(String),
      changes: { fields: ["title"], added: 1, changed: 0, moved: 0, removed: 0 },
    }]);
  });

  it("detail on: a title edit sends the title, a paragraph added one added, never the text", async () => {
    const server = odoo(true, true);
    await createdBySync(server, "tr-dw");
    await editOnPhone("tr-dw", "Renamed");
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    expect(traces(server.fetchMock)[0].body.params.args![0][0].changes)
      .toEqual({ fields: ["title"], added: 0, changed: 0, moved: 0, removed: 0 });

    const note = (await db.getNoteById("tr-dw"))!;
    await db.updateNote("tr-dw", { ...note, entries: [...note.entries, text("World")] });
    await db.setNotePerServerStatus("tr-dw", CONFIG_ID, "pending");
    server.fetchMock.mockClear();
    await svc.syncAll(CREDS);
    const sent = traces(server.fetchMock);
    expect(sent[0].body.params.args![0][0].changes)
      .toEqual({ fields: [], added: 1, changed: 0, moved: 0, removed: 0 });
    expect(JSON.stringify(sent[0].body.params.args)).not.toMatch(/Hello|World|Renamed/);
  });

  it("detail on: a pull's receive carries the counts the banner keeps", async () => {
    // The column the banner's counts are kept in (prepareSyncDb does not add it)
    await db.addNotePulledChangesColumn();
    const server = odoo(true, true);
    const { link } = await createdBySync(server, "tr-dp");
    server.edit("project.task", link.resId, { name: "Renamed in Odoo" });
    server.fetchMock.mockClear();

    await svc.syncAll(CREDS);

    const entry = traces(server.fetchMock)[0].body.params.args![0][0];
    expect(entry.event).toBe("receive");
    expect(entry.changes).toEqual({ fields: ["title"], added: 0, changed: 0, moved: 0, removed: 0 });
    const kept = (await db.getNotePulledChanges("tr-dp"))!;
    expect(entry.changes).toEqual({
      fields: kept.fields, added: kept.added, changed: kept.changed, moved: kept.moved, removed: kept.removed,
    });
  });

  it("detail on: a write of a link without a base carries no changes", async () => {
    const server = odoo(true, true);
    const { link } = await createdBySync(server, "tr-db");
    const { base: _base, ...params } = link.params ?? {};
    await db.setNoteLinkParams(link.id, params);
    await editOnPhone("tr-db", "Renamed");
    server.fetchMock.mockClear();

    await svc.pushNote(CREDS, "tr-db", { userInitiated: true });

    expect(traces(server.fetchMock)[0].body.params.args![0]).toEqual([{
      model: "project.task", res_id: link.resId, client_uuid: link.clientUuid, event: "send", at: expect.any(String),
    }]);
  });

  it("detail off: the settings are read, no changes travel", async () => {
    const server = odoo(true);
    await createdBySync(server, "tr-do");

    expect(settingsRead(server.fetchMock)).toBe(true);
    expect(traces(server.fetchMock)[0].body.params.args![0][0]).not.toHaveProperty("changes");
  });
});

// ─── SyncService — key transport ─────────────────────────────────────────────

describe("SyncService — key transport", () => {
  const KEY = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";
  const RENEWED_KEY = "fedcba9876543210fedcba9876543210fedcba98";
  const UUID = "6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7";
  const KEY_CREDS: SyncCredentials = {
    odooUrl: "https://odoo.example.org",
    username: "demo",
    password: "",
    database: "demo_db",
    authMode: "apikey",
    key: { uid: 7, key: KEY, deviceUuid: UUID },
  };

  let svc: SyncService;
  let db: DatabaseService;

  /** A guard whose fresh() answers with `answer`; noteServerState records its calls. */
  function fakeGuard(answer: (opts: { refused?: boolean }) => SyncCredentials | null) {
    return {
      fresh: vi.fn(async (_creds: SyncCredentials, opts: { refused?: boolean }) => answer(opts)),
      noteServerState: vi.fn(async (_creds: SyncCredentials, _ping: PingResult) => {}),
    };
  }

  /** A fetch mock that answers each request from its url and decoded JSON body. */
  function routedFetch(answer: (body: any, url: string) => object) {
    return vi.fn(async (url: string, init: { body: string }) => {
      const text = JSON.stringify(answer(JSON.parse(init.body), url));
      return { ok: true, status: 200, text: async () => text, headers: { forEach: () => {} } } as unknown as Response;
    });
  }

  function bodyOf(fetchMock: ReturnType<typeof vi.fn>, index: number): any {
    return JSON.parse(fetchMock.mock.calls[index][1].body);
  }

  const urlsOf = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map((c) => String(c[0]));

  /** One model call through creds' transport (a session, or the key on /jsonrpc): the ids of the tasks it reads. */
  const searchTasks = (c: SyncCredentials): Promise<number[]> =>
    svc.rpc.callWithRpc(c, (sid) => svc.rpc.jsonRpc(c.odooUrl, sid, "project.task", "search_read", [], { fields: ["id"] }))
      .then((rows: { id: number }[]) => rows.map((r) => r.id));

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await prepareSyncDb(db, [CREDS, KEY_CREDS]);
    // A linked task on each server, so a pull has something to ask
    await db.addNote(makeNote({ id: "kt-1" }));
    await linkTask(db, "kt-1", 3, syncConfigIdOf(KEY_CREDS));
    await db.addNote(makeNote({ id: "kt-2" }));
    await linkTask(db, "kt-2", 4, CONFIG_ID);
    svc = new SyncService(db);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("key mode posts execute_kw to /jsonrpc", async () => {
    svc.setKeyGuard(fakeGuard(() => KEY_CREDS));
    const fetchMock = mockFetch({ result: [] });
    vi.stubGlobal("fetch", fetchMock);

    await searchTasks(KEY_CREDS);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://odoo.example.org/jsonrpc");
    const body = bodyOf(fetchMock, 0);
    expect(body.params.service).toBe("object");
    expect(body.params.method).toBe("execute_kw");
    expect(body.params.args.slice(0, 5)).toEqual(["demo_db", 7, KEY, "project.task", "search_read"]);
    expect(urlsOf(fetchMock).some((u) => u.includes("/web/"))).toBe(false);
  });

  it("AccessDenied renews once and retries", async () => {
    const renewed: SyncCredentials = { ...KEY_CREDS, key: { ...KEY_CREDS.key!, key: RENEWED_KEY } };
    const guard = fakeGuard((opts) => (opts.refused ? renewed : KEY_CREDS));
    svc.setKeyGuard(guard);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true, status: 200,
        text: async () => JSON.stringify({
          error: { code: 200, message: "Odoo Server Error", data: { name: "odoo.exceptions.AccessDenied", message: "Access Denied" } },
        }),
      })
      .mockResolvedValueOnce({
        ok: true, status: 200,
        text: async () => JSON.stringify({ result: [{ id: 3, write_date: "2027-01-01 10:00:00" }] }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const ids = await searchTasks(KEY_CREDS);

    expect(ids).toEqual([3]);
    expect(guard.fresh.mock.calls.map((c) => c[1])).toEqual([{}, { refused: true }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodyOf(fetchMock, 1).params.args[2]).toBe(RENEWED_KEY);
  });

  it("revoked key-mode creds never use the session", async () => {
    const fetchMock = mockFetch({ result: { uid: 7, session_id: "session-example" } });
    vi.stubGlobal("fetch", fetchMock);

    // No guard set: key mode cannot proceed.
    await expect(searchTasks(KEY_CREDS)).rejects.toBeInstanceOf(KeyUnavailableError);

    svc.setKeyGuard(fakeGuard(() => null));
    await expect(searchTasks(KEY_CREDS)).rejects.toBeInstanceOf(KeyUnavailableError);

    expect(urlsOf(fetchMock).some((u) => u.includes("/web/"))).toBe(false);
  });

  it("key RPC error never contains the key", async () => {
    svc.setKeyGuard(fakeGuard(() => KEY_CREDS));

    vi.stubGlobal("fetch", mockFetch({
      error: { code: 200, message: "Odoo Server Error", data: { name: "builtins.ValueError", message: `bad call ${KEY}` } },
    }));
    const rpcError = await searchTasks(KEY_CREDS).catch((e: Error) => e);
    expect(rpcError).toBeInstanceOf(Error);
    expect((rpcError as Error).message).toContain("project.task.search_read");
    expect((rpcError as Error).message).not.toContain(KEY);

    vi.stubGlobal("fetch", mockFetch({ echoed: KEY }, 500));
    const httpError = await searchTasks(KEY_CREDS).catch((e: Error) => e);
    expect(httpError).toBeInstanceOf(Error);
    expect((httpError as Error).message).toContain("HTTP 500");
    expect((httpError as Error).message).not.toContain(KEY);
  });

  it("syncAll pings once in key mode, every call on /jsonrpc", async () => {
    const guard = fakeGuard(() => KEY_CREDS);
    svc.setKeyGuard(guard);
    svc.appVersion = "1.2.3";
    const fetchMock = routedFetch((body) =>
      body.params.args?.[4] === "mobile_ping"
        ? { result: { state: "active", key_expiry: "2027-01-03T12:00:00Z", reconfirm_deadline: "2027-03-01T12:00:00Z" } }
        : { result: [] }
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.syncAll(KEY_CREDS);

    expect(result.errors).toEqual([]);
    expect(urlsOf(fetchMock).every((u) => u === "https://odoo.example.org/jsonrpc")).toBe(true);
    const bodies = fetchMock.mock.calls.map((_c, i) => bodyOf(fetchMock, i));
    expect(bodies.filter((b) => b.params.args[4] === "mobile_ping")).toHaveLength(1);
    expect(bodies.at(-1).params.args.slice(3)).toEqual([
      "erplibre.mobile.device", "mobile_ping", [UUID], { app_version: "1.2.3" },
    ]);
    expect(guard.noteServerState).toHaveBeenCalledTimes(1);
    expect(guard.noteServerState).toHaveBeenCalledWith(KEY_CREDS, {
      state: "active",
      keyExpiry: "2027-01-03T12:00:00Z",
      reconfirmDeadline: "2027-03-01T12:00:00Z",
    });
  });

  it("the ping hands Odoo's sync settings to the guard, a value the app does not take as none", async () => {
    const guard = fakeGuard(() => KEY_CREDS);
    svc.setKeyGuard(guard);
    vi.stubGlobal("fetch", routedFetch((body) =>
      body.params.args?.[4] === "mobile_ping"
        ? { result: { state: "active", sync: { auto_sync: false, poll_interval_minutes: 7 } } }
        : { result: [] }
    ));

    await svc.syncAll(KEY_CREDS);

    expect(guard.noteServerState).toHaveBeenCalledWith(KEY_CREDS, {
      state: "active",
      sync: { autoSync: false, pollIntervalMinutes: null },
    });
  });

  it("the trace goes before the ping", async () => {
    svc.setKeyGuard(fakeGuard(() => KEY_CREDS));
    svc.appVersion = "1.2.3";
    svc.trace.note(syncConfigIdOf(KEY_CREDS), { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
    const fetchMock = routedFetch((body) => {
      const method = body.params.args?.[4];
      if (method === "mobile_ping") return { result: { state: "active" } };
      if (method === "fields_get") return { result: { client_uuid: {} } };
      if (method === "mobile_trace") return { result: 1 };
      return { result: [] };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.syncAll(KEY_CREDS);

    expect(result.errors).toEqual([]);
    const bodies = fetchMock.mock.calls.map((_c, i) => bodyOf(fetchMock, i));
    expect(bodies.slice(-2).map((b) => b.params.args.slice(3, 5))).toEqual([
      ["erplibre.mobile.sync.link", "mobile_trace"],
      ["erplibre.mobile.device", "mobile_ping"],
    ]);
    expect(bodies.at(-2).params.args[6]).toEqual({ device_uuid: UUID, app_version: "1.2.3" });
    expect(svc.trace.hasPending(syncConfigIdOf(KEY_CREDS))).toBe(false);
  });

  it("a trace whose request fails is not sent again after the ping", async () => {
    svc.setKeyGuard(fakeGuard(() => KEY_CREDS));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const configId = syncConfigIdOf(KEY_CREDS);
    svc.trace.note(configId, { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
    const answered = routedFetch((body) => {
      const method = body.params.args?.[4];
      if (method === "mobile_ping") return { result: { state: "active" } };
      if (method === "fields_get") return { result: { client_uuid: {} } };
      if (method === "mobile_trace") return { result: 1 };
      return { result: [] };
    });
    let traceCalls = 0;
    const fetchMock = vi.fn(async (url: string, init: { body: string }) => {
      if (JSON.parse(init.body).params.args?.[4] === "mobile_trace" && traceCalls++ === 0) {
        throw new TypeError("Failed to fetch");
      }
      return answered(url, init);
    });
    vi.stubGlobal("fetch", fetchMock);

    await svc.syncAll(KEY_CREDS);

    const methods = fetchMock.mock.calls.map((_c, i) => bodyOf(fetchMock, i).params.args?.[4]);
    expect(methods.filter((m) => m === "mobile_trace")).toHaveLength(1);
    expect(methods.at(-1)).toBe("mobile_ping");
    expect(svc.trace.pending(configId).map((e) => e.clientUuid)).toEqual(["c-3"]);
  });

  it("a failed ping is a warning, not a sync error", async () => {
    const guard = fakeGuard(() => KEY_CREDS);
    svc.setKeyGuard(guard);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = routedFetch((body) =>
      body.params.args?.[4] === "mobile_ping"
        ? { error: { code: 200, message: "Odoo Server Error", data: { name: "builtins.KeyError", message: `missing ${KEY}` } } }
        : { result: [] }
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.syncAll(KEY_CREDS);

    expect(result.errors).toEqual([]);
    expect(bodyOf(fetchMock, fetchMock.mock.calls.length - 1).params.args[6]).toEqual({});
    expect(guard.noteServerState).not.toHaveBeenCalled();
    const pingWarnings = warn.mock.calls.filter((c) => String(c[0]).includes("ping"));
    expect(pingWarnings).toHaveLength(1);
    expect(JSON.stringify(pingWarnings[0])).not.toContain(KEY);
    expect(JSON.stringify(pingWarnings[0])).not.toContain("missing");
  });

  it("password mode never pings nor uses /jsonrpc", async () => {
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "fake-session", odooMajorVersion: 18 }),
    });
    const fetchMock = mockFetch({ result: [] });
    vi.stubGlobal("fetch", fetchMock);

    await svc.syncAll(CREDS);

    expect(fetchMock).toHaveBeenCalled();
    expect(urlsOf(fetchMock).every((u) => u === `${CREDS.odooUrl}/web/dataset/call_kw`)).toBe(true);
  });

  // ── Hybrid rule: key for model calls, the password session for session routes only ──

  it("key mode without a password: sync on the key, a session route refused before any request", async () => {
    svc.setKeyGuard(fakeGuard(() => KEY_CREDS));
    const fetchMock = mockFetch({ result: [] });
    vi.stubGlobal("fetch", fetchMock);

    await searchTasks(KEY_CREDS);
    expect(urlsOf(fetchMock)).toEqual(["https://odoo.example.org/jsonrpc"]);

    const refused = await svc.rpc.callWithAuth(KEY_CREDS, (sid) =>
      svc.rpc.jsonRoute(KEY_CREDS.odooUrl, sid, "/mail/data", {})).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(SessionRequiredError);
    expect((refused as Error).message).toContain("mot de passe");
    await expect(svc.rpc.getSession(KEY_CREDS)).rejects.toBeInstanceOf(SessionRequiredError);
    expect(urlsOf(fetchMock).some((u) => u.includes("/web/session"))).toBe(false);
    expect(urlsOf(fetchMock).some((u) => u.includes("/mail/"))).toBe(false);
  });

  it("key mode without a password: the companies come from res.users with the key", async () => {
    svc.setKeyGuard(fakeGuard(() => KEY_CREDS));
    const fetchMock = routedFetch((body) => {
      const [, , , model, method] = body.params.args;
      if (model === "res.users" && method === "read") {
        return { result: [{ id: 7, partner_id: [11, "Demo"], company_id: [2, "Two"], company_ids: [1, 2] }] };
      }
      if (model === "res.company") return { result: [{ id: 1, name: "One" }, { id: 2, name: "Two" }] };
      return { result: [] };
    });
    vi.stubGlobal("fetch", fetchMock);

    const { companies } = await svc.serverCompanies(KEY_CREDS, { online: true });

    expect(companies).toEqual([{ id: 2, name: "Two" }, { id: 1, name: "One" }]);
    const info = await svc.rpc.sessionInfo(KEY_CREDS);
    expect(info.uid).toBe(7);
    expect(info.partnerId).toBe(11);
    expect(urlsOf(fetchMock).every((u) => u === "https://odoo.example.org/jsonrpc")).toBe(true);
  });

  it("key mode with a password: sync still on the key, a session route opens the password session", async () => {
    const withPassword: SyncCredentials = { ...KEY_CREDS, password: "example-password" };
    svc.setKeyGuard(fakeGuard(() => withPassword));
    const fetchMock = routedFetch((_body, url) => {
      if (url.endsWith("/web/session/authenticate")) return { result: { uid: 7, session_id: "session-example" } };
      if (url.endsWith("/mail/data")) return { result: { Store: {} } };
      return { result: [] };
    });
    vi.stubGlobal("fetch", fetchMock);

    await searchTasks(withPassword);
    expect(urlsOf(fetchMock)).toEqual(["https://odoo.example.org/jsonrpc"]);

    await svc.rpc.callWithAuth(withPassword, (sid) =>
      svc.rpc.jsonRoute(withPassword.odooUrl, sid, "/mail/data", {}));
    const urls = urlsOf(fetchMock);
    expect(urls).toContain("https://odoo.example.org/web/session/authenticate");
    expect(urls.at(-1)).toBe("https://odoo.example.org/mail/data");
    const login = fetchMock.mock.calls.findIndex((c) => String(c[0]).endsWith("/web/session/authenticate"));
    expect(bodyOf(fetchMock, login).params).toEqual({ db: "demo_db", login: "demo", password: "example-password" });

    // A sync after the session exists still goes through the key
    fetchMock.mockClear();
    await searchTasks(withPassword);
    expect(urlsOf(fetchMock)).toEqual(["https://odoo.example.org/jsonrpc"]);
  });

  it("credentialsFrom carries the key only in key mode", () => {
    const base: Application = {
      ...PASSWORD_MODE,
      url: "https://odoo.example.org",
      username: "demo",
      password: "example-password",
      database: "demo_db",
      odooVersion: "18.0",
      autoSync: false,
      pollIntervalMinutes: 15,
      ntfyUrl: "",
      ntfyTopic: "",
      ntfyToken: "",
      uid: 7,
      apiKey: KEY,
      deviceUuid: UUID,
    };

    const password = SyncService.credentialsFrom(base, "demo_db");
    expect(password.authMode).toBe("password");
    expect(password.key).toBeUndefined();
    expect(password.password).toBe("example-password");

    const keyed = SyncService.credentialsFrom({ ...base, authMode: "apikey" }, "demo_db");
    expect(keyed).toEqual({
      odooUrl: "https://odoo.example.org",
      username: "demo",
      password: "example-password",
      database: "demo_db",
      authMode: "apikey",
      key: { uid: 7, key: KEY, deviceUuid: UUID },
    });
  });
});

describe("pushErrorCode", () => {
  it("leaves out what is retried or settled elsewhere, and names the rest", () => {
    expect(pushErrorCode(new ServerUnreachableError("x"))).toBeNull();
    expect(pushErrorCode(new RequestNotSentError("x"))).toBeNull();
    expect(pushErrorCode(new SyncConflictError("x"))).toBeNull();
    expect(pushErrorCode(new OutboxRetryLaterError("x", new Date().toISOString()))).toBeNull();
    expect(pushErrorCode(new OutboxHeldError("x", "slot"))).toBeNull();
    expect(pushErrorCode(new OutboxBlockedError("x", "refused"))).toBe("refused");
    expect(pushErrorCode(new OutboxBlockedError("x", "ambiguous"))).toBe("blocked");
    expect(pushErrorCode(new RemoteRecordDeletedError("x"))).toBe("deleted");
    expect(pushErrorCode(new Error("x"))).toBe("failed");
  });
});
