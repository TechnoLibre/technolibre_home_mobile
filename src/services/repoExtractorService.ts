import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";
import { gunzipStream } from "../utils/decompressGzip";
import { parseTarStream, TarEntry } from "../utils/tarParser";

/**
 * The archive is absent from the app's assets: the APK was built without
 * this repository, so only a rebuild brings it. The message says so, since
 * the Code tool shows it as is.
 */
export class BundleNotShippedError extends Error {
    constructor(slug: string, status?: number) {
        super(
            `Bundle archive missing for ${slug}` + (status ? ` (HTTP ${status})` : "")
            + ". Recompilez l'app (npm run build).",
        );
        this.name = "BundleNotShippedError";
    }
}

export class BundleCorruptError extends Error {
    constructor(slug: string, cause: unknown) {
        super(`Bundle archive corrupt for ${slug}: ${cause}`);
        this.name = "BundleCorruptError";
    }
}

/**
 * Build id of the running app, from the /build_id.json asset written at
 * build time; "unknown" when the asset is absent or unreadable (dev server).
 */
export async function readShippedBuildId(): Promise<string> {
    try {
        const r = await fetch("/build_id.json");
        if (r.ok) {
            const j = await r.json();
            return j.buildId ?? "unknown";
        }
    } catch { /* ignore */ }
    return "unknown";
}

export interface ExtractProgress {
    slug: string;
    written: number;
    total?: number;
    currentPath: string;
}

type ExtractListener = (p: ExtractProgress) => void;

/** Files written concurrently: one Promise.all per batch of this many. */
const WRITE_BATCH = 16;

export interface ExtractOptions {
    /**
     * Number of files the archive holds, reported as `total` in progress
     * events. The caller knows it from the sidecar index.
     */
    total?: number;
}

/**
 * Sentinel line naming the Cache layout below. A sentinel without it was
 * written over the tree itself, the layout before `tree/`.
 */
const LAYOUT_LINE = "layout=tree";

/**
 * Extracts repo archives shipped under public assets into the device's
 * Capacitor Cache directory on first use. Subsequent calls for the same
 * slug short-circuit on a `.extracted` sentinel file, written last.
 *
 * The sentinel holds `extracted_at=<ms>`, `build_id=<id>` and the layout
 * line. The copy is reused only while the sentinel names the tree layout and
 * the shipped build, and the tree holds at least one entry; otherwise the
 * slug's directory is removed and the archive extracted again. An app update
 * keeps the Cache, so without the build id the files of the previous build
 * would be served under the new sidecar index. An unknown shipped build id
 * (dev server) keeps the copy.
 *
 * Cache layout:
 *   Cache/repos/{slug}/.extracted
 *   Cache/repos/{slug}/tree/<original tree>
 *
 * The tree holds the archive's entries and nothing else: the sentinel sits
 * beside it, so a repository file of any name, `.extracted` included, is
 * neither overwritten nor taken for bookkeeping, and a copy of the tree
 * (promotion to edit mode) carries no file the repository lacks.
 */
export class RepoExtractorService {
    private inflight = new Map<string, Promise<string>>();
    private listeners = new Set<ExtractListener>();

    /** @param readBuildId source of the shipped build id, /build_id.json by default. */
    constructor(private readonly readBuildId: () => Promise<string> = readShippedBuildId) {}

    onProgress(fn: ExtractListener): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    async ensureExtracted(
        slug: string,
        archiveUrl: string,
        opts: ExtractOptions = {},
    ): Promise<string> {
        const cached = this.inflight.get(slug);
        if (cached) return cached;
        const p = this._doExtract(slug, archiveUrl, opts.total).finally(() => {
            this.inflight.delete(slug);
        });
        this.inflight.set(slug, p);
        return p;
    }

