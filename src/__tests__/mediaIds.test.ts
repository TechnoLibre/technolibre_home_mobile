import { describe, expect, it } from "vitest";
import { albumIdOf, isAlbumId, rootIdOf } from "../services/media/mediaIds";

describe("media ids", () => {
    it("albumIdOf is the known 24-hex digest", async () => {
        expect(await albumIdOf("phone", "Music")).toBe("8edcf75868ca6a4a2b45d4ea");
        expect(await albumIdOf("phone", "")).toBe("f6dbf93e4cef15c96ec111f7");
    });

    it("rootIdOf is saf- and 16 hex of the tree URI", async () => {
        const uri = "content://com.android.externalstorage.documents/tree/primary%3AMusic";
        expect(await rootIdOf(uri)).toBe("saf-4a60582223b3b711");
        expect(await rootIdOf(uri)).toBe("saf-4a60582223b3b711");
    });

    it("albumIdOf differs per root and per path", async () => {
        const ids = new Set([
            await albumIdOf("phone", "Music"),
            await albumIdOf("phone", "Music/A"),
            await albumIdOf("saf-4a60582223b3b711", "Music"),
        ]);
        expect(ids.size).toBe(3);
    });

    it("isAlbumId", () => {
        expect(isAlbumId("8edcf75868ca6a4a2b45d4ea")).toBe(true);
        expect(isAlbumId("8EDCF75868CA6A4A2B45D4EA")).toBe(false);
        expect(isAlbumId("8edcf75868ca6a4a2b45d4e")).toBe(false);
        expect(isAlbumId("../x")).toBe(false);
        expect(isAlbumId("")).toBe(false);
    });
});
