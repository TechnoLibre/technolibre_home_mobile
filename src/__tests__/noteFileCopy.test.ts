import { describe, expect, it, vi } from "vitest";

import type { Note, NoteEntry, NoteFileRef } from "../models/note";
import type { NoteLink } from "../services/databaseService";
import {
    applyCopied,
    COPY_MARGIN_BYTES,
    copyEntryIntoApp,
    copyPickedIntoApp,
    copyTargetPath,
    copyVerdict,
    pathInUse,
    retargetAttachments,
    withNote,
    type CopyIO,
} from "../services/note/noteFileCopy";

const URI = "content://com.example.docs/document/42";
const COPY = "file:///storage/x/files/notes/n1/e1-VID_20260101120000.mp4";
const NOW = new Date("2026-01-01T12:00:00Z");

function entry(id: string, params: Partial<NoteFileRef> & Record<string, any>): NoteEntry {
    return { id, type: "video", params: { path: "", ...params } as any };
}

function note(id: string, entries: NoteEntry[]): Note {
    return { id, title: id, done: false, archived: false, pinned: false, tags: [], entries };
}

function link(id: string, params: Record<string, any>): NoteLink {
    return {
        id,
        noteId: "n1",
        configId: "c",
        model: "project.task",
        resId: 1,
        kind: "create",
        remoteState: "ok",
        createdAt: "2026-01-01T00:00:00Z",
        lastSyncedAt: null,
        params,
    } as NoteLink;
}

/** An io that logs each call by name; allNotes answers stored, noteLinks links. */
function fakeIO(stored: Note[], links: NoteLink[] = []) {
    const log: string[] = [];
    const io = {
        copyIn: vi.fn(async (_o: { id: string; path: string; to: string }) => {
            log.push("copyIn");
            return { uri: COPY, bytes: 1234 };
        }),
        saveEntry: vi.fn(async (_id: string, _p: NoteFileRef) => {
            log.push("saveEntry");
        }),
        release: vi.fn(async (_uri: string) => {
            log.push("release");
        }),
        allNotes: vi.fn(async () => stored),
        noteLinks: vi.fn(async (_id: string) => links),
        setNoteLinkParams: vi.fn(async (_id: string, _p: Record<string, any>) => {
            log.push("setNoteLinkParams");
        }),
    } satisfies CopyIO;
    return { io, log };
}

describe("copyVerdict", () => {
    it("refuses a copy without the 200 MB margin", () => {
        expect(copyVerdict(1_600_000_000, 1_600_000_000 + COPY_MARGIN_BYTES)).toEqual({ ok: true, after: COPY_MARGIN_BYTES });
        expect(copyVerdict(1_600_000_000, 1_600_000_000 + COPY_MARGIN_BYTES - 1).ok).toBe(false);
    });

    it("allows a copy of unknown size while the margin is free", () => {
        expect(copyVerdict(null, COPY_MARGIN_BYTES)).toEqual({ ok: true, after: null });
        expect(copyVerdict(null, COPY_MARGIN_BYTES - 1).ok).toBe(false);
    });
});

describe("copyTargetPath", () => {
    it("keeps the copy target inside the note folder", () => {
        expect(copyTargetPath("n1", "e1", "VID_20260101120000.mp4")).toBe("notes/n1/e1-VID_20260101120000.mp4");
        expect(copyTargetPath("n1", "e1", "../a/b\\c\u0001.mp4")).toBe("notes/n1/e1-.._a_b_c.mp4");
        expect(copyTargetPath("n1", "e1", "")).toBe("notes/n1/e1-file");
    });
});

describe("applyCopied", () => {
    it("points the params at the copy and keeps the original's URI", () => {
        const params = { path: URI, linked: true, name: "VID_20260101120000.mp4", size: 10 };
        expect(applyCopied(params, COPY, NOW)).toEqual({
            path: COPY,
            linked: false,
            name: "VID_20260101120000.mp4",
            size: 10,
            copiedAt: NOW.toISOString(),
            originalUri: URI,
        });
        expect(params.path).toBe(URI);
    });
});

describe("retargetAttachments", () => {
    it("retargets a sent attachment and its in-flight mark, leaves others", () => {
        expect(
            retargetAttachments(
                { attachments: { e1: { id: 7, path: "content://a" }, e2: { id: 8, path: "x" } }, attachmentsInFlight: { e1: "content://a" } },
                "e1",
                "content://a",
                "file:///c",
            ),
        ).toEqual({ attachments: { e1: { id: 7, path: "file:///c" }, e2: { id: 8, path: "x" } }, attachmentsInFlight: { e1: "file:///c" } });
        expect(retargetAttachments({ attachments: { e1: { id: 7, path: "other" } } }, "e1", "content://a", "file:///c")).toBeNull();
    });
});

describe("pathInUse", () => {
    it("sees a path used by another entry of any note, the same note included", () => {
        const except = { noteId: "n1", entryId: "e1" };
        expect(pathInUse([note("n1", [entry("e1", { path: URI }), entry("e2", { path: URI })])], URI, except)).toBe(true);
        expect(pathInUse([note("n1", [entry("e1", { path: URI })]), note("n2", [entry("e9", { path: URI })])], URI, except)).toBe(true);
        expect(pathInUse([note("n1", [entry("e1", { path: URI })])], URI, except)).toBe(false);
        expect(pathInUse([note("n1", [entry("e1", { path: URI })]), note("n2", [entry("e1", { path: URI })])], URI, except)).toBe(true);
    });

    it("without except, any entry on the path counts", () => {
        expect(pathInUse([note("n1", [entry("e1", { path: URI })])], URI)).toBe(true);
        expect(pathInUse([note("n1", [entry("e1", { path: "x" })])], URI)).toBe(false);
    });
});

