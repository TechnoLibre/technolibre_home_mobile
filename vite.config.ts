import { defineConfig, Plugin } from "vite";
import {
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { execFileSync, spawnSync, spawn } from "node:child_process";
import { tmpdir, cpus } from "node:os";
import { createHash, randomBytes } from "node:crypto";

// ── Shared types ──────────────────────────────────────────────────────────────

interface BundleEntry {
    path: string;
    type: "file" | "dir";
}

interface ManifestProject {
    url: string;
    name: string;
    path: string;
    slug: string;
    revision: string;
    archive: string;
    indexUrl: string;
    fileCount: number;
    uncompressedBytes: number;
    compressedBytes: number;
}

// ── Shared helpers ────────────────────────────────────────────────────────────

/**
 * Create a gzipped tar archive of srcDir's contents, members named "./…".
 * Runs the system `tar` (tarBin), so the manifest-repo loop can run several
 * in parallel. When that binary does not exist (ENOENT, a host without tar
 * on PATH) it writes the same archive with node-tar, in-process and slower.
 */
export function createTarGzAsync(
    srcDir: string,
    archivePath: string,
    tarBin = "tar",
): Promise<void> {
    return new Promise((resolveP, rejectP) => {
        const child = spawn(tarBin, ["-czf", archivePath, "-C", srcDir, "."], {
            stdio: ["ignore", "ignore", "pipe"],
        });
        let stderr = "";
        child.stderr?.on("data", (d) => { stderr += d.toString(); });
        child.on("error", (e: NodeJS.ErrnoException) => {
            if (e.code !== "ENOENT") return rejectP(e);
            import("tar")
                .then((tar) => tar.create({ gzip: true, file: archivePath, cwd: srcDir }, ["."]))
                .then(() => resolveP(), rejectP);
        });
        child.on("exit", (code) => {
            if (code === 0) resolveP();
            else rejectP(new Error(`tar -czf exited ${code} for ${srcDir} → ${archivePath}\n${stderr}`));
        });
    });
}

/**
 * Run `fn` over `items` with bounded concurrency. Workers pull from a
 * shared cursor so slow tasks don't stall the queue.
 */
async function parallelMap<T, R>(
    items: T[],
    limit: number,
    fn: (item: T, idx: number) => Promise<R>,
): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let cursor = 0;
    const workers = Array.from(
        { length: Math.min(limit, items.length) },
        async () => {
            while (true) {
                const i = cursor++;
                if (i >= items.length) return;
                results[i] = await fn(items[i], i);
            }
        },
    );
    await Promise.all(workers);
    return results;
}

/**
 * Remove dir recursively; nothing when it is absent. rmSync retries 5 times
 * 100 ms apart, as a recursive remove can meet ENOTEMPTY or EBUSY while
 * entries are still being released; one more round 250 ms apart follows a
 * failure, and a second failure propagates.
 */
export function removeDirRobust(dir: string): void {
    if (!existsSync(dir)) return;
    try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (e) {
        console.warn(`[bundle-warn] removeDirRobust failed once: ${dir} — ${e}`);
        // One more attempt after a small backoff. If this still fails, propagate.
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
    }
}

/**
 * Filesystem-safe slug of a manifest project, from its workspace path: the
 * archive base name, the extraction dir on the device and the Owl t-key of
 * the Code tool's list. The path is unique within a manifest where the URL
 * is not (one repository checked out for several Odoo versions), so the slug
 * keeps the whole path, untruncated.
 */
