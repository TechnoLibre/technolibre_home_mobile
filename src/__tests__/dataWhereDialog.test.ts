import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Neither plugin has a vitest alias; the note screen and the track entry import them.
vi.mock("@capacitor/geolocation", () => ({
  Geolocation: { requestPermissions: vi.fn(), watchPosition: vi.fn(), clearWatch: vi.fn() },
}));
vi.mock("@capacitor/camera", () => ({
  Camera: { getPhoto: vi.fn(), requestPermissions: vi.fn() },
  CameraResultType: { Uri: "uri" },
  CameraSource: { Camera: "CAMERA", Photos: "PHOTOS" },
}));
// The rules stay real: only the read of the local tables is stubbed.
vi.mock("../services/dataMap", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/dataMap")>()),
  loadDataMapInput: vi.fn(),
}));

import { setLocale, t } from "../i18n";
import { Events } from "../constants/events";
import { NoteLink } from "../services/databaseService";
import { Note, NoteEntry, NoteEntryTrackParams } from "../models/note";
import { trackSignature } from "../services/map/trackOdoo";
import { TrackUpload } from "../services/map/trackUploadStore";
import type { RemoteDeletion } from "../services/noteRemoteDelete";
import { DataMapInput, NoteWhere, TrackWhere, loadDataMapInput } from "../services/dataMap";
import {
  DataWhereDialogComponent, noteDeleteLines, timeAhead, trackDeleteLines,
} from "../components/options/sync_data/data_where_dialog_component";
import { NoteEntryTrackComponent } from "../components/note_entry/track/note_entry_track_component";
import { NoteComponent } from "../components/note/note_component";
import { EventBus } from "@odoo/owl";

const A = "https://odoo.example.com|admin|mydb";
const B = "https://other.example.com|admin|otherdb";
const NOW = Date.parse("2026-01-02T12:00:00.000Z");
const T = "2026-01-02T09:00:00.000Z";

function stubStorage(lang = "fr") {
  const store: Record<string, string> = { app_lang: lang };
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
  });
}

function input(over: Partial<DataMapInput> = {}): DataMapInput {
  return {
    notes: [], syncRows: [], links: [], ops: [], uploads: [],
    liveConfigIds: [A, B], geoTrackMissing: [], trackUploadEnabled: true, syncStopped: new Map(), now: NOW,
    ...over,
  };
}

function note(id: string, title: string, entries: NoteEntry[] = []): Note {
  return { id, title, done: false, archived: false, pinned: false, tags: [], entries };
}

const PARAMS: NoteEntryTrackParams = {
  name: "Tournée du matin", state: "done", startedAt: NOW - 3_600_000, endedAt: NOW,
  distanceM: 1234, elapsedS: 3600, movingS: 3000, pointCount: 5, bbox: null,
};

function track(id: string): NoteEntry {
  return { id, type: "track", params: { ...PARAMS } };
}

function link(noteId: string, configId: string, over: Partial<NoteLink> = {}): NoteLink {
  return {
    id: `link-${noteId}-${configId}`, noteId, configId, model: "project.task", resId: 41, kind: "create",
    remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: T, params: {},
    ...over,
  };
}

/** A copy of the track on the server at its current signature. */
function copy(entryId: string, configId: string): TrackUpload {
  return {
    entryId, configId, remoteId: 7, sig: trackSignature(PARAMS), refusedSig: null, error: null, updatedAt: T,
  };
}

/** n1 synced on A with its task there. */
function synced(over: Partial<DataMapInput> = {}): DataMapInput {
  return input({
    notes: [note("n1", "Visite")],
    syncRows: [{ id: "n1", perServer: { [A]: "synced" } }],
    links: [link("n1", A)],
    ...over,
  });
}

const ODOO: RemoteDeletion[] = [{
  configId: A, server: "odoo.example.com", records: [{ model: "project.task", resId: 41 }], tracks: 1,
}];

function where(over: Partial<NoteWhere> = {}): NoteWhere {
  return {
    noteId: "n1", title: "Visite", places: [], removedServers: [], localOnly: true, reason: null,
    queuedOps: 0, tracks: [], ...over,
  };
}

