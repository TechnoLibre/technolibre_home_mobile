import { describe, it, expect } from "vitest";
import { NoteLink, OutboxOp, OutboxStatus } from "../services/databaseService";
import { Note, NoteEntry, NoteEntryTrackParams } from "../models/note";
import { CHAT_NOTE } from "../services/chat/chatOutbox";
import { CALENDAR_NOTE } from "../services/activityCalendarService";
import { RECORD_UNLINK } from "../services/noteRemoteDelete";
import { TRACK_DELETE, TRACK_UPLOAD } from "../services/map/trackSync";
import { trackSignature } from "../services/map/trackOdoo";
import { TrackUpload } from "../services/map/trackUploadStore";
import { DataMapInput, buildDataMap, noteWhere, trackWhere } from "../services/dataMap";

const A = "https://odoo.example.com|admin|mydb";
const B = "https://other.example.com|admin|otherdb";
const GONE = "https://gone.example.com|admin|mydb";
const NOW = Date.parse("2026-01-02T12:00:00.000Z");

/** A snapshot with two live servers, A then B, and nothing else unless given. */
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

let seq = 0;

/** An ok "create" link of the note to project.task 41 on the server. */
function link(noteId: string, configId: string, over: Partial<NoteLink> = {}): NoteLink {
  seq++;
  return {
    id: `link-${seq}`, noteId, configId, model: "project.task", resId: 41, kind: "create",
    remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null, params: {},
    ...over,
  };
}

/** An outbox row, each one created a second after the previous. */
function op(noteId: string, configId: string, kind: string, status: OutboxStatus, over: Partial<OutboxOp> = {}): OutboxOp {
  seq++;
  const at = new Date(Date.parse("2026-01-01T00:00:00.000Z") + seq * 1000).toISOString();
  return {
    id: `op-${seq}`, clientUuid: `uuid-${seq}`, noteId, configId, kind, params: {}, status,
    attempts: 0, nextAttemptAt: null, lastError: null, dependsOn: null, createdAt: at, updatedAt: at,
    ...over,
  };
}