export function projectSlug(path: string): string {
    return path
        .replace(/[^a-zA-Z0-9_-]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");
}

/**
 * The slug of every project, in order. Throws when two paths reduce to one
 * slug ("a.b" and "a/b"): their workers would write the same archive.
 */
export function manifestSlugs(projects: Array<{ path: string }>): string[] {
    const seen = new Map<string, string>();
    return projects.map(({ path }) => {
        const slug = projectSlug(path);
        const other = seen.get(slug);
        if (other !== undefined) {
            throw new Error(`[bundle-manifest] ${other} and ${path} share the slug ${slug}`);
        }
        seen.set(slug, path);
        return slug;
    });
}

/** Names always skipped when traversing any directory. */
const SKIP = new Set([
    ".git",
    "node_modules",
    "dist",
    ".DS_Store",
    "Thumbs.db",
]);

/**
 * Extra directory names skipped only when bundling manifest repos.
 * Prevents binary build artifacts from being packaged into APK assets.
 */
const MANIFEST_SKIP_DIRS = new Set([
    "android", "ios", "build", ".gradle", ".gradle-cache",
    "__pycache__", ".tox", "venv", ".venv", "target", "coverage",
    ".eggs", ".pytest_cache", ".mypy_cache", ".ruff_cache",
    "htmlcov", ".cache", "cmake-build-debug", "cmake-build-release",
    ".idea", ".vscode",
]);

/**
 * Binary file extensions skipped when bundling manifest repos.
 * These files are not viewable as text and would bloat the APK assets.
 */
const BINARY_EXT = new Set([
    ".so", ".o", ".a", ".class", ".jar", ".aar", ".dex", ".bin",
    ".pyc", ".pyo", ".pyd", ".exe", ".dll", ".dylib", ".wasm",
    ".zip", ".tar", ".gz", ".bz2", ".xz", ".7z", ".rar",
    ".apk", ".aab", ".ipa",
    ".pdf", ".ico",
    ".ttf", ".otf", ".woff", ".woff2", ".eot",
    ".db", ".sqlite", ".sqlite3",
    ".lock",
]);

/**
 * Gettext catalogues, skipped for manifest repos unless BUNDLE_KEEP_PO=1.
 *
 * Measured on the 139 manifest repositories: 41 719 .po/.pot files weighing
 * 857 MB — 33.5 % of the files and 58.7 % of the payload — against 603 MB for
 * everything else. Weblate and the OCA bots maintain them and nobody reads a
 * catalogue on a phone, so they are the one exclusion that halves the APK.
 */
const KEEP_PO = process.env["BUNDLE_KEEP_PO"] === "1";
const PO_EXT = new Set([".po", ".pot"]);

/**
 * Raster images, kept by default and dropped with BUNDLE_SKIP_IMG=1.
 *
 * They weigh 223 MB, 15.3 % of the payload, and unlike text they do not
 * compress: the APK follows their size almost one for one. Kept by default
 * because the code browser displays them; the switch is for whoever wants the
 * smallest build.
 *
 * .svg is absent on purpose — it is text, it compresses, and it is read as
 * source as often as it is viewed.
 */
const SKIP_IMG = process.env["BUNDLE_SKIP_IMG"] === "1";
const IMG_EXT = new Set([
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tiff", ".tif",
]);

/** Maximum file size (bytes) allowed in a manifest repo bundle. */
const MAX_BUNDLE_FILE_BYTES = 1_048_576; // 1 MB

/**
 * Set BUNDLE_DEBUG=1 to get per-file verbose output during bundling.
 * Useful for diagnosing which files are skipped or cause errors.
 */
const DEBUG = process.env["BUNDLE_DEBUG"] === "1";
const dbg = (...args: unknown[]) => DEBUG && console.log("[bundle-debug]", ...args);

interface CopyStats {
    copied: number;
    skippedName: number;   // SKIP / MANIFEST_SKIP_DIRS / extraSkip
    skippedExclude: number; // outputExclusion hit
    skippedSize: number;   // over maxFileSize
    skippedLink: number;   // symlink whose target is missing
    errors: number;        // stat/copy errors (permissions…)
}

/** Whether path is itself a symbolic link (false when even lstat fails). */
function isLink(path: string): boolean {
    try {
        return lstatSync(path).isSymbolicLink();
    } catch {
        return false;
    }
}

/**
 * Recursively copy srcDir into destDir, recording every entry in index.
 * relBase is the path prefix used inside the index (empty string for root).
 * excludeAbsPaths: resolved absolute paths that must never be entered.
 * maxFileSize: if set, files larger than this (bytes) are skipped.
 * stats: accumulated counters (pass a fresh object at the top-level call).
 */
export function copyDirToBundle(
    srcDir: string,
    relBase: string,
    destDir: string,
    index: BundleEntry[],
    extraSkip?: (relBase: string, name: string) => boolean,
    excludeAbsPaths?: Set<string>,
    maxFileSize?: number,
    stats?: CopyStats,
): void {
    let names: string[];
    try {
        names = readdirSync(srcDir).sort();
    } catch (e) {
        console.warn(`[bundle-warn] cannot read dir: ${srcDir} — ${e}`);
        if (stats) stats.errors++;
        return;
    }

    for (const name of names) {
        const relPath = (relBase ? relBase + "/" : "") + name;

        if (SKIP.has(name)) {
            dbg(`skip(global) ${relPath}`);
            if (stats) stats.skippedName++;
            continue;
        }
        if (extraSkip?.(relBase, name)) {
            dbg(`skip(extra)  ${relPath}`);
            if (stats) stats.skippedName++;
            continue;
        }

        const fullSrc = resolve(join(srcDir, name));
        if (excludeAbsPaths) {
            const hit = [...excludeAbsPaths].some(
                (p) => fullSrc === p || fullSrc.startsWith(p + "/"),
            );
            if (hit) {
                dbg(`skip(excl)   ${relPath}`);
                if (stats) stats.skippedExclude++;
                continue;
            }
        }

        const fullDst = join(destDir, relPath);
        let stat;
        try {
            stat = statSync(fullSrc);
        } catch (e) {
            // A link whose target is missing (third-party addon repos ship some) is skipped;
            // any other stat failure is an error
            if (isLink(fullSrc)) {
                dbg(`skip(broken link) ${relPath}`);
                if (stats) stats.skippedLink++;
                continue;
            }
            console.warn(`[bundle-warn] stat failed: ${fullSrc} — ${e}`);
            if (stats) stats.errors++;
            continue;
        }

        if (stat.isDirectory()) {
            mkdirSync(fullDst, { recursive: true });
            index.push({ path: relPath, type: "dir" });
            dbg(`dir  ${relPath}`);
            copyDirToBundle(fullSrc, relPath, destDir, index, extraSkip, excludeAbsPaths, maxFileSize, stats);
        } else if (stat.isFile()) {
            if (maxFileSize !== undefined && stat.size > maxFileSize) {
                dbg(`skip(size)   ${relPath}  ${(stat.size / 1024).toFixed(0)} KB`);
                if (stats) stats.skippedSize++;
                continue;
            }
            try {
                mkdirSync(dirname(fullDst), { recursive: true });
                copyFileSync(fullSrc, fullDst);
            } catch (e) {
                console.warn(`[bundle-warn] copy failed: ${fullSrc} — ${e}`);
                if (stats) stats.errors++;
                continue;
            }
            dbg(`file ${relPath}  ${(stat.size / 1024).toFixed(0)} KB`);
            index.push({ path: relPath, type: "file" });
            if (stats) stats.copied++;
        }
    }
}

/**
 * Directory names the workspace bundle (section 1b) never enters, at any
 * depth: heavy or redundant subtrees, and private/, which may be versioned
 * on a private fork but is never shipped.
 */
const SKIP_WS_DIRS = new Set([
    "addons",      // bundled per-repo as tar.gz
    "mobile",      // this app — already in /repo/
    "node_modules",
    "dist", "build", "coverage",
    "private",     // sensitive, versioned or not
    ".repo", ".git",
    "cache",
]);

/**
 * Variables through which git picks its repository, index or work tree
 * over the -C directory. `git rebase --exec` and git hooks export some of
 * them, so a child git inheriting them reads, or writes, the repository
 * that runs the hook instead of the directory named.
 */
const GIT_LOCATION_VARS = [
    "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX",
] as const;

/** process.env without GIT_LOCATION_VARS, so a git started with -C works on that directory. */
export function gitEnvForDirectory(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    const clean = { ...env };
    for (const name of GIT_LOCATION_VARS) delete clean[name];
    return clean;
}

/**
 * The paths git tracks under root (its index), with every directory that
 * holds one, relative to root with "/" separators; null when git cannot
 * answer (no repository, no git). An inherited GIT_DIR or index is ignored.
 */
export function gitTrackedPaths(root: string): Set<string> | null {
    let listed: string;
    try {
        listed = execFileSync("git", ["-C", root, "ls-files", "-z", "--cached"], {
            encoding: "utf8",
            maxBuffer: 256 * 1024 * 1024,
            stdio: ["ignore", "pipe", "ignore"],
            env: gitEnvForDirectory(),
        });
    } catch {
        return null;
    }
    const tracked = new Set<string>();
    for (const file of listed.split("\0")) {
        if (!file) continue;
        tracked.add(file);
        for (let i = file.indexOf("/"); i >= 0; i = file.indexOf("/", i + 1)) {
            tracked.add(file.slice(0, i));
        }
    }
    return tracked;
}

/**
 * The skip function of the workspace walk: SKIP_WS_DIRS, the venvs and the
 * Odoo trees always; then every path git does not track (tracked, from
 * gitTrackedPaths) — ignored or not yet added — so the APK carries
 * versioned files only.
 */
export function workspaceSkip(tracked: Set<string>): (relBase: string, name: string) => boolean {
    return (relBase: string, name: string): boolean => {
        if (SKIP_WS_DIRS.has(name)) return true;
        if (name.startsWith(".venv")) return true;
        if (/^odoo\d+\.\d+/.test(name)) return true;
        return !tracked.has(relBase ? `${relBase}/${name}` : name);
    };
}

/**
 * Section 1b: the files git tracks under workspaceRoot (workspaceSkip),
 * minus excludeAbsPaths, copied into outDir with their index.json; the
 * counters, or null when git cannot list what it tracks. It fails closed
 * then: outDir is removed, nothing is copied, and a warning says so — a
 * name list would let any ignored file (a local config, notes) through.
 */
export function bundleWorkspace(workspaceRoot: string, outDir: string, excludeAbsPaths: Set<string>): CopyStats | null {
    removeDirRobust(outDir);
    const tracked = gitTrackedPaths(workspaceRoot);
    if (!tracked) {
        console.warn(
            `[bundle-warn] git cannot list the files of ${workspaceRoot}:` +
            " src/public/erplibre/ is left out of this build",
        );
        return null;
    }
    mkdirSync(outDir, { recursive: true });
    const index: BundleEntry[] = [];
    const stats: CopyStats = { copied: 0, skippedName: 0, skippedExclude: 0, skippedSize: 0, skippedLink: 0, errors: 0 };
    copyDirToBundle(workspaceRoot, "", outDir, index, workspaceSkip(tracked), excludeAbsPaths,
        MAX_BUNDLE_FILE_BYTES, stats);
    writeFileSync(join(outDir, "index.json"), JSON.stringify(index, null, 2));
    return stats;
}

// ── XML manifest parser ───────────────────────────────────────────────────────

export function parseManifestXml(xml: string): {
    remotes: Record<string, string>;
    projects: Array<{ name: string; path: string; remote: string; revision: string }>;
} {
    const remotes: Record<string, string> = {};
    for (const m of xml.matchAll(/<remote\s[^>]*>/g)) {
        const name = m[0].match(/\bname="([^"]+)"/)?.[1];
        let fetch = m[0].match(/\bfetch="([^"]+)"/)?.[1];
        if (name && fetch) {
            if (!fetch.endsWith("/")) fetch += "/";
            remotes[name] = fetch;
        }
    }

    const projects: Array<{ name: string; path: string; remote: string; revision: string }> = [];
    for (const m of xml.matchAll(/<project\s[^>]*>/g)) {
        const name = m[0].match(/\bname="([^"]+)"/)?.[1];
        const path = m[0].match(/\bpath="([^"]+)"/)?.[1];
        const remote = m[0].match(/\bremote="([^"]+)"/)?.[1];
        const revision = m[0].match(/\brevision="([^"]+)"/)?.[1] ?? "HEAD";
        if (name && path && remote) projects.push({ name, path, remote, revision });
    }

    return { remotes, projects };
}

