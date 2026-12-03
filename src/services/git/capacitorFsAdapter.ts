import { Filesystem, Directory } from "@capacitor/filesystem";

/**
 * isomorphic-git expects a Node-fs-shaped object with promise-returning
 * methods. Each call maps onto @capacitor/filesystem.
 *
 * Paths from isomorphic-git are absolute-looking ("/repos/{slug}/foo");
 * the adapter strips the leading "/" and uses Directory.Data.
 *
 * Every rejection from Capacitor passes through toFsError, so callers see
 * the POSIX codes isomorphic-git branches on (ENOENT, EEXIST, ENOTEMPTY,
 * ENOTDIR) instead of the plugin's own "OS-PLUG-FILE-XXXX" codes.
 *
 * Symlinks are unsupported; readlink/symlink throw ENOSYS — none of the
 * targeted git ops (init, add, commit, status, diff, log, reset) need
 * them when the working tree contains no symlinks (which is the case for
 * source code repos in this project).
 */
export interface FsStat {
    type: "file" | "dir" | "symlink";
    mode: number;
    size: number;
    mtimeMs: number;
    ctimeMs: number;
    dev: number;
    ino: number;
    uid: number;
    gid: number;
    isFile: () => boolean;
    isDirectory: () => boolean;
    isSymbolicLink: () => boolean;
}

/**
 * Native codes of @capacitor/filesystem (Android and iOS share them)
 * mapped to the errno isomorphic-git expects:
 * 0008 "does not exist", 0010 "already exists", 0011 "missing parent
 * directory", 0012 "cannot delete directory with children".
 */
const CAPACITOR_CODE_TO_ERRNO: Record<string, string> = {
    "OS-PLUG-FILE-0008": "ENOENT",
    "OS-PLUG-FILE-0010": "EEXIST",
    "OS-PLUG-FILE-0011": "ENOENT",
    "OS-PLUG-FILE-0012": "ENOTEMPTY",
};

/**
 * Message fallbacks, checked in order, for rejections that carry no
 * recognised code: the web implementation throws plain Errors, and
 * code 0009 says "'readdir' not supported for files" when the path is
 * a file.
 */
const MESSAGE_TO_ERRNO: Array<[RegExp, string]> = [
    [/does not exist|doesn't exist|must exist|missing parent/i, "ENOENT"],
    [/already exist/i, "EEXIST"],
    [/not empty|with children/i, "ENOTEMPTY"],
    [/not a directory|not supported for files/i, "ENOTDIR"],
];

/**
 * Converts a Capacitor Filesystem rejection into an Error whose `code`
 * is a POSIX errno, keeping the original message (and the original
 * error as `cause`). A rejection that already carries an "E…" errno, or
 * that matches nothing above, is returned unchanged.
 */
export function toFsError(err: unknown): unknown {
    const e = err as { code?: unknown; message?: unknown } | null;
    const code = typeof e?.code === "string" ? e.code : "";
    if (/^E[A-Z]+$/.test(code)) return err;
    const message = typeof e?.message === "string" ? e.message : String(err);
    let errno = CAPACITOR_CODE_TO_ERRNO[code];
    if (!errno) {
        errno = MESSAGE_TO_ERRNO.find(([re]) => re.test(message))?.[1] ?? "";
    }
    if (!errno) return err;
    return Object.assign(new Error(message, { cause: err }), { code: errno });
}

/** Awaits `op` and rethrows its rejection through toFsError. */
async function call<T>(op: () => Promise<T>): Promise<T> {
    try {
        return await op();
    } catch (err) {
        throw toFsError(err);
    }
}

function strip(p: string): string {
    return p.replace(/^\/+/, "");
}

function bytesToBase64(bytes: Uint8Array): string {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

export const capacitorFsAdapter = {
    promises: {
        async readFile(
            path: string,
            opts?: string | { encoding?: string },
        ): Promise<Uint8Array | string> {
            const r = await call(() => Filesystem.readFile({
                path: strip(path),
                directory: Directory.Data,
            }));
            const data = r.data as string;
            // Node's readFile takes the encoding as an options object or as
            // a bare string; isomorphic-git uses both (the .gitignore reader
            // passes 'utf8'). Bytes answered to a string request reach the
            // caller as a Buffer, and the ignore rules parsed from it are
            // empty.
            const encoding = typeof opts === "string" ? opts : opts?.encoding;
            if (encoding === "utf8" || encoding === "utf-8") {
                return new TextDecoder().decode(base64ToBytes(data));
            }
            return base64ToBytes(data);
        },

        async writeFile(
            path: string,
            data: Uint8Array | string,
            _opts?: { encoding?: string; mode?: number },
        ): Promise<void> {
            const bytes = typeof data === "string"
                ? new TextEncoder().encode(data)
                : data;
            await call(() => Filesystem.writeFile({
                path: strip(path),
                directory: Directory.Data,
                data: bytesToBase64(bytes),
                recursive: true,
            }));
        },

        async unlink(path: string): Promise<void> {
            await call(() => Filesystem.deleteFile({
                path: strip(path),
                directory: Directory.Data,
            }));
        },

        async readdir(path: string): Promise<string[]> {
            const r = await call(() => Filesystem.readdir({
                path: strip(path),
                directory: Directory.Data,
            }));
            return r.files.map((f) => f.name);
        },

        async mkdir(path: string, opts?: { recursive?: boolean }): Promise<void> {
            await call(() => Filesystem.mkdir({
                path: strip(path),
                directory: Directory.Data,
                recursive: opts?.recursive ?? true,
            }));
        },

        async rmdir(path: string): Promise<void> {
            await call(() => Filesystem.rmdir({
                path: strip(path),
                directory: Directory.Data,
                recursive: true,
            }));
        },

        async stat(path: string): Promise<FsStat> {
            const r = await call(() => Filesystem.stat({
                path: strip(path),
                directory: Directory.Data,
            }));
            const isFile = r.type === "file";
            const isDir = r.type === "directory";
            return {
                type: isFile ? "file" : isDir ? "dir" : "symlink",
                mode: 0o644,
                size: r.size,
                mtimeMs: r.mtime,
                // git.add reads ctime for the index entry; Capacitor
                // omits it on old Android, where mtime stands in.
                ctimeMs: r.ctime ?? r.mtime,
                dev: 0,
                ino: 0,
                uid: 0,
                gid: 0,
                isFile: () => isFile,
                isDirectory: () => isDir,
                isSymbolicLink: () => false,
            };
        },

        async lstat(path: string): Promise<FsStat> {
            return this.stat(path);
        },

        async readlink(_path: string): Promise<string> {
            throw Object.assign(new Error("ENOSYS: symlinks unsupported"), { code: "ENOSYS" });
        },

        async symlink(_t: string, _p: string): Promise<void> {
            throw Object.assign(new Error("ENOSYS: symlinks unsupported"), { code: "ENOSYS" });
        },
    },
};
