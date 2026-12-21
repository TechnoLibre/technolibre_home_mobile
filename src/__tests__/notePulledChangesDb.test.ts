import { describe, it, expect, beforeEach } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import type { PulledChanges } from "../services/note/pullChanges";
import { addNotePulledChanges } from "../services/migrations/addNotePulledChanges";
import type { Note } from "../models/note";

const note = (id: string): Note => ({
  id, title: id, done: false, archived: false, pinned: false, tags: [], entries: [],
});

const CHANGES: PulledChanges = { entryIds: ["m"], fields: ["title"], added: 0, changed: 0, moved: 1, removed: 0 };

describe("DatabaseService — notes.pulled_changes", () => {
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await db.addNote(note("n1"));
    await db.addNote(note("n2"));
  });

  describe("with the column", () => {
    beforeEach(async () => {
      await db.addNotePulledChangesColumn();
    });

    it("stores the changes and reads them back, naming the note among the pulled ones", async () => {
      await db.setNotePulledChanges("n1", CHANGES);
      expect(await db.getNotePulledChanges("n1")).toEqual(CHANGES);
      expect(await db.getNotePulledChanges("n2")).toBeNull();
      expect(await db.getPulledNoteIds()).toEqual(new Set(["n1"]));
    });

    it("null clears the changes", async () => {
      await db.setNotePulledChanges("n1", CHANGES);
      await db.setNotePulledChanges("n1", null);
      expect(await db.getNotePulledChanges("n1")).toBeNull();
      expect(await db.getPulledNoteIds()).toEqual(new Set());
    });

    it("reorderNotes keeps the changes", async () => {
      await db.setNotePulledChanges("n1", CHANGES);
      await db.reorderNotes(["n1"]);
      expect(await db.getNotePulledChanges("n1")).toEqual(CHANGES);
    });

    it("a value that does not parse reads as none", async () => {
      await db.rawRun("UPDATE notes SET pulled_changes = ? WHERE id = ?", ["{", "n1"]);
      expect(await db.getNotePulledChanges("n1")).toBeNull();
    });

    it("migration 2026121502 adds the column once", async () => {
      await addNotePulledChanges(db);
      await addNotePulledChanges(db);
      const cols = (await db.rawQuery("PRAGMA table_info(notes)")).map((c) => c.name);
      expect(cols.filter((c) => c === "pulled_changes")).toHaveLength(1);
    });
  });

  describe("without the column", () => {
    it("reads none, writes nothing, names no note", async () => {
      expect(await db.getNotePulledChanges("n1")).toBeNull();
      await expect(db.setNotePulledChanges("n1", CHANGES)).resolves.toBeUndefined();
      expect(await db.getNotePulledChanges("n1")).toBeNull();
      expect(await db.getPulledNoteIds()).toEqual(new Set());
    });
  });
});