/**
 * Absolute paths of the manifest projects present on disk, which the
 * manifest-repo loop (section 2) bundles one tar.gz each. The workspace walk
 * (section 1b) leaves them out, so no file ships twice: a project outside
 * addons/ and mobile/, such as script/stream_deck/games, would otherwise land
 * in both. Empty when section 2 bundles nothing (no manifest, or skipRepos):
 * those files then stay in the workspace bundle.
 */
export function manifestProjectPathsOnDisk(
    manifestPath: string,
    skipRepos: boolean,
): Set<string> {
    if (skipRepos || !existsSync(manifestPath)) return new Set();
    const { projects } = parseManifestXml(readFileSync(manifestPath, "utf-8"));
    // Same root as section 2: {workspace}/.repo/local_manifests/<file>.
    const workspaceRoot = resolve(dirname(manifestPath), "../..");
    return new Set(
        projects
            .map((proj) => resolve(workspaceRoot, proj.path))
            .filter((path) => existsSync(path)),
    );
}

/** Options of bundleManifestProject. */
export interface BundleManifestOptions {
    /** Absolute paths never entered: the plugin's own output dirs. */
    excludeAbsPaths?: Set<string>;
    /** Gettext catalogues and raster images left out, summed across calls. */
    skipped?: { po: number; img: number };
    /**
     * Directory of the {slug}.json stamps that record the revision, the
     * content digest and the layout of each archive in reposOutDir. When
     * set, an archive whose stamp matches all three is kept instead of
     * compressed again. Unset, no
     * stamp is read or written.
     */
    stampDir?: string;
}

