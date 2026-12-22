import { describe, it, expect } from "vitest";
import { albumIdOf } from "../services/media/mediaIds";
import { albumMatches, albumSignature, albumTotals, planIndex } from "../services/media/mediaIndex";
import type { MediaAlbum, MediaRoot, MediaTrack } from "../services/media/mediaLibraryStore";
import type { ScannedFile, ScannedFolder } from "../plugins/mediaLibraryPlugin";

// ── Helpers ──────────────────────────────────────────────────────────────────

const NOW = "2026-01-01T00:00:00.000Z";
const LATER = "2026-01-02T00:00:00.000Z";

const R: MediaRoot = {
    id: "saf-4a60582223b3b711",
    kind: "saf",
    uri: "content://com.android.externalstorage.documents/tree/primary%3AMusic",
    name: "R",
    writable: true,
    addedAt: NOW,
    scannedAt: null,
    scanError: null,
};

const file = (name: string, over: Partial<ScannedFile> = {}): ScannedFile => ({
    name,
    uri: "doc:" + name,
    kind: "audio",
    mime: "audio/flac",
    size: 10,
    lastModified: 1,
    tags: null,
    ...over,
});

const folder = (relPath: string, files: ScannedFile[], over: Partial<ScannedFolder> = {}): ScannedFolder => ({
    relPath,
    name: relPath === "" ? "" : relPath.slice(relPath.lastIndexOf("/") + 1),
    files,
    coverUri: null,
    coverModified: null,
    ...over,
});

const EMPTY = { albums: [], tracks: [] };

const baseAlbum = (over: Partial<MediaAlbum> = {}): MediaAlbum => ({
    id: "aaaaaaaaaaaaaaaaaaaaaaaa",
    rootId: R.id,
    relPath: "Disc 2",
    name: "Disc 2",
    trackCount: 0,
    audioCount: 0,
    videoCount: 0,
    durationMs: 0,
    artist: null,
    coverUri: null,
    signature: "s",
    searchText: "",
    updatedAt: NOW,
    ...over,
});

const baseTrack = (over: Partial<MediaTrack> = {}): MediaTrack => ({
    albumId: "aaaaaaaaaaaaaaaaaaaaaaaa",
    fileName: "1.flac",
    rootId: R.id,
    uri: "doc:1.flac",
    kind: "audio",
    mime: null,
    size: null,
    lastModified: null,
    durationMs: null,
    title: null,
    artist: null,
    album: null,
    tags: "done",
    ...over,
});

