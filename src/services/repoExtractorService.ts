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
 * Extracts repo archives shipped under public assets into the device's
 * Capacitor Cache directory on first use. Subsequent calls for the same
 * slug short-circuit on a `.extracted` sentinel file, written last.
 *
 * The sentinel holds `extracted_at=<ms>` and `build_id=<id>`. The copy is
 * reused only while the sentinel names the shipped build and the directory
 * holds more than the sentinel; otherwise it is removed and re-extracted.
 * An app update keeps the Cache, so without the build id the files of the
 * previous build would be served under the new sidecar index. An unknown
 * shipped build id (dev server) keeps the copy.
 *
 * Cache layout:
 *   Cache/repos/{slug}/.extracted
 *   Cache/repos/{slug}/index.json
 *   Cache/repos/{slug}/<original tree>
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

    private async _doExtract(slug: string, archiveUrl: string, total?: number): Promise<string> {
        const baseRel = `repos/${slug}`;
        const sentinelRel = `${baseRel}/.extracted`;

        const buildId = await this.readBuildId();
        const copy = await this._cachedCopy(baseRel, sentinelRel, buildId);
        if (copy === "valid") return baseRel;
        if (copy === "stale") {
            try {
                await Filesystem.rmdir({ path: baseRel, directory: Directory.Cache, recursive: true });
            } catch { /* already gone: the extraction below recreates it */ }
        }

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
            data: btoa(`extracted_at=${Date.now()}\nbuild_id=${buildId}`),
        });

        return baseRel;
    }

    /**
     * State of the Cache copy of a slug: "missing" without a sentinel,
     * "stale" when the sentinel names another build than `buildId` (or none)
     * or sits alone in its directory, "valid" otherwise.
     */
    private async _cachedCopy(
        baseRel: string,
        sentinelRel: string,
        buildId: string,
    ): Promise<"missing" | "stale" | "valid"> {
        try {
            await Filesystem.stat({ path: sentinelRel, directory: Directory.Cache });
        } catch {
            return "missing";
        }
        if (buildId !== "unknown") {
            let sentinel = "";
            try {
                const r = await Filesystem.readFile({
                    path: sentinelRel,
                    directory: Directory.Cache,
                    encoding: Encoding.UTF8,
                });
                sentinel = typeof r.data === "string" ? r.data : "";
            } catch { /* unreadable: treated as naming no build */ }
            const m = sentinel.match(/^build_id=(.*)$/m);
            if (!m || m[1] !== buildId) return "stale";
        }
        try {
            const r = await Filesystem.readdir({ path: baseRel, directory: Directory.Cache });
            if (!r.files.some((f) => f.name !== ".extracted")) return "stale";
        } catch {
            return "stale";
        }
        return "valid";
    }

    private _emitProgress(p: ExtractProgress): void {
        for (const fn of this.listeners) {
            try { fn(p); } catch { /* listener errors don't break extraction */ }
        }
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
        const baseRel = `repos/${slug}`;
        try {
            await Filesystem.rmdir({
                path: baseRel,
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
