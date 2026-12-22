import { beforeEach, describe, expect, it, vi } from "vitest";

const { fs } = vi.hoisted(() => ({
    fs: { rmdir: vi.fn(), mkdir: vi.fn(), copy: vi.fn(), getUri: vi.fn(), writeFile: vi.fn() },
}));
vi.mock("@capacitor/filesystem", () => ({
    Filesystem: fs,
    Directory: { Data: "DATA", Cache: "CACHE" },
    Encoding: { UTF8: "utf8" },
}));

import {
    clearShareCache, fileUri, noteFolderNames, SHARE_CACHE_DIR, shareFileNames, stageShareData, stageShareFiles,
    stageShareText, stageShareTexts, uriPath, writeShareText, zipPaths,
} from "../services/share/noteShareFiles";
import type { ShareMedia } from "../services/share/noteShareTypes";

const media = (name: string, path = `p/${name}`): ShareMedia =>
    ({ entryId: name, path, name, mimetype: "image/jpeg", size: 1 });

beforeEach(() => {
    Object.values(fs).forEach((f) => f.mockReset());
    fs.rmdir.mockResolvedValue(undefined);
    fs.mkdir.mockResolvedValue(undefined);
    fs.copy.mockResolvedValue({ uri: "" });
    fs.writeFile.mockResolvedValue({ uri: "" });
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

describe("noteFolderNames", () => {
    it("cleans titles as NoteZip.safeFileName does", () => {
        expect(noteFolderNames(["a/b:c?", "\\ * \" < > |", "a\u0007b", "  Visite   du  chantier "]))
            .toEqual(["a_b_c_", "_ _ _ _ _ _", "a_b", "Visite du chantier"]);
        expect(noteFolderNames(["x".repeat(100)])[0]).toHaveLength(80);
        expect(noteFolderNames(["x".repeat(79) + "😀"])).toEqual(["x".repeat(79)]);
    });

    it("an empty or dots-only title gives « note », so no folder climbs out", () => {
        expect(noteFolderNames(["", "   ", "..", "."])).toEqual(["note", "note (2)", "note (3)", "note (4)"]);
    });

    it("suffixes a repeated name (2), (3), ignoring case", () => {
        expect(noteFolderNames(["Visite", "visite", "Visite (2)", "Visite"]))
            .toEqual(["Visite", "visite (2)", "Visite (2) (2)", "Visite (3)"]);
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

describe("stageShareData", () => {
    it("stageShareData writes into the share cache and returns its URI", async () => {
        const uri = await stageShareData("qr-x.png", "iVBORw0KGgo=");
        const order = [fs.rmdir, fs.mkdir, fs.writeFile, fs.getUri].map((f) => f.mock.invocationCallOrder[0]);
        expect(order).toEqual([...order].sort((a, b) => a - b));
        expect(fs.rmdir).toHaveBeenCalledWith({ path: "share", directory: "CACHE", recursive: true });
        expect(fs.mkdir).toHaveBeenCalledWith({ path: "share", directory: "CACHE", recursive: true });
        expect(fs.writeFile).toHaveBeenCalledWith({ path: "share/qr-x.png", data: "iVBORw0KGgo=", directory: "CACHE" });
        expect(fs.getUri).toHaveBeenCalledWith({ path: "share/qr-x.png", directory: "CACHE" });
        expect(uri).toBe("file:///cache/share/qr-x.png");
    });

    it("never writes outside share/", async () => {
        await stageShareData("../x.png", "AA==");
        expect(fs.writeFile).toHaveBeenCalledWith({ path: "share/.._x.png", data: "AA==", directory: "CACHE" });
    });
});

describe("stageShareText and writeShareText", () => {
    it("stageShareText writes UTF-8 text in the share folder", async () => {
        const uri = await stageShareText("x.gpx", "<gpx/>");
        const order = [fs.rmdir, fs.mkdir, fs.writeFile, fs.getUri].map((f) => f.mock.invocationCallOrder[0]);
        expect(order).toEqual([...order].sort((a, b) => a - b));
        expect(fs.rmdir).toHaveBeenCalledWith({ path: "share", directory: "CACHE", recursive: true });
        expect(fs.writeFile).toHaveBeenCalledWith({ path: "share/x.gpx", data: "<gpx/>", directory: "CACHE", encoding: "utf8" });
        expect(uri).toBe("file:///cache/share/x.gpx");
    });

    it("writeShareText clears nothing", async () => {
        await writeShareText("a/b.gpx", "<gpx/>");
        expect(fs.writeFile).toHaveBeenCalledWith({ path: "share/a_b.gpx", data: "<gpx/>", directory: "CACHE", encoding: "utf8" });
        expect(fs.rmdir).not.toHaveBeenCalled();
        expect(fs.mkdir).not.toHaveBeenCalled();
    });

    it("stageShareTexts clears share/ once and writes each file beside the other", async () => {
        const uris = await stageShareTexts([{ name: "a.txt", text: "A" }, { name: "a.json", text: "{}" }]);
        expect(fs.rmdir).toHaveBeenCalledTimes(1);
        expect(fs.rmdir.mock.invocationCallOrder[0]).toBeLessThan(fs.mkdir.mock.invocationCallOrder[0]);
        expect(fs.mkdir.mock.invocationCallOrder[0]).toBeLessThan(fs.writeFile.mock.invocationCallOrder[0]);
        expect(fs.writeFile.mock.calls.map((c) => c[0])).toEqual([
            { path: "share/a.txt", data: "A", directory: "CACHE", encoding: "utf8" },
            { path: "share/a.json", data: "{}", directory: "CACHE", encoding: "utf8" },
        ]);
        expect(uris).toEqual(["file:///cache/share/a.txt", "file:///cache/share/a.json"]);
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

describe("stageShareFiles with a content URI", () => {
    it("copies the content source into cache/share under its name", async () => {
        await stageShareFiles([{ ...media("VID_20260101120000.mp4"), path: "content://com.example.docs/document/42" }]);
        expect(fs.copy).toHaveBeenCalledWith({
            from: "content://com.example.docs/document/42", directory: undefined,
            to: "share/VID_20260101120000.mp4", toDirectory: "CACHE",
        });
    });
});

describe("uriPath and fileUri", () => {
    it("decode and encode each segment; a # or ? stays in the path", () => {
        expect(uriPath("file:///cache/share/a%20b%23c.zip")).toBe("/cache/share/a b#c.zip");
        expect(uriPath("/data/rec.aac")).toBe("/data/rec.aac");
        expect(uriPath("file:///bad/100%")).toBe("/bad/100%");
        expect(fileUri("/cache/share/Note #3 ?.zip")).toBe("file:///cache/share/Note%20%233%20%3F.zip");
        expect(uriPath(fileUri("/a/x %25 é.zip"))).toBe("/a/x %25 é.zip");
    });
});

describe("zipPaths", () => {
    it("clears share/, copies nothing, and gives absolute paths", async () => {
        fs.getUri.mockImplementation(async ({ path, directory }: { path: string; directory: string }) =>
            ({ uri: directory === "DATA" ? `file:///data/files/${encodeURIComponent(path)}` : `file:///cache/${path}` }));
        const out = await zipPaths([media("a b.aac", "a b.aac"), media("p.jpg", "file:///sdcard/p%20q.jpg"), media("x.jpg", "/abs/x.jpg")]);
        expect(fs.rmdir.mock.invocationCallOrder[0]).toBeLessThan(fs.mkdir.mock.invocationCallOrder[0]);
        expect(fs.copy).not.toHaveBeenCalled();
        expect(out).toEqual({ dir: "/cache/share", sources: ["/data/files/a b.aac", "/sdcard/p q.jpg", "/abs/x.jpg"] });
    });
});
