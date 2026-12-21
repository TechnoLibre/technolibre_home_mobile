import { describe, expect, it, vi } from "vitest";

import type { Note, NoteEntry } from "../models/note";
import { formatBytes } from "../utils/formatBytes";
import { t } from "../i18n";
import {
    cleanupPlan,
    cleanupRemovedEntries,
    copiesFreed,
    deleteConfirmText,
    deviceCleanupIO,
    isAppCopy,
    type CleanupIO,
} from "../services/note/noteFileCleanup";

const root = "file:///storage/x/files/";
const COPY = root + "notes/n/b-VID_20260101120000.mp4";

function e(id: string, params: Record<string, any>, type: NoteEntry["type"] = "video"): NoteEntry {
    return { id, type, params: params as any };
}

function note(id: string, entries: NoteEntry[]): Note {
    return { id, title: id, done: false, archived: false, pinned: false, tags: [], entries };
}

/** An io logging each call; size answers sizes[path] (null when absent). */
function fakeIO(sizes: Record<string, number> = {}) {
    const calls: string[] = [];
    const io = {
        appRoot: vi.fn(async () => root),
        release: vi.fn(async (uri: string) => { calls.push("release " + uri); }),
        deleteFile: vi.fn(async (path: string) => { calls.push("deleteFile " + path); }),
        rmdir: vi.fn(async (path: string) => { calls.push("rmdir " + path); }),
        size: vi.fn(async (path: string) => sizes[path] ?? null),
    } satisfies CleanupIO;
    return { io, calls };
}

describe("isAppCopy", () => {
    it("is a copy the app made under notes/, never a link", () => {
        expect(isAppCopy({ path: COPY, copiedAt: "t" }, root)).toBe(true);
        expect(isAppCopy({ path: COPY }, root)).toBe(false);
        expect(isAppCopy({ path: COPY, copiedAt: "t", linked: true }, root)).toBe(false);
        expect(isAppCopy({ path: root + "notes/../x", copiedAt: "t" }, root)).toBe(false);
        expect(isAppCopy({ path: COPY, copiedAt: "t" }, "")).toBe(false);
    });
});

describe("cleanupPlan", () => {
    it("releases a removed link and deletes a removed copy", () => {
        const removed = [e("a", { path: "content://u1", linked: true }), e("b", { path: COPY, copiedAt: "t", originalUri: "content://u2" })];
        expect(cleanupPlan(removed, [], root)).toEqual({ release: ["content://u1"], deleteCopies: [COPY], deleteFiles: [], deleteDirs: [] });
    });

    it("never deletes a linked original nor an app recording", () => {
        const plan = cleanupPlan(
            [e("a", { path: "content://u1", linked: true }), e("r", { path: "http://localhost/_capacitor_file_/s/VID_20260101120000.mp4" })],
            [],
            root,
        );
        expect(plan.deleteCopies).toEqual([]);
        expect(plan.deleteFiles).toEqual([]);
    });

    it("never deletes content:// nor a path outside notes/, even with copiedAt", () => {
        const removed = [
            e("a", { path: "content://u3", copiedAt: "t" }),
            e("b", { path: root + "VID_20260101120000.mp4", copiedAt: "t" }),
            e("c", { path: root + "notes/../x", copiedAt: "t" }),
            e("d", { path: "file:///other/notes/n/x", copiedAt: "t" }),
            e("f", { path: root + "notesx/n/x", copiedAt: "t" }),
        ];
        expect(cleanupPlan(removed, [], root).deleteCopies).toEqual([]);
    });

    it("keeps what another entry still points to, in the same note or another", () => {
        const removed = [e("a", { path: "content://u1", linked: true }), e("b", { path: COPY, copiedAt: "t" })];
        const sameNote = [note("n", [e("a2", { path: "content://u1", linked: true }), e("b2", { path: COPY, copiedAt: "t" })])];
        expect(cleanupPlan(removed, sameNote, root)).toEqual({ release: [], deleteCopies: [], deleteFiles: [], deleteDirs: [] });
        const otherNote = [note("m", [e("x", { path: "content://u1", linked: true })]), note("o", [e("y", { path: COPY, copiedAt: "t" })])];
        expect(cleanupPlan(removed, otherNote, root)).toEqual({ release: [], deleteCopies: [], deleteFiles: [], deleteDirs: [] });
    });

    it("lists a URI once when two removed entries share it", () => {
        const removed = [e("a", { path: "content://u1", linked: true }), e("a2", { path: "content://u1", linked: true })];
        expect(cleanupPlan(removed, [], root).release).toEqual(["content://u1"]);
    });

    it("deletes a removed video's own thumbnail unless still used", () => {
        const v = e("v", { path: "content://u1", linked: true, thumbnailPath: root + "thumb_v.jpg" });
        expect(cleanupPlan([v], [], root).deleteFiles).toEqual([root + "thumb_v.jpg"]);
        expect(cleanupPlan([v], [note("n", [e("w", { path: "x", thumbnailPath: root + "thumb_v.jpg" })])], root).deleteFiles).toEqual([]);
        const foreign = e("v", { path: "content://u1", linked: true, thumbnailPath: root + "thumb_other.jpg" });
        expect(cleanupPlan([foreign], [], root).deleteFiles).toEqual([]);
        const photo = e("v", { path: "content://u1", linked: true, thumbnailPath: root + "thumb_v.jpg" }, "photo");
        expect(cleanupPlan([photo], [], root).deleteFiles).toEqual([]);
    });

    it("deletes a removed note's folder unless a remaining path lives under it", () => {
        expect(cleanupPlan([], [], root, ["n"]).deleteDirs).toEqual([root + "notes/n/"]);
        expect(cleanupPlan([], [note("m", [e("y", { path: COPY, copiedAt: "t" })])], root, ["n"]).deleteDirs).toEqual([]);
        expect(cleanupPlan([], [], "", ["n"]).deleteDirs).toEqual([]);
    });
});

