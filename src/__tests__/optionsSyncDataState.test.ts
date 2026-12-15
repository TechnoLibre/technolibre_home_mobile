import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// buildDataMap stays real: only the read of the local tables is stubbed.
vi.mock("../services/dataMap", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/dataMap")>()),
  loadDataMapInput: vi.fn(),
}));

import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { NoteLink, OutboxOp, OutboxStatus } from "../services/databaseService";
import { Note, NoteEntry, NoteEntryTrackParams } from "../models/note";
import { RECORD_UNLINK } from "../services/noteRemoteDelete";
import { TRACK_DELETE } from "../services/map/trackSync";
import { DataMapInput, loadDataMapInput } from "../services/dataMap";
import { OptionsSyncDataComponent } from "../components/options/sync_data/options_sync_data_component";

const A = "https://odoo.example.com|admin|mydb";
const B = "https://other.example.com|admin|otherdb";
const NOW = Date.parse("2026-01-02T12:00:00.000Z");

const DICTS: Array<[string, Record<string, string>]> = [["fr", fr], ["en", en]];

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

/** A track still recording: on this phone only. */
function track(id: string, name: string): NoteEntry {
  const params: NoteEntryTrackParams = {
    name, state: "recording", startedAt: NOW, endedAt: null, distanceM: 0, elapsedS: 0, movingS: 0,
    pointCount: 0, bbox: null,
  };
  return { id, type: "track", params };
}

function link(noteId: string, configId: string, over: Partial<NoteLink> = {}): NoteLink {
  return {
    id: `link-${noteId}`, noteId, configId, model: "project.task", resId: 41, kind: "create",
    remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null, params: {},
    ...over,
  };
}

function op(id: string, noteId: string, configId: string, kind: string, status: OutboxStatus, over: Partial<OutboxOp> = {}): OutboxOp {
  const at = "2026-01-01T00:00:00.000Z";
  return {
    id, clientUuid: `uuid-${id}`, noteId, configId, kind, params: {}, status,
    attempts: 0, nextAttemptAt: null, lastError: null, dependsOn: null, createdAt: at, updatedAt: at,
    ...over,
  };
}

/** n1 synced on A with its task there, n2 on this phone only and untitled. */
function twoNotes(over: Partial<DataMapInput> = {}): DataMapInput {
  return input({
    notes: [note("n1", "Tournée du lundi"), note("n2", "")],
    syncRows: [{ id: "n1", perServer: { [A]: "synced" } }],
    links: [link("n1", A)],
    ...over,
  });
}

/** The Owl mock never runs onMounted: setup() then load() by hand. */
async function make(data: DataMapInput | Error) {
  if (data instanceof Error) vi.mocked(loadDataMapInput).mockRejectedValue(data);
  else vi.mocked(loadDataMapInput).mockResolvedValue(data);
  const c = new (OptionsSyncDataComponent as any)();
  c.env = { databaseService: {} };
  c.setup();
  await c.load();
  return c;
}

beforeEach(() => {
  vi.mocked(loadDataMapInput).mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("where-is-my-data page — live state", () => {
  it("load builds one group per live server, then the phone group", async () => {
    const c = await make(twoNotes());
    expect(c.state.failed).toBe(false);
    expect(c.state.map.servers.map((s: any) => s.server)).toEqual(["odoo.example.com", "other.example.com"]);
    expect(c.state.map.servers[0].tasks.synced).toEqual(["n1"]);
    expect(c.state.map.localNotes).toEqual(["n2"]);
    expect(c.state.labels.n2).toBe("(Sans titre)");
  });

  it.each(DICTS)("the copy of every count row exists in %s", (_lang, dict) => {
    const keys = [
      "data_map.state.title", "data_map.state.notes", "data_map.state.tasks", "data_map.state.tracks",
      "data_map.state.deletions", "data_map.state.local", "data_map.state.local_notes",
      "data_map.state.local_tracks", "data_map.state.no_server", "data_map.state.upload_off",
      "data_map.state.load_error", "data_map.count.synced", "data_map.count.pending", "data_map.count.error",
    ];
    expect(keys.filter((k) => typeof dict[k] !== "string" || !dict[k].trim())).toEqual([]);
    expect(fr["data_map.state.local_notes"]).toBe("Notes : {count}");
    expect(fr["data_map.state.local_tracks"]).toBe("Traces GPS : {count}");
  });

  it("items of a task list name the note", async () => {
    const c = await make(twoNotes());
    expect(c.items(c.listKey(A, "tasks", "synced"))).toEqual([{ id: "n1", label: "Tournée du lundi" }]);
  });

  it("a load that throws shows the error line", async () => {
    const c = await make(new Error("database closed"));
    expect(c.state.failed).toBe(true);
    expect(c.state.map).toBeNull();
  });

  it("toggle opens one list at a time and closes it again", async () => {
    const c = await make(twoNotes());
    const k1 = c.listKey(A, "notes", "synced");
    const k2 = c.listKey("local", "notes", "all");
    expect(k1).toBe(`${A}|notes|synced`);
    c.toggle(k1);
    c.toggle(k2);
    expect(c.state.open).toBe(k2);
    c.toggle(k2);
    expect(c.state.open).toBeNull();
  });

  it("items name notes, tracks and pending deletions", async () => {
    const c = await make(twoNotes({
      notes: [
        note("n1", "Tournée du lundi"), note("n2", "", [track("e3", "")]),
        note("n3", "Visite du chantier", [track("e1", ""), track("e2", "Retour")]),
      ],
      ops: [
        op("op-del", "unlink:n9", A, RECORD_UNLINK, "queued", { params: { model: "project.task", resId: 41 } }),
        op("op-lead", "unlink:n8", B, RECORD_UNLINK, "queued", { params: { model: "crm.lead", resId: null } }),
        op("op-track", "e9", B, TRACK_DELETE, "queued"),
      ],
    }));
    expect(c.items(c.listKey("local", "notes", "all"))).toEqual([
      { id: "n2", label: "(Sans titre)" }, { id: "n3", label: "Visite du chantier" },
    ]);
    expect(c.items(c.listKey("local", "tracks", "all"))).toEqual([
      { id: "e3", label: "(Sans titre)" }, { id: "e1", label: "Visite du chantier" }, { id: "e2", label: "Retour" },
    ]);
    expect(c.items(c.listKey(A, "deletions", "all"))).toEqual([{ id: "op-del", label: "la tâche #41" }]);
    expect(c.items(c.listKey(B, "deletions", "all"))).toEqual([
      { id: "op-lead", label: "l'opportunité en cours de création" },
      { id: "op-track", label: "une trace GPS" },
    ]);
  });

  it("no live server: no server group", async () => {
    const c = await make(twoNotes({ liveConfigIds: [] }));
    expect(c.state.map.servers).toEqual([]);
    expect(c.state.map.localNotes).toEqual(["n1", "n2"]);
  });
});
