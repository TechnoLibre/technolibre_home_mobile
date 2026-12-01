import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockFs } = vi.hoisted(() => ({
    mockFs: {
        readFile: vi.fn(), writeFile: vi.fn(), deleteFile: vi.fn(),
        readdir: vi.fn(), mkdir: vi.fn(), rmdir: vi.fn(), stat: vi.fn(),
    },
}));

vi.mock("@capacitor/filesystem", () => ({
    Filesystem: mockFs,
    Directory: { Cache: "CACHE", Data: "DATA" },
}));

import { capacitorFsAdapter } from "../services/git/capacitorFsAdapter";

describe("capacitorFsAdapter", () => {
    beforeEach(() => Object.values(mockFs).forEach((f) => f.mockReset()));

    it("writeFile encodes string to base64 against Directory.Data", async () => {
        mockFs.writeFile.mockResolvedValue(undefined);
        await capacitorFsAdapter.promises.writeFile("/x.txt", "hi");
        const arg = mockFs.writeFile.mock.calls[0][0];
        expect(arg.path).toBe("x.txt");
        expect(arg.directory).toBe("DATA");
        expect(arg.data).toBe("aGk=");
    });

    it("readFile returns Uint8Array by default", async () => {
        mockFs.readFile.mockResolvedValue({ data: "aGk=" });
        const r = await capacitorFsAdapter.promises.readFile("/x.txt");
        expect(r).toBeInstanceOf(Uint8Array);
        expect(new TextDecoder().decode(r as Uint8Array)).toBe("hi");
    });

    it("readFile returns string with utf8 encoding", async () => {
        mockFs.readFile.mockResolvedValue({ data: "aGk=" });
        const r = await capacitorFsAdapter.promises.readFile("/x.txt", { encoding: "utf8" });
        expect(r).toBe("hi");
    });

    it("readdir flattens to file names", async () => {
        mockFs.readdir.mockResolvedValue({ files: [{ name: "a" }, { name: "b" }] });
        expect(await capacitorFsAdapter.promises.readdir("/d")).toEqual(["a", "b"]);
    });

    it("stat returns FsStat with right boolean methods", async () => {
        mockFs.stat.mockResolvedValue({ type: "file", size: 12, mtime: 1234567 });
        const s = await capacitorFsAdapter.promises.stat("/f");
        expect(s.isFile()).toBe(true);
        expect(s.isDirectory()).toBe(false);
        expect(s.size).toBe(12);
    });

    it("readlink throws ENOSYS", async () => {
        await expect(capacitorFsAdapter.promises.readlink("/x")).rejects.toMatchObject({ code: "ENOSYS" });
    });

    it("unlink deletes the file in Directory.Data with the leading '/' stripped", async () => {
        mockFs.deleteFile.mockResolvedValue(undefined);
        await capacitorFsAdapter.promises.unlink("/repos/foo/a.txt");
        expect(mockFs.deleteFile).toHaveBeenCalledWith({ path: "repos/foo/a.txt", directory: "DATA" });
    });

    it("mkdir creates recursively in Directory.Data unless told otherwise", async () => {
        mockFs.mkdir.mockResolvedValue(undefined);
        await capacitorFsAdapter.promises.mkdir("/repos/foo/.git");
        await capacitorFsAdapter.promises.mkdir("//repos/foo/sub", { recursive: false });
        expect(mockFs.mkdir.mock.calls.map((c) => c[0])).toEqual([
            { path: "repos/foo/.git", directory: "DATA", recursive: true },
            { path: "repos/foo/sub", directory: "DATA", recursive: false },
        ]);
    });

    it("rmdir removes recursively in Directory.Data", async () => {
        mockFs.rmdir.mockResolvedValue(undefined);
        await capacitorFsAdapter.promises.rmdir("/repos/foo/old");
        expect(mockFs.rmdir).toHaveBeenCalledWith({
            path: "repos/foo/old", directory: "DATA", recursive: true,
        });
    });

    it("lstat answers like stat, against Directory.Data", async () => {
        mockFs.stat.mockResolvedValue({ type: "directory", size: 0, mtime: 42 });
        const s = await capacitorFsAdapter.promises.lstat("/repos/foo");
        expect(mockFs.stat).toHaveBeenCalledWith({ path: "repos/foo", directory: "DATA" });
        expect(s.isDirectory()).toBe(true);
        expect(s.isSymbolicLink()).toBe(false);
        expect(s.type).toBe("dir");
        expect(s.mtimeMs).toBe(42);
    });

    it("readFile, writeFile, readdir and stat strip the leading '/' and use Directory.Data", async () => {
        mockFs.readFile.mockResolvedValue({ data: "" });
        mockFs.writeFile.mockResolvedValue(undefined);
        mockFs.readdir.mockResolvedValue({ files: [] });
        mockFs.stat.mockResolvedValue({ type: "file", size: 0, mtime: 0 });
        const p = capacitorFsAdapter.promises;
        await p.readFile("/r/a");
        await p.writeFile("/r/b", new Uint8Array([104, 105]));
        await p.readdir("/r");
        await p.stat("/r/a");
        expect(mockFs.readFile).toHaveBeenCalledWith({ path: "r/a", directory: "DATA" });
        expect(mockFs.writeFile).toHaveBeenCalledWith({
            path: "r/b", directory: "DATA", data: "aGk=", recursive: true,
        });
        expect(mockFs.readdir).toHaveBeenCalledWith({ path: "r", directory: "DATA" });
        expect(mockFs.stat).toHaveBeenCalledWith({ path: "r/a", directory: "DATA" });
    });

    it("symlink throws ENOSYS", async () => {
        await expect(capacitorFsAdapter.promises.symlink("/t", "/p")).rejects.toMatchObject({ code: "ENOSYS" });
    });
});