/** The index a full run leaves behind: every tag read, every planned cover made. */
function completed(plan: { albums: MediaAlbum[]; tracks: MediaTrack[]; needCover: { album: MediaAlbum }[] }) {
    const covered = new Set(plan.needCover.map((c) => c.album.id));
    return {
        albums: plan.albums.map((a) => (covered.has(a.id) ? { ...a, coverUri: `file:///covers/${a.id}.jpg` } : a)),
        tracks: plan.tracks.map((t) => ({ ...t, tags: "done" as const })),
    };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("planIndex", () => {
    it("the root folder's album takes the root's name, the others their folder's", async () => {
        const plan = await planIndex(R, [folder("", [file("01 Intro.mp3")]), folder("Disc 2", [file("2 b.flac")])], EMPTY, NOW);
        expect(plan.albums.map((a) => a.name)).toEqual(["R", "Disc 2"]);
        expect(plan.albums.map((a) => a.id)).toEqual([await albumIdOf(R.id, ""), await albumIdOf(R.id, "Disc 2")]);
        expect(plan.albums.map((a) => a.rootId)).toEqual([R.id, R.id]);
        expect(plan.tracks.map((t) => t.albumId)).toEqual([await albumIdOf(R.id, ""), await albumIdOf(R.id, "Disc 2")]);
    });

    it("new files wait for their tags, unchanged ones keep theirs", async () => {
        const id = await albumIdOf(R.id, "Disc 2");
        const previous = {
            albums: [],
            tracks: [baseTrack({ albumId: id, fileName: "2 b.flac", uri: "doc:2 b.flac", size: 10, lastModified: 1, title: "Deux", tags: "done" })],
        };
        const same = await planIndex(R, [folder("Disc 2", [file("2 b.flac")])], previous, NOW);
        expect(same.tracks[0]).toMatchObject({ title: "Deux", tags: "done" });
        expect(same.needTags).toEqual([]);

        const moved = await planIndex(R, [folder("Disc 2", [file("2 b.flac", { lastModified: 2 })])], previous, NOW);
        expect(moved.tracks[0]).toMatchObject({ title: null, tags: "pending", lastModified: 2 });
        expect(moved.needTags.map((t) => t.fileName)).toEqual(["2 b.flac"]);

        const pending = { albums: [], tracks: [{ ...previous.tracks[0], tags: "pending" as const }] };
        const again = await planIndex(R, [folder("Disc 2", [file("2 b.flac")])], pending, NOW);
        expect(again.needTags.map((t) => t.fileName)).toEqual(["2 b.flac"]);
    });

    it("a file the scan brings tags for is done at once", async () => {
        const tags = { durationMs: 1000, title: "Un", artist: null, album: null };
        const plan = await planIndex(R, [folder("", [file("1.mp3", { tags })])], EMPTY, NOW);
        expect(plan.tracks[0]).toMatchObject({ tags: "done", durationMs: 1000, title: "Un" });
        expect(plan.needTags).toEqual([]);
    });

    it("tracks follow file order and carry the scanned fields", async () => {
        const plan = await planIndex(R, [folder("", [
            file("10 a.flac"),
            file("2 b.flac", { kind: "video", mime: "video/mp4", size: 7, lastModified: 9 }),
        ])], EMPTY, NOW);
        expect(plan.tracks.map((t) => t.fileName)).toEqual(["2 b.flac", "10 a.flac"]);
        expect(plan.tracks[0]).toMatchObject({ rootId: R.id, uri: "doc:2 b.flac", kind: "video", mime: "video/mp4", size: 7, lastModified: 9 });
    });

    it("a cover is planned for a new or changed album only", async () => {
        const f = folder("Disc 2", [file("4.flac"), file("10.flac"), file("2.flac"), file("1.flac")], { coverUri: "doc:cover", coverModified: 5 });
        const first = await planIndex(R, [f], EMPTY, NOW);
        expect(first.needCover).toHaveLength(1);
        expect(first.needCover[0].album.id).toBe(first.albums[0].id);
        expect(first.needCover[0].coverUri).toBe("doc:cover");
        expect(first.needCover[0].trackUris).toEqual(["doc:1.flac", "doc:2.flac", "doc:4.flac"]);
        expect(first.albums[0].coverUri).toBeNull();

        const done = completed(first);
        const second = await planIndex(R, [f], done, LATER);
        expect(second.needCover).toEqual([]);
        expect(second.albums[0].coverUri).toBe(done.albums[0].coverUri);
        expect(second.albums[0].updatedAt).toBe(NOW);

        const changed = await planIndex(R, [{ ...f, coverModified: 6 }], done, LATER);
        expect(changed.needCover).toHaveLength(1);
        expect(changed.albums[0].updatedAt).toBe(LATER);
    });

    it("an unchanged scan plans no write", async () => {
        const folders = [
            folder("", [file("01 Intro.mp3")], { coverUri: "doc:cover", coverModified: 5 }),
            folder("Disc 2", [file("10 a.flac"), file("2 b.flac")]),
        ];
        const first = await planIndex(R, folders, EMPTY, NOW);
        expect(first.unchanged).toBe(false);
        const done = completed(first);
        expect((await planIndex(R, folders, done, LATER)).unchanged).toBe(true);

        const touched = [folders[0], folder("Disc 2", [file("10 a.flac", { lastModified: 2 }), file("2 b.flac")])];
        expect((await planIndex(R, touched, done, LATER)).unchanged).toBe(false);

        const pending = { albums: done.albums, tracks: done.tracks.map((t, i) => (i === 0 ? { ...t, tags: "pending" as const } : t)) };
        expect((await planIndex(R, folders, pending, LATER)).unchanged).toBe(false);

        const moved = [folders[0], folder("Disc 2", [file("10 a.flac", { uri: "doc:elsewhere" }), file("2 b.flac")])];
        expect((await planIndex(R, moved, done, LATER)).unchanged).toBe(false);

        expect((await planIndex(R, [folders[0]], done, LATER)).unchanged).toBe(false);
        expect((await planIndex({ ...R, name: "Renamed" }, folders, done, LATER)).unchanged).toBe(false);
    });

    it("plans ten thousand tracks over five hundred albums", async () => {
        const folders: ScannedFolder[] = [];
        for (let a = 1; a <= 500; a++) {
            const relPath = `G${String(Math.ceil(a / 25)).padStart(2, "0")}/A${String(a).padStart(3, "0")}`;
            const files: ScannedFile[] = [];
            for (let f = 1; f <= 20; f++) files.push(file(`${f} track.mp3`, { uri: `doc:${relPath}/${f}` }));
            folders.push(folder(relPath, files));
        }
        const first = await planIndex(R, folders, EMPTY, NOW);
        expect(first.albums).toHaveLength(500);
        expect(first.tracks).toHaveLength(10_000);
        expect(first.needTags).toHaveLength(10_000);
        const again = await planIndex(R, folders, completed(first), LATER);
        expect(again.unchanged).toBe(true);
    });
});

describe("albumTotals", () => {
    it("totals: counts, known durations summed, the most frequent artist", () => {
        const tracks = [
            baseTrack({ fileName: "1", kind: "audio", durationMs: 1000, artist: "B" }),
            baseTrack({ fileName: "2", kind: "audio", durationMs: null, artist: "A" }),
            baseTrack({ fileName: "3", kind: "video", durationMs: 2000, artist: "A" }),
        ];
        const a = albumTotals(baseAlbum(), tracks, "R", LATER);
        expect(a).toMatchObject({ trackCount: 3, audioCount: 2, videoCount: 1, durationMs: 3000, artist: "A", updatedAt: LATER });

        const tie = albumTotals(baseAlbum(), [baseTrack({ artist: "B" }), baseTrack({ fileName: "2", artist: "A" })], "R", LATER);
        expect(tie.artist).toBe("A");
        expect(albumTotals(baseAlbum(), [baseTrack()], "R", LATER).artist).toBeNull();
    });

    it("searchText folds the folder, path, root, artists and album tags", () => {
        const a = albumTotals(baseAlbum({ name: "Disc 2", relPath: "Disc 2" }),
            [baseTrack({ artist: "Éxample Artist", album: "Été" })], "R", LATER);
        expect(a.searchText).toContain("disc 2");
        expect(a.searchText.split(" ")).toContain("r");
        expect(a.searchText).toContain("example artist");
        expect(a.searchText).toContain("ete");
    });
});

describe("albumSignature", () => {
    it("the signature moves with a file's size, date or the cover, not with the scan's order", async () => {
        const files = [file("2 b.flac"), file("10 a.flac")];
        const f = folder("Disc 2", files, { coverUri: "doc:cover", coverModified: 5 });
        const sig = await albumSignature(f);
        expect(await albumSignature({ ...f, files: [...files].reverse() })).toBe(sig);
        expect(await albumSignature({ ...f, files: [file("2 b.flac", { size: 11 }), files[1]] })).not.toBe(sig);
        expect(await albumSignature({ ...f, files: [file("2 b.flac", { lastModified: 2 }), files[1]] })).not.toBe(sig);
        expect(await albumSignature({ ...f, coverModified: 6 })).not.toBe(sig);
        expect(await albumSignature({ ...f, coverUri: null, coverModified: null })).not.toBe(sig);
    });
});

describe("albumMatches", () => {
    it("albumMatches: every word, any order, accents folded", () => {
        const a = baseAlbum({ searchText: "disc 2 r example artist ete" });
        expect(albumMatches(a, "ÉXAMPLE disc")).toBe(true);
        expect(albumMatches(a, "disc 3")).toBe(false);
        expect(albumMatches(a, "")).toBe(true);
        expect(albumMatches(a, "  ")).toBe(true);
    });
});
