import { Filesystem, Directory } from "@capacitor/filesystem";
import { capacitorFsAdapter } from "./git/capacitorFsAdapter";
import { loadIsomorphicGit } from "./git/loadIsomorphicGit";
import { RepoExtractorService, readShippedBuildId } from "./repoExtractorService";
import { EditableCodeService } from "./editableCodeService";
import { DbLike, isEditableSlug } from "./editableRepoStore";

/** unpromote refused: the Documents copy holds edits that are not committed. */
export class UncommittedChangesError extends Error {
    constructor(slug: string) {
        super(`Repository ${slug} has uncommitted changes`);
        this.name = "UncommittedChangesError";
    }
}

/**
 * unpromote refused: the Documents copy holds `count` commits made after
 * the baseline, which deleting the copy would destroy.
 */
export class LocalCommitsError extends Error {
    constructor(slug: string, readonly count: number) {
        super(`Repository ${slug} has ${count} local commit(s)`);
        this.name = "LocalCommitsError";
    }
}

/**
 * True when an editable repository's baseline comes from another build than
 * the one shipped: `meta` exists, the shipped id is known and they differ.
 * The UI then offers a re-promotion; nothing merges on its own.
 */
export function isBaselineStale(
    meta: { build_id: string } | null,
    shippedBuildId: string,
): boolean {
    return !!meta && shippedBuildId !== "unknown" && meta.build_id !== shippedBuildId;
}

/**
 * Promotes a read-only Cache extraction to a persistent Documents copy
 * with a baseline git commit. Idempotent: repromoting an already-editable
 * repo is a no-op (returns the existing baseline sha). A promotion that
 * fails removes its Documents copy, .git included, and inserts no row.
 *
 * Triggered explicitly by the UI (Code tool's "Edit" button).
 */
export class RepoEditService {

    /** @param db shared with every EditableCodeService (see repoFsFactory). */
    constructor(
        private readonly extractor: RepoExtractorService,
        readonly db: DbLike,
    ) {}

    async isEditable(slug: string): Promise<boolean> {
        return isEditableSlug(this.db, slug);
    }

    /** Slugs of every editable_repos row, sorted, whatever the shipped manifest lists. */
    async listEditableSlugs(): Promise<string[]> {
        const rows = await this.db.all<{ slug: string }>(
            "SELECT slug FROM editable_repos ORDER BY slug",
        );
        return rows.map((r) => r.slug);
    }

    /**
     * Returns the stored editable_repos row for a slug, or null if not editable.
     * Used by the UI to detect baseline drift when the shipped build_id changes.
     */
    async getEditableMeta(slug: string): Promise<{
        slug: string;
        baseline_sha: string;
        build_id: string;
        promoted_at: number;
        head_sha: string | null;
    } | null> {
        const rows = await this.db.all<{
            slug: string; baseline_sha: string; build_id: string;
            promoted_at: number; head_sha: string | null;
        }>(
            "SELECT slug, baseline_sha, build_id, promoted_at, head_sha FROM editable_repos WHERE slug = ? LIMIT 1",
            [slug],
        );
        return rows[0] ?? null;
    }

    /** Reads the currently-shipped build_id from /build_id.json. */
    async getShippedBuildId(): Promise<string> {
        return this._readBuildId();
    }

