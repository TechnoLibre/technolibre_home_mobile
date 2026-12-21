import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockFs, mockGit } = vi.hoisted(() => ({
    mockFs: {
        readFile: vi.fn(), writeFile: vi.fn(), readdir: vi.fn(),
        deleteFile: vi.fn(), mkdir: vi.fn(),
    },
    mockGit: {
        statusMatrix: vi.fn(),
        commit: vi.fn(),
        log: vi.fn(),
        checkout: vi.fn(),
        add: vi.fn(),
        readBlob: vi.fn(),
        resolveRef: vi.fn(),
    },
}));

vi.mock("@capacitor/filesystem", () => ({
    Filesystem: mockFs,
    Directory: { Cache: "CACHE", Data: "DATA" },
}));

vi.mock("isomorphic-git", () => mockGit);

import { EditableCodeService } from "../services/editableCodeService";
import { RepoNotEditableError } from "../services/editableRepoStore";

/** A database where `slug` is (or is not) a row of editable_repos. */
function makeDb(editable = true) {
    return {
        run: vi.fn().mockResolvedValue(undefined),
        // DbLike.all is generic over the row type: an untyped mock satisfies it
        all: vi.fn().mockImplementation(async (_sql: string, params?: unknown[]) =>
            editable ? [{ slug: params?.[0] }] : []),
    };
}

function makeSvc(slug = "foo", db = makeDb()): EditableCodeService {
    return new EditableCodeService(slug, db);
}

