import { describe, it, expect } from "vitest";
import { itemKeyOf, placementFor, type PlacementInput } from "../services/media/videoPlacement";
import { emptySnapshot, type PlayerSnapshot } from "../services/media/mediaPlayerService";
import type { VideoMode } from "../plugins/mediaPlayerPlugin";

const input = (over: Partial<PlacementInput> = {}): PlacementInput => ({
    isVideo: true,
    onPlayerScreen: false,
    current: "none",
    itemKey: "a/1/v.mp4",
    dismissedKey: null,
    ...over,
});

const MODES: VideoMode[] = ["none", "inline", "full", "floating"];

describe("placementFor", () => {
    it("a video track starting elsewhere opens the floating window, never full screen", () => {
        expect(placementFor(input())).toBe("floating");
        expect(placementFor(input({ current: "floating" }))).toBe("floating");
        expect(placementFor(input({ onPlayerScreen: true, current: "floating" }))).toBe("inline");
    });

    it("an audio track shows no video", () => {
        for (const current of MODES) {
            expect(placementFor(input({ isVideo: false, current })), current).toBe("none");
            expect(placementFor(input({ isVideo: false, current, onPlayerScreen: true })), current).toBe("none");
        }
    });

    it("full screen is kept only while a video plays", () => {
        expect(placementFor(input({ current: "full" }))).toBe("full");
        expect(placementFor(input({ current: "full", onPlayerScreen: true }))).toBe("full");
        expect(placementFor(input({ current: "full", isVideo: false }))).toBe("none");
    });

    it("a closed window stays closed for that item and returns for the next video", () => {
        expect(placementFor(input({ dismissedKey: "a/1/v.mp4", itemKey: "a/1/v.mp4" }))).toBe("none");
        expect(placementFor(input({ dismissedKey: "a/1/v.mp4", itemKey: "a/2/w.mp4" }))).toBe("floating");
    });
});

describe("itemKeyOf", () => {
    it("names the album, the place in the queue and the file", () => {
        const live: PlayerSnapshot = {
            ...emptySnapshot(0),
            phase: "live",
            album: {
                albumId: "a",
                albumName: "Disc 2",
                rootId: "r",
                rootKind: "saf",
                rootUri: "content://com.example.docs/tree/x",
                relPath: "Disc 2",
            },
            index: 1,
            count: 2,
            item: { fileName: "v.mp4", title: "v", artist: null, kind: "video", durationMs: null },
        };
        expect(itemKeyOf(live)).toBe("a/1/v.mp4");
        expect(itemKeyOf(emptySnapshot(0))).toBeNull();
    });
});