    /**
     * Returns the Cache-relative path of the slug's extracted tree, which
     * holds exactly the archive's entries.
     */
    private async _doExtract(slug: string, archiveUrl: string, total?: number): Promise<string> {
        const slugRel = `repos/${slug}`;
        const baseRel = `${slugRel}/tree`;
        const sentinelRel = `${slugRel}/.extracted`;

        const buildId = await this.readBuildId();
        if (await this._isCopyValid(baseRel, sentinelRel, buildId)) return baseRel;
        // A stale copy, or the leftovers of an extraction that never wrote
        // its sentinel, goes before the new one lands.
        try {
            await Filesystem.rmdir({ path: slugRel, directory: Directory.Cache, recursive: true });
        } catch { /* nothing there: the extraction below creates it */ }

        // Fetch archive.
        // Android's aapt strips ".gz" from asset filenames and stores the
        // decompressed bytes verbatim, so a request for "<slug>.tar.gz" gets
        // a 404 while "<slug>.tar" (plain tar, no gzip) returns 200. Try the
        // plain-tar URL as a fallback when the gzip URL 404s.
        let res = await fetch(archiveUrl);
        let usePlainTar = false;
        if ((!res.ok || !res.body) && archiveUrl.endsWith(".gz")) {
            const plainUrl = archiveUrl.slice(0, -3);
            const fallback = await fetch(plainUrl);
            if (fallback.ok && fallback.body) {
                res = fallback;
                usePlainTar = true;
            }
        }
        if (!res.ok || !res.body) {
            throw new BundleNotShippedError(slug, res.status);
        }

        try {
            await Filesystem.mkdir({
                path: baseRel,
                directory: Directory.Cache,
                recursive: true,
            });
        } catch {
            // already exists or parent issue — proceed anyway
        }

        // Entries are written in batches of WRITE_BATCH files, the batch's
        // missing directories first, each created once per extraction. Any
        // failure, of the stream or of a write, aborts before the sentinel.
        const ungz = usePlainTar ? res.body : gunzipStream(res.body);
        const created = new Set<string>([baseRel]);
        let dirs: string[] = [];
        let files: TarEntry[] = [];
        let written = 0;
        const flush = async (): Promise<void> => {
            const batchDirs = dirs;
            const batch = files;
            dirs = [];
            files = [];
            for (const f of batch) batchDirs.push(parentOf(`${baseRel}/${f.name}`));
            for (const dir of batchDirs) {
                if (!dir || created.has(dir)) continue;
                created.add(dir);
                try {
                    await Filesystem.mkdir({ path: dir, directory: Directory.Cache, recursive: true });
                } catch { /* already exists */ }
            }
            await Promise.all(batch.map(async (entry) => {
                await Filesystem.writeFile({
                    path: `${baseRel}/${entry.name}`,
                    directory: Directory.Cache,
                    data: bytesToBase64(entry.content ?? new Uint8Array(0)),
                });
                written++;
                this._emitProgress({ slug, written, total, currentPath: entry.name });
            }));
        };
        try {
            for await (const entry of parseTarStream(ungz)) {
                if (entry.isDirectory) {
                    dirs.push(`${baseRel}/${entry.name}`.replace(/\/+$/, ""));
                } else if (entry.isFile) {
                    files.push(entry);
                    if (files.length >= WRITE_BATCH) await flush();
                }
            }
            await flush();
        } catch (e) {
            throw new BundleCorruptError(slug, e);
        }

        // Sentinel.
        await Filesystem.writeFile({
            path: sentinelRel,
            directory: Directory.Cache,
            data: btoa(`extracted_at=${Date.now()}\nbuild_id=${buildId}\n${LAYOUT_LINE}`),
        });

        return baseRel;
    }

    /**
     * True when the Cache copy of a slug can be served: its sentinel names
     * the tree layout and, unless `buildId` is "unknown", that build, and
     * the tree at `baseRel` lists at least one entry.
     */
    private async _isCopyValid(
        baseRel: string,
        sentinelRel: string,
        buildId: string,
    ): Promise<boolean> {
        let sentinel: string;
        try {
            const r = await Filesystem.readFile({
                path: sentinelRel,
                directory: Directory.Cache,
                encoding: Encoding.UTF8,
            });
            sentinel = typeof r.data === "string" ? r.data : "";
        } catch {
            return false;
        }
        const lines = sentinel.split("\n");
        if (!lines.includes(LAYOUT_LINE)) return false;
        if (buildId !== "unknown" && !lines.includes(`build_id=${buildId}`)) return false;
        try {
            const r = await Filesystem.readdir({ path: baseRel, directory: Directory.Cache });
            return r.files.length > 0;
        } catch {
            return false;
        }
    }

    private _emitProgress(p: ExtractProgress): void {
        for (const fn of this.listeners) {
            try { fn(p); } catch { /* listener errors don't break extraction */ }
        }
    }

    /**
     * Removes the Cache copy of every slug outside `keep`, the slugs the
     * shipped manifest lists, sparing a slug being extracted. Only
     * Directory.Cache is touched: a Documents copy (edit mode) stays. A copy
     * that fails to go is left for the next call. Returns the slugs removed.
     */
    async pruneExcept(keep: Iterable<string>): Promise<string[]> {
        const kept = new Set(keep);
        let entries: { name: string; type: string }[];
        try {
            entries = (await Filesystem.readdir({ path: "repos", directory: Directory.Cache })).files;
        } catch {
            return [];
        }
        const removed: string[] = [];
        for (const e of entries) {
            if (e.type !== "directory" || kept.has(e.name) || this.inflight.has(e.name)) continue;
            try {
                await Filesystem.rmdir({ path: `repos/${e.name}`, directory: Directory.Cache, recursive: true });
                removed.push(e.name);
            } catch { /* left for the next prune */ }
        }
        return removed;
    }

    /**
     * Re-extract from scratch — the Code tool's Re-extract button, for a
     * Cache copy the user deems bad. `opts` as for ensureExtracted.
     */
    async forceReextract(
        slug: string,
        archiveUrl: string,
        opts: ExtractOptions = {},
    ): Promise<string> {
        try {
            await Filesystem.rmdir({
                path: `repos/${slug}`,
                directory: Directory.Cache,
                recursive: true,
            });
        } catch { /* maybe didn't exist */ }
        return this.ensureExtracted(slug, archiveUrl, opts);
    }
}

/** Directory part of a Cache-relative path, "" at the top. */
function parentOf(path: string): string {
    const slash = path.lastIndexOf("/");
    return slash > 0 ? path.slice(0, slash) : "";
}

function bytesToBase64(bytes: Uint8Array): string {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}
