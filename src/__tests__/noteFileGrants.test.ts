import { describe, it, expect, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import type { Note, NoteEntry } from "../models/note";
import { referencedUris, releaseUnusedGrants, unusedGrants } from "../services/note/noteFileGrants";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const VIDEO = "content://com.example.docs/document/primary%3AMovies%2FVID_20260101120000.mp4";
const DOC = "content://com.example.docs/document/42";
const OTHER = "content://com.example.docs/document/77";
const TREE = "content://com.example.docs/tree/primary%3AMusic%2FExample";

function note(id: string, entries: NoteEntry[]): Note {
    return { id, title: id, done: false, archived: false, pinned: false, tags: [], entries };
}

function entry(id: string, type: NoteEntry["type"], params: Record<string, unknown>): NoteEntry {
    return { id, type, params: params as any };
}

describe("referencedUris", () => {
    it("collects path and originalUri of every entry, content:// only", () => {
        const notes = [
            note("n1", [
                entry("e1", "video", { path: VIDEO, linked: true }),
                entry("e2", "file", { path: "notes/n1/e2.pdf", originalUri: DOC, copiedAt: "2026-01-01T12:00:00Z" }),
                entry("e3", "text", { text: "x", readonly: false }),
                entry("e4", "audio", { path: "audio/n1/e4.m4a" }),
            ]),
        ];
        expect([...referencedUris(notes)].sort()).toEqual([DOC, VIDEO].sort());
    });
});

describe("unusedGrants", () => {
    it("keeps a URI an entry links", () => {
        const notes = [note("n1", [entry("e1", "video", { path: VIDEO, linked: true })])];
        expect(unusedGrants(notes, [VIDEO])).toEqual([]);
    });

    it("keeps a URI kept as originalUri of a copied entry", () => {
        const notes = [note("n1", [
            entry("e1", "file", { path: "notes/n1/e1.pdf", originalUri: DOC, copiedAt: "2026-01-01T12:00:00Z" }),
        ])];
        expect(unusedGrants(notes, [DOC])).toEqual([]);
    });

    it("a URI another note links is kept", () => {
        const notes = [
            note("n1", [entry("e1", "file", { path: OTHER, linked: true })]),
            note("n2", [entry("e2", "file", { path: DOC, linked: true })]),
        ];
        expect(unusedGrants(notes, [DOC, OTHER])).toEqual([]);
    });

    it("releases a URI no entry references", () => {
        const notes = [note("n1", [entry("e1", "file", { path: DOC, linked: true })])];
        expect(unusedGrants(notes, [OTHER, DOC, VIDEO])).toEqual([OTHER, VIDEO]);
    });

    it("compares URIs as stored, percent-encoding included", () => {
        const decoded = "content://com.example.docs/document/primary:Movies/VID_20260101120000.mp4";
        const notes = [note("n1", [entry("e1", "video", { path: VIDEO, linked: true })])];
        expect(unusedGrants(notes, [VIDEO, decoded])).toEqual([decoded]);
    });

    it("unusedGrants leaves out the kept URIs", () => {
        expect(unusedGrants([], [TREE, DOC], [TREE])).toEqual([DOC]);
    });
});

describe("releaseUnusedGrants", () => {
    function io(granted: string[], notes: Note[] | Error, failing: string[] = [], kept: string[] | Error = []) {
        const calls: string[] = [];
        const released: string[] = [];
        return {
            calls,
            released,
            persisted: vi.fn(async () => { calls.push("persisted"); return { uris: granted }; }),
            notes: vi.fn(async () => {
                calls.push("notes");
                if (notes instanceof Error) throw notes;
                return notes;
            }),
            kept: vi.fn(async () => {
                calls.push("kept");
                if (kept instanceof Error) throw kept;
                return kept;
            }),
            release: vi.fn(async (o: { uri: string }) => {
                calls.push("release");
                if (failing.includes(o.uri)) throw new Error("release refused");
                released.push(o.uri);
            }),
        };
    }

    it("reads the grants, then the notes, then the library roots", async () => {
        const deps = io([OTHER], [note("n1", [entry("e1", "file", { path: DOC, linked: true })])]);
        await expect(releaseUnusedGrants(deps)).resolves.toBe(1);
        expect(deps.calls).toEqual(["persisted", "notes", "kept", "release"]);
        expect(deps.released).toEqual([OTHER]);
    });

    it("does nothing when the notes cannot be read", async () => {
        const deps = io([OTHER], new Error("db closed"));
        await expect(releaseUnusedGrants(deps)).resolves.toBe(0);
        expect(deps.release).not.toHaveBeenCalled();
    });

    it("does nothing when the grants cannot be read", async () => {
        const deps = io([OTHER], []);
        deps.persisted.mockRejectedValueOnce(new Error("not implemented"));
        await expect(releaseUnusedGrants(deps)).resolves.toBe(0);
        expect(deps.notes).not.toHaveBeenCalled();
        expect(deps.release).not.toHaveBeenCalled();
    });

    it("keeps a library root's tree grant that no note references", async () => {
        const deps = io([TREE, OTHER], [], [], [TREE]);
        await expect(releaseUnusedGrants(deps)).resolves.toBe(1);
        expect(deps.released).toEqual([OTHER]);
    });

    it("releases nothing when the library roots cannot be read", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const deps = io([TREE, OTHER], [], [], new Error("no table"));
        await expect(releaseUnusedGrants(deps)).resolves.toBe(0);
        expect(deps.release).not.toHaveBeenCalled();
        warn.mockRestore();
    });

    it("a release that rejects does not stop the others", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const deps = io([DOC, OTHER, VIDEO], [], [OTHER]);
        await expect(releaseUnusedGrants(deps)).resolves.toBe(2);
        expect(deps.released).toEqual([DOC, VIDEO]);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
});

describe("persistable grant takers", () => {
    function javaFiles(dir: string): string[] {
        return readdirSync(dir).flatMap((name) => {
            const p = join(dir, name);
            return statSync(p).isDirectory() ? javaFiles(p) : p.endsWith(".java") ? [p] : [];
        });
    }

    // releaseUnusedGrants releases every grant no note entry references and
    // kept does not list: another taker must hand its URIs to kept first
    it("NoteFilePlugin and MediaLibraryPlugin are the only takers of persistable grants", () => {
        const src = resolve(ROOT, "android/app/src/main/java");
        const takers = javaFiles(src)
            .filter((p) => readFileSync(p, "utf8").includes("takePersistableUriPermission"))
            .map((p) => relative(ROOT, p));
        expect(takers.sort()).toEqual([
            "android/app/src/main/java/ca/erplibre/home/media/MediaLibraryPlugin.java",
            "android/app/src/main/java/ca/erplibre/home/notefile/NoteFilePlugin.java",
        ]);
    });

    it("app.ts hands the library roots to releaseUnusedGrants", () => {
        const app = readFileSync(resolve(ROOT, "src/js/app.ts"), "utf8");
        const start = app.indexOf("releaseUnusedGrants({");
        expect(start).toBeGreaterThanOrEqual(0);
        const call = app.slice(start, app.indexOf("})", start));
        expect(call).toContain("kept: () => mediaLibraryStore.safRootUris()");
    });
});
