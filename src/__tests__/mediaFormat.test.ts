import { describe, it, expect } from "vitest";
import { albumMeta, durationText, trackLabel } from "../services/media/mediaFormat";
import { t } from "../i18n";
import type { MediaAlbum, MediaTrack } from "../services/media/mediaLibraryStore";

const NOW = "2026-01-01T00:00:00.000Z";

const track = (over: Partial<MediaTrack> = {}): MediaTrack => ({
    albumId: "aaaaaaaaaaaaaaaaaaaaaaaa",
    fileName: "1.flac",
    rootId: "saf-aaaaaaaaaaaaaaaa",
    uri: "content://com.example.docs/tree/R/document/1",
    kind: "audio",
    mime: "audio/flac",
    size: 10,
    lastModified: 1,
    durationMs: null,
    title: null,
    artist: null,
    album: null,
    tags: "done",
    ...over,
});

const album = (over: Partial<MediaAlbum> = {}): MediaAlbum => ({
    id: "aaaaaaaaaaaaaaaaaaaaaaaa",
    rootId: "saf-aaaaaaaaaaaaaaaa",
    relPath: "Disc 2",
    name: "Disc 2",
    trackCount: 1,
    audioCount: 1,
    videoCount: 0,
    durationMs: 0,
    artist: null,
    coverUri: null,
    signature: "s",
    searchText: "disc 2",
    updatedAt: NOW,
    ...over,
});

describe("durationText", () => {
    it("says an unknown length with a dash", () => {
        expect(durationText(null)).toBe("—");
    });

    it("writes m:ss under an hour, seconds floored", () => {
        expect(durationText(0)).toBe("0:00");
        expect(durationText(61_999)).toBe("1:01");
    });

    it("writes h:mm:ss from an hour on", () => {
        expect(durationText(3_600_000)).toBe("1:00:00");
        expect(durationText(3_725_000)).toBe("1:02:05");
    });
});

describe("trackLabel", () => {
    it("uses the title tag when there is one", () => {
        expect(trackLabel(track({ title: "Deux", fileName: "2 - Deux.flac" }))).toBe("Deux");
    });

    it("else the file name without its last extension", () => {
        expect(trackLabel(track({ fileName: "2 - Deux.flac" }))).toBe("2 - Deux");
    });

    it("keeps a name that is only an extension", () => {
        expect(trackLabel(track({ fileName: ".flac" }))).toBe(".flac");
    });
});

describe("albumMeta", () => {
    it("counts one track and leaves out an unknown length", () => {
        expect(albumMeta(album({ trackCount: 1, durationMs: 0 }))).toBe(t("media.albums.tracks_one", { count: 1 }));
    });

    it("counts the tracks and adds the length", () => {
        expect(albumMeta(album({ trackCount: 12, durationMs: 2_892_000 })))
            .toBe(t("media.albums.tracks_other", { count: 12 }) + " · 48:12");
    });
});