/**
 * Skip function of the manifest walk: build-artefact dirs, binary
 * extensions, and the catalogues and images that BUNDLE_KEEP_PO and
 * BUNDLE_SKIP_IMG leave out, counted in skipped.
 */
function manifestSkip(skipped: { po: number; img: number }): (relBase: string, name: string) => boolean {
    return (_relBase: string, name: string): boolean => {
        if (MANIFEST_SKIP_DIRS.has(name)) return true;
        const ext = name.match(/(\.[^.]+)$/)?.[1]?.toLowerCase();
        if (ext && BINARY_EXT.has(ext)) return true;
        if (!KEEP_PO && ext && PO_EXT.has(ext)) {
            skipped.po += 1;
            return true;
        }
        if (SKIP_IMG && ext && IMG_EXT.has(ext)) {
            skipped.img += 1;
            return true;
        }
        return false;
    };
}

/**
 * sha256 of a staged tree: its index, then each file's length and bytes in
 * index order. Equal digests mean equal archive contents.
 */
function stageDigest(stage: string, indexJson: string, index: BundleEntry[]): string {
    const hash = createHash("sha256").update(indexJson);
    for (const e of index) {
        if (e.type !== "file") continue;
        const bytes = readFileSync(join(stage, e.path));
        hash.update(`\0${bytes.length}\0`).update(bytes);
    }
    return hash.digest("hex");
}

/**
 * Layout of a manifest archive, recorded in its stamp: an archive stamped
 * with another layout, or none, is rebuilt even when its content digest
 * matches. Layout 2 holds the repository's files only, the index living in
 * the sidecar alone.
 */
const ARCHIVE_LAYOUT = 2;

/**
 * Bundle one manifest project into reposOutDir: {slug}.tar.gz, holding the
 * filtered tree and nothing else, and the {slug}.index.json sidecar the
 * runtime reads to draw the tree without extracting. The archive carries no
 * file of its own, so a repository's root index.json ships as it is. Files are staged in an
 * os.tmpdir() dir, removed before returning, even on failure. Returns the
 * manifest.json entry (src/models/manifestProject.ts), or null when proj.path
 * is absent from workspaceRoot, in which case nothing is written.
 */
export async function bundleManifestProject(
    proj: { name: string; path: string; remote: string; revision: string },
    remotes: Record<string, string>,
    workspaceRoot: string,
    reposOutDir: string,
    opts: BundleManifestOptions = {},
): Promise<ManifestProject | null> {
    const url = (remotes[proj.remote] ?? "") + proj.name;
    const slug = projectSlug(proj.path);
    const localPath = join(workspaceRoot, proj.path);

    if (!existsSync(localPath)) {
        console.log(`[bundle-manifest] skip (missing): ${localPath}`);
        return null;
    }

    const stage = join(tmpdir(), `erplibre-bundle-${slug}-${randomBytes(4).toString("hex")}`);
    mkdirSync(stage, { recursive: true });
    try {
        const projIndex: BundleEntry[] = [];
        const projStats: CopyStats = {
            copied: 0, skippedName: 0, skippedExclude: 0, skippedSize: 0, skippedLink: 0, errors: 0,
        };
        const projT0 = Date.now();
        copyDirToBundle(
            localPath, "", stage, projIndex, manifestSkip(opts.skipped ?? { po: 0, img: 0 }),
            opts.excludeAbsPaths, MAX_BUNDLE_FILE_BYTES, projStats,
        );

        const indexJson = JSON.stringify(projIndex, null, 2);

        const uncompressedBytes = projIndex
            .filter((e) => e.type === "file")
            .reduce((sum, e) => {
                try {
                    return sum + statSync(join(stage, e.path)).size;
                } catch {
                    return sum;
                }
            }, 0);

        const archivePath = join(reposOutDir, `${slug}.tar.gz`);
        const indexOutPath = join(reposOutDir, `${slug}.index.json`);
        const stampPath = opts.stampDir ? join(opts.stampDir, `${slug}.json`) : null;
        const stamp = stampPath
            ? JSON.stringify({
                revision: proj.revision,
                digest: stageDigest(stage, indexJson, projIndex),
                layout: ARCHIVE_LAYOUT,
            })
            : null;
        const kept = stampPath !== null
            && existsSync(archivePath) && existsSync(indexOutPath)
            && existsSync(stampPath) && readFileSync(stampPath, "utf-8") === stamp;

        if (!kept) {
            // A stamp outliving a failed compression would vouch for a
            // truncated archive: it goes first and comes back last.
            if (stampPath) rmSync(stampPath, { force: true });
            writeFileSync(indexOutPath, indexJson);
            await createTarGzAsync(stage, archivePath);
            if (stampPath && stamp) {
                mkdirSync(opts.stampDir!, { recursive: true });
                writeFileSync(stampPath, stamp);
            }
        }

        const compressedBytes = statSync(archivePath).size;
        console.log(
            `[bundle-manifest] ${slug}.tar.gz: ${projStats.copied} files` +
            `, ${(uncompressedBytes / 1024).toFixed(0)} KB → ` +
            `${(compressedBytes / 1024).toFixed(0)} KB` +
            (kept ? "  (kept)" : `  (${Date.now() - projT0} ms)`),
        );

        return {
            url, name: proj.name.replace(/\.git$/, ""), path: proj.path, slug,
            revision: proj.revision,
            archive: `repos/${slug}.tar.gz`,
            indexUrl: `repos/${slug}.index.json`,
            fileCount: projStats.copied,
            uncompressedBytes,
            compressedBytes,
        };
    } finally {
        removeDirRobust(stage);
    }
}

