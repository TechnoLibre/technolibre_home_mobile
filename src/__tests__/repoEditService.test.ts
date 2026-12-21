import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockFs, mockGit, mockFetch } = vi.hoisted(() => ({
    mockFs: {
        readFile: vi.fn(), writeFile: vi.fn(), mkdir: vi.fn(),
        readdir: vi.fn(), stat: vi.fn(), rmdir: vi.fn(),
    },
    mockGit: {
        init: vi.fn(),
        add: vi.fn(),
        commit: vi.fn(),
        statusMatrix: vi.fn(),
        log: vi.fn(),
    },
    mockFetch: vi.fn(),
}));

vi.mock("@capacitor/filesystem", () => ({
    Filesystem: mockFs,
    Directory: { Cache: "CACHE", Data: "DATA" },
}));

vi.mock("isomorphic-git", () => mockGit);

global.fetch = mockFetch as unknown as typeof fetch;

import {
    RepoEditService,
    UncommittedChangesError,
    LocalCommitsError,
    isBaselineStale,
} from "../services/repoEditService";
import { RepoExtractorService } from "../services/repoExtractorService";

describe("RepoEditService", () => {
    beforeEach(() => {
        Object.values(mockFs).forEach((f) => f.mockReset());
        Object.values(mockGit).forEach((f) => f.mockReset());
        mockFetch.mockReset();
    });

    it("promoteToEditable copies Cache → Data, runs git init+add+commit, persists row", async () => {
        const extractor = {
            ensureExtracted: vi.fn().mockResolvedValue("repos/foo"),
        } as unknown as RepoExtractorService;

        // listing under Cache/repos/foo
        mockFs.readdir
            .mockResolvedValueOnce({
                files: [{ name: "README.md", type: "file" }, { name: "src", type: "directory" }],
            })
            .mockResolvedValueOnce({
                files: [{ name: "main.py", type: "file" }],
            });
        mockFs.readFile.mockResolvedValue({ data: "aGk=" });
        mockFs.writeFile.mockResolvedValue(undefined);
        mockFs.mkdir.mockResolvedValue(undefined);
        mockGit.init.mockResolvedValue(undefined);
        mockGit.add.mockResolvedValue(undefined);
        mockGit.commit.mockResolvedValue("baseline-sha");
        mockFetch.mockResolvedValue(new Response(JSON.stringify({ buildId: "build123" })));

        const db = {
            run: vi.fn().mockResolvedValue(undefined),
            all: vi.fn().mockResolvedValue([]),
        };
        const svc = new RepoEditService(extractor, db);
        const sha = await svc.promoteToEditable("foo", "/repos/foo.tar.gz");

        expect(extractor.ensureExtracted).toHaveBeenCalled();
        expect(mockGit.init).toHaveBeenCalledWith(expect.objectContaining({
            dir: "/repos/foo",
        }));
        expect(mockGit.add).toHaveBeenCalled();
        expect(mockGit.commit).toHaveBeenCalled();
        expect(sha).toBe("baseline-sha");
        expect(db.run).toHaveBeenCalledWith(
            expect.stringContaining("INSERT"),
            expect.arrayContaining(["foo", "baseline-sha", "build123"]),
        );
    });

    it("promoteToEditable writes the copy to Directory.Data, every file of the tree, stages '.' and commits the baseline", async () => {
        const extractor = {
            ensureExtracted: vi.fn().mockResolvedValue("repos/foo/tree"),
        } as unknown as RepoExtractorService;
        // The repository's own files, named like the extractor's bookkeeping.
        mockFs.readdir
            .mockResolvedValueOnce({
                files: [
                    { name: ".extracted", type: "file" },
                    { name: "index.json", type: "file" },
                    { name: "README.md", type: "file" },
                    { name: "src", type: "directory" },
                ],
            })
            .mockResolvedValueOnce({ files: [{ name: "main.py", type: "file" }] });
        mockFs.readFile.mockImplementation(async (o: { path: string }) => ({ data: btoa(o.path) }));
        mockFs.writeFile.mockResolvedValue(undefined);
        mockFs.mkdir.mockResolvedValue(undefined);
        mockGit.init.mockResolvedValue(undefined);
        mockGit.add.mockResolvedValue(undefined);
        mockGit.commit.mockResolvedValue("baseline-sha");
        mockFetch.mockResolvedValue(new Response(JSON.stringify({ buildId: "build123" })));
        const db = { run: vi.fn().mockResolvedValue(undefined), all: vi.fn().mockResolvedValue([]) };

        await new RepoEditService(extractor, db).promoteToEditable("foo", "/repos/foo.tar.gz");

        // Read from the Cache tree, written to Data, byte for byte, nothing left out.
        expect(mockFs.readdir.mock.calls.map((c) => c[0].path)).toEqual(["repos/foo/tree", "repos/foo/tree/src"]);
        expect(mockFs.readFile.mock.calls.map((c) => c[0].directory)).toEqual(["CACHE", "CACHE", "CACHE", "CACHE"]);
        expect(mockFs.writeFile.mock.calls.map((c) => c[0])).toEqual(
            [".extracted", "index.json", "README.md", "src/main.py"].map((f) => ({
                path: `repos/foo/${f}`, directory: "DATA", data: btoa(`repos/foo/tree/${f}`), recursive: true,
            })),
        );
        for (const [arg] of mockFs.mkdir.mock.calls) expect(arg.directory).toBe("DATA");

        expect(mockGit.add).toHaveBeenCalledWith(expect.objectContaining({
            dir: "/repos/foo", filepath: ".",
        }));
        expect(mockGit.commit).toHaveBeenCalledWith(expect.objectContaining({
            dir: "/repos/foo",
            message: "baseline: shipped via APK build build123",
            author: { name: "ERPLibre Mobile", email: "app@local" },
        }));
    });

    it("promoteToEditable is idempotent (returns existing baseline)", async () => {
        const db = {
            run: vi.fn(),
            all: vi.fn()
                .mockResolvedValueOnce([{ slug: "foo" }])             // isEditable check
                .mockResolvedValueOnce([{ baseline_sha: "old-sha" }]), // baseline lookup
        };
        const extractor = { ensureExtracted: vi.fn() } as unknown as RepoExtractorService;
        const svc = new RepoEditService(extractor, db);
        const sha = await svc.promoteToEditable("foo", "/repos/foo.tar.gz");
        expect(sha).toBe("old-sha");
        expect(extractor.ensureExtracted).not.toHaveBeenCalled();
        expect(mockGit.init).not.toHaveBeenCalled();
    });

    it("listEditableSlugs lists every editable_repos row by slug", async () => {
        const db = {
            run: vi.fn(),
            all: vi.fn().mockResolvedValue([{ slug: "alpha" }, { slug: "gone" }]),
        };
        const svc = new RepoEditService({} as RepoExtractorService, db);
        expect(await svc.listEditableSlugs()).toEqual(["alpha", "gone"]);
        expect(db.all).toHaveBeenCalledWith("SELECT slug FROM editable_repos ORDER BY slug");
    });

    it("unpromote removes the Data copy and SQLite row", async () => {
        const db = {
            run: vi.fn().mockResolvedValue(undefined),
            all: vi.fn().mockResolvedValue([{ slug: "foo", baseline_sha: "base" }]),
        };
        mockGit.statusMatrix.mockResolvedValue([["README.md", 1, 1, 1]]);
        mockGit.log.mockResolvedValue([{ oid: "base" }]);
        mockFs.rmdir.mockResolvedValue(undefined);
        const extractor = { ensureExtracted: vi.fn() } as unknown as RepoExtractorService;
        const svc = new RepoEditService(extractor, db);
        await svc.unpromote("foo");
        expect(mockFs.rmdir).toHaveBeenCalledWith(expect.objectContaining({
            path: "repos/foo",
            directory: "DATA",
        }));
        expect(db.run).toHaveBeenCalledWith(expect.stringContaining("DELETE"), ["foo"]);
    });

    describe("promotion rollback", () => {
        const editableDb = () => ({
            run: vi.fn().mockResolvedValue(undefined),
            all: vi.fn().mockResolvedValue([]),
        });
        const extractor = () => ({
            ensureExtracted: vi.fn().mockResolvedValue("repos/foo"),
        } as unknown as RepoExtractorService);

        beforeEach(() => {
            mockFs.readdir.mockResolvedValueOnce({
                files: [{ name: "a.txt", type: "file" }, { name: "b.txt", type: "file" }],
            });
            mockFs.readFile.mockResolvedValue({ data: "aGk=" });
            mockFs.mkdir.mockResolvedValue(undefined);
            mockFs.rmdir.mockResolvedValue(undefined);
            mockGit.init.mockResolvedValue(undefined);
            mockGit.add.mockResolvedValue(undefined);
            mockGit.commit.mockResolvedValue("sha");
            mockFetch.mockResolvedValue(new Response(JSON.stringify({ buildId: "b1" })));
        });

        const removedDocsCopy = () => expect(mockFs.rmdir).toHaveBeenCalledWith({
            path: "repos/foo", directory: "DATA", recursive: true,
        });

        it("a write failing mid-copy removes the partial Data copy", async () => {
            mockFs.writeFile
                .mockResolvedValueOnce(undefined)
                .mockRejectedValueOnce(new Error("ENOSPC"));
            const db = editableDb();
            await expect(new RepoEditService(extractor(), db).promoteToEditable("foo", "/a"))
                .rejects.toThrow("ENOSPC");
            removedDocsCopy();
            expect(mockGit.init).not.toHaveBeenCalled();
            expect(db.run).not.toHaveBeenCalled();
        });

        it("git commit failing removes the copy and its .git, and inserts no row", async () => {
            mockFs.writeFile.mockResolvedValue(undefined);
            mockGit.commit.mockRejectedValue(new Error("commit failed"));
            const db = editableDb();
            await expect(new RepoEditService(extractor(), db).promoteToEditable("foo", "/a"))
                .rejects.toThrow("commit failed");
            removedDocsCopy();
            expect(db.run).not.toHaveBeenCalled();
        });

        it("git init failing removes the copy too", async () => {
            mockFs.writeFile.mockResolvedValue(undefined);
            mockGit.init.mockRejectedValue(new Error("init failed"));
            await expect(new RepoEditService(extractor(), editableDb()).promoteToEditable("foo", "/a"))
                .rejects.toThrow("init failed");
            removedDocsCopy();
        });
    });

    describe("unpromote with uncommitted edits", () => {
        const db = () => ({
            run: vi.fn().mockResolvedValue(undefined),
            all: vi.fn().mockResolvedValue([{ slug: "foo" }]),
        });
        const extractor = { ensureExtracted: vi.fn() } as unknown as RepoExtractorService;

        beforeEach(() => {
            mockFs.rmdir.mockResolvedValue(undefined);
            mockGit.statusMatrix.mockResolvedValue([
                ["README.md", 1, 2, 1], // modified
            ]);
        });

        it("hasUncommittedChanges reads the git status of the Data copy", async () => {
            const svc = new RepoEditService(extractor, db());
            expect(await svc.hasUncommittedChanges("foo")).toBe(true);
            expect(mockGit.statusMatrix).toHaveBeenCalledWith(expect.objectContaining({ dir: "/repos/foo" }));
            mockGit.statusMatrix.mockResolvedValue([["README.md", 1, 1, 1]]);
            expect(await svc.hasUncommittedChanges("foo")).toBe(false);
        });

        it("refuses without force, and deletes nothing", async () => {
            const d = db();
            await expect(new RepoEditService(extractor, d).unpromote("foo"))
                .rejects.toBeInstanceOf(UncommittedChangesError);
            expect(mockFs.rmdir).not.toHaveBeenCalled();
            expect(d.run).not.toHaveBeenCalled();
        });

        it("goes through with force", async () => {
            const d = db();
            await new RepoEditService(extractor, d).unpromote("foo", { force: true });
            expect(mockFs.rmdir).toHaveBeenCalledWith(expect.objectContaining({
                path: "repos/foo", directory: "DATA",
            }));
            expect(d.run).toHaveBeenCalledWith(expect.stringContaining("DELETE"), ["foo"]);
        });
    });

    describe("unpromote with local commits", () => {
        const db = () => ({
            run: vi.fn().mockResolvedValue(undefined),
            all: vi.fn().mockResolvedValue([{ slug: "foo", baseline_sha: "base" }]),
        });
        const extractor = { ensureExtracted: vi.fn() } as unknown as RepoExtractorService;

        beforeEach(() => {
            mockFs.rmdir.mockResolvedValue(undefined);
            mockGit.statusMatrix.mockResolvedValue([["README.md", 1, 1, 1]]); // clean
            mockGit.log.mockResolvedValue([{ oid: "c2" }, { oid: "c1" }, { oid: "base" }]);
        });

        it("localCommitCount counts the commits of HEAD above the baseline", async () => {
            const svc = new RepoEditService(extractor, db());
            expect(await svc.localCommitCount("foo")).toBe(2);
            expect(mockGit.log).toHaveBeenCalledWith(expect.objectContaining({
                dir: "/repos/foo", ref: "HEAD",
            }));
            mockGit.log.mockResolvedValue([{ oid: "base" }]);
            expect(await svc.localCommitCount("foo")).toBe(0);
        });

        it("localCommitCount counts the whole history when the baseline is not in it", async () => {
            mockGit.log.mockResolvedValue([{ oid: "x" }, { oid: "y" }]);
            expect(await new RepoEditService(extractor, db()).localCommitCount("foo")).toBe(2);
        });

        it("localCommitCount is 0 for a slug that is not editable", async () => {
            const d = { run: vi.fn(), all: vi.fn().mockResolvedValue([]) };
            expect(await new RepoEditService(extractor, d).localCommitCount("foo")).toBe(0);
            expect(mockGit.log).not.toHaveBeenCalled();
        });

        it("refuses a clean copy with commits, carries their count, deletes nothing", async () => {
            const d = db();
            const err = await new RepoEditService(extractor, d).unpromote("foo").catch((e) => e);
            expect(err).toBeInstanceOf(LocalCommitsError);
            expect(err.count).toBe(2);
            expect(mockFs.rmdir).not.toHaveBeenCalled();
            expect(d.run).not.toHaveBeenCalled();
        });

        it("reports uncommitted edits first when both apply", async () => {
            mockGit.statusMatrix.mockResolvedValue([["README.md", 1, 2, 1]]);
            await expect(new RepoEditService(extractor, db()).unpromote("foo"))
                .rejects.toBeInstanceOf(UncommittedChangesError);
        });

        it("goes through with force", async () => {
            const d = db();
            await new RepoEditService(extractor, d).unpromote("foo", { force: true });
            expect(mockFs.rmdir).toHaveBeenCalledWith(expect.objectContaining({
                path: "repos/foo", directory: "DATA",
            }));
            expect(d.run).toHaveBeenCalledWith(expect.stringContaining("DELETE"), ["foo"]);
        });
    });

    describe("isBaselineStale", () => {
        const meta = { build_id: "b1" };

        it("is true only for an editable repo whose build id differs from a known shipped one", () => {
            expect(isBaselineStale(meta, "b2")).toBe(true);
            expect(isBaselineStale(meta, "b1")).toBe(false);
            expect(isBaselineStale(meta, "unknown")).toBe(false);
            expect(isBaselineStale(null, "b2")).toBe(false);
        });
    });
});