describe("dataMap — notes", () => {
  it("a note with no status, link or row is only on this phone", () => {
    const data = input({ notes: [note("n1", "Visit")] });
    expect(noteWhere(data, "n1")).toMatchObject({ localOnly: true, places: [], reason: null });
    const map = buildDataMap(data);
    expect(map.localNotes).toEqual(["n1"]);
    expect(map.servers.map((s) => s.configId)).toEqual([A, B]);
  });

  it("no live server: every note is local, reason no_server", () => {
    const data = input({ notes: [note("n1", "Visit")], liveConfigIds: [] });
    expect(noteWhere(data, "n1")).toMatchObject({ localOnly: true, places: [], reason: "no_server" });
    expect(buildDataMap(data).servers).toEqual([]);
  });

  it("an ok task link and a synced status: synced there, with its record and name", () => {
    const data = input({
      notes: [note("n1", "Visit")],
      syncRows: [{ id: "n1", perServer: { [A]: "synced" } }],
      links: [link("n1", A, {
        params: { base: { remote: { title: "Tournée" } } },
        lastSyncedAt: "2026-01-01T10:00:00.000Z",
      })],
    });
    expect(noteWhere(data, "n1").places).toEqual([{
      configId: A, server: "odoo.example.com", state: "synced",
      records: [{
        model: "project.task", resId: 41, kind: "create", remoteState: "ok",
        name: "Tournée", lastSyncedAt: "2026-01-01T10:00:00.000Z",
      }],
      ops: [],
      lastSyncedAt: "2026-01-01T10:00:00.000Z",
    }]);
  });

  it("an activity link is named by the record it is on", () => {
    const data = input({
      notes: [note("n1", "Visit")],
      links: [link("n1", A, { model: "mail.activity", resId: 9, kind: "activity", params: { resName: "Client X" } })],
    });
    expect(noteWhere(data, "n1").places[0].records[0].name).toBe("Client X");
  });

  it("an unreachable server stays pending, with its retry time", () => {
    const row = op("n1", A, "task.create", "failed", {
      attempts: 1, lastError: "Server unreachable", nextAttemptAt: "2026-01-02T12:01:00.000Z",
    });
    const data = input({
      notes: [note("n1", "Visit")],
      syncRows: [{ id: "n1", perServer: { [A]: "pending" } }],
      ops: [row],
    });
    const where = noteWhere(data, "n1");
    expect(where.places[0].state).toBe("pending");
    expect(where.places[0].ops).toEqual([{
      id: row.id, kind: "task.create", status: "failed", attempts: 1,
      lastError: "Server unreachable", retryAt: "2026-01-02T12:01:00.000Z",
    }]);
    expect(buildDataMap(data).servers[0].notes.pending).toEqual(["n1"]);
  });

  it("blocked, incomplete, error and conflict count as error; error wins over pending and synced", () => {
    const data = input({
      notes: ["n1", "n2", "n3", "n4", "n5", "n6"].map((id) => note(id, id)),
      syncRows: [
        { id: "n3", perServer: { [A]: "error" } },
        { id: "n4", perServer: { [A]: "conflict" } },
        { id: "n5", perServer: { [A]: "pending" } },
        { id: "n6", perServer: { [A]: "synced" } },
      ],
      links: [
        link("n5", A),
        link("n6", A, { params: { conflict: true } }),
      ],
      ops: [
        op("n1", A, "task.create", "blocked"),
        op("n2", A, "task.create", "incomplete"),
        op("n5", A, "activity.create", "blocked"),
      ],
    });
    const server = buildDataMap(data).servers[0];
    expect(server.notes.error).toEqual(["n1", "n2", "n3", "n4", "n5", "n6"]);
    expect(server.notes.pending).toEqual([]);
    expect(server.notes.synced).toEqual([]);
    expect(noteWhere(data, "n6").places[0].state).toBe("error");
  });

  it("tasks are counted per server from links and task.create rows", () => {
    const data = input({
      notes: ["n1", "n2", "n3", "n4", "n5"].map((id) => note(id, id)),
      links: [
        link("n1", A),
        link("n4", A, { params: { conflict: true } }),
        link("n5", A, { model: "crm.lead", resId: 5 }),
      ],
      ops: [
        op("n2", A, "task.create", "failed"),
        op("n3", A, "task.create", "blocked"),
      ],
    });
    const map = buildDataMap(data);
    expect(map.servers[0].tasks).toEqual({ synced: ["n1"], pending: ["n2"], error: ["n3", "n4"] });
    expect(map.servers[1].tasks).toEqual({ synced: [], pending: [], error: [] });
  });

  it("a link to a server no longer configured is listed as removed, never counted", () => {
    const data = input({ notes: [note("n1", "Visit")], links: [link("n1", GONE)] });
    expect(noteWhere(data, "n1")).toMatchObject({
      removedServers: ["gone.example.com"], places: [], localOnly: true,
    });
    expect(buildDataMap(data).servers.some((s) => s.configId === GONE)).toBe(false);
  });

  it("queuedOps counts the rows forgetting would drop", () => {
    const data = input({
      notes: [note("n1", "Visit")],
      ops: [
        op("n1", A, "task.create", "queued"),
        op("n1", B, "activity.create", "blocked"),
        op("n1", GONE, "task.create", "queued"),
      ],
    });
    expect(noteWhere(data, "n1").queuedOps).toBe(2);
  });

  it("chat, calendar and unlink rows are never notes; unlink rows are deletions", () => {
    const data = input({
      ops: [
        op(CHAT_NOTE, A, "message.post", "queued"),
        op(CALENDAR_NOTE, A, "activity.done", "failed"),
        op("unlink:n9", A, RECORD_UNLINK, "queued", { params: { model: "project.task", resId: 41 } }),
      ],
    });
    const map = buildDataMap(data);
    for (const server of map.servers) {
      expect(server.notes).toEqual({ synced: [], pending: [], error: [] });
    }
    expect(map.localNotes).toEqual([]);
    expect(map.servers[0].deletions).toEqual([
      { op: expect.objectContaining({ kind: "record.unlink" }), model: "project.task", resId: 41 },
    ]);
  });

  it("an id no note has is phone-only and untitled", () => {
    expect(noteWhere(input(), "new")).toEqual({
      noteId: "new", title: "", places: [], removedServers: [], localOnly: true,
      reason: null, queuedOps: 0, tracks: [],
    });
  });
});

// ─── Tracks ───────────────────────────────────────────────────────────────────

const START = Date.UTC(2026, 0, 2, 3, 0, 0);
const T = "2026-01-02T09:00:00.000Z";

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

const SIG = trackSignature(trackParams());

function track(id: string, over: Partial<NoteEntryTrackParams> = {}): NoteEntry {
  return { id, type: "track", params: trackParams(over) };
}