function trackPlaceOn(server: string, remoteId: number | null) {
  return {
    configId: `https://${server}|admin|mydb`, server, state: "synced" as const, remoteId, stale: false,
    error: null, lastSyncedAt: T, ops: [],
  };
}

function trackAt(places: TrackWhere["places"]): TrackWhere {
  return {
    entryId: "e1", noteId: "n1", name: "Tournée du matin", places,
    localOnly: places.length === 0, reason: null,
  };
}

let preview: ReturnType<typeof vi.fn>;

/** The Owl mock never runs onMounted: setup() then load() by hand. */
async function make(target: unknown, data: DataMapInput | Error) {
  if (data instanceof Error) vi.mocked(loadDataMapInput).mockRejectedValue(data);
  else vi.mocked(loadDataMapInput).mockResolvedValue(data);
  const c = new (DataWhereDialogComponent as any)();
  c.env = { databaseService: {}, syncService: { remoteDelete: { preview } } };
  c.props = { target, onClose: vi.fn() };
  c.setup();
  await c.load();
  return c;
}

beforeEach(() => {
  stubStorage();
  setLocale("fr");
  vi.mocked(loadDataMapInput).mockReset();
  preview = vi.fn(async () => ODOO);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("noteDeleteLines", () => {
  it("nothing in Odoo: the plain deletion", () => {
    expect(noteDeleteLines(where(), [])).toEqual([
      "« Supprimer » : retire la note de ce téléphone ; rien à supprimer dans Odoo.",
    ]);
  });

  it("records in Odoo: delete everywhere, one line per server, then forget", () => {
    expect(noteDeleteLines(where(), ODOO)).toEqual([
      "« Supprimer partout » : retire la note de ce téléphone et supprime dans Odoo :",
      "odoo.example.com : la tâche #41, 1 trace(s) GPS",
      "« Oublier sur ce téléphone » : retire la note de ce téléphone seulement ; Odoo garde tout.",
    ]);
  });

  it("an unread preview: unknown, then forget", () => {
    expect(noteDeleteLines(where(), null)).toEqual([
      t("note.delete.unknown"),
      "« Oublier sur ce téléphone » : retire la note de ce téléphone seulement ; Odoo garde tout.",
    ]);
  });

  it("queued rows: the last line says how many are dropped", () => {
    const lines = noteDeleteLines(where({ queuedOps: 2 }), ODOO);
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe("2 envoi(s) en attente seraient abandonnés.");
  });
});

describe("trackDeleteLines", () => {
  it("a copy on a server: its deletion there, and forgetting keeps it", () => {
    const lines = trackDeleteLines(trackAt([trackPlaceOn("odoo.example.com", 7)]));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("(odoo.example.com)");
    expect(lines[1]).toBe("« Oublier sur ce téléphone » sur sa note : la copie reste dans Odoo.");
  });

  it("no copy: the local deletion", () => {
    expect(trackDeleteLines(trackAt([trackPlaceOn("odoo.example.com", null)]))).toEqual([
      "Supprimer cette trace de la note : la retire de ce téléphone ; aucune copie dans Odoo.",
    ]);
  });
});

describe("timeAhead", () => {
  const now = new Date(NOW);
  const short = (n: number, unit: Intl.RelativeTimeFormatUnit) =>
    new Intl.RelativeTimeFormat("fr", { numeric: "auto", style: "short" }).format(n, unit);

  it("a retry 30 seconds away reads in one minute, five minutes in five", () => {
    expect(timeAhead(new Date(NOW + 30_000).toISOString(), "fr", now)).toBe(short(1, "minute"));
    expect(timeAhead(new Date(NOW + 5 * 60_000).toISOString(), "fr", now)).toBe(short(5, "minute"));
  });

  it("hours and days count whole units; a past time is now; garbage is null", () => {
    expect(timeAhead(new Date(NOW + 90 * 60_000).toISOString(), "fr", now)).toBe(short(1, "hour"));
    expect(timeAhead(new Date(NOW + 2 * 86_400_000).toISOString(), "fr", now)).toBe(short(2, "day"));
    expect(timeAhead(new Date(NOW - 60_000).toISOString(), "fr", now)).toBe(short(0, "second"));
    expect(timeAhead("not a date", "fr", now)).toBeNull();
  });
});

describe("DataWhereDialogComponent.load", () => {
  it("load on a stored note reads the snapshot and the preview", async () => {
    const data = synced();
    const c = await make({ kind: "note", noteId: "n1" }, data);
    expect(c.state.loading).toBe(false);
    expect(c.state.failed).toBe(false);
    expect(c.state.note.noteId).toBe("n1");
    expect(c.state.note.places.map((p: any) => p.server)).toEqual(["odoo.example.com"]);
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenCalledWith(data.notes[0]);
    expect(c.state.deleteLines[0]).toBe(
      "« Supprimer partout » : retire la note de ce téléphone et supprime dans Odoo :");
  });

  it("an unsaved note is phone-only and asks no preview", async () => {
    const c = await make({ kind: "note", noteId: "new" }, synced());
    expect(c.state.note.localOnly).toBe(true);
    expect(c.state.note.places).toEqual([]);
    expect(preview).not.toHaveBeenCalled();
    expect(c.state.deleteLines).toEqual([]);
    expect(c.state.failed).toBe(false);
  });

  it("no server: phone-only with the no-server reason", async () => {
    const c = await make({ kind: "note", noteId: "n1" }, synced({ liveConfigIds: [] }));
    expect(c.state.note.localOnly).toBe(true);
    expect(c.state.note.reason).toBe("no_server");
  });

  it("a preview that rejects shows the unknown line", async () => {
    preview.mockRejectedValue(new Error("database locked"));
    const c = await make({ kind: "note", noteId: "n1" }, synced());
    expect(c.state.failed).toBe(false);
    expect(c.state.deleteLines[0]).toBe(t("note.delete.unknown"));
  });

  it("a track target reads trackWhere", async () => {
    const c = await make({ kind: "track", entryId: "e1" }, input({
      notes: [note("n1", "Visite", [track("e1")])],
      uploads: [copy("e1", A)],
    }));
    expect(c.state.track.entryId).toBe("e1");
    expect(c.state.note).toBeNull();
    expect(preview).not.toHaveBeenCalled();
    expect(c.state.deleteLines[0]).toContain("(odoo.example.com)");
  });

  it("a load that throws sets failed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = await make({ kind: "note", noteId: "n1" }, new Error("database locked"));
    expect(c.state.failed).toBe(true);
    expect(c.state.loading).toBe(false);
    expect(c.state.note).toBeNull();
    warn.mockRestore();
  });

  it("a note target carries the state of its tracks", async () => {
    const c = await make({ kind: "note", noteId: "n1" }, synced({
      notes: [note("n1", "Visite", [track("e1")])],
      uploads: [copy("e1", A)],
    }));
    expect(c.state.note.tracks).toEqual([expect.objectContaining({
      entryId: "e1", places: [expect.objectContaining({ state: "synced" })],
    })]);
  });
});

describe("the inspector's entry points", () => {
  it("the track entry asks the note to open its inspector", () => {
    const c = new (NoteEntryTrackComponent as any)();
    const eventBus = { trigger: vi.fn() };
    c.env = { eventBus };
    c.props = { id: "e1" };
    c.openWhere();
    expect(eventBus.trigger).toHaveBeenCalledWith(Events.OPEN_DATA_WHERE, { kind: "track", entryId: "e1" });
  });

  it("the note screen opens its inspector on itself and closes it", () => {
    const c = new (NoteComponent as any)();
    c.state = { noteId: "n1", whereTarget: null };
    c.openWhere();
    expect(c.state.whereTarget).toEqual({ kind: "note", noteId: "n1" });
    c.closeWhere();
    expect(c.state.whereTarget).toBeNull();
  });

  it("the note screen takes a track target only for an entry it holds", () => {
    const eventBus = new EventBus();
    const c = new (NoteComponent as any)();
    c.state = { noteId: "n1", note: note("n1", "Visite", [track("e1")]), whereTarget: null };
    c.env = { eventBus };
    c.listenForEvents();
    eventBus.trigger(Events.OPEN_DATA_WHERE, { kind: "track", entryId: "e9" });
    expect(c.state.whereTarget).toBeNull();
    eventBus.trigger(Events.OPEN_DATA_WHERE, { kind: "track", entryId: "e1" });
    expect(c.state.whereTarget).toEqual({ kind: "track", entryId: "e1" });
  });
});
