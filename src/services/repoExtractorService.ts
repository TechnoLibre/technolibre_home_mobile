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

    async ensureExtracted(slug: string, archiveUrl: string): Promise<string> {
        const cached = this.inflight.get(slug);
        if (cached) return cached;
        const p = this._doExtract(slug, archiveUrl).finally(() => {
            this.inflight.delete(slug);
        });
        this.inflight.set(slug, p);
        return p;
    }

    private async _doExtract(slug: string, archiveUrl: string): Promise<string> {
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
        const res = await fetch(archiveUrl);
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

        const ungz = gunzipStream(res.body);
        let written = 0;
        try {
            for await (const entry of parseTarStream(ungz)) {
                await this._writeEntry(slug, baseRel, entry);
                written++;
                this._emitProgress({ slug, written, currentPath: entry.name });
            }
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

    private async _writeEntry(_slug: string, baseRel: string, entry: TarEntry): Promise<void> {
        const fullPath = `${baseRel}/${entry.name}`;
        if (entry.isDirectory) {
            try {
                await Filesystem.mkdir({
                    path: fullPath,
                    directory: Directory.Cache,
                    recursive: true,
                });
            } catch {
                /* ignore */
            }
            return;
        }
        if (!entry.isFile || !entry.content) return;

        // Ensure parent dir exists.
        const lastSlash = fullPath.lastIndexOf("/");
        if (lastSlash > 0) {
            try {
                await Filesystem.mkdir({
                    path: fullPath.slice(0, lastSlash),
                    directory: Directory.Cache,
                    recursive: true,
                });
            } catch {
                /* ignore */
            }
        }

        await Filesystem.writeFile({
            path: fullPath,
            directory: Directory.Cache,
            data: bytesToBase64(entry.content),
        });
    }

    private _emitProgress(p: ExtractProgress): void {
        for (const fn of this.listeners) {
            try { fn(p); } catch { /* listener errors don't break extraction */ }
        }
    }

    /** Re-extract from scratch — use after deciding the cached copy is bad. */
    async forceReextract(slug: string, archiveUrl: string): Promise<string> {
        const baseRel = `repos/${slug}`;
        try {
            await Filesystem.rmdir({
                path: baseRel,
                directory: Directory.Cache,
                recursive: true,
            });
        } catch { /* maybe didn't exist */ }
        return this.ensureExtracted(slug, archiveUrl);
    }
}

function bytesToBase64(bytes: Uint8Array): string {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}