    async promoteToEditable(slug: string, archiveUrl: string): Promise<string> {
        if (await this.isEditable(slug)) {
            const rows = await this.db.all<{ baseline_sha: string }>(
                "SELECT baseline_sha FROM editable_repos WHERE slug = ?",
                [slug],
            );
            return rows[0].baseline_sha;
        }

        const cacheBase = await this.extractor.ensureExtracted(slug, archiveUrl);
        const docsBase = `repos/${slug}`;

        try {
            // Recursive copy Cache → Documents.
            await this._copyTree(cacheBase, docsBase);

            const git = await loadIsomorphicGit();

            await git.init({
                fs: capacitorFsAdapter,
                dir: `/${docsBase}`,
            });

            // Stage everything.
            await git.add({
                fs: capacitorFsAdapter,
                dir: `/${docsBase}`,
                filepath: ".",
            });

            const buildId = await this._readBuildId();
            const sha = await git.commit({
                fs: capacitorFsAdapter,
                dir: `/${docsBase}`,
                message: `baseline: shipped via APK build ${buildId}`,
                author: { name: "ERPLibre Mobile", email: "app@local" },
            });

            // Last, so a failure above leaves no row to clean.
            await this.db.run(
                `INSERT INTO editable_repos (slug, baseline_sha, build_id, promoted_at, head_sha)
                 VALUES (?, ?, ?, ?, ?)`,
                [slug, sha, buildId, Date.now(), sha],
            );

            return sha;
        } catch (e) {
            try {
                await Filesystem.rmdir({
                    path: docsBase,
                    directory: Directory.Data,
                    recursive: true,
                });
            } catch { /* nothing was created */ }
            throw e;
        }
    }

    /** True when the Documents copy of `slug` differs from its last commit. */
    async hasUncommittedChanges(slug: string): Promise<boolean> {
        const s = await new EditableCodeService(slug, this.db).status();
        return s.modified.length + s.untracked.length + s.staged.length + s.deleted.length > 0;
    }

    /**
     * Number of commits reachable from HEAD of the Documents copy that come
     * after the baseline; 0 for a slug that is not editable. A history that
     * does not contain the baseline counts every commit as local.
     */
    async localCommitCount(slug: string): Promise<number> {
        const meta = await this.getEditableMeta(slug);
        if (!meta) return 0;
        const git = await loadIsomorphicGit();
        const log = await git.log({
            fs: capacitorFsAdapter,
            dir: `/repos/${slug}`,
            ref: "HEAD",
        });
        const i = log.findIndex((e) => e.oid === meta.baseline_sha);
        return i === -1 ? log.length : i;
    }

    /**
     * Leaves edit mode: deletes the Documents copy and the editable_repos
     * row. Unless `force` is set it deletes nothing and rejects with
     * UncommittedChangesError when the copy holds uncommitted edits, else
     * with LocalCommitsError when it holds commits after the baseline.
     */
    async unpromote(slug: string, opts: { force?: boolean } = {}): Promise<void> {
        if (!(await this.isEditable(slug))) return;
        if (!opts.force) {
            if (await this.hasUncommittedChanges(slug)) {
                throw new UncommittedChangesError(slug);
            }
            const count = await this.localCommitCount(slug);
            if (count > 0) throw new LocalCommitsError(slug, count);
        }
        await Filesystem.rmdir({
            path: `repos/${slug}`,
            directory: Directory.Data,
            recursive: true,
        });
        await this.db.run("DELETE FROM editable_repos WHERE slug = ?", [slug]);
    }

    /**
     * Copies the Cache tree at `srcRel` to Documents at `dstRel`, every file
     * byte for byte: the extractor keeps its bookkeeping outside the tree,
     * so whatever the tree holds belongs to the repository.
     */
    private async _copyTree(srcRel: string, dstRel: string): Promise<void> {
        const stack: string[] = [""];
        while (stack.length > 0) {
            const rel = stack.pop()!;
            const fullSrc = rel ? `${srcRel}/${rel}` : srcRel;
            const fullDst = rel ? `${dstRel}/${rel}` : dstRel;
            await Filesystem.mkdir({
                path: fullDst,
                directory: Directory.Data,
                recursive: true,
            }).catch(() => {});
            const r = await Filesystem.readdir({
                path: fullSrc,
                directory: Directory.Cache,
            });
            for (const f of r.files) {
                const subRel = rel ? `${rel}/${f.name}` : f.name;
                if (f.type === "directory") {
                    stack.push(subRel);
                } else {
                    const data = (await Filesystem.readFile({
                        path: `${srcRel}/${subRel}`,
                        directory: Directory.Cache,
                    })).data as string; // base64
                    await Filesystem.writeFile({
                        path: `${dstRel}/${subRel}`,
                        directory: Directory.Data,
                        data,
                        recursive: true,
                    });
                }
            }
        }
    }

    private async _readBuildId(): Promise<string> {
        return readShippedBuildId();
    }
}
