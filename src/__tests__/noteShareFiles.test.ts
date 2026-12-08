import { beforeEach, describe, expect, it, vi } from "vitest";

const { fs } = vi.hoisted(() => ({
    fs: { rmdir: vi.fn(), mkdir: vi.fn(), copy: vi.fn(), getUri: vi.fn() },
}));
vi.mock("@capacitor/filesystem", () => ({
    Filesystem: fs,
    Directory: { Data: "DATA", Cache: "CACHE" },
}));

import { clearShareCache, SHARE_CACHE_DIR, shareFileNames, stageShareFiles } from "../services/share/noteShareFiles";
import type { ShareMedia } from "../services/share/noteShareTypes";

const media = (name: string, path = `p/${name}`): ShareMedia =>
    ({ entryId: name, path, name, mimetype: "image/jpeg", size: 1 });

beforeEach(() => {
    Object.values(fs).forEach((f) => f.mockReset());
    fs.rmdir.mockResolvedValue(undefined);
    fs.mkdir.mockResolvedValue(undefined);
    fs.copy.mockResolvedValue({ uri: "" });
    fs.getUri.mockImplementation(async ({ path }: { path: string }) => ({ uri: `file:///cache/${path}` }));
});

describe("shareFileNames", () => {
    it("suffixes duplicates (2), (3) and keeps extensions", () => {
        expect(shareFileNames([media("a.jpg"), media("a.jpg"), media("b.mp4"), media("a.jpg"), media("noext"), media("noext")]))
            .toEqual(["a.jpg", "a (2).jpg", "b.mp4", "a (3).jpg", "noext", "noext (2)"]);
    });

    it("never yields a path separator", () => {
        expect(shareFileNames([media("../x.jpg")])).toEqual([".._x.jpg"]);
    });
});

describe("clearShareCache", () => {
    it("never targets the cache root", async () => {
        await clearShareCache();
        expect(fs.rmdir).toHaveBeenCalledWith({ path: "share", directory: "CACHE", recursive: true });
        expect(SHARE_CACHE_DIR).toBe("share");
    });

    it("ignores a folder that does not exist", async () => {
        fs.rmdir.mockRejectedValue(new Error("Directory does not exist"));
        await expect(clearShareCache()).resolves.toBeUndefined();
    });
});

describe("stageShareFiles", () => {
    it("clears share/ first and copies with resolveMediaPath", async () => {
        const uris = await stageShareFiles([media("a.jpg", "p/a.jpg"), media("a.jpg", "file:///sdcard/a.jpg")]);
        expect(fs.rmdir.mock.invocationCallOrder[0]).toBeLessThan(fs.mkdir.mock.invocationCallOrder[0]);
        expect(fs.mkdir.mock.invocationCallOrder[0]).toBeLessThan(fs.copy.mock.invocationCallOrder[0]);
        expect(fs.copy).toHaveBeenNthCalledWith(1,
            { from: "p/a.jpg", directory: "DATA", to: "share/a.jpg", toDirectory: "CACHE" });
        expect(fs.copy).toHaveBeenNthCalledWith(2,
            { from: "file:///sdcard/a.jpg", directory: undefined, to: "share/a (2).jpg", toDirectory: "CACHE" });
        expect(uris).toEqual(["file:///cache/share/a.jpg", "file:///cache/share/a (2).jpg"]);
    });
});
