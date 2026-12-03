import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

// rmSync and readdirSync pass through to the real ones until a test scripts a
// failure; every other node:fs function is the real one.
vi.mock("node:fs", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:fs")>();
	return {
		...actual,
		rmSync: vi.fn(actual.rmSync),
		readdirSync: vi.fn(actual.readdirSync),
	};
});

import {
	bundleManifestProject,
	computeBuildId,
	copyDirToBundle,
	createTarGzAsync,
	manifestSlugs,
	projectSlug,
	readRootEntries,
	removeDirRobust,
} from "../../vite.config";

// mockReset puts back the pass-through given to vi.fn; restoreAllMocks undoes
// the console spies.
afterEach(() => {
	vi.mocked(fs.rmSync).mockReset();
	vi.mocked(fs.readdirSync).mockReset();
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, statSync, symlinkSync } = fs;

const REMOTES = { origin: "https://example.invalid/org/" };

type Proj = { name: string; path: string; remote: string; revision: string };
const proj = (name: string, path: string): Proj => ({ name, path, remote: "origin", revision: "main" });

/** Lists an archive with the system tar, entry names as tar prints them. */
const tarList = (archive: string): string[] =>
	execFileSync("tar", ["-tzf", archive], { encoding: "utf-8" }).split("\n").filter(Boolean);

/** Reads one member of an archive to a string. */
const tarRead = (archive: string, member: string): string =>
	execFileSync("tar", ["-xzOf", archive, member], { encoding: "utf-8" });

describe("bundleManifestProject", () => {
	let ws: string;
	let out: string;

	beforeEach(() => {
		ws = mkdtempSync(join(tmpdir(), "bundle-build-ws-"));
		out = mkdtempSync(join(tmpdir(), "bundle-build-out-"));
		mkdirSync(join(ws, "addons/alpha/sub"), { recursive: true });
		writeFileSync(join(ws, "addons/alpha/README.md"), "# alpha\n");
		writeFileSync(join(ws, "addons/alpha/sub/main.py"), "print('alpha')\n");
		mkdirSync(join(ws, "addons/beta"), { recursive: true });
		writeFileSync(join(ws, "addons/beta/beta.txt"), "beta\n");
	});

	afterEach(() => {
		fs.rmSync(ws, { recursive: true, force: true });
		fs.rmSync(out, { recursive: true, force: true });
	});

	it("writes exactly one archive and one index per project, no loose files", async () => {
		const alpha = await bundleManifestProject(proj("alpha.git", "addons/alpha"), REMOTES, ws, out);
		const beta = await bundleManifestProject(proj("beta.git", "addons/beta"), REMOTES, ws, out);
		expect(alpha).not.toBeNull();
		expect(beta).not.toBeNull();
		expect(readdirSync(out).sort()).toEqual(
			[
				`${alpha!.slug}.index.json`,
				`${alpha!.slug}.tar.gz`,
				`${beta!.slug}.index.json`,
				`${beta!.slug}.tar.gz`,
			].sort(),
		);
	});

	it("leaves binaries, build dirs and oversized files out, and removes its stage", async () => {
		const root = join(ws, "addons/alpha");
		writeFileSync(join(root, "native.so"), "\x7fELF");
		mkdirSync(join(root, "node_modules/dep"), { recursive: true });
		writeFileSync(join(root, "node_modules/dep/index.js"), "");
		writeFileSync(join(root, "big.txt"), Buffer.alloc(1_048_577, 97));

		const entry = await bundleManifestProject(proj("alpha.git", "addons/alpha"), REMOTES, ws, out);

		const members = tarList(join(out, `${entry!.slug}.tar.gz`));
		expect(members).toContain("./README.md");
		expect(members).toContain("./sub/main.py");
		expect(members.filter((m) => /native\.so|node_modules|big\.txt/.test(m))).toEqual([]);
		const stages = readdirSync(tmpdir()).filter((n) => n.startsWith(`erplibre-bundle-${entry!.slug}-`));
		expect(stages).toEqual([]);
	});

	it("archives the repository's files only; the index ships beside it", async () => {
		const entry = await bundleManifestProject(proj("alpha.git", "addons/alpha"), REMOTES, ws, out);
		const archive = join(out, `${entry!.slug}.tar.gz`);
		const files = tarList(archive).filter((m) => !m.endsWith("/")).sort();
		expect(files).toEqual(["./README.md", "./sub/main.py"]);
		const sidecar = JSON.parse(readFileSync(join(out, `${entry!.slug}.index.json`), "utf-8"));
		expect(sidecar).toEqual([
			{ path: "README.md", type: "file" },
			{ path: "sub", type: "dir" },
			{ path: "sub/main.py", type: "file" },
		]);
		expect(entry!.fileCount).toBe(files.length);
	});

	it("ships a repository's own root index.json as it is", async () => {
		writeFileSync(join(ws, "addons/alpha/index.json"), '{"own": true}\n');
		const entry = await bundleManifestProject(proj("alpha.git", "addons/alpha"), REMOTES, ws, out);
		expect(tarRead(join(out, `${entry!.slug}.tar.gz`), "./index.json")).toBe('{"own": true}\n');
		const sidecar = JSON.parse(readFileSync(join(out, `${entry!.slug}.index.json`), "utf-8"));
		expect(sidecar).toContainEqual({ path: "index.json", type: "file" });
	});

	it("returns the manifest.json entry with exactly the ManifestProject fields", async () => {
		const entry = await bundleManifestProject(proj("alpha.git", "addons/alpha"), REMOTES, ws, out);
		expect(Object.keys(entry!).sort()).toEqual(
			[
				"archive", "compressedBytes", "fileCount", "indexUrl", "name", "path",
				"revision", "slug", "uncompressedBytes", "url",
			].sort(),
		);
		const slug = entry!.slug;
		expect(entry).toMatchObject({
			url: "https://example.invalid/org/alpha.git",
			name: "alpha",
			path: "addons/alpha",
			revision: "main",
			archive: `repos/${slug}.tar.gz`,
			indexUrl: `repos/${slug}.index.json`,
			fileCount: 2,
			uncompressedBytes: "# alpha\n".length + "print('alpha')\n".length,
		});
		expect(entry!.compressedBytes).toBe(statSync(join(out, `${slug}.tar.gz`)).size);
	});

	it("returns null for a project absent from disk and writes nothing", async () => {
		const entry = await bundleManifestProject(proj("gone.git", "addons/gone"), REMOTES, ws, out);
		expect(entry).toBeNull();
		expect(readdirSync(out)).toEqual([]);
	});

	it("gives two projects of one URL two slugs and two archives", async () => {
		mkdirSync(join(ws, "odoo17.0/addons/web"), { recursive: true });
		mkdirSync(join(ws, "odoo18.0/addons/web"), { recursive: true });
		writeFileSync(join(ws, "odoo17.0/addons/web/v.txt"), "17\n");
		writeFileSync(join(ws, "odoo18.0/addons/web/v.txt"), "18\n");
		const a = await bundleManifestProject(proj("web.git", "odoo17.0/addons/web"), REMOTES, ws, out);
		const b = await bundleManifestProject(proj("web.git", "odoo18.0/addons/web"), REMOTES, ws, out);
		expect(a!.url).toBe(b!.url);
		expect(a!.slug).not.toBe(b!.slug);
		expect(tarRead(join(out, `${a!.slug}.tar.gz`), "./v.txt")).toBe("17\n");
		expect(tarRead(join(out, `${b!.slug}.tar.gz`), "./v.txt")).toBe("18\n");
	});

	describe("with a stamp directory", () => {
		let stamps: string;
		beforeEach(() => {
			stamps = mkdtempSync(join(tmpdir(), "bundle-build-stamps-"));
		});
		afterEach(() => fs.rmSync(stamps, { recursive: true, force: true }));

		const archiveIno = (slug: string) => statSync(join(out, `${slug}.tar.gz`)).ino;
		const build = (revision = "main") =>
			bundleManifestProject(
				{ ...proj("alpha.git", "addons/alpha"), revision }, REMOTES, ws, out, { stampDir: stamps },
			);

		it("keeps the archive when revision and content are unchanged", async () => {
			const first = await build();
			const ino = archiveIno(first!.slug);
			const mtime = statSync(join(out, `${first!.slug}.tar.gz`)).mtimeMs;
			const second = await build();
			expect(second).toEqual(first);
			expect(archiveIno(first!.slug)).toBe(ino);
			expect(statSync(join(out, `${first!.slug}.tar.gz`)).mtimeMs).toBe(mtime);
			expect(readdirSync(out).length).toBe(2);
		});

		it("rebuilds when a file changes without changing the file list", async () => {
			const first = await build();
			writeFileSync(join(ws, "addons/alpha/README.md"), "# alpha, edited\n");
			const second = await build();
			expect(tarRead(join(out, `${second!.slug}.tar.gz`), "./README.md")).toBe("# alpha, edited\n");
			expect(second!.uncompressedBytes).not.toBe(first!.uncompressedBytes);
		});

		it("rebuilds an archive whose stamp names no archive layout", async () => {
			const first = await build();
			const stampPath = join(stamps, `${first!.slug}.json`);
			const { layout: _layout, ...older } = JSON.parse(readFileSync(stampPath, "utf-8"));
			writeFileSync(stampPath, JSON.stringify(older));
			// A kept archive would keep these bytes.
			writeFileSync(join(out, `${first!.slug}.tar.gz`), "older layout");
			await build();
			expect(tarList(join(out, `${first!.slug}.tar.gz`))).toContain("./README.md");
		});

		it("rebuilds when the revision changes", async () => {
			const first = await build("main");
			const before = readFileSync(join(stamps, `${first!.slug}.json`), "utf-8");
			await build("v2");
			expect(readFileSync(join(stamps, `${first!.slug}.json`), "utf-8")).not.toBe(before);
			expect(JSON.parse(readFileSync(join(stamps, `${first!.slug}.json`), "utf-8")).revision).toBe("v2");
		});
	});
});

describe("project slugs", () => {
	it("derives a filesystem-safe slug from the workspace path", () => {
		expect(projectSlug("odoo18.0/addons/OCA_web")).toBe("odoo18-0-addons-OCA_web");
		expect(projectSlug("script/stream_deck/games")).toBe("script-stream_deck-games");
		expect(projectSlug("odoo18.0/addons/OCA_web")).toMatch(/^[A-Za-z0-9_-]+$/);
	});

	it("refuses a manifest where two paths give one slug", () => {
		expect(manifestSlugs([proj("a.git", "x/a"), proj("a.git", "y/a")])).toEqual(["x-a", "y-a"]);
		expect(() => manifestSlugs([proj("a.git", "x.a"), proj("b.git", "x/a")])).toThrow(/x\.a.*x\/a|x\/a.*x\.a/);
	});
});

describe("removeDirRobust", () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "bundle-build-rm-"));
		vi.mocked(fs.rmSync).mockClear();
	});
	// Runs before the file-level reset, once the scripted failures are spent.
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

	it("removes with retries, then once more with a longer delay", () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.mocked(fs.rmSync).mockImplementationOnce(() => {
			throw new Error("ENOTEMPTY");
		});
		removeDirRobust(dir);
		const calls = vi.mocked(fs.rmSync).mock.calls;
		expect(calls).toHaveLength(2);
		expect(calls[0]).toEqual([dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }]);
		expect(calls[1]).toEqual([dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }]);
		expect(existsSync(dir)).toBe(false);
	});

	it("propagates the second failure", () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.mocked(fs.rmSync)
			.mockImplementationOnce(() => {
				throw new Error("ENOTEMPTY");
			})
			.mockImplementationOnce(() => {
				throw new Error("EBUSY");
			});
		expect(() => removeDirRobust(dir)).toThrow("EBUSY");
		expect(vi.mocked(fs.rmSync).mock.calls).toHaveLength(2);
	});
});