/**
 * Sorted names in the app root, whose matching files section 1 ships. A
 * failed listing is retried once, then fails the build: an empty list would
 * ship the app bundle without its root files and say nothing.
 */
export function readRootEntries(root: string): string[] {
    try {
        return readdirSync(root).sort();
    } catch (first) {
        console.warn(`[bundle-warn] readdir(${root}) failed, retrying: ${first}`);
        try {
            return readdirSync(root).sort();
        } catch (e) {
            throw new Error(`[bundle-source] cannot list ${root}: ${e}`);
        }
    }
}

/**
 * Build identifier, the baseline tag of editable repos:
 * "<head>_<now in base 36>", head being the short commit of root's git
 * checkout, else the version in root/package.json, else "unknown".
 */
export function computeBuildId(root: string, now = Date.now()): string {
    let head = "";
    try {
        head = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
            cwd: root, stdio: ["ignore", "pipe", "ignore"], encoding: "utf-8",
        }).trim();
    } catch { /* outside git or git missing */ }
    if (!head) {
        try {
            const version = JSON.parse(readFileSync(join(root, "package.json"), "utf-8")).version;
            if (typeof version === "string") head = version;
        } catch { /* no package.json */ }
    }
    return `${head || "unknown"}_${now.toString(36)}`;
}

// ── Bundle-source plugin ──────────────────────────────────────────────────────
// 1. Copies project source files into src/public/repo/ (the app itself).
// 2. Reads the ERPLibre manifest XML and bundles each locally-present repo
//    as src/public/repos/{slug}.tar.gz + {slug}.index.json
//    (bundleManifestProject), listed in src/public/repos/manifest.json.
//
// The manifest path can be overridden via the ERPLIBRE_MANIFEST_PATH env var.
// Default: ../../.repo/local_manifests/erplibre_manifest.xml
//          (relative to mobile/erplibre_home_mobile/)

/**
 * Pre-compile Owl xml`...` templates → src/__owl-precompiled__.ts so the
 * runtime never hits Owl's dynamic-eval path. Required because our CSP
 * (script-src 'self' 'unsafe-inline', no 'unsafe-eval') blocks runtime
 * Function-constructor template compilation. See doc/SECURITY_PLAN.md.
 */
function precompileOwlTemplatesPlugin(): Plugin {
    return {
        name: "precompile-owl-templates",
        buildStart() {
            const root = process.cwd();
            const script = join(root, "scripts", "precompile-owl-templates.mjs");
            if (!existsSync(script)) {
                console.warn(`[owl-aot] script missing: ${script}`);
                return;
            }
            const r = spawnSync("node", [script], { stdio: "inherit" });
            if (r.status !== 0) {
                throw new Error(`[owl-aot] precompile failed (exit ${r.status})`);
            }
        },
    };
}