describe("withNote", () => {
    it("withNote puts the open note's state in place of the stored one", () => {
        const stored = [note("n1", [entry("e1", { path: URI })]), note("n2", [])];
        const open = note("n1", [entry("e1", { path: URI }), entry("e2", { path: URI })]);
        const out = withNote(stored, open);
        expect(out.map((n) => n.id)).toEqual(["n1", "n2"]);
        expect(out[0]).toBe(open);
        expect(stored[0].entries).toHaveLength(1);
        const absent = note("n3", []);
        expect(withNote(stored, absent).map((n) => n.id)).toEqual(["n1", "n2", "n3"]);
    });
});

describe("copyEntryIntoApp", () => {
    it("copies, saves, retargets links, then releases an unshared link", async () => {
        const e1 = entry("e1", { path: URI, linked: true, name: "VID_20260101120000.mp4" });
        const open = note("n1", [e1]);
        const { io, log } = fakeIO([note("n1", [entry("e1", { path: URI, linked: true })])], [
            link("l1", { attachments: { e1: { id: 7, path: URI } } }),
            link("l2", { attachments: { e1: { id: 9, path: "other" } } }),
        ]);
        const params = await copyEntryIntoApp(io, open, e1, "cp1", NOW);
        expect(log).toEqual(["copyIn", "saveEntry", "setNoteLinkParams", "release"]);
        expect(io.copyIn).toHaveBeenCalledWith({ id: "cp1", path: URI, to: "notes/n1/e1-VID_20260101120000.mp4" });
        expect(io.saveEntry).toHaveBeenCalledWith("e1", params);
        expect(params).toMatchObject({ path: COPY, linked: false, copiedAt: NOW.toISOString(), originalUri: URI });
        expect(io.setNoteLinkParams).toHaveBeenCalledWith("l1", { attachments: { e1: { id: 7, path: COPY } } });
        expect(io.release).toHaveBeenCalledWith(URI);
    });

    it("does not release a URI another entry of the same note still uses", async () => {
        const e1 = entry("e1", { path: URI, linked: true, name: "a.mp4" });
        const open = note("n1", [e1, entry("e2", { path: URI, linked: true })]);
        const { io, log } = fakeIO([note("n1", [entry("e1", { path: URI, linked: true })])]);
        await copyEntryIntoApp(io, open, e1, "cp1", NOW);
        expect(log).toEqual(["copyIn", "saveEntry"]);
        expect(io.release).not.toHaveBeenCalled();
    });

    it("does not release a URI an entry of another note uses", async () => {
        const e1 = entry("e1", { path: URI, linked: true, name: "a.mp4" });
        const { io } = fakeIO([note("n1", [e1]), note("n2", [entry("e9", { path: URI, linked: true })])]);
        await copyEntryIntoApp(io, note("n1", [e1]), e1, "cp1", NOW);
        expect(io.release).not.toHaveBeenCalled();
    });

    it("releases nothing for an entry that was not linked", async () => {
        const e1 = entry("e1", { path: "file:///storage/x/files/VID_20260101120000.mp4", name: "VID_20260101120000.mp4" });
        const { io } = fakeIO([note("n1", [e1])]);
        await copyEntryIntoApp(io, note("n1", [e1]), e1, "cp1", NOW);
        expect(io.release).not.toHaveBeenCalled();
    });

    it("a cancelled copy changes nothing", async () => {
        const e1 = entry("e1", { path: URI, linked: true, name: "a.mp4" });
        const { io } = fakeIO([note("n1", [e1])]);
        io.copyIn.mockRejectedValueOnce({ code: "CANCELLED" });
        await expect(copyEntryIntoApp(io, note("n1", [e1]), e1, "cp1", NOW)).rejects.toEqual({ code: "CANCELLED" });
        expect(io.saveEntry).not.toHaveBeenCalled();
        expect(io.setNoteLinkParams).not.toHaveBeenCalled();
        expect(io.release).not.toHaveBeenCalled();
        expect((e1.params as NoteFileRef).path).toBe(URI);
    });

    it("a failed copy changes nothing", async () => {
        const e1 = entry("e1", { path: URI, linked: true, name: "a.mp4" });
        const { io } = fakeIO([note("n1", [e1])]);
        io.copyIn.mockRejectedValueOnce(new Error("disk"));
        await expect(copyEntryIntoApp(io, note("n1", [e1]), e1, "cp1", NOW)).rejects.toThrow("disk");
        expect(io.saveEntry).not.toHaveBeenCalled();
        expect(io.release).not.toHaveBeenCalled();
    });
});

describe("copyPickedIntoApp", () => {
    it("copyPickedIntoApp copies without saving", async () => {
        const e1 = entry("e1", { path: URI, linked: true, name: "a.mp4" });
        const copyIn = vi.fn(async () => ({ uri: COPY, bytes: 3 }));
        const params = await copyPickedIntoApp(copyIn, "n1", e1, "cp1", NOW);
        expect(copyIn).toHaveBeenCalledWith({ id: "cp1", path: URI, to: "notes/n1/e1-a.mp4" });
        expect(params).toMatchObject({ path: COPY, linked: false, copiedAt: NOW.toISOString(), originalUri: URI });
        expect((e1.params as NoteFileRef).path).toBe(URI);
    });
});
