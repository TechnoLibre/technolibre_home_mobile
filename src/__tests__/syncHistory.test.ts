import { describe, it, expect, beforeEach } from "vitest";
import { EventBus } from "@odoo/owl";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { NoteService } from "../services/note/noteService";
import { diffPulled } from "../services/note/pullChanges";
import {
  canRestore,
  filterHistory,
  historyDiff,
  restorePulled,
  type SyncHistoryEntry,
  type SyncHistoryKind,
} from "../services/syncHistory";
import type { Note, NoteEntry } from "../models/note";

const C1 = "https://erp.example.com|admin|db1";
const C2 = "https://erp.example.com|admin|db2";

const text = (id: string, value: string): NoteEntry => ({ id, type: "text", params: { text: value, readonly: false } });
const note = (id: string, title: string, entries: NoteEntry[] = [], extra: Partial<Note> = {}): Note => ({
  id, title, done: false, archived: false, pinned: false, tags: [], entries, ...extra,
});

const entry = (id: string, kind: SyncHistoryKind, noteId: string, configId: string | null,
  extra: Partial<SyncHistoryEntry> = {}): SyncHistoryEntry => ({
  id, at: "2026-01-01T00:00:00.000Z", noteId, noteTitle: noteId, noteDeleted: false, configId,
  model: null, resId: null, kind, action: null, changes: null, fields: [], reason: null,
  before: null, after: null, sourceId: null, ...extra,
});

describe("filterHistory", () => {
  const p = entry("p", "pulled", "n1", C1);
  const r = entry("r", "restored", "n1", C1);
  const u = entry("u", "pushed", "n2", C2);
  const e = entry("e", "error", "n1", C2);
  const rows = [p, r, u, e];

  it("keeps the kind asked, the restores with the pulls", () => {
    expect(filterHistory(rows, { noteId: null, configId: null, kind: "pulled" })).toEqual([p, r]);
    expect(filterHistory(rows, { noteId: null, configId: null, kind: "pushed" })).toEqual([u]);
    expect(filterHistory(rows, { noteId: null, configId: null, kind: "error" })).toEqual([e]);
  });

  it("keeps one note's rows on one server", () => {
    expect(filterHistory(rows, { noteId: "n1", configId: C2, kind: "all" })).toEqual([e]);
  });

  it("keeps every row, in order, without a filter", () => {
    expect(filterHistory(rows, { noteId: null, configId: null, kind: "all" })).toEqual(rows);
  });
});

describe("historyDiff", () => {
  const tagName = (id: string) => ({ a: "Travail", b: "Maison" } as Record<string, string>)[id] ?? id;

  it("lists the title, the tags by name and the flags", () => {
    const before = note("n1", "Plan", [], { tags: ["a"] });
    const after = note("n1", "Plan v2", [], { tags: ["a", "b"], done: true });
    expect(historyDiff(before, after, tagName)).toEqual([
      { kind: "title", before: "Plan", after: "Plan v2" },
      { kind: "tags", before: ["Travail"], after: ["Maison", "Travail"] },
      { kind: "done", after: true },
    ]);
  });

  it("pairs a rewritten paragraph as changed, the rest added", () => {
    const before = note("n1", "Plan", [text("e1", "One"), text("e2", "Two")]);
    const after = note("n1", "Plan", [text("e1", "One"), text("e3", "Deux"), text("e4", "Three")]);
    expect(historyDiff(before, after, tagName)).toEqual([
      { kind: "changed", before: "Two", after: "Deux" },
      { kind: "added", after: "Three" },
    ]);
  });

  it("lists a text changed in place, then the removed ones", () => {
    const before = note("n1", "Plan", [text("e1", "One"), text("e2", "Two")]);
    const after = note("n1", "Plan", [text("e1", "Uno")]);
    expect(historyDiff(before, after, tagName)).toEqual([
      { kind: "changed", before: "One", after: "Uno" },
      { kind: "removed", before: "Two" },
    ]);
  });

  it("names the paragraph moved past an app line, not the app line", () => {
    const k: NoteEntry = { id: "k", type: "track", params: { name: "Walk" } as any };
    const m = text("m", "Maman");
    expect(historyDiff(note("n1", "Plan", [k, m]), note("n1", "Plan", [m, k]), tagName)).toEqual([
      { kind: "moved", after: "Maman" },
    ]);
  });

  it("finds nothing in the same note, nor in a blank paragraph added", () => {
    const same = note("n1", "Plan", [text("e1", "One")], { tags: ["a"] });
    expect(historyDiff(same, JSON.parse(JSON.stringify(same)), tagName)).toEqual([]);
    expect(historyDiff(same, note("n1", "Plan", [text("e1", "One"), text("e2", "  ")], { tags: ["a"] }), tagName))
      .toEqual([]);
  });
});