function bundleSourcePlugin(): Plugin {
    return {
        name: "bundle-source",
        async buildStart() {
            const root = process.cwd(); // mobile/erplibre_home_mobile/

            // ── 1. App source bundle (src/public/repo/) ───────────────────
            const appOutDir = join(root, "src", "public", "repo");
            removeDirRobust(appOutDir);
            mkdirSync(appOutDir, { recursive: true });

            const appIndex: BundleEntry[] = [];
            const appStats: CopyStats = { copied: 0, skippedName: 0, skippedExclude: 0, skippedSize: 0, skippedLink: 0, errors: 0 };
            const appT0 = Date.now();

            // Skip src/public/ to avoid bundling the bundle itself
            const skipPublic = (relBase: string, name: string): boolean =>
                relBase === "src" && name === "public";

            for (const dir of ["src", "doc", "scripts"]) {
                const srcDir = join(root, dir);
                if (!existsSync(srcDir)) continue;
                mkdirSync(join(appOutDir, dir), { recursive: true });
                appIndex.push({ path: dir, type: "dir" });
                copyDirToBundle(srcDir, dir, appOutDir, appIndex, skipPublic, undefined, undefined, appStats);
            }

            const ROOT_SKIP_FILES = new Set(["package-lock.json", "debug.keystore"]);
            const ROOT_PATTERNS = [
                /\.md$/i, /\.ts$/, /\.sh$/, /^LICENSE$/, /^\.gitignore$/, /^capacitor\.config\.json$/,
            ];
            for (const name of readRootEntries(root)) {
                if (ROOT_SKIP_FILES.has(name)) continue;
                const fullSrc = join(root, name);
                let st;
                try { st = statSync(fullSrc); }
                catch (e) { dbg(`skip(stat) ${name} — ${e}`); continue; }
                if (!st.isFile()) continue;
                if (!ROOT_PATTERNS.some((re) => re.test(name))) continue;
                copyFileSync(fullSrc, join(appOutDir, name));
                appIndex.push({ path: name, type: "file" });
                appStats.copied++;
            }

            writeFileSync(join(appOutDir, "index.json"), JSON.stringify(appIndex, null, 2));
            console.log(
                `[bundle-source] ${appStats.copied} files → src/public/repo/` +
                `  (${Date.now() - appT0} ms` +
                (appStats.errors ? `  ⚠ ${appStats.errors} errors` : "") +
                `)`
            );

            // The ERPLibre manifest that section 2 bundles, and its escape
            // hatch. Read here because section 1b leaves out what section 2
            // takes.
            const manifestPath = resolve(
                process.env["ERPLIBRE_MANIFEST_PATH"] ??
                    join(root, "../../.repo/local_manifests/erplibre_manifest.xml"),
            );
            const skipRepos = process.env["BUNDLE_SKIP_REPOS"] === "1";

            // ── 1b. Workspace root bundle (src/public/erplibre/) ──────────
            // The files git tracks in the ERPLibre workspace (workspaceSkip:
            // nothing ignored or unversioned, such as tasks/ or a local
            // config; nothing at all when git cannot list them, see
            // bundleWorkspace), minus the obvious heavy / redundant subtrees:
            //   addons/      already in src/public/repos/{slug}.tar.gz
            //   mobile/      this app, already in src/public/repo/
            //   .venv*/      Python venvs
            //   odoo*/       upstream Odoo source trees
            //   node_modules / dist / build / .repo / .git / private
            //   manifest projects on disk, already in src/public/repos/
            //     (script/stream_deck/games, the Stream Deck games)
            //
            // Result: scripts, Makefile, conf/, manifest/, requirement/,
            // doc/, top-level docs, etc. — the things you'd actually want
            // to read from the Code tool. Skipped on BUNDLE_SKIP_ERPLIBRE=1.
            if (process.env["BUNDLE_SKIP_ERPLIBRE"] !== "1") {
                const workspaceRoot = resolve(root, "..", "..");
                const erplibreT0 = Date.now();
                const inRepos = manifestProjectPathsOnDisk(manifestPath, skipRepos);
                const erplibreStats = bundleWorkspace(
                    workspaceRoot, join(root, "src", "public", "erplibre"), inRepos,
                );
                if (erplibreStats) {
                    console.log(
                        `[bundle-source] ${erplibreStats.copied} files → src/public/erplibre/` +
                        `  (${Date.now() - erplibreT0} ms` +
                        (erplibreStats.skippedExclude
                            ? `, ${erplibreStats.skippedExclude} manifest projects left to repos/`
                            : "") +
                        (erplibreStats.errors ? `  ⚠ ${erplibreStats.errors} errors` : "") +
                        `)`
                    );
                }
            } else {
                // Honor the skip flag: nuke any leftover from a prior build.
                removeDirRobust(join(root, "src", "public", "erplibre"));
            }

            // ── 1c. Display-test bundle (src/public/test/) ────────────────
            // Unlike the two above, this one is not derived from sources: the
            // fixtures ARE the content, so they live in test-bundle/ and are
            // copied verbatim. No size limit and no skip list — the whole tree
            // is under 400 KB, and a fixture that got filtered out would
            // silently stop testing the format it was there for.
            const testSrcDir = join(root, "test-bundle");
            const testOutDir = join(root, "src", "public", "test");
            removeDirRobust(testOutDir);
            if (existsSync(testSrcDir)) {
                mkdirSync(testOutDir, { recursive: true });
                const testIndex: BundleEntry[] = [];
                const testStats: CopyStats = {
                    copied: 0, skippedName: 0, skippedExclude: 0,
                    skippedSize: 0, skippedLink: 0, errors: 0,
                };
                const testT0 = Date.now();
                copyDirToBundle(
                    testSrcDir, "", testOutDir, testIndex, undefined,
                    undefined, undefined, testStats,
                );
                writeFileSync(
                    join(testOutDir, "index.json"),
                    JSON.stringify(testIndex, null, 2),
                );
                console.log(
                    `[bundle-source] ${testStats.copied} files → src/public/test/` +
                    `  (${Date.now() - testT0} ms` +
                    (testStats.errors ? `  ⚠ ${testStats.errors} errors` : "") +
                    `)`
                );
            }

            // ── 2. ERPLibre manifest repos (src/public/repos/) ────────────
            // BUNDLE_PRESERVE_ARCHIVES=1 keeps the archives of the previous
            // build whose revision and content are unchanged (stamps under
            // node_modules/.cache, outside the APK); anything else in
            // reposOutDir is pruned once the loop is done.
            const reposOutDir = join(root, "src", "public", "repos");
            const preserve = process.env["BUNDLE_PRESERVE_ARCHIVES"] === "1";
            if (!preserve) removeDirRobust(reposOutDir);
            mkdirSync(reposOutDir, { recursive: true });

            // Paths that must never be entered while walking a manifest project
            // (guards against infinite recursion when a project IS the app itself)
            const outputExclusions = new Set([
                resolve(appOutDir),
                resolve(reposOutDir),
            ]);

            const bundledProjects: ManifestProject[] = [];

            // Dev escape hatch: BUNDLE_SKIP_REPOS=1 skips the manifest-repo
            // tar.gz creation entirely, leaving an empty manifest.json. Saves
            // ~15 s of build + ~15 s of adb install (≈378 MB of assets gone).
            // The Code tool's "browse a manifest repo" flow surfaces a clear
            // error in this mode (BundleNotShippedError); use the full build
            // when you actually need to browse those repos. skipRepos is read
            // above, with manifestPath.

            if (skipRepos) {
                console.log(
                    "[bundle-manifest] BUNDLE_SKIP_REPOS=1 — skipping all " +
                    "manifest repos (Code tool's 'browse repo' will fail-soft).",
                );
            } else if (!existsSync(manifestPath)) {
                console.log(`[bundle-manifest] manifest not found: ${manifestPath}`);
            } else {
                const xml = readFileSync(manifestPath, "utf-8");
                const { remotes, projects } = parseManifestXml(xml);
                // Fails the build before any worker starts when two projects
                // would write the same archive.
                manifestSlugs(projects);

                // Workspace root = 3 levels up from the manifest file
                // ({workspace}/.repo/local_manifests/erplibre_manifest.xml)
                const workspaceRoot = resolve(dirname(manifestPath), "../..");

                const skipped = { po: 0, img: 0 };
                const opts: BundleManifestOptions = {
                    excludeAbsPaths: outputExclusions,
                    skipped,
                    stampDir: preserve
                        ? join(root, "node_modules", ".cache", "erplibre-bundle")
                        : undefined,
                };

                // Parallelize the per-repo work (file walk → tar.gz). Tar
                // processes run concurrently up to MANIFEST_PARALLEL workers.
                // Default = nproc (logical CPUs). Override via BUNDLE_PARALLEL.
                const MANIFEST_PARALLEL = Number(
                    process.env["BUNDLE_PARALLEL"] ?? cpus().length,
                );
                const tManifestT0 = Date.now();

                const results = await parallelMap(projects, MANIFEST_PARALLEL, (proj) =>
                    bundleManifestProject(proj, remotes, workspaceRoot, reposOutDir, opts),
                );

                for (const r of results) {
                    if (r) bundledProjects.push(r);
                }
                console.log(
                    `[bundle-manifest] parallel pool=${MANIFEST_PARALLEL} ` +
                    `total=${Date.now() - tManifestT0} ms`,
                );
                // Say what was dropped. A silent exclusion reads as "the
                // bundle covers everything" when it does not.
                if (skipped.po) {
                    console.log(
                        `[bundle-manifest] ${skipped.po} gettext catalogues` +
                        ` skipped (BUNDLE_KEEP_PO=1 keeps them)`,
                    );
                }
                if (skipped.img) {
                    console.log(
                        `[bundle-manifest] ${skipped.img} raster images` +
                        ` skipped (BUNDLE_SKIP_IMG)`,
                    );
                }
            }

            if (preserve) {
                const current = new Set(["manifest.json"]);
                for (const p of bundledProjects) {
                    current.add(`${p.slug}.tar.gz`);
                    current.add(`${p.slug}.index.json`);
                }
                for (const name of readdirSync(reposOutDir)) {
                    if (!current.has(name)) removeDirRobust(join(reposOutDir, name));
                }
            }

            writeFileSync(
                join(reposOutDir, "manifest.json"),
                JSON.stringify(bundledProjects, null, 2),
            );
            console.log(`[bundle-manifest] ${bundledProjects.length} repos → src/public/repos/`);

            const buildId = computeBuildId(root);
            writeFileSync(
                join(root, "src", "public", "build_id.json"),
                JSON.stringify({ buildId, generatedAt: new Date().toISOString() }, null, 2),
            );
            console.log(`[bundle-manifest] build_id=${buildId}`);
        },
    };
}