describe("readRootEntries", () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "bundle-build-root-"));
		writeFileSync(join(dir, "b.md"), "");
		writeFileSync(join(dir, "a.ts"), "");
	});
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

	it("lists the root sorted", () => {
		expect(readRootEntries(dir)).toEqual(["a.ts", "b.md"]);
	});

	it("retries a failed listing once", () => {
		vi.mocked(fs.readdirSync).mockImplementationOnce(() => {
			throw new Error("EIO");
		});
		expect(readRootEntries(dir)).toEqual(["a.ts", "b.md"]);
	});

	it("fails the build when the retry fails too", () => {
		const eio = () => {
			throw new Error("EIO");
		};
		vi.mocked(fs.readdirSync).mockImplementationOnce(eio).mockImplementationOnce(eio);
		expect(() => readRootEntries(dir)).toThrow(new RegExp(`cannot list ${dir}.*EIO`));
	});
});

describe("createTarGzAsync", () => {
	it("falls back to node-tar when the tar binary is missing", async () => {
		const src = mkdtempSync(join(tmpdir(), "bundle-build-tar-"));
		const archive = join(mkdtempSync(join(tmpdir(), "bundle-build-tarout-")), "x.tar.gz");
		try {
			writeFileSync(join(src, "index.json"), "[]");
			mkdirSync(join(src, "d"));
			writeFileSync(join(src, "d/f.txt"), "f\n");
			await createTarGzAsync(src, archive, "erplibre-no-such-tar-binary");
			expect(tarList(archive)).toEqual(expect.arrayContaining(["./index.json", "./d/f.txt"]));
			expect(tarRead(archive, "./d/f.txt")).toBe("f\n");
		} finally {
			fs.rmSync(src, { recursive: true, force: true });
			fs.rmSync(join(archive, ".."), { recursive: true, force: true });
		}
	});
});

