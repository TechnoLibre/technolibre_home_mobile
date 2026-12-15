import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";

import type { Note, NoteEntry, NoteEntryVideoParams } from "../models/note";
import type { FileInfo } from "../plugins/noteFilePlugin";
import { t } from "../i18n";
import { formatBytes } from "../utils/formatBytes";
import {
    ORPHAN_NAME,
    listOrphanVideos,
    orphanCandidates,
    orphanDate,
    orphanEntry,
    orphanRowText,
    type OrphanIO,
    type OrphanVideo,
} from "../services/note/orphanVideos";

const ROOT = "file:///storage/x/files/";
const WEB = "http://localhost/_capacitor_file_/storage/x/files/";

const f = (name: string) => ({ name, uri: ROOT + name });

const note: Note = { id: "n1", title: "n", done: false, archived: false, pinned: false, tags: [], entries: [] };

function io(over: Partial<OrphanIO> = {}): OrphanIO {
    return {
        list: vi.fn(async () => [f("VID_20260101120000.mp4"), f("VID_20260102120000.mp4")]),
        notes: vi.fn(async () => []),
        probe: vi.fn(async () => ({ exists: true, readable: true, durationMs: 1_000, size: 10 } as FileInfo)),
        ...over,
    };
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    // The recorder's form of a path: the WebView URL of the file
    vi.spyOn(Capacitor, "convertFileSrc").mockImplementation((p: string) => p.replace("file://", "http://localhost/_capacitor_file_"));
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("orphan videos", () => {
    it("matches the recorder's names only", () => {
        expect(ORPHAN_NAME.test("VID_20260101120000.mp4")).toBe(true);
        expect(ORPHAN_NAME.test("VID_2026.mp4")).toBe(false);
        expect(ORPHAN_NAME.test("thumb_e1.jpg")).toBe(false);
        expect(ORPHAN_NAME.test("VID_20260101120000.mp4.part")).toBe(false);
    });

    it("keeps only recorder names not pointed to by any note, archived included", () => {
        const files = [f("VID_20260101120000.mp4"), f("VID_20260102120000.mp4"), f("thumb_e1.jpg"), f("VID_2026.mp4")];
        const notes: Note[] = [{
            ...note,
            archived: true,
            entries: [{ id: "v", type: "video", params: { path: WEB + "VID_20260101120000.mp4" } }],
        }];
        expect(orphanCandidates(files, notes).map((o) => o.name)).toEqual(["VID_20260102120000.mp4"]);
    });

    it("a file:// path in an entry points to the file too", () => {
        const notes: Note[] = [{ ...note, entries: [{ id: "v", type: "video", params: { path: ROOT + "VID_20260102120000.mp4" } }] }];
        expect(orphanCandidates([f("VID_20260102120000.mp4")], notes)).toEqual([]);
    });

    it("reads the date from the name", () => {
        expect(orphanDate("VID_20261210143200.mp4")).toEqual(new Date(2026, 11, 10, 14, 32, 0));
        expect(orphanDate("x.mp4")).toBeNull();
        expect(orphanDate("VID_20261399999999.mp4")).toBeNull();
    });

    it("lists the orphans newest first, in the recorder's path form", async () => {
        const list = await listOrphanVideos(io());
        expect(list.map((o) => o.name)).toEqual(["VID_20260102120000.mp4", "VID_20260101120000.mp4"]);
        expect(list[0]).toEqual({
            name: "VID_20260102120000.mp4",
            uri: ROOT + "VID_20260102120000.mp4",
            path: WEB + "VID_20260102120000.mp4",
            date: new Date(2026, 0, 2, 12, 0, 0),
            durationMs: 1_000,
            size: 10,
            readable: true,
        });
    });

    it("marks a video without duration unreadable but keeps it", async () => {
        const probe = vi.fn(async (path: string) =>
            (path.endsWith("VID_20260101120000.mp4")
                ? { exists: true, readable: true, size: 5 }
                : { exists: true, readable: true, size: 10, durationMs: 1_000 }) as FileInfo);
        const list = await listOrphanVideos(io({ probe }));
        expect(probe).toHaveBeenCalledWith(ROOT + "VID_20260101120000.mp4");
        const old = list.find((o) => o.name === "VID_20260101120000.mp4")!;
        expect(old.readable).toBe(false);
        expect(old.size).toBe(5);
        expect(list).toHaveLength(2);
    });

    it("keeps a video whose probe rejects, unreadable", async () => {
        const list = await listOrphanVideos(io({ probe: vi.fn(async () => { throw new Error("boom"); }) }));
        expect(list).toHaveLength(2);
        expect(list.every((o) => !o.readable)).toBe(true);
    });

    it("lists nothing when the folder cannot be read", async () => {
        expect(await listOrphanVideos(io({ list: vi.fn(async () => { throw new Error("no folder"); }) }))).toEqual([]);
    });

    it("lists nothing when the notes cannot be read", async () => {
        expect(await listOrphanVideos(io({ notes: vi.fn(async () => { throw new Error("no db"); }) }))).toEqual([]);
    });

    it("writes the row as date · duration · size, or unreadable", () => {
        const date = new Date(2026, 11, 10, 14, 32, 0);
        const day = new Intl.DateTimeFormat("fr", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(date);
        const base: OrphanVideo = { name: "VID_20261210143200.mp4", uri: "u", path: "p", date, readable: true, durationMs: 192_000, size: 432_013_312 };
        const row = orphanRowText(base, "fr");
        expect(row).toBe(`${day} · 3 min 12 s · ${formatBytes(432_013_312, "fr")}`);
        const bad = orphanRowText({ ...base, readable: false, durationMs: undefined }, "fr");
        expect(bad).toContain("⚠");
        expect(bad).toContain(t("note_file.orphan_unreadable"));
        expect(bad.startsWith(day)).toBe(true);
    });

    it("names the file when its name gives no date", () => {
        const o: OrphanVideo = { name: "VID_20261399999999.mp4", uri: "u", path: "p", date: null, readable: true, durationMs: 45_000 };
        expect(orphanRowText(o, "fr")).toBe("VID_20261399999999.mp4 · 45 s");
    });

    it("orphanEntry is a camera video in the recorder's path form", () => {
        const entry: NoteEntry = { id: "e9", type: "video", params: { path: "", source: "camera" } };
        const o: OrphanVideo = {
            name: "VID_20260101120000.mp4", uri: ROOT + "VID_20260101120000.mp4", path: WEB + "VID_20260101120000.mp4",
            date: new Date(2026, 0, 1, 12, 0, 0), readable: true, durationMs: 1_000, size: 10,
        };
        const now = new Date("2026-02-01T10:00:00.000Z");
        const out = orphanEntry(entry, o, now);
        expect(out.id).toBe("e9");
        expect(out.type).toBe("video");
        expect(out.params as NoteEntryVideoParams).toEqual({
            path: WEB + "VID_20260101120000.mp4",
            source: "camera",
            linked: false,
            name: "VID_20260101120000.mp4",
            size: 10,
            addedAt: "2026-02-01T10:00:00.000Z",
        });
        // The entry given is left as it was
        expect((entry.params as NoteEntryVideoParams).path).toBe("");
    });
});