/**
 * Last-touched timestamps per feature.
 *
 * Reads featureCatalog.ts at build time, extracts id + files[], runs
 * `git log -1 --format=%ct -- <path>` for every file, takes the max
 * per feature, writes src/public/feature_touched.json. The dashboard
 * uses this to surface stale features. Without withCallProbe, the call
 * probe's nodes (CALL_PROBE_FEATURE, ids under CALL_PROBE_FEATURE_ID),
 * absent from such a build's catalogue, are left out too.
 */
function featureTouchedPlugin({ withCallProbe }: { withCallProbe: boolean }): Plugin {
    return {
        name: "feature-touched",
        buildStart() {
            const root = process.cwd();
            const catalogPath = join(root, "src", "data", "featureCatalog.ts");
            if (!existsSync(catalogPath)) return;
            const src = readFileSync(catalogPath, "utf8");

            // Slice into per-leaf blocks: each `id: "x.y"` starts a block
            // that runs until the next id or EOF. Within, capture files[].
            const idRe = /\bid:\s*"([^"]+)"/g;
            const ids: { id: string; idx: number }[] = [];
            let m: RegExpExecArray | null;
            while ((m = idRe.exec(src)) !== null) ids.push({ id: m[1], idx: m.index });

            const filesByFeature = new Map<string, string[]>();
            for (let i = 0; i < ids.length; i++) {
                const start = ids[i].idx;
                const end = i + 1 < ids.length ? ids[i + 1].idx : src.length;
                const block = src.slice(start, end);
                const filesMatch = /\bfiles:\s*\[([^\]]*)\]/s.exec(block);
                if (!filesMatch) continue;
                const paths = Array.from(filesMatch[1].matchAll(/"([^"]+)"/g))
                    .map((mm) => mm[1])
                    .filter((p) => /\.(ts|tsx|js|scss|css|java)$/.test(p));
                const probeNode = ids[i].id === CALL_PROBE_FEATURE_ID
                    || ids[i].id.startsWith(CALL_PROBE_FEATURE_ID + ".");
                if (probeNode && !withCallProbe) continue;
                if (paths.length) filesByFeature.set(ids[i].id, paths);
            }

            // mobile/erplibre_home_mobile is its own sub-repo (symlinked
            // .git). Run git from this directory with paths relative to
            // it, not relative to the outer ERPLibre repo.
            const result: Record<string, { ts: number; iso: string }> = {};
            const memo = new Map<string, number>();
            const lookup = (rel: string): number => {
                if (memo.has(rel)) return memo.get(rel)!;
                let ts = 0;
                const r = spawnSync(
                    "git",
                    ["log", "-1", "--format=%ct", "--", rel],
                    { cwd: root, stdio: ["ignore", "pipe", "ignore"], encoding: "utf-8" },
                );
                if (r.status === 0 && r.stdout) {
                    const out = r.stdout.trim();
                    if (out) ts = parseInt(out, 10) * 1000;
                }
                memo.set(rel, ts);
                return ts;
            };
            for (const [id, paths] of filesByFeature) {
                let maxTs = 0;
                for (const p of paths) maxTs = Math.max(maxTs, lookup(p));
                if (maxTs > 0) result[id] = { ts: maxTs, iso: new Date(maxTs).toISOString() };
            }

            const outPath = join(root, "src", "public", "feature_touched.json");
            writeFileSync(outPath, JSON.stringify(result, null, 2));
            console.log(
                `[feature-touched] ${Object.keys(result).length} features → ` +
                `src/public/feature_touched.json`,
            );
        },
    };
}

