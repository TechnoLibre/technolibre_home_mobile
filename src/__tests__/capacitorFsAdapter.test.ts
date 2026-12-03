import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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

import * as git from "isomorphic-git";
import { capacitorFsAdapter, toFsError } from "../services/git/capacitorFsAdapter";
import { loadIsomorphicGit } from "../services/git/loadIsomorphicGit";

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

    it("readFile takes the encoding as a bare string too", async () => {
        for (const encoding of ["utf8", "utf-8"]) {
            mockFs.readFile.mockResolvedValue({ data: "aGk=" });
            expect(await capacitorFsAdapter.promises.readFile("/x.txt", encoding)).toBe("hi");
        }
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

    it("a Capacitor 8 not-found rejection from stat reaches the caller as ENOENT", async () => {
        mockFs.stat.mockRejectedValue(capErr(
            "OS-PLUG-FILE-0008",
            "'stat' failed because file at '/data/files/repos/foo/.git' does not exist.",
        ));
        await expect(capacitorFsAdapter.promises.stat("/repos/foo/.git")).rejects.toMatchObject({
            code: "ENOENT",
            message: "'stat' failed because file at '/data/files/repos/foo/.git' does not exist.",
        });
    });

    it("every Capacitor-backed method converts the rejection", async () => {
        const nf = capErr("OS-PLUG-FILE-0008", "'x' failed because file does not exist.");
        Object.values(mockFs).forEach((f) => f.mockRejectedValue(nf));
        const p = capacitorFsAdapter.promises;
        for (const op of [
            () => p.readFile("/a"), () => p.writeFile("/a", "x"), () => p.unlink("/a"),
            () => p.readdir("/a"), () => p.mkdir("/a"), () => p.rmdir("/a"),
            () => p.stat("/a"), () => p.lstat("/a"),
        ]) {
            await expect(op()).rejects.toMatchObject({ code: "ENOENT" });
        }
    });
});

/** An error shaped like a Capacitor 8 native rejection. */
function capErr(code: string, message: string): Error {
    return Object.assign(new Error(message), { code });
}

describe("toFsError", () => {
    it.each([
        ["OS-PLUG-FILE-0008", "'stat' failed because file at 'repos/a/.git' does not exist.", "ENOENT"],
        ["OS-PLUG-FILE-0008", "'readdir' failed because file does not exist.", "ENOENT"],
        ["OS-PLUG-FILE-0010", "Directory at 'repos/a' already exists, cannot be overwritten.", "EEXIST"],
        ["OS-PLUG-FILE-0011", "Missing parent directory – possibly recursive=false was passed or parent directory creation failed.", "ENOENT"],
        ["OS-PLUG-FILE-0012", "Cannot delete directory with children; received recursive=false but directory has contents.", "ENOTEMPTY"],
        ["OS-PLUG-FILE-0009", "'readdir' not supported for files, only directories are supported", "ENOTDIR"],
    ])("maps native %s to its errno", (code, message, errno) => {
        const src = capErr(code, message);
        const out = toFsError(src) as Error & { code: string; cause: unknown };
        expect(out).toBeInstanceOf(Error);
        expect(out.code).toBe(errno);
        expect(out.message).toBe(message);
        expect(out.cause).toBe(src);
    });

    it.each([
        ["File does not exist.", "ENOENT"],
        ["Folder does not exist.", "ENOENT"],
        ["Entry does not exist.", "ENOENT"],
        ["Parent directory must exist", "ENOENT"],
        ["Current directory does already exist.", "EEXIST"],
        ["Folder is not empty.", "ENOTEMPTY"],
        ["Requested path is not a directory", "ENOTDIR"],
    ])("maps the code-less web message %j to %s", (message, errno) => {
        expect(toFsError(new Error(message))).toMatchObject({ code: errno, message });
    });

    it("returns an error that already carries an errno unchanged", () => {
        const e = Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });
        expect(toFsError(e)).toBe(e);
    });

    it("returns an unrecognised rejection unchanged", () => {
        const e = capErr("OS-PLUG-FILE-0007", "Unable to do file operation, user denied permission request.");
        expect(toFsError(e)).toBe(e);
        expect(toFsError("boom")).toBe("boom");
    });
});

describe("isomorphic-git over the adapter", () => {
    beforeEach(() => {
        Object.values(mockFs).forEach((f) => f.mockReset());
        installMemoryFs();
    });

    it("init, add and commit succeed when Capacitor rejects missing paths with OS-PLUG-FILE-0008", async () => {
        files.set("repos/foo", null);
        files.set("repos/foo/a.txt", btoa("hello\n"));
        const fs = capacitorFsAdapter;
        await git.init({ fs, dir: "/repos/foo" });
        expect(files.has("repos/foo/.git/HEAD")).toBe(true);
        await git.add({ fs, dir: "/repos/foo", filepath: "." });
        const sha = await git.commit({
            fs, dir: "/repos/foo", message: "baseline",
            author: { name: "Test", email: "test@example.invalid", timestamp: 0, timezoneOffset: 0 },
        });
        expect(sha).toMatch(/^[0-9a-f]{40}$/);
        expect(await git.statusMatrix({ fs, dir: "/repos/foo" })).toEqual([["a.txt", 1, 1, 1]]);
    });

    it("a .gitignore rule hides a file from add and status", async () => {
        files.set("repos/foo", null);
        files.set("repos/foo/.gitignore", btoa("*.log\n"));
        files.set("repos/foo/a.txt", btoa("hello\n"));
        files.set("repos/foo/debug.log", btoa("noise\n"));
        const fs = capacitorFsAdapter;
        await git.init({ fs, dir: "/repos/foo" });
        expect(await git.isIgnored({ fs, dir: "/repos/foo", filepath: "debug.log" })).toBe(true);
        await git.add({ fs, dir: "/repos/foo", filepath: "." });
        const suivis = (await git.statusMatrix({ fs, dir: "/repos/foo" })).map((r) => r[0]);
        expect(suivis).toEqual([".gitignore", "a.txt"]);
    });
});