describe("EditableCodeService", () => {
    beforeEach(() => {
        Object.values(mockFs).forEach((f) => f.mockReset());
        Object.values(mockGit).forEach((f) => f.mockReset());
    });

    it("writeFile persists to Data", async () => {
        mockFs.writeFile.mockResolvedValue(undefined);
        const svc = makeSvc();
        await svc.writeFile("README.md", "# updated");
        expect(mockFs.writeFile).toHaveBeenCalledWith(expect.objectContaining({
            path: "repos/foo/README.md",
            directory: "DATA",
        }));
    });

    it("status returns parsed matrix from isomorphic-git", async () => {
        mockGit.statusMatrix.mockResolvedValue([
            ["README.md", 1, 2, 1],   // modified, unstaged
            ["new.txt",   0, 2, 0],   // untracked
            ["staged.md", 1, 2, 2],   // staged-modified
            ["gone.md",   1, 0, 0],   // deleted
        ]);
        const svc = makeSvc();
        const s = await svc.status();
        expect(s.modified).toContain("README.md");
        expect(s.untracked).toContain("new.txt");
        expect(s.staged).toContain("staged.md");
        expect(s.deleted).toContain("gone.md");
    });

    it("commit returns SHA", async () => {
        mockGit.add.mockResolvedValue(undefined);
        mockGit.commit.mockResolvedValue("abc123");
        const svc = makeSvc();
        const sha = await svc.commit("change x");
        expect(sha).toBe("abc123");
        expect(mockGit.add).toHaveBeenCalledWith(expect.objectContaining({
            dir: "/repos/foo", filepath: ".",
        }));
        expect(mockGit.commit).toHaveBeenCalledWith(expect.objectContaining({
            dir: "/repos/foo", message: "change x",
        }));
        expect(mockGit.add.mock.invocationCallOrder[0])
            .toBeLessThan(mockGit.commit.mock.invocationCallOrder[0]);
    });

    it("commit records the new SHA as head_sha of the editable row", async () => {
        mockGit.add.mockResolvedValue(undefined);
        mockGit.commit.mockResolvedValue("sha-2");
        const db = makeDb();
        await makeSvc("foo", db).commit("x");
        expect(db.run).toHaveBeenCalledWith(
            "UPDATE editable_repos SET head_sha = ? WHERE slug = ?", ["sha-2", "foo"],
        );
        expect(mockGit.commit.mock.invocationCallOrder[0])
            .toBeLessThan(db.run.mock.invocationCallOrder[0]);
    });

    it("commit, writeFile and deleteFile reject on a slug that is not editable", async () => {
        const svc = makeSvc("ro", makeDb(false));
        await expect(svc.commit("x")).rejects.toBeInstanceOf(RepoNotEditableError);
        await expect(svc.writeFile("a", "b")).rejects.toBeInstanceOf(RepoNotEditableError);
        await expect(svc.deleteFile("a")).rejects.toBeInstanceOf(RepoNotEditableError);
        expect(mockGit.add).not.toHaveBeenCalled();
        expect(mockGit.commit).not.toHaveBeenCalled();
        expect(mockFs.writeFile).not.toHaveBeenCalled();
        expect(mockFs.deleteFile).not.toHaveBeenCalled();
    });

    it("listDir filters .git out", async () => {
        mockFs.readdir.mockResolvedValue({
            files: [
                { name: ".git", type: "directory" },
                { name: "README.md", type: "file" },
                { name: "src", type: "directory" },
            ],
        });
        const svc = makeSvc();
        const entries = await svc.listDir("");
        expect(entries.map((e) => e.name)).toEqual(["src", "README.md"]);
    });

    it("readFile decodes base64 to UTF-8", async () => {
        // base64 "aGVsbG8=" = "hello"
        mockFs.readFile.mockResolvedValue({ data: "aGVsbG8=" });
        const svc = makeSvc();
        const content = await svc.readFile("README.md");
        expect(content).toBe("hello");
    });

    it("log calls git.log with depth 50 by default, {limit} otherwise, and maps each entry", async () => {
        mockGit.log.mockResolvedValue([{
            oid: "c2",
            commit: {
                message: "second\n",
                author: { name: "Dev", email: "dev@example.invalid", timestamp: 1_700_000_000 },
                parent: ["c1"],
            },
        }, {
            oid: "c1",
            commit: {
                message: "first",
                author: { name: "Dev", email: "dev@example.invalid", timestamp: 0 },
            },
        }]);
        const svc = makeSvc();
        const log = await svc.log();
        await svc.log({ limit: 5 });
        expect(mockGit.log.mock.calls.map((c) => [c[0].dir, c[0].depth]))
            .toEqual([["/repos/foo", 50], ["/repos/foo", 5]]);
        expect(log).toEqual([
            {
                sha: "c2", message: "second",
                author: { name: "Dev", email: "dev@example.invalid" },
                date: new Date(1_700_000_000 * 1000).toISOString(),
                parentShas: ["c1"],
            },
            {
                sha: "c1", message: "first",
                author: { name: "Dev", email: "dev@example.invalid" },
                date: "1970-01-01T00:00:00.000Z",
                parentShas: [],
            },
        ]);
    });

    it("resetFile checks the one filepath out of HEAD, forced", async () => {
        mockGit.checkout.mockResolvedValue(undefined);
        await makeSvc().resetFile("src/a.py");
        expect(mockGit.checkout).toHaveBeenCalledWith(expect.objectContaining({
            dir: "/repos/foo", ref: "HEAD", filepaths: ["src/a.py"], force: true,
        }));
    });

    it("resetAll checks HEAD out, forced, then deletes the untracked files", async () => {
        mockGit.checkout.mockResolvedValue(undefined);
        mockGit.statusMatrix.mockResolvedValue([
            ["kept.md", 1, 1, 1],
            ["new.txt", 0, 2, 0],
            ["tmp/x.log", 0, 2, 0],
        ]);
        mockFs.deleteFile.mockResolvedValue(undefined);
        await makeSvc().resetAll();
        const call = mockGit.checkout.mock.calls[0][0];
        expect(call).toMatchObject({ dir: "/repos/foo", ref: "HEAD", force: true });
        expect(call.filepaths).toBeUndefined();
        expect(mockFs.deleteFile.mock.calls.map((c) => c[0])).toEqual([
            { path: "repos/foo/new.txt", directory: "DATA" },
            { path: "repos/foo/tmp/x.log", directory: "DATA" },
        ]);
    });

    it("deleteFile removes repos/{slug}/f from Directory.Data", async () => {
        mockFs.deleteFile.mockResolvedValue(undefined);
        await makeSvc().deleteFile("f");
        expect(mockFs.deleteFile).toHaveBeenCalledWith({ path: "repos/foo/f", directory: "DATA" });
    });

    describe("diff against HEAD over a working tree held in memory", () => {
        const enc = new TextEncoder();
        let head: Map<string, string>;
        let work: Map<string, string>;

        beforeEach(() => {
            const nine = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
            head = new Map([["a.txt", nine], ["same.txt", "same\n"]]);
            work = new Map(head);
            const rel = (p: string) => p.replace(/^repos\/foo\//, "");
            mockFs.writeFile.mockImplementation(async (o: { path: string; data: string }) => {
                work.set(rel(o.path), new TextDecoder().decode(
                    Uint8Array.from(atob(o.data), (ch) => ch.charCodeAt(0))));
            });
            mockFs.readFile.mockImplementation(async (o: { path: string }) => {
                const text = work.get(rel(o.path));
                if (text === undefined) throw new Error("ENOENT");
                let bin = "";
                for (const b of enc.encode(text)) bin += String.fromCharCode(b);
                return { data: btoa(bin) };
            });
            mockGit.statusMatrix.mockImplementation(async () => {
                const paths = [...new Set([...head.keys(), ...work.keys()])].sort();
                return paths.map((fp) => {
                    const h = head.has(fp) ? 1 : 0;
                    const w = !work.has(fp) ? 0 : work.get(fp) === head.get(fp) ? 1 : 2;
                    return [fp, h, w, h];
                });
            });
            mockGit.resolveRef.mockResolvedValue("head-oid");
            mockGit.readBlob.mockImplementation(async (o: { filepath: string }) => {
                const text = head.get(o.filepath);
                if (text === undefined) throw new Error("NotFoundError");
                return { oid: "blob", blob: enc.encode(text) };
            });
            mockGit.add.mockResolvedValue(undefined);
            mockGit.commit.mockImplementation(async () => {
                head = new Map(work);
                return "new-sha";
            });
        });

        it("diff('a.txt') is a unified patch with ---/+++ headers and 3 lines of context", async () => {
            const svc = makeSvc();
            await svc.writeFile("a.txt", "1\n2\n3\n4\nFIVE\n6\n7\n8\n9\n");
            const patch = await svc.diff("a.txt");
            expect(patch.split("\n").slice(0, 3)).toEqual([
                "--- a/a.txt", "+++ b/a.txt", "@@ -2,7 +2,7 @@",
            ]);
            expect(patch).toContain(" 2\n 3\n 4\n-5\n+FIVE\n 6\n 7\n 8\n");
            expect(patch).not.toContain(" 1\n");
        });

        it("diff() covers every changed file, untracked ones included", async () => {
            const svc = makeSvc();
            await svc.writeFile("a.txt", "changed\n");
            await svc.writeFile("b.txt", "new\n");
            const patch = await svc.diff();
            expect(patch).toContain("--- a/a.txt\n+++ b/a.txt");
            expect(patch).toContain("--- a/b.txt\n+++ b/b.txt\n@@ -0,0 +1,1 @@\n+new");
            expect(patch).not.toContain("same.txt");
        });

        it("write, diff, commit, then an unchanged tree diffs to ''", async () => {
            const svc = makeSvc();
            expect(await svc.diff()).toBe("");
            await svc.writeFile("a.txt", "rewritten\n");
            expect(await svc.diff()).toContain("+rewritten");
            expect(await svc.commit("edit a")).toBe("new-sha");
            expect(await svc.diff()).toBe("");
            expect(await svc.diff("a.txt")).toBe("");
        });
    });
});