// ── Vite config ───────────────────────────────────────────────────────────────

/**
 * The phase 0 call probe is in a build run with CALL_SPIKE=1 (the bench's
 * `CALL_SPIKE=1 npm run build`), and absent from any other.
 *
 * `@call-probe/<module>` resolves to src/call_probe/<module> in the first,
 * to src/call_probe_off/<module> (empty routes and rows, a no-op boot) in
 * the second. A define alone would fold the branches that use the probe,
 * but a module imported statically stays in the bundle when it has side
 * effects, as the probe's page has (its stylesheet, its xml`` template);
 * swapping the module keeps the whole of src/call_probe/ out of the module
 * graph. The define `__CALL_SPIKE__` gates what is only data, the
 * catalogue's node (featureCatalog.ts) and the probe's strings
 * (i18n/*.ts), and the Owl precompiler, which reads every source file,
 * skips src/call_probe/ on the same variable
 * (scripts/precompile-owl-templates.mjs).
 *
 * The APK side is Gradle's `-PcallSpike` (android/app/build.gradle). Either
 * half alone leaves the probe off: this bundle without the native plugin
 * reads the switch as off, and the native probe without this bundle has
 * no switch to turn on.
 */
const CALL_SPIKE = process.env["CALL_SPIKE"] === "1";

/** The id of the call probe's node in featureCatalog.ts (CALL_PROBE_FEATURE). */
const CALL_PROBE_FEATURE_ID = "chat.call-spike";

export default defineConfig(({ mode }) => ({
    root: "./src",
    plugins: [precompileOwlTemplatesPlugin(), bundleSourcePlugin(), featureTouchedPlugin({ withCallProbe: CALL_SPIKE })],
    resolve: {
        alias: [
            // Reroute the bare `@odoo/owl` import to our AOT wrapper so
            // every component picks up the override of `xml`. Subpath
            // imports (e.g. "@odoo/owl/dist/owl.es.js") bypass this rule.
            {
                find: /^@odoo\/owl$/,
                replacement: resolve(__dirname, "src/js/owl-aot.ts"),
            },
            {
                find: /^@call-probe\/(.+)$/,
                replacement: resolve(__dirname, CALL_SPIKE ? "src/call_probe" : "src/call_probe_off") + "/$1",
            },
        ],
    },
    define: {
        __CALL_SPIKE__: JSON.stringify(CALL_SPIKE),
    },
    build: {
        outDir: "../dist",
        minify: "esbuild",
        emptyOutDir: true,
        rollupOptions: {
            output: {
                // Split vendor bundles so the WebView can parse chunks in
                // parallel at startup. Heavy libs are isolated; everything
                // else under node_modules lands in a generic "vendor" chunk.
                manualChunks(id: string) {
                    // Owl pre-compiled templates: ~400 KB of inlined function
                    // expressions. Isolating them lets the WebView parse the
                    // main entry and this chunk in parallel at boot.
                    if (id.includes("__owl-precompiled__")) return "owl-templates";

                    if (!id.includes("node_modules")) return undefined;
                    if (id.includes("@odoo/owl")) return "owl";
                    if (id.includes("@capacitor-community/sqlite")) return "sqlite";
                    // Lazy-loaded heavy deps — keep them out of the vendor chunk
                    // so dynamic import() boundaries are preserved.
                    if (id.includes("isomorphic-git")) return undefined;
                    if (id.includes("maplibre-gl")) return undefined;
                    if (id.includes("@capacitor/") || id.includes("@capacitor-community/") ||
                        id.includes("capacitor-") || id.includes("@capawesome") ||
                        id.includes("@capgo")) {
                        return "capacitor";
                    }
                    return "vendor";
                },
            },
        },
    },
    esbuild: {
        drop: mode === "production" ? ["console", "debugger"] : [],
    },
    css: {
        preprocessorOptions: {
            scss: {
                api: "modern",
            },
        },
    },
}));
