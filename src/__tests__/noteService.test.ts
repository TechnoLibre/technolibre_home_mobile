import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { EventBus } from "@odoo/owl";
import { NoteService } from "../services/note/noteService";
import { DatabaseService } from "../services/databaseService";
import { Note, NoteEntryVideoParams } from "../models/note";
import { NoNoteMatchError } from "../js/errors";
import { ImageIntent, TextIntent, VideoIntent } from "../models/intent";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { OutboxService } from "../services/outboxService";

describe("NoteService with SQLite", () => {
  let noteService: NoteService;
  let db: DatabaseService;
  let eventBus: EventBus;

  const makeNote = (overrides?: Partial<Note>): Note => ({
    id: "note-1",
    title: "Test Note",
    date: "2025-01-01T00:00:00.000Z",
    done: false,
    archived: false,
    pinned: false,
    tags: [],
    entries: [],
    ...overrides,
  });

  beforeEach(async () => {
    // Clear SecureStorage mock to avoid data leaking between tests
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    eventBus = new EventBus();
    noteService = new NoteService(eventBus, db);
  });

  // NoteService

  describe("getNotes", () => {
    it("should return an empty list initially", async () => {
      const notes = await noteService.getNotes();
      expect(notes).toEqual([]);
    });
  });

  describe("matches", () => {
    it("should find a note by id", async () => {
      const note = makeNote();
      await db.addNote(note);
      const result = await noteService.matches("note-1");
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("note-1");
    });

    it("should return empty array if no match", async () => {
      const result = await noteService.matches("nonexistent");
      expect(result).toEqual([]);
    });
  });

  describe("getMatch", () => {
    it("should return the matching note", async () => {
      const note = makeNote();
      await db.addNote(note);
      const result = await noteService.getMatch("note-1");
      expect(result.id).toBe("note-1");
    });

    it("should throw NoNoteMatchError if no match", async () => {
      await expect(
        noteService.getMatch("nonexistent")
      ).rejects.toThrow(NoNoteMatchError);
    });
  });

  describe("getTags", () => {
    it("should return all unique tags sorted", async () => {
      await db.addNote(makeNote({ id: "n1", tags: ["work", "urgent"] }));
      await db.addNote(makeNote({ id: "n2", tags: ["personal", "work"] }));
      const tags = await noteService.getTags();
      expect(tags).toEqual(["personal", "urgent", "work"]);
    });

    it("should return empty array if no notes", async () => {
      const tags = await noteService.getTags();
      expect(tags).toEqual([]);
    });
  });

  describe("setNotes", () => {
    const CONFIG_ID = "https://odoo.example.com|admin|mydb";

    it("setNotes cleans nothing up", async () => {
      const cleanup = {
        appRoot: vi.fn(async () => "file:///storage/x/files/"),
        release: vi.fn(async () => {}),
        deleteFile: vi.fn(async () => {}),
        rmdir: vi.fn(async () => {}),
        size: vi.fn(async () => null),
      };
      noteService.fileCleanup = cleanup;
      const notes = [makeNote({ entries: [{ id: "e1", type: "video", params: { path: "content://com.example.docs/document/42", linked: true } as NoteEntryVideoParams }] })];
      await noteService.crud.add(notes[0]);
      await noteService.setNotes(notes);
      for (const fn of Object.values(cleanup)) expect(fn).not.toHaveBeenCalled();
    });

    it("writes the notes in the order given, new ones added, others kept", async () => {
      await db.addNote(makeNote({ id: "old" }));
      const newNotes = [
        makeNote({ id: "new-1", title: "New 1" }),
        makeNote({ id: "new-2", title: "New 2" }),
      ];
      const result = await noteService.setNotes(newNotes);
      expect(result).toBe(true);
      const notes = await noteService.getNotes();
      expect(notes.map((n) => n.id)).toEqual(["old", "new-1", "new-2"]);
    });

    it("a reorder keeps note_links, sync_outbox and sync columns", async () => {
      await db.addSyncColumnsToNotes();
      await db.addSyncConfigIdColumn();
      await db.addSelectedSyncConfigIdsColumn();
      await db.addSyncPerServerStatusColumn();
      await db.createNoteLinksTable();
      await db.createSyncOutboxTable();
      const a = makeNote({ id: "a", title: "A" });
      const b = makeNote({ id: "b", title: "B" });
      await db.addNote(a);
      await db.addNote(b);
      await db.addNoteLink({
        id: `link-b-${CONFIG_ID}`,
        noteId: "b",
        configId: CONFIG_ID,
        model: "project.task",
        resId: 41,
        kind: "create",
        remoteState: "ok",
        createdAt: "2026-01-01T00:00:00.000Z",
        lastSyncedAt: "2026-01-01T00:00:00.000Z",
      });
      await new OutboxService(db).enqueue({ noteId: "b", configId: CONFIG_ID, kind: "task.create" });
      await db.setNoteSyncInfo("b", { odooId: 41, syncStatus: "synced", syncConfigId: CONFIG_ID });
      const linksBefore = await db.getNoteLinks("b");
      const opsBefore = await db.getOutboxOpsForNote("b");
      const syncBefore = await db.getNoteSyncInfo("b");
      expect(linksBefore).toHaveLength(1);
      expect(opsBefore).toHaveLength(1);
      expect(syncBefore.odooId).toBe(41);
      const hook = vi.fn();
      noteService.crud.onBeforeDelete(hook);

      await noteService.setNotes([b, a]);

      expect((await noteService.getNotes()).map((n) => n.id)).toEqual(["b", "a"]);
      expect(await db.getNoteLinks("b")).toEqual(linksBefore);
      expect(await db.getOutboxOpsForNote("b")).toEqual(opsBefore);
      expect(await db.getNoteSyncInfo("b")).toEqual(syncBefore);
      expect(hook).not.toHaveBeenCalled();
    });

    it("a reorder keeps the content stored, not the list's copy", async () => {
      const a = makeNote({ id: "a", title: "A" });
      const b = makeNote({ id: "b", title: "B" });
      await db.addNote(a);
      await db.addNote(b);

      await noteService.setNotes([{ ...b, title: "stale" }, a]);

      const notes = await noteService.getNotes();
      expect(notes.map((n) => n.id)).toEqual(["b", "a"]);
      expect(notes.find((n) => n.id === "b")?.title).toBe("B");
    });
  });

  // NoteCrudSubservice

  describe("crud.add", () => {
    it("should add a note", async () => {
      const note = makeNote();
      const result = await noteService.crud.add(note);
      expect(result).toBe(true);
      const notes = await noteService.getNotes();
      expect(notes).toHaveLength(1);
      expect(notes[0].id).toBe("note-1");
    });
  });

  describe("crud.delete", () => {
    it("should delete a note by id", async () => {
      await noteService.crud.add(makeNote());
      const result = await noteService.crud.delete("note-1");
      expect(result).toBe(true);
      const notes = await noteService.getNotes();
      expect(notes).toEqual([]);
    });

    it("runs the before-delete hooks on the note while it still exists", async () => {
      const note = makeNote({ entries: [{ id: "entry-1", type: "text", params: { text: "x", readonly: false } }] });
      await noteService.crud.add(note);
      const seen: Array<{ id: string; stillStored: boolean }> = [];
      noteService.crud.onBeforeDelete(async (n) => {
        const stored = await noteService.getNotes();
        seen.push({ id: n.id, stillStored: stored.some((s) => s.id === n.id) });
      });
      await noteService.crud.delete("note-1");
      expect(seen).toEqual([{ id: "note-1", stillStored: true }]);
      expect(await noteService.getNotes()).toEqual([]);
    });

    it("deletes the note even when a before-delete hook rejects", async () => {
      await noteService.crud.add(makeNote());
      noteService.crud.onBeforeDelete(async () => {
        throw new Error("recorder unavailable");
      });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      expect(await noteService.crud.delete("note-1")).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
      expect(await noteService.getNotes()).toEqual([]);
    });

    it("delete hands its mode to every hook, local by default", async () => {
      await noteService.crud.add(makeNote({ id: "n1" }));
      await noteService.crud.add(makeNote({ id: "n2" }));
      await noteService.crud.add(makeNote({ id: "n3" }));
      const modes: string[] = [];
      noteService.crud.onBeforeDelete(async (_n, mode) => { modes.push(mode); });
      noteService.crud.onBeforeDelete(async (_n, mode) => { modes.push(mode); });

      await noteService.crud.delete("n1", "everywhere");
      expect(modes).toEqual(["everywhere", "everywhere"]);

      modes.length = 0;
      await noteService.crud.delete("n2");
      expect(modes).toEqual(["local", "local"]);

      modes.length = 0;
      await noteService.crud.clear();
      expect(modes).toEqual(["local", "local"]);
    });

    it("deleting a note cleans its files up", async () => {
      const root = "file:///storage/x/files/";
      const copy = root + "notes/note-1/e2-VID_20260101120000.mp4";
      const calls: string[] = [];
      noteService.fileCleanup = {
        appRoot: async () => root,
        release: async (uri) => { calls.push("release " + uri); },
        deleteFile: async (path) => { calls.push("deleteFile " + path); },
        rmdir: async (path) => { calls.push("rmdir " + path); },
        size: async () => null,
      };
      await noteService.crud.add(makeNote({
        entries: [
          { id: "e1", type: "video", params: { path: "content://com.example.docs/document/42", linked: true } as NoteEntryVideoParams },
          { id: "e2", type: "video", params: { path: copy, copiedAt: "2026-01-01T00:00:00Z", thumbnailPath: root + "thumb_e2.jpg" } as NoteEntryVideoParams },
        ],
      }));
      await noteService.crud.add(makeNote({
        id: "note-2",
        entries: [{ id: "e9", type: "video", params: { path: "content://com.example.docs/document/7", linked: true } as NoteEntryVideoParams }],
      }));
      await noteService.crud.delete("note-1");
      expect(calls).toEqual([
        "release content://com.example.docs/document/42",
        "deleteFile " + copy,
        "deleteFile " + root + "thumb_e2.jpg",
        "rmdir " + root + "notes/note-1/",
      ]);
    });

    it("a URI another note still links is kept", async () => {
      const calls: string[] = [];
      noteService.fileCleanup = {
        appRoot: async () => "file:///storage/x/files/",
        release: async (uri) => { calls.push("release " + uri); },
        deleteFile: async () => {},
        rmdir: async () => {},
        size: async () => null,
      };
      const uri = "content://com.example.docs/document/42";
      await noteService.crud.add(makeNote({ entries: [{ id: "e1", type: "file", params: { path: uri, linked: true, name: "a", mimeType: "x" } }] }));
      await noteService.crud.add(makeNote({ id: "note-2", entries: [{ id: "e1", type: "file", params: { path: uri, linked: true, name: "a", mimeType: "x" } }] }));
      await noteService.crud.delete("note-1");
      expect(calls).toEqual([]);
    });

    it("copiesFreedBy counts the note's unshared copies", async () => {
      const root = "file:///storage/x/files/";
      const copy = root + "notes/note-1/e2-a.pdf";
      noteService.fileCleanup = {
        appRoot: async () => root,
        release: async () => {},
        deleteFile: async () => {},
        rmdir: async () => {},
        size: async (path) => (path === copy ? 2048 : null),
      };
      await noteService.crud.add(makeNote({ entries: [{ id: "e2", type: "file", params: { path: copy, copiedAt: "t", name: "a.pdf", mimeType: "application/pdf" } }] }));
      expect(await noteService.copiesFreedBy("note-1")).toEqual({ count: 1, bytes: 2048 });
      expect(await noteService.copiesFreedBy("nonexistent")).toEqual({ count: 0, bytes: 0 });
    });

    it("should throw NoNoteMatchError if not found", async () => {
      try {
        await noteService.crud.delete("nonexistent");
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(NoNoteMatchError);
      }
    });
  });

  describe("crud.editSince", () => {
    it("keeps what a pull wrote since the editor read the note, and the editor's own changes", async () => {
      const text = (value: string) => ({ id: "e", type: "text", params: { text: value, readonly: false } } as any);
      const since = makeNote({ entries: [text("Typed")] });
      await noteService.crud.add(since);
      // A pull renames the note while the editor holds the copy it read
      await db.updateNote("note-1", { ...since, title: "Pulled title" });
      const mine = makeNote({ entries: [text("Typed more")] });
      const { mine: asMerged, saved } = await noteService.crud.editSince("note-1", mine, since);
      expect(saved.title).toBe("Pulled title");
      expect((saved.entries[0].params as any).text).toBe("Typed more");
      const stored = (await noteService.getNotes())[0];
      expect(stored.title).toBe("Pulled title");
      expect((stored.entries[0].params as any).text).toBe("Typed more");
      // Copies taken as it wrote: later edits of mine do not reach them
      (mine.entries[0].params as any).text = "Typed even more";
      expect((asMerged.entries[0].params as any).text).toBe("Typed more");
      expect((saved.entries[0].params as any).text).toBe("Typed more");
    });

    it("throws NoNoteMatchError for a note not stored", async () => {
      await expect(noteService.crud.editSince("nonexistent", makeNote(), makeNote())).rejects.toBeInstanceOf(NoNoteMatchError);
    });
  });

  describe("crud.edit", () => {
    it("should edit an existing note", async () => {
      await noteService.crud.add(makeNote());
      const updated = makeNote({ title: "Updated" });
      const result = await noteService.crud.edit("note-1", updated);
      expect(result).toBe(true);
      const notes = await noteService.getNotes();
      expect(notes[0].title).toBe("Updated");
    });

    it("should throw NoNoteMatchError if not found", async () => {
      try {
        await noteService.crud.edit("nonexistent", makeNote());
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(NoNoteMatchError);
      }
    });

    it("marks a linked note pending for each server it is linked on", async () => {
      await db.addSyncColumnsToNotes();
      await db.addSyncPerServerStatusColumn();
      await db.createNoteLinksTable();
      await noteService.crud.add(makeNote());
      for (const url of ["https://a.example.com", "https://b.example.com"]) {
        await db.addApplication({
          url, username: "u", password: "p", database: "db",
          odooVersion: "", autoSync: false, pollIntervalMinutes: 5, ntfyUrl: "", ntfyTopic: "", ntfyToken: "",
        } as any);
      }
      for (const configId of ["https://a.example.com|u|db", "https://b.example.com|u|db"]) {
        await db.addNoteLink({
          id: `l-${configId}`, noteId: "note-1", configId, model: "project.task", resId: 1,
          kind: "create", remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null,
        });
      }

      await noteService.crud.edit("note-1", makeNote({ title: "Updated" }));

      expect(await db.getNotePerServerStatus("note-1")).toEqual({
        "https://a.example.com|u|db": "pending",
        "https://b.example.com|u|db": "pending",
      });
      expect((await db.getNoteSyncInfo("note-1")).syncStatus).toBe("pending");
    });

    it("leaves a never-synced note local", async () => {
      await db.addSyncColumnsToNotes();
      await db.createNoteLinksTable();
      await noteService.crud.add(makeNote());
      await noteService.crud.edit("note-1", makeNote({ title: "Updated" }));
      expect((await db.getNoteSyncInfo("note-1")).syncStatus).toBe("local");
    });
  });

  describe("crud.clear", () => {
    it("runs the before-delete hooks on every note", async () => {
      await noteService.crud.add(makeNote({ id: "n1" }));
      await noteService.crud.add(makeNote({ id: "n2" }));
      const seen: string[] = [];
      noteService.crud.onBeforeDelete(async (n) => {
        seen.push(n.id);
      });
      await noteService.crud.clear();
      expect(seen.sort()).toEqual(["n1", "n2"]);
    });

    it("clear cleans every note's files up", async () => {
      const root = "file:///storage/x/files/";
      const calls: string[] = [];
      noteService.fileCleanup = {
        appRoot: async () => root,
        release: async (uri) => { calls.push("release " + uri); },
        deleteFile: async (path) => { calls.push("deleteFile " + path); },
        rmdir: async (path) => { calls.push("rmdir " + path); },
        size: async () => null,
      };
      await noteService.crud.add(makeNote({ id: "n1", entries: [{ id: "e1", type: "file", params: { path: "content://com.example.docs/document/42", linked: true, name: "a", mimeType: "x" } }] }));
      await noteService.crud.add(makeNote({ id: "n2", entries: [{ id: "e2", type: "file", params: { path: root + "notes/n2/e2-a", copiedAt: "t", name: "a", mimeType: "x" } }] }));
      await noteService.crud.clear();
      expect(calls.sort()).toEqual([
        "deleteFile " + root + "notes/n2/e2-a",
        "release content://com.example.docs/document/42",
        "rmdir " + root + "notes/n1/",
        "rmdir " + root + "notes/n2/",
      ]);
    });

    it("should remove all notes", async () => {
      await noteService.crud.add(makeNote({ id: "n1" }));
      await noteService.crud.add(makeNote({ id: "n2" }));
      const result = await noteService.crud.clear();
      expect(result).toBe(true);
      const notes = await noteService.getNotes();
      expect(notes).toEqual([]);
      // Verify via DB directly
      const dbNotes = await db.getAllNotes();
      expect(dbNotes).toEqual([]);
    });
  });

  // NoteIntentSubservice

  describe("intent.newNoteWithText", () => {
    it("should create a note with a text entry", async () => {
      await noteService.intent.newNoteWithText(new TextIntent("text/plain", "Hello world"));
      const notes = await noteService.getNotes();
      expect(notes).toHaveLength(1);
      expect(notes[0].entries).toHaveLength(1);
      expect(notes[0].entries[0].type).toBe("text");
    });
  });

  describe("entry.getNewPhotoEntry source", () => {
    it("defaults source to 'camera' when none given", () => {
      const entry = noteService.entry.getNewPhotoEntry();
      expect(entry.type).toBe("photo");
      expect((entry.params as { source?: string }).source).toBe("camera");
    });

    it("tags the entry with source='gallery' when requested", () => {
      const entry = noteService.entry.getNewPhotoEntry("gallery");
      expect(entry.type).toBe("photo");
      expect((entry.params as { source?: string }).source).toBe("gallery");
    });
  });

  describe("intent.newNoteWithImage", () => {
    it("should create a note with a photo entry", async () => {
      await noteService.intent.newNoteWithImage(new ImageIntent("image/jpeg", "/path/to/img.jpg"));
      const notes = await noteService.getNotes();
      expect(notes).toHaveLength(1);
      expect(notes[0].entries).toHaveLength(1);
      expect(notes[0].entries[0].type).toBe("photo");
    });
  });

  describe("intent.newNoteWithVideo", () => {
    it("should create a note with a video entry", async () => {
      await noteService.intent.newNoteWithVideo(new VideoIntent("video/mp4", "/path/to/vid.mp4"));
      const notes = await noteService.getNotes();
      expect(notes).toHaveLength(1);
      expect(notes[0].entries).toHaveLength(1);
      expect(notes[0].entries[0].type).toBe("video");
    });

    it("a shared video is a picked video", async () => {
      const id = await noteService.intent.newNoteWithVideo(new VideoIntent("video/mp4", "content://com.example.docs/document/42"));
      await noteService.intent.addVideoToNote(id, new VideoIntent("video/mp4", "content://com.example.docs/document/77"));
      const [note] = await noteService.getNotes();
      expect(note.entries).toHaveLength(2);
      expect(note.entries.map((e) => (e.params as NoteEntryVideoParams).source)).toEqual(["gallery", "gallery"]);
    });
  });

  // ── Creation and modification dates ───────────────────────────────────────

  describe("note dates", () => {
    const T0 = "2026-01-01T10:00:00.000Z";
    const T1 = "2026-01-02T11:30:00.000Z";
    const text = (value: string) => ({ id: "e", type: "text", params: { text: value, readonly: false } } as any);

    beforeEach(async () => {
      await db.addDatesToNotes();
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(T0));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("setNotes keeps every note's dates", async () => {
      await noteService.crud.add(makeNote({ id: "a" }));
      await noteService.crud.add(makeNote({ id: "b" }));
      vi.setSystemTime(new Date(T1));
      const reordered = [...(await noteService.getNotes())].reverse();
      await noteService.setNotes(reordered);
      expect(await db.getNoteDates("a")).toEqual({ createdAt: T0, modifiedAt: T0 });
      expect(await db.getNoteDates("b")).toEqual({ createdAt: T0, modifiedAt: T0 });
    });

    it("setNotes keeps a note's unknown dates unknown", async () => {
      await db.addNote(makeNote({ id: "old" }), { createdAt: null, modifiedAt: null });
      vi.setSystemTime(new Date(T1));
      await noteService.setNotes(await noteService.getNotes());
      expect(await db.getNoteDates("old")).toEqual({ createdAt: null, modifiedAt: null });
    });

    it("a local edit moves modified_at", async () => {
      const since = makeNote({ entries: [text("Typed")] });
      await noteService.crud.add(since);
      vi.setSystemTime(new Date(T1));
      await noteService.crud.editSince("note-1", makeNote({ entries: [text("Typed more")] }), since);
      expect(await db.getNoteDates("note-1")).toEqual({ createdAt: T0, modifiedAt: T1 });
    });

    it("a tag change moves modified_at", async () => {
      await noteService.crud.add(makeNote());
      vi.setSystemTime(new Date(T1));
      await noteService.crud.edit("note-1", makeNote({ tags: ["t1"] }));
      expect(await db.getNoteDates("note-1")).toEqual({ createdAt: T0, modifiedAt: T1 });
    });

    it("a save that changes nothing keeps modified_at", async () => {
      const stored = makeNote({ entries: [text("Same")] });
      await noteService.crud.add(stored);
      vi.setSystemTime(new Date(T1));
      await noteService.crud.editSince("note-1", makeNote({ entries: [text("Same")] }), stored);
      await noteService.crud.edit("note-1", makeNote({ entries: [text("Same")] }));
      expect(await db.getNoteDates("note-1")).toEqual({ createdAt: T0, modifiedAt: T0 });
    });

    it("a pull's updateNote keeps modified_at", async () => {
      await noteService.crud.add(makeNote());
      vi.setSystemTime(new Date(T1));
      await db.updateNote("note-1", makeNote({ title: "Pulled" }));
      expect(await db.getNoteDates("note-1")).toEqual({ createdAt: T0, modifiedAt: T0 });
    });

    it("a shared text, image or video added to a note moves modified_at", async () => {
      const id = await noteService.intent.newNoteWithText(new TextIntent("text/plain", "Hello"));
      expect(await db.getNoteDates(id)).toEqual({ createdAt: T0, modifiedAt: T0 });
      vi.setSystemTime(new Date(T1));
      await noteService.intent.addTextToNote(id, new TextIntent("text/plain", "More"));
      expect(await db.getNoteDates(id)).toEqual({ createdAt: T0, modifiedAt: T1 });
      const later = "2026-01-03T08:00:00.000Z";
      vi.setSystemTime(new Date(later));
      await noteService.intent.addImageToNote(id, new ImageIntent("image/jpeg", "/path/to/img.jpg"));
      expect((await db.getNoteDates(id)).modifiedAt).toBe(later);
      const last = "2026-01-04T08:00:00.000Z";
      vi.setSystemTime(new Date(last));
      await noteService.intent.addVideoToNote(id, new VideoIntent("video/mp4", "content://com.example.docs/document/42"));
      expect((await db.getNoteDates(id)).modifiedAt).toBe(last);
    });
  });

  // ── Eisenhower Matrix priority ─────────────────────────────────────────────

  describe("Eisenhower Matrix priority (Note.priority field)", () => {
    it("getNewNote returns note without priority set", () => {
      const note = noteService.getNewNote("test-id");
      expect(note.priority).toBeUndefined();
    });

    it("persists priority when adding a note", async () => {
      await noteService.crud.add(makeNote({ priority: 1 }));
      const notes = await noteService.getNotes();
      expect(notes[0].priority).toBe(1);
    });

    it("persists all four quadrant values (1–4)", async () => {
      for (const p of [1, 2, 3, 4] as const) {
        await noteService.crud.add(makeNote({ id: `note-${p}`, priority: p }));
      }
      const notes = await noteService.getNotes();
      const priorities = notes.map((n) => n.priority).sort();
      expect(priorities).toEqual([1, 2, 3, 4]);
    });

    it("updates priority via crud.edit", async () => {
      await noteService.crud.add(makeNote({ priority: 1 }));
      await noteService.crud.edit("note-1", makeNote({ priority: 3 }));
      const notes = await noteService.getNotes();
      expect(notes[0].priority).toBe(3);
    });

    it("clears priority by editing to undefined", async () => {
      await noteService.crud.add(makeNote({ priority: 2 }));
      const updated = makeNote();
      delete updated.priority;
      await noteService.crud.edit("note-1", updated);
      const notes = await noteService.getNotes();
      expect(notes[0].priority).toBeUndefined();
    });

    it("notes without priority coexist with prioritised notes", async () => {
      await noteService.crud.add(makeNote({ id: "n1", priority: 1 }));
      await noteService.crud.add(makeNote({ id: "n2" }));
      const notes = await noteService.getNotes();
      expect(notes.find((n) => n.id === "n1")!.priority).toBe(1);
      expect(notes.find((n) => n.id === "n2")!.priority).toBeUndefined();
    });
  });
});
