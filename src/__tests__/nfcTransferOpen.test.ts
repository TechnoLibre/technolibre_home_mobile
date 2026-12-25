import { describe, expect, it, vi } from "vitest";
import { audioRowId, findReceivedTrack, openReceived } from "../services/nfcTransfer/openReceived";
import type { MediaTrack } from "../services/media/mediaLibraryStore";

function track(rootId: string, fileName: string, uri: string): MediaTrack {
    return {
        albumId: `${rootId}:Music`, fileName, rootId, uri, kind: "audio", mime: "audio/mpeg", size: 1, lastModified: 1,
        durationMs: 1, title: null, artist: null, album: null, tags: "done",
    };
}

const SONG = { uri: "content://media/external_primary/audio/media/7", mime: "audio/mpeg", name: "Chanson Exemple.mp3" };

describe("openReceived", () => {
    it("reads the row id of an audio content URI, whatever its volume", () => {
        expect(audioRowId("content://media/external_primary/audio/media/7")).toBe("7");
        expect(audioRowId("content://media/external/audio/media/7")).toBe("7");
        expect(audioRowId("content://media/external/images/media/7")).toBeNull();
        expect(audioRowId("content://other/audio/media/7")).toBeNull();
        expect(audioRowId("content://media/external/audio/media/7/extra")).toBeNull();
    });

    it("finds the saved row in « Reçus », then in the phone source, then by name", async () => {
        const inReceived = track("received", "Autre.mp3", "content://media/external/audio/media/7");
        const inPhone = track("phone", "Chanson Exemple.mp3", "content://media/external/audio/media/7");
        const byName = track("received", "Chanson Exemple.mp3", "content://media/external/audio/media/9");
        const roots = (map: Record<string, MediaTrack[]>) => ({ rootTracks: vi.fn(async (id: string) => map[id] ?? []) });
        expect(await findReceivedTrack(roots({ received: [inReceived], phone: [inPhone] }), SONG)).toBe(inReceived);
        expect(await findReceivedTrack(roots({ received: [byName], phone: [inPhone] }), SONG)).toBe(inPhone);
        expect(await findReceivedTrack(roots({ received: [byName] }), SONG)).toBe(byName);
        expect(await findReceivedTrack(roots({}), SONG)).toBeNull();
        const failing = { rootTracks: vi.fn(async () => { throw new Error("db"); }) };
        expect(await findReceivedTrack(failing, SONG)).toBeNull();
    });

    it("plays a found song and opens the player; a picture or a refused play goes to Android", async () => {
        const open = vi.fn(async () => undefined);
        const showPlayer = vi.fn();
        const store = { rootTracks: vi.fn(async () => [track("received", SONG.name, SONG.uri)]) };
        const play = vi.fn(async () => ({ kind: "playing" as const }));
        expect(await openReceived(SONG, { open, store, play, showPlayer })).toBe("player");
        expect(play).toHaveBeenCalledWith("received:Music", SONG.name);
        expect(showPlayer).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();

        const picture = { uri: "content://media/external_primary/images/media/3", mime: "image/png", name: "Photo.png" };
        expect(await openReceived(picture, { open, store, play, showPlayer })).toBe("viewer");
        expect(open).toHaveBeenCalledWith({ path: picture.uri, mimeType: "image/png" });

        const refused = vi.fn(async () => ({ kind: "failed" as const, code: "not_found" }));
        expect(await openReceived(SONG, { open, store, play: refused, showPlayer })).toBe("viewer");
        expect(await openReceived(SONG, { open })).toBe("viewer");
        expect(showPlayer).toHaveBeenCalledTimes(1);
    });
});
