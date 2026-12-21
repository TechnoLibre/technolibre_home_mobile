import { describe, expect, it } from "vitest";

import type { Note, NoteEntry } from "../models/note";
import type { NoteLink } from "../services/databaseService";
import type { FileInfo } from "../plugins/noteFilePlugin";
import { noteInfoSummary } from "../services/note/noteInfo";

const URI = "content://com.example.docs/document/42";
const DATES = { createdAt: "2026-01-01T10:00:00.000Z", modifiedAt: "2026-01-02T11:30:00.000Z" };

function note(entries: NoteEntry[], extra: Partial<Note> = {}): Note {
    return { id: "n1", title: "n", done: false, archived: false, pinned: false, tags: [], entries, ...extra };
}

function link(configId: string, params: Record<string, any> = {}, remoteState: NoteLink["remoteState"] = "ok"): NoteLink {
    return {
        id: "l-" + configId, noteId: "n1", configId, model: "project.task", resId: 1, kind: "create",
        remoteState, createdAt: "", lastSyncedAt: null, params,
    };
}

const ok = (size?: number, extra: Partial<FileInfo> = {}): FileInfo => ({ exists: true, readable: true, size, ...extra });

describe("noteInfoSummary", () => {
    it("counts entries by type and sizes linked and app files", () => {
        const entries: NoteEntry[] = [
            { id: "v", type: "video", params: { path: URI, linked: true, size: 1 } },
            { id: "c", type: "file", params: { path: "file:///storage/x/files/notes/n1/c-a.pdf", name: "a.pdf", mimeType: "application/pdf", copiedAt: DATES.createdAt } },
            { id: "p", type: "photo", params: { path: "content://com.example.docs/document/77", linked: true, size: 5_000 } },
            { id: "t", type: "text", params: { text: "x", readonly: false } },
        ];
        const files: Record<string, FileInfo> = {
            v: ok(1_550_000_000, { persisted: true }),
            c: ok(62_000_000),
            p: { exists: false, readable: false },
        };
        const s = noteInfoSummary(note(entries), DATES, files, [], null);
        expect(s.createdAt).toBe(DATES.createdAt);
        expect(s.modifiedAt).toBe(DATES.modifiedAt);
        expect(s.entries).toEqual({ total: 4, byType: { video: 1, file: 1, photo: 1, text: 1 } });
        expect(s.files).toEqual({
            count: 3,
            bytes: 1_550_000_000 + 62_000_000,
            linkedBytes: 1_550_000_000,
            appBytes: 62_000_000,
            missing: 1,
            notPersisted: 0,
        });
    });

    it("falls back to the size remembered at pick time when no probe gives one", () => {
        const entries: NoteEntry[] = [
            { id: "v", type: "video", params: { path: URI, linked: true, size: 1_000 } },
            { id: "r", type: "video", params: { path: "http://localhost/_capacitor_file_/storage/x/files/VID_20260101120000.mp4" } },
        ];
        const s = noteInfoSummary(note(entries), DATES, { r: ok(2_000) }, [], null);
        expect(s.files.linkedBytes).toBe(1_000);
        expect(s.files.appBytes).toBe(2_000);
        expect(s.files.bytes).toBe(3_000);
    });

    it("counts links without lasting permission", () => {
        const entries: NoteEntry[] = [{ id: "v", type: "video", params: { path: URI, linked: true } }];
        expect(noteInfoSummary(note(entries), DATES, { v: ok(1, { persisted: false }) }, [], null).files.notPersisted).toBe(1);
        expect(noteInfoSummary(note(entries), DATES, { v: ok(1, { persisted: true }) }, [], null).files.notPersisted).toBe(0);
        expect(noteInfoSummary(note(entries), DATES, {}, [], null).files.notPersisted).toBe(0);
    });

    it("counts too-big files from the links and servers from live links", () => {
        const entries: NoteEntry[] = [
            { id: "v", type: "video", params: { path: URI, linked: true } },
            { id: "w", type: "video", params: { path: "content://com.example.docs/document/77", linked: true } },
        ];
        const links = [
            link("a", { attachmentsSkipped: { v: 1_550_000_000, w: "missing" } }),
            link("b", { attachmentsSkipped: { v: 1_550_000_000 } }),
            link("c", {}, "deleted"),
        ];
        const s = noteInfoSummary(note(entries), DATES, {}, links, "2026-01-03T09:00:00.000Z");
        expect(s.odoo).toEqual({ lastSyncedAt: "2026-01-03T09:00:00.000Z", servers: 2, skippedTooBig: 1 });
    });

    it("carries tags, priority and pinned, and unknown dates as null", () => {
        const s = noteInfoSummary(note([], { tags: ["a", "b"], priority: 2, pinned: true }), { createdAt: null, modifiedAt: null }, {}, [], null);
        expect(s.createdAt).toBeNull();
        expect(s.modifiedAt).toBeNull();
        expect(s.tags).toBe(2);
        expect(s.priority).toBe(2);
        expect(s.pinned).toBe(true);
        expect(s.entries).toEqual({ total: 0, byType: {} });
        expect(s.odoo).toEqual({ lastSyncedAt: null, servers: 0, skippedTooBig: 0 });
    });
});