/** The track_uploads row of (entry, server): no copy, at the default track's signature. */
function upload(entryId: string, configId: string, over: Partial<TrackUpload> = {}): TrackUpload {
  return { entryId, configId, remoteId: null, sig: SIG, refusedSig: null, error: null, updatedAt: T, ...over };
}

describe("dataMap — tracks", () => {
  it("a done track with a copy at its signature is synced there", () => {
    const data = input({
      notes: [note("n1", "Walk", [track("e1")])],
      uploads: [upload("e1", A, { remoteId: 7 })],
    });
    expect(trackWhere(data, "e1")!.places).toEqual([{
      configId: A, server: "odoo.example.com", state: "synced", remoteId: 7,
      stale: false, error: null, lastSyncedAt: T, ops: [],
    }]);
  });

  it("a track of a note linked to no server stays on the phone, reason note_not_synced", () => {
    const data = input({ notes: [note("n1", "Walk", [track("e1"), track("e2", { state: "recording", endedAt: null })])] });
    expect(trackWhere(data, "e1")).toMatchObject({ localOnly: true, reason: "note_not_synced", places: [] });
    expect(trackWhere(data, "e2")).toMatchObject({ localOnly: true, reason: "note_not_synced", places: [] });
    expect(buildDataMap(input({ ...data, liveConfigIds: [A] })).localTracks).toEqual(["e1", "e2"]);
  });

  it("a link no longer ok sends nothing either", () => {
    const data = input({ notes: [note("n1", "Walk", [track("e1")])], links: [link("n1", A, { remoteState: "deleted" })] });
    expect(trackWhere(data, "e1")).toMatchObject({ localOnly: true, reason: "note_not_synced" });
  });

  it("a note chosen for a server, its sync pending or in error there with no link yet, is synced: the track waits there", () => {
    const pending = input({
      notes: [note("n1", "Walk", [track("e1")])],
      syncRows: [{ id: "n1", perServer: { [A]: "pending" } }],
      ops: [op("n1", A, "task.create", "failed", { attempts: 3, lastError: "Failed to fetch" })],
    });
    expect(noteWhere(pending, "n1").places.map((p) => [p.configId, p.state])).toEqual([[A, "pending"]]);
    expect(trackWhere(pending, "e1")).toMatchObject({ localOnly: false, reason: null });
    expect(trackWhere(pending, "e1")!.places.map((p) => [p.configId, p.state])).toEqual([[A, "pending"]]);

    const error = input({ notes: [note("n1", "Walk", [track("e1")])], syncRows: [{ id: "n1", perServer: { [B]: "error" } }] });
    expect(trackWhere(error, "e1")!.places.map((p) => [p.configId, p.state])).toEqual([[B, "pending"]]);

    const conflict = input({ notes: [note("n1", "Walk", [track("e1")])], syncRows: [{ id: "n1", perServer: { [B]: "conflict" } }] });
    expect(trackWhere(conflict, "e1")!.places.map((p) => [p.configId, p.state])).toEqual([[B, "pending"]]);

    const queued = input({ notes: [note("n1", "Walk", [track("e1")])], ops: [op("n1", B, "task.create", "queued")] });
    expect(trackWhere(queued, "e1")!.places.map((p) => [p.configId, p.state])).toEqual([[B, "pending"]]);
  });

  it("a note still synced on a server whose link is no longer ok is chosen there, yet no track waits for it", () => {
    const data = input({
      notes: [note("n1", "Walk", [track("e1")])],
      syncRows: [{ id: "n1", perServer: { [A]: "synced" } }],
      links: [link("n1", A, { remoteState: "done" })],
    });
    expect(trackWhere(data, "e1")).toMatchObject({ localOnly: true, reason: null, places: [] });
  });

  it("« Synchroniser toutes les notes » sends an unlinked note's track to its server, not an archived note's", () => {
    const data = input({ notes: [note("n1", "Walk", [track("e1")])], syncAllTarget: B });
    expect(trackWhere(data, "e1")!.places.map((p) => [p.configId, p.state])).toEqual([[B, "pending"]]);

    const archived = input({ notes: [{ ...note("n1", "Walk", [track("e1")]), archived: true }], syncAllTarget: B });
    expect(trackWhere(archived, "e1")).toMatchObject({ localOnly: true, reason: "note_not_synced" });
  });

  it("a track of a note linked on B goes to B only", () => {
    const data = input({ notes: [note("n1", "Walk", [track("e1")])], links: [link("n1", B)] });
    const places = trackWhere(data, "e1")!.places;
    expect(places.map((p) => [p.configId, p.state])).toEqual([[B, "pending"]]);
  });

  it("a refused signature is an error with Odoo's message; \"no line\" is local, reason no_line", () => {
    const data = input({
      notes: [note("n1", "Walk", [track("e1"), track("e2")])],
      links: [link("n1", A)],
      uploads: [
        upload("e1", A, { refusedSig: SIG, error: "ValidationError" }),
        upload("e2", A, { refusedSig: SIG, error: "no line", remoteId: null }),
      ],
    });
    expect(trackWhere(data, "e1")!.places).toEqual([
      expect.objectContaining({ configId: A, state: "error", error: "ValidationError" }),
    ]);
    expect(trackWhere(data, "e2")).toMatchObject({ localOnly: true, reason: "no_line", places: [] });
  });

  it("\"no line\" over an earlier copy: synced and stale, not pending", () => {
    const data = input({
      notes: [note("n1", "Walk", [track("e1")])],
      uploads: [upload("e1", A, { remoteId: 7, sig: "old", refusedSig: SIG, error: "no line" })],
    });
    expect(trackWhere(data, "e1")!.places).toEqual([
      expect.objectContaining({ configId: A, state: "synced", stale: true, remoteId: 7, error: null }),
    ]);
  });

  it("a note lists the state of each of its tracks, in note order", () => {
    const data = input({
      notes: [note("n1", "Walk", [track("e2"), track("e1")]), note("n2", "Plain")],
      uploads: [upload("e1", A, { remoteId: 7 })],
    });
    const where = noteWhere(data, "n1");
    expect(where.tracks.map((t) => t.entryId)).toEqual(["e2", "e1"]);
    expect(where.tracks[1].places[0].state).toBe("synced");
    expect(noteWhere(data, "n2").tracks).toEqual([]);
  });

  it("a blocked track.upload is an error", () => {
    const blocked = op("e1", A, TRACK_UPLOAD, "blocked", { lastError: "AccessError" });
    const data = input({ notes: [note("n1", "Walk", [track("e1")])], ops: [blocked] });
    const place = trackWhere(data, "e1")!.places[0];
    expect(place.state).toBe("error");
    expect(place.error).toBe("AccessError");
    expect(place.ops[0].status).toBe("blocked");
  });

  it("upload off: a queued upload counts as nothing, a task-linked note's track still goes, an older copy stays synced and stale", () => {
    const data = input({
      trackUploadEnabled: false,
      notes: [
        note("n1", "Walk", [track("e1"), track("e2")]),
        note("n3", "Linked", [track("e3")]),
      ],
      links: [link("n3", B), link("n1", A, { kind: "activity", model: "mail.activity" })],
      uploads: [upload("e1", A, { remoteId: 7, sig: "old" })],
      ops: [op("e2", A, TRACK_UPLOAD, "queued")],
    });
    expect(trackWhere(data, "e1")!.places).toEqual([
      expect.objectContaining({ configId: A, state: "synced", stale: true }),
    ]);
    expect(trackWhere(data, "e2")).toMatchObject({ localOnly: true, reason: "upload_off", places: [] });
    expect(trackWhere(data, "e3")!.places.map((p) => [p.configId, p.state])).toEqual([[B, "pending"]]);
  });

  it("upload on: an older copy is pending and stale", () => {
    const data = input({
      notes: [note("n1", "Walk", [track("e1")])],
      links: [link("n1", A)],
      uploads: [upload("e1", A, { remoteId: 7, sig: "old" })],
    });
    expect(trackWhere(data, "e1")!.places).toEqual([
      expect.objectContaining({ configId: A, state: "pending", stale: true, remoteId: 7 }),
    ]);
  });

  it("a server known to lack geo.track is no target: the track is local, reason no_module", () => {
    const data = input({ notes: [note("n1", "Walk", [track("e1")])], links: [link("n1", A)], geoTrackMissing: [A] });
    expect(trackWhere(data, "e1")).toMatchObject({ localOnly: true, reason: "no_module", places: [] });
    expect(buildDataMap(data).localTracks).toEqual(["e1"]);
  });

  it("a recording track is local, reason recording", () => {
    const data = input({
      notes: [note("n1", "Walk", [track("e1", { state: "recording", endedAt: null })])], links: [link("n1", A)],
    });
    expect(trackWhere(data, "e1")).toMatchObject({ localOnly: true, reason: "recording", places: [] });
  });

  it("no live server: reason no_server", () => {
    const data = input({ notes: [note("n1", "Walk", [track("e1")])], liveConfigIds: [] });
    expect(trackWhere(data, "e1")).toMatchObject({ localOnly: true, reason: "no_server", places: [] });
  });

  it("a track is named by its own name, else by its note's title", () => {
    const data = input({ notes: [note("n1", "Walk", [track("e1"), track("e2", { name: "" })])] });
    expect(trackWhere(data, "e1")).toMatchObject({ noteId: "n1", name: "Tour" });
    expect(trackWhere(data, "e2")).toMatchObject({ noteId: "n1", name: "Walk" });
  });

  it("an entry no note holds has no trackWhere", () => {
    expect(trackWhere(input({ notes: [note("n1", "Walk", [track("e1")])] }), "e9")).toBeNull();
  });

  it("a track.delete of an entry no note holds is a deletion on its server, with the copy's id", () => {
    const gone = input({
      uploads: [upload("e9", A, { remoteId: 7 })],
      ops: [op("e9", A, TRACK_DELETE, "queued")],
    });
    expect(buildDataMap(gone).servers[0].deletions[0]).toMatchObject({ model: "geo.track", resId: 7 });

    const held = input({
      notes: [note("n1", "Walk", [track("e9")])],
      uploads: [upload("e9", A, { remoteId: 7 })],
      ops: [op("e9", A, TRACK_DELETE, "queued")],
    });
    const place = trackWhere(held, "e9")!.places[0];
    expect(place.state).toBe("pending");
    expect(place.ops.map((o) => o.kind)).toEqual([TRACK_DELETE]);
    expect(buildDataMap(held).servers[0].deletions).toEqual([]);
  });

  it("a track held back from Odoo is never pending: no row, no place; an older copy stays synced", () => {
    const data = input({
      notes: [note("n1", "Walk", [
        track("e1", { odooHold: "keep" }),
        track("e2", { odooHold: "keep" }),
        track("e3", { odooHold: "remove" }),
      ])],
      uploads: [upload("e2", A, { remoteId: 7, sig: "old" })],
    });
    expect(trackWhere(data, "e1")).toMatchObject({ localOnly: true, places: [] });
    expect(trackWhere(data, "e2")!.places).toEqual([
      expect.objectContaining({ configId: A, state: "synced", stale: true, remoteId: 7 }),
    ]);
    // e3: its track.delete has run, so neither the row nor an op is left.
    expect(trackWhere(data, "e3")).toMatchObject({ localOnly: true, places: [] });
    expect(buildDataMap(data).servers[0].tracks).toEqual({ synced: ["e2"], pending: [], error: [] });
  });

  it("a note stopped « remove »: once its copy is removed, its track has no pending place", () => {
    // The stop deleted the task link's record and runDelete forgot the track_uploads row.
    const data = input({
      notes: [note("n1", "Walk", [track("e1")])],
      links: [link("n1", B, { remoteState: "deleted" })],
      syncStopped: new Map([["n1", "remove"]]),
    });
    expect(trackWhere(data, "e1")).toMatchObject({ localOnly: true, places: [] });
    const map = buildDataMap(data);
    expect(map.servers.map((s) => s.tracks.pending)).toEqual([[], []]);
    expect(map.localTracks).toEqual(["e1"]);
  });

  it("a note stopped « keep »: a renamed track keeps its older copy synced and stale, never pending", () => {
    const data = input({
      notes: [note("n1", "Walk", [track("e1", { name: "Renamed" })])],
      uploads: [upload("e1", A, { remoteId: 7 })],
      syncStopped: new Map([["n1", "keep"]]),
    });
    expect(trackWhere(data, "e1")!.places).toEqual([
      expect.objectContaining({ configId: A, state: "synced", stale: true, remoteId: 7 }),
    ]);
    expect(buildDataMap(data).servers[0].tracks).toEqual({ synced: ["e1"], pending: [], error: [] });
  });

  it("buildDataMap buckets tracks per server", () => {
    const data = input({
      notes: [note("n1", "Walk", [track("e1"), track("e2"), track("e3")])],
      links: [link("n1", A)],
      uploads: [upload("e1", A, { remoteId: 7 })],
      ops: [op("e3", A, TRACK_UPLOAD, "blocked")],
    });
    const map = buildDataMap(data);
    expect(map.servers[0].tracks).toEqual({ synced: ["e1"], pending: ["e2"], error: ["e3"] });
    expect(map.servers[1].tracks).toEqual({ synced: [], pending: [], error: [] });
    expect(map.localTracks).toEqual([]);
  });
});
