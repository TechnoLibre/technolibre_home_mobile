import { describe, it, expect, beforeEach } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import type { PulledChanges } from "../services/note/pullChanges";
import type { NewSyncHistoryEntry, SyncHistoryKind } from "../services/syncHistory";
import { addSyncHistoryTable } from "../services/migrations/addSyncHistoryTable";
import type { Note } from "../models/note";

const C1 = "https://erp.example.com|admin|db1";

/** days and seconds after 2026-01-01 UTC. */
const at = (days: number, s = 0) => new Date(Date.UTC(2026, 0, 1) + days * 86_400_000 + s * 1000);

const row = (noteId: string, kind: SyncHistoryKind = "pushed"): NewSyncHistoryEntry =>
  ({ noteId, noteTitle: noteId, configId: C1, kind });

const NOTE_A: Note = {
  id: "n1", title: "Plan", done: false, archived: false, pinned: false, tags: [],
  entries: [{ id: "e1", type: "text", params: { text: "First", readonly: false } }],
};
const NOTE_B: Note = {
  id: "n1", title: "Plan v2", done: false, archived: false, pinned: false, tags: [],
  entries: [{ id: "e2", type: "text", params: { text: "Second", readonly: false } }],
};
const CHANGES: PulledChanges = { entryIds: ["e2"], fields: ["title"], added: 0, changed: 1, moved: 0, removed: 0 };

describe("DatabaseService — sync_history", () => {
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await db.createSyncHistoryTable();
  });

  it("returns rows newest first, one note's when asked", async () => {
    await db.addSyncHistory(row("n1"), at(0, 1));
    await db.addSyncHistory(row("n2"), at(0, 2));
    await db.addSyncHistory(row("n1"), at(0, 3));
    const all = await db.getSyncHistory();
    expect(all.map((e) => e.noteId)).toEqual(["n1", "n2", "n1"]);
    expect(all[0].at > all[1].at && all[1].at > all[2].at).toBe(true);
    expect(await db.getSyncHistory("n1")).toHaveLength(2);
  });

  it("reads back every field it wrote", async () => {
    const written = await db.addSyncHistory({
      ...row("n1", "pulled"), model: "project.task", resId: 7, changes: CHANGES, before: NOTE_A, after: NOTE_B,
    }, at(0));
    const [read] = await db.getSyncHistory();
    expect(read).toMatchObject({
      id: written!.id, at: at(0).toISOString(), noteId: "n1", noteTitle: "n1", configId: C1,
      kind: "pulled", model: "project.task", resId: 7, changes: CHANGES, before: NOTE_A, after: NOTE_B,
      noteDeleted: false, fields: [], reason: null, sourceId: null, action: null,
    });
    expect(read).toEqual(written);
  });

  it("reads a JSON column that does not parse as nothing", async () => {
    await db.rawRun(
      "INSERT INTO sync_history (id, at, note_id, note_title, note_deleted, config_id, model, res_id, kind, action, changes, fields, reason, before_json, after_json, source_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ["x", at(0).toISOString(), "n1", "n1", 0, C1, null, null, "pulled", null, "{bad", "{bad", null, "{bad", "[1]", null],
    );
    const [read] = await db.getSyncHistory();
    expect(read).toMatchObject({ id: "x", changes: null, fields: [], before: null, after: null });
  });

  it("keeps the 500 newest rows", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 501; i++) ids.push((await db.addSyncHistory(row(`n${i}`), at(0, i)))!.id);
    const rows = await db.getSyncHistory();
    expect(rows).toHaveLength(500);
    expect(rows.map((e) => e.id)).not.toContain(ids[0]);
    expect(rows[0].id).toBe(ids[500]);
    expect(rows[499].id).toBe(ids[1]);
  });

  it("drops rows older than 90 days at the next write", async () => {
    const a = (await db.addSyncHistory(row("n1"), at(0)))!.id;
    const b = (await db.addSyncHistory(row("n1"), at(89)))!.id;
    expect((await db.getSyncHistory()).map((e) => e.id)).toEqual([b, a]);
    const c = (await db.addSyncHistory(row("n1"), at(91)))!.id;
    expect((await db.getSyncHistory()).map((e) => e.id)).toEqual([c, b]);
  });

  it("a deleted note keeps its rows, marked", async () => {
    await db.addNote(NOTE_A);
    await db.addSyncHistory({
      ...row("n1", "pulled"), model: "project.task", resId: 7, changes: CHANGES, before: NOTE_A, after: NOTE_B,
    }, at(0));
    await db.deleteNote("n1");
    const rows = await db.getSyncHistory("n1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "pulled", noteDeleted: true, model: "project.task", resId: 7, changes: CHANGES });
    expect(rows[0].before).toBeNull();
    expect(rows[0].after).toBeNull();
    await db.addSyncHistory({ ...row("n1", "pushed"), action: "delete", noteDeleted: true }, at(0, 1));
    expect((await db.getSyncHistory("n1"))[0]).toMatchObject({ kind: "pushed", action: "delete", noteDeleted: true });
  });

  it("migration 2026121701 creates the table once", async () => {
    const written = await db.addSyncHistory(row("n1"), at(0));
    await addSyncHistoryTable(db);
    await addSyncHistoryTable(db);
    expect((await db.getSyncHistory()).map((e) => e.id)).toEqual([written!.id]);
  });
});

describe("DatabaseService — without sync_history", () => {
  it("without the table nothing is written and nothing breaks", async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    await expect(db.addSyncHistory(row("n1"), at(0))).resolves.toBeNull();
    await expect(db.getSyncHistory()).resolves.toEqual([]);
    await expect(db.addNote(NOTE_A)).resolves.toBeUndefined();
    await expect(db.deleteNote("n1")).resolves.toBeUndefined();
    expect(await db.getNoteById("n1")).toBeFalsy();
  });
});