describe("cleanupRemovedEntries", () => {
    it("releases, deletes copies, files and folders", async () => {
        const { io, calls } = fakeIO();
        await cleanupRemovedEntries(
            io,
            [e("a", { path: "content://u1", linked: true }), e("b", { path: COPY, copiedAt: "t", thumbnailPath: root + "thumb_b.jpg" })],
            [],
            { removedNoteIds: ["n"] },
        );
        expect(calls).toEqual([
            "release content://u1",
            "deleteFile " + COPY,
            "deleteFile " + root + "thumb_b.jpg",
            "rmdir " + root + "notes/n/",
        ]);
    });

    it("keepCopies keeps the copy but still releases", async () => {
        const { io, calls } = fakeIO();
        await cleanupRemovedEntries(io, [e("a", { path: "content://u1", linked: true }), e("b", { path: COPY, copiedAt: "t" })], [], { keepCopies: true });
        expect(calls).toEqual(["release content://u1"]);
    });

    it("an IO failure does not stop the others", async () => {
        const { io, calls } = fakeIO();
        io.release.mockImplementationOnce(async () => { throw new Error("gone"); });
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await cleanupRemovedEntries(io, [e("a", { path: "content://u1", linked: true }), e("b", { path: COPY, copiedAt: "t" })], []);
        expect(calls).toEqual(["deleteFile " + COPY]);
        warn.mockRestore();
    });

    it("without an app root, links are released and nothing is deleted", async () => {
        const { io, calls } = fakeIO();
        io.appRoot.mockRejectedValueOnce(new Error("no root"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await cleanupRemovedEntries(io, [e("a", { path: "content://u1", linked: true }), e("b", { path: COPY, copiedAt: "t" })], [], { removedNoteIds: ["n"] });
        expect(calls).toEqual(["release content://u1"]);
        warn.mockRestore();
    });
});

describe("copiesFreed and deleteConfirmText", () => {
    it("the delete confirmation names the freed size only for an unshared copy", async () => {
        const { io } = fakeIO({ [COPY]: 1_632_000_000 });
        const copy = e("b", { path: COPY, copiedAt: "t" });
        const base = "Supprimer ?";

        const freed = await copiesFreed(io, [copy], []);
        expect(freed).toEqual({ count: 1, bytes: 1_632_000_000 });
        const text = deleteConfirmText("entry", base, freed, "fr");
        expect(text.startsWith(base)).toBe(true);
        expect(text).toContain(formatBytes(1_632_000_000, "fr"));
        expect(text).toContain(t("note_file.delete_copy_confirm", { size: formatBytes(1_632_000_000, "fr") }));

        const shared = await copiesFreed(io, [copy], [note("m", [e("y", { path: COPY, copiedAt: "t" })])]);
        expect(deleteConfirmText("entry", base, shared, "fr")).toBe(base);

        const linked = await copiesFreed(io, [e("a", { path: "content://u1", linked: true })], []);
        expect(deleteConfirmText("entry", base, linked, "fr")).toBe(base);
    });

    it("a note's confirmation counts its copies", async () => {
        const other = root + "notes/n/c-a.pdf";
        const { io } = fakeIO({ [COPY]: 1000, [other]: 24 });
        const freed = await copiesFreed(io, [e("b", { path: COPY, copiedAt: "t" }), e("c", { path: other, copiedAt: "t" }, "file")], []);
        expect(freed).toEqual({ count: 2, bytes: 1024 });
        expect(deleteConfirmText("note", "Base", freed, "fr")).toContain(
            t("note_file.delete_note_copies", { count: 2, size: formatBytes(1024, "fr") }),
        );
    });
});

describe("deviceCleanupIO", () => {
    it("off Android it knows no app folder and releases nothing", async () => {
        expect(await deviceCleanupIO.appRoot()).toBe("");
        await expect(deviceCleanupIO.release("content://com.example.docs/document/42")).resolves.toBeUndefined();
    });
});