describe("canRestore", () => {
  const pulled = entry("p", "pulled", "n1", C1, { before: note("n1", "A"), after: note("n1", "B") });

  it("allows a pulled row holding both versions of a note still there", () => {
    expect(canRestore(pulled)).toBe(true);
  });

  it("refuses another kind, a missing version or a deleted note", () => {
    expect(canRestore({ ...pulled, kind: "pushed" })).toBe(false);
    expect(canRestore({ ...pulled, before: null })).toBe(false);
    expect(canRestore({ ...pulled, noteDeleted: true })).toBe(false);
  });
});

describe("restorePulled", () => {
  let db: DatabaseService;
  let notes: NoteService;
  const editSince = (id: string, mine: Note, since: Note) => notes.crud.editSince(id, mine, since);

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await db.createSyncHistoryTable();
    notes = new NoteService(new EventBus(), db);
  });

  it("restorePulled puts back what the pull changed and keeps a paragraph typed since", async () => {
    const before = note("n1", "Plan", [text("e1", "First")]);
    const after = note("n1", "Plan v2", [text("e2", "Second")]);
    await db.addNote(note("n1", "Plan v2", [text("e2", "Second"), text("u1", "Typed later")]));
    const pulled = await db.addSyncHistory({
      noteId: "n1", noteTitle: "Plan v2", configId: C1, kind: "pulled", model: "project.task", resId: 7,
      changes: diffPulled(before, after), before, after,
    });
    const saved = await restorePulled(db, editSince, pulled!);
    expect(saved.title).toBe("Plan");
    expect(saved.entries.map((e) => e.id).sort()).toEqual(["e1", "u1"]);
    expect(await db.getNoteById("n1")).toEqual(saved);
    const [restored] = await db.getSyncHistory("n1");
    expect(restored).toMatchObject({
      kind: "restored", sourceId: pulled!.id, configId: C1, model: "project.task", resId: 7, noteTitle: "Plan",
    });
    expect(restored.before!.title).toBe("Plan v2");
    expect(restored.after!.title).toBe("Plan");
    expect(restored.changes).toEqual(diffPulled(restored.before!, restored.after!));
  });

  it("restorePulled refuses a row it cannot restore", async () => {
    const before = note("n1", "Plan", [text("e1", "First")]);
    const after = note("n1", "Plan v2", [text("e2", "Second")]);
    await db.addNote(after);
    const pushed = await db.addSyncHistory({ noteId: "n1", noteTitle: "Plan v2", configId: C1, kind: "pushed", action: "update" });
    await expect(restorePulled(db, editSince, pushed!)).rejects.toThrow();
    const pulled = await db.addSyncHistory({
      noteId: "n1", noteTitle: "Plan v2", configId: C1, kind: "pulled", changes: diffPulled(before, after), before, after,
    });
    await db.deleteNote("n1");
    const count = (await db.getSyncHistory()).length;
    // The row as read before the deletion, then as read after it
    await expect(restorePulled(db, editSince, pulled!)).rejects.toThrow();
    const [marked] = await db.getSyncHistory("n1");
    await expect(restorePulled(db, editSince, marked)).rejects.toThrow();
    expect(await db.getSyncHistory()).toHaveLength(count);
    expect(await db.getNoteById("n1")).toBeFalsy();
  });
});