describe("copyDirToBundle and a dangling symlink", () => {
	it("skips the link and keeps walking", () => {
		const src = mkdtempSync(join(tmpdir(), "bundle-build-link-"));
		const dst = mkdtempSync(join(tmpdir(), "bundle-build-linkout-"));
		try {
			writeFileSync(join(src, "a.txt"), "a");
			symlinkSync(join(src, "missing-target"), join(src, "b-dangling"));
			writeFileSync(join(src, "c.txt"), "c");
			vi.spyOn(console, "warn").mockImplementation(() => {});
			const index: { path: string; type: "file" | "dir" }[] = [];
			copyDirToBundle(src, "", dst, index);
			expect(index.map((e) => e.path)).toEqual(["a.txt", "c.txt"]);
			expect(existsSync(join(dst, "c.txt"))).toBe(true);
		} finally {
			fs.rmSync(src, { recursive: true, force: true });
			fs.rmSync(dst, { recursive: true, force: true });
		}
	});
});

describe("computeBuildId", () => {
	it("starts with the short commit inside git", () => {
		const id = computeBuildId(process.cwd(), 36 ** 3);
		const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf-8" }).trim();
		expect(id).toBe(`${sha}_1000`);
	});

	// The scratch dirs sit under tmpdir(); git looks no higher than it.
	beforeEach(() => vi.stubEnv("GIT_CEILING_DIRECTORIES", tmpdir()));

	it("falls back to the package version outside git", () => {
		const dir = mkdtempSync(join(tmpdir(), "bundle-build-nogit-"));
		try {
			writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "9.8.7" }));
			expect(computeBuildId(dir, 36 ** 3)).toBe("9.8.7_1000");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("says unknown with neither git nor a version", () => {
		const dir = mkdtempSync(join(tmpdir(), "bundle-build-nogit-"));
		try {
			expect(computeBuildId(dir, 36 ** 3)).toBe("unknown_1000");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