describe("isomorphic-git without a global Buffer, as in the Android WebView", () => {
    const scope = globalThis as unknown as { Buffer?: unknown };
    const nodeBuffer = scope.Buffer;

    beforeEach(() => {
        Object.values(mockFs).forEach((f) => f.mockReset());
        installMemoryFs();
        files.set("repos/foo", null);
        files.set("repos/foo/a.txt", btoa("hello\n"));
        delete scope.Buffer;
    });
    afterEach(() => {
        scope.Buffer = nodeBuffer;
    });

    it("git.add throws when nothing provides Buffer", async () => {
        const fs = capacitorFsAdapter;
        await git.init({ fs, dir: "/repos/foo" });
        await expect(git.add({ fs, dir: "/repos/foo", filepath: "." }))
            .rejects.toThrow(/Buffer is not defined/);
    });

    it("loadIsomorphicGit provides Buffer, so init, add and commit succeed", async () => {
        const g = await loadIsomorphicGit();
        expect(scope.Buffer).toBeDefined();
        const fs = capacitorFsAdapter;
        await g.init({ fs, dir: "/repos/foo" });
        await g.add({ fs, dir: "/repos/foo", filepath: "." });
        const sha = await g.commit({
            fs, dir: "/repos/foo", message: "baseline",
            author: { name: "Test", email: "test@example.invalid", timestamp: 0, timezoneOffset: 0 },
        });
        expect(sha).toMatch(/^[0-9a-f]{40}$/);
        expect(await g.statusMatrix({ fs, dir: "/repos/foo" })).toEqual([["a.txt", 1, 1, 1]]);
    });

    it("loadIsomorphicGit keeps a Buffer that already exists", async () => {
        const existing = { marker: true };
        scope.Buffer = existing;
        await loadIsomorphicGit();
        expect(scope.Buffer).toBe(existing);
    });
});

/** In-memory tree: path -> base64 data for a file, null for a directory. */
const files = new Map<string, string | null>();

/**
 * Backs mockFs with `files`, rejecting the way the Capacitor 8 native
 * plugin does: missing path -> 0008, existing directory on mkdir -> 0010.
 */
function installMemoryFs(): void {
    files.clear();
    files.set("repos", null);
    const notFound = (method: string, path: string) =>
        capErr("OS-PLUG-FILE-0008", `'${method}' failed because file at '/data/files/${path}' does not exist.`);
    const parent = (p: string) => p.slice(0, Math.max(p.lastIndexOf("/"), 0));
    const mkdirp = (p: string) => {
        for (let d = p; d && !files.has(d); d = parent(d)) files.set(d, null);
    };
    // The native plugin resolves "a/." like the OS does; the map needs it spelled "a".
    mockFs.stat.mockImplementation(async ({ path: raw }) => {
        const path = raw.replace(/\/\.$/, "");
        if (!files.has(path)) throw notFound("stat", path);
        const v = files.get(path);
        return v === null
            ? { type: "directory", size: 0, mtime: 0 }
            : { type: "file", size: atob(v as string).length, mtime: 0 };
    });
    mockFs.readFile.mockImplementation(async ({ path }) => {
        const v = files.get(path);
        if (v === undefined || v === null) throw notFound("readFile", path);
        return { data: v };
    });
    mockFs.writeFile.mockImplementation(async ({ path, data }) => {
        mkdirp(parent(path));
        files.set(path, data);
        return { uri: path };
    });
    mockFs.deleteFile.mockImplementation(async ({ path }) => {
        if (files.get(path) == null) throw notFound("deleteFile", path);
        files.delete(path);
    });
    mockFs.mkdir.mockImplementation(async ({ path }) => {
        if (files.has(path)) {
            throw capErr("OS-PLUG-FILE-0010", `Directory at '${path}' already exists, cannot be overwritten.`);
        }
        mkdirp(path);
    });
    mockFs.readdir.mockImplementation(async ({ path }) => {
        if (files.get(path) !== null) throw notFound("readdir", path);
        const names = [...files.keys()]
            .filter((k) => parent(k) === path)
            .map((k) => ({ name: k.slice(path.length + 1) }));
        return { files: names };
    });
    mockFs.rmdir.mockImplementation(async ({ path }) => {
        if (files.get(path) !== null) throw notFound("rmdir", path);
        for (const k of [...files.keys()]) {
            if (k === path || k.startsWith(path + "/")) files.delete(k);
        }
    });
}
