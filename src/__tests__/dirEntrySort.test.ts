import { describe, it, expect, vi, afterEach } from "vitest";

const { mockFs } = vi.hoisted(() => ({ mockFs: { readdir: vi.fn(), readFile: vi.fn() } }));
vi.mock("@capacitor/filesystem", () => ({
    Filesystem: mockFs,
    Directory: { Cache: "CACHE", Data: "DATA" },
    Encoding: { UTF8: "utf8" },
}));

import { CodeService, sortDirEntries, type DirEntry } from "../services/codeService";
import { BundleCodeService } from "../services/bundleCodeService";
import { EditableCodeService } from "../services/editableCodeService";

const d = (name: string): DirEntry => ({ name, type: "dir", path: name });
const f = (name: string): DirEntry => ({ name, type: "file", path: name });

/** A listing in the order a filesystem or an index may hand it back. */
const MIXED: DirEntry[] = [
    f("tools.sh"), f("metadata.json"), d("ui"), f("DEBUG.md"), f("prefs.js"),
    d("Schemas"), f("_private.py"), d("locale"), f("README.md"), f(".gitignore"),
];
const SORTED_NAMES = [
    "locale", "Schemas", "ui",
    ".gitignore", "_private.py", "DEBUG.md", "metadata.json", "prefs.js", "README.md", "tools.sh",
];

afterEach(() => vi.unstubAllGlobals());

describe("sortDirEntries", () => {
    it("puts folders first, then files, each case-insensitive alphabetical", () => {
        expect(sortDirEntries(MIXED).map((e) => e.name)).toEqual(SORTED_NAMES);
    });

    it("breaks a case-only tie by exact name and leaves the input alone", () => {
        const input = [f("b"), f("B"), f("a")];
        expect(sortDirEntries(input).map((e) => e.name)).toEqual(["a", "B", "b"]);
        expect(input.map((e) => e.name)).toEqual(["b", "B", "a"]);
    });
});

describe("every Code reader lists a directory in the same order", () => {
    it("CodeService, over SSH", async () => {
        const svc = new CodeService();
        (svc as unknown as { collect: unknown }).collect = vi.fn(async () => ({
            lines: MIXED.map((e) => `${e.type === "dir" ? "d" : "f"}:${e.name}`),
        }));
        const entries = await svc.listDir("/repo");
        expect(entries.map((e) => e.name)).toEqual(SORTED_NAMES);
        expect(entries[0].path).toBe("/repo/locale");
    });

    it("BundleCodeService, from the bundle or archive index", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => ({
            ok: true,
            json: async () => MIXED.map((e) => ({ path: e.name, type: e.type })),
        })));
        const svc = new BundleCodeService();
        expect((await svc.listDir("")).map((e) => e.name)).toEqual(SORTED_NAMES);
    });

    it("EditableCodeService, from the working copy", async () => {
        mockFs.readdir.mockResolvedValue({
            files: [{ name: ".git", type: "directory" }, ...MIXED.map((e) => ({
                name: e.name, type: e.type === "dir" ? "directory" : "file",
            }))],
        });
        const svc = new EditableCodeService("foo", {} as never);
        expect((await svc.listDir("")).map((e) => e.name)).toEqual(SORTED_NAMES);
    });
});
