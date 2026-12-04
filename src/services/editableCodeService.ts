import { Filesystem, Directory } from "@capacitor/filesystem";
import { createTwoFilesPatch } from "diff";
import { capacitorFsAdapter } from "./git/capacitorFsAdapter";
import { loadIsomorphicGit } from "./git/loadIsomorphicGit";
import { GitStatus, GitCommit } from "../models/gitTypes";
import { DirEntry, sortDirEntries } from "./codeService";
import { DbLike, RepoNotEditableError, isEditableSlug } from "./editableRepoStore";

/**
 * Read-write access to a promoted repository: the Documents copy under
 * Directory.Data repos/{slug} and its git history.
 *
 * Writes, deletions and commits first check that the slug still has an
 * editable_repos row and reject with RepoNotEditableError otherwise; a
 * commit then records its SHA as the row's head_sha.
 */
export class EditableCodeService {
    private readonly _docsBase: string;

    constructor(
        public readonly slug: string,
        private readonly db: DbLike,
    ) {
        this._docsBase = `repos/${slug}`;
    }

    private async _assertEditable(): Promise<void> {
        if (!(await isEditableSlug(this.db, this.slug))) {
            throw new RepoNotEditableError(this.slug);
        }
    }

    /** Lists a directory of the working copy, without .git, in sortDirEntries order. */
    async listDir(dirPath: string): Promise<DirEntry[]> {
        const path = dirPath ? `${this._docsBase}/${dirPath}` : this._docsBase;
        const r = await Filesystem.readdir({ path, directory: Directory.Data });
        return sortDirEntries(r.files
            .filter((f) => f.name !== ".git")
            .map((f): DirEntry => ({
                name: f.name,
                type: f.type === "directory" ? "dir" : "file",
                path: dirPath ? `${dirPath}/${f.name}` : f.name,
            })));
    }

    async readFile(filepath: string): Promise<string> {
        const r = await Filesystem.readFile({
            path: `${this._docsBase}/${filepath}`,
            directory: Directory.Data,
        });
        const data = r.data as string;
        return new TextDecoder().decode(_b64ToBytes(data));
    }

    async writeFile(filepath: string, content: string): Promise<void> {
        await this._assertEditable();
        const bytes = new TextEncoder().encode(content);
        await Filesystem.writeFile({
            path: `${this._docsBase}/${filepath}`,
            directory: Directory.Data,
            data: _bytesToB64(bytes),
            recursive: true,
        });
    }

    async deleteFile(filepath: string): Promise<void> {
        await this._assertEditable();
        await Filesystem.deleteFile({
            path: `${this._docsBase}/${filepath}`,
            directory: Directory.Data,
        });
    }

    async status(): Promise<GitStatus> {
        const git = await loadIsomorphicGit();
        const matrix = await git.statusMatrix({
            fs: capacitorFsAdapter,
            dir: `/${this._docsBase}`,
        });
        const status: GitStatus = { modified: [], untracked: [], staged: [], deleted: [] };
        for (const [filepath, head, wd, stage] of matrix) {
            if (head === 0 && wd === 2) status.untracked.push(filepath);
            else if (head === 1 && wd === 0) status.deleted.push(filepath);
            else if (head === 1 && wd === 2 && stage === 2) status.staged.push(filepath);
            else if (head === 1 && wd === 2) status.modified.push(filepath);
        }
        return status;
    }

    async diff(filepath?: string): Promise<string> {
        // isomorphic-git doesn't have a built-in unified diff; we compute it
        // from headTree vs workdir manually for the requested file (or all).
        const git = await loadIsomorphicGit();
        const status = await this.status();
        const targets = filepath
            ? [filepath]
            : [...status.modified, ...status.staged, ...status.deleted, ...status.untracked];

        const out: string[] = [];
        for (const fp of targets) {
            try {
                const headOid = await git.resolveRef({
                    fs: capacitorFsAdapter,
                    dir: `/${this._docsBase}`,
                    ref: "HEAD",
                });
                const headBlob = await git.readBlob({
                    fs: capacitorFsAdapter,
                    dir: `/${this._docsBase}`,
                    oid: headOid,
                    filepath: fp,
                }).then((b) => new TextDecoder().decode(b.blob)).catch(() => "");
                const workBlob = await this.readFile(fp).catch(() => "");
                if (headBlob !== workBlob) {
                    // Real Myers-style unified diff via the `diff` npm package.
                    const patch = createTwoFilesPatch(
                        `a/${fp}`, `b/${fp}`, headBlob, workBlob, "", "",
                        { context: 3 },
                    );
                    // createTwoFilesPatch opens with a "===" separator (and an
                    // "Index:" line in some versions of `diff`): everything
                    // before the "--- " header goes, the "--- / +++" pair and
                    // the hunks stay.
                    const lines = patch.split("\n");
                    const start = lines.findIndex((l) => l.startsWith("--- "));
                    out.push(lines.slice(Math.max(start, 0)).join("\n"));
                }
            } catch { /* ignore per-file errors */ }
        }
        return out.join("\n");
    }

    async log(opts?: { limit?: number }): Promise<GitCommit[]> {
        const git = await loadIsomorphicGit();
        const log = await git.log({
            fs: capacitorFsAdapter,
            dir: `/${this._docsBase}`,
            depth: opts?.limit ?? 50,
        });
        return log.map((e) => ({
            sha: e.oid,
            message: e.commit.message.trim(),
            author: { name: e.commit.author.name, email: e.commit.author.email },
            date: new Date(e.commit.author.timestamp * 1000).toISOString(),
            parentShas: e.commit.parent ?? [],
        }));
    }

    async commit(message: string): Promise<string> {
        await this._assertEditable();
        const git = await loadIsomorphicGit();
        await git.add({
            fs: capacitorFsAdapter,
            dir: `/${this._docsBase}`,
            filepath: ".",
        });
        const sha = await git.commit({
            fs: capacitorFsAdapter,
            dir: `/${this._docsBase}`,
            message,
            author: { name: "ERPLibre Mobile", email: "app@local" },
        });
        await this.db.run(
            "UPDATE editable_repos SET head_sha = ? WHERE slug = ?",
            [sha, this.slug],
        );
        return sha;
    }

    async resetFile(filepath: string): Promise<void> {
        const git = await loadIsomorphicGit();
        await git.checkout({
            fs: capacitorFsAdapter,
            dir: `/${this._docsBase}`,
            ref: "HEAD",
            filepaths: [filepath],
            force: true,
        });
    }

    async resetAll(): Promise<void> {
        const git = await loadIsomorphicGit();
        await git.checkout({
            fs: capacitorFsAdapter,
            dir: `/${this._docsBase}`,
            ref: "HEAD",
            force: true,
        });
        // Drop untracked files manually.
        const status = await this.status();
        for (const fp of status.untracked) {
            await this.deleteFile(fp).catch(() => {});
        }
    }
}

function _bytesToB64(bytes: Uint8Array): string {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}
function _b64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

