import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// getRepoFs opens the Cache or Data copy of a repo, getEditableRepoFs
// the Data copy of a slug; here they hand back whatever reader the test
// put in `readOnlyFs` and `editableFs`.
const { factory } = vi.hoisted(() => ({
    factory: { readOnlyFs: null as unknown, editableFs: null as unknown },
}));
vi.mock("../services/repoFsFactory", () => ({
    getRepoFs: vi.fn(async () => factory.readOnlyFs),
    getEditableRepoFs: vi.fn(async () => factory.editableFs),
}));
import { getEditableRepoFs } from "../services/repoFsFactory";

import { OptionsCodeComponent } from "../components/options/code/options_code_component";

const PROJECT = { slug: "foo", name: "foo", revision: "main", path: "foo", fileCount: 1 };

/** A reader over an in-memory tree: path → content. */
function reader(files: Record<string, string>) {
    return {
        listDir: vi.fn(async () => Object.keys(files).map((p) => ({ name: p, type: "file", path: p }))),
        readFile: vi.fn(async (p: string) => {
            if (!(p in files)) throw new Error(`no such file ${p}`);
            return files[p];
        }),
    };
}

function stubGlobals(confirm: (msg: string) => boolean, manifest?: unknown[]) {
    const store: Record<string, string> = { app_lang: "en" };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
    vi.stubGlobal("window", { location: { search: "" }, confirm: vi.fn(confirm) });
    vi.stubGlobal("fetch", manifest
        ? vi.fn(async () => new Response(JSON.stringify(manifest)))
        : vi.fn().mockRejectedValue(new Error("offline")));
}

/**
 * A Code component browsing the promoted repo "foo" on the Files tab. The
 * Owl mock leaves lifecycle hooks inert, so setup() runs by hand.
 */
async function make(opts: { dirty?: boolean; commits?: number; confirm?: boolean } = {}) {
    stubGlobals(() => opts.confirm ?? true);
    const repoEditService = {
        hasUncommittedChanges: vi.fn().mockResolvedValue(opts.dirty ?? false),
        localCommitCount: vi.fn().mockResolvedValue(opts.commits ?? 0),
        unpromote: vi.fn().mockResolvedValue(undefined),
    };
    const c = new (OptionsCodeComponent as any)();
    c.env = { serverService: { getServers: async () => [] }, repoEditService };
    await c.setup();
    Object.assign(c.state, {
        phase: "browser", mode: "ssh-url", tab: "files",
        isEditable: true, currentSlug: "foo", manifestProjects: [PROJECT],
    });
    return { c, repoEditService, confirm: (globalThis as any).window.confirm as ReturnType<typeof vi.fn> };
}

afterEach(() => vi.unstubAllGlobals());

describe("Code tool: leaving edit mode", () => {
    beforeEach(() => { factory.readOnlyFs = reader({}); });

    it("asks nothing when neither commits nor edits would be lost", async () => {
        const { c, repoEditService, confirm } = await make();
        await c.onUnpromote();
        expect(confirm).not.toHaveBeenCalled();
        expect(repoEditService.unpromote).toHaveBeenCalledWith("foo", { force: false });
        expect(c.state.isEditable).toBe(false);
    });

    it("names the local commits that would be lost, and keeps them on refusal", async () => {
        const { c, repoEditService, confirm } = await make({ commits: 2, confirm: false });
        await c.onUnpromote();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm.mock.calls[0][0]).toBe("Leave edit mode? 2 local commits will be lost.");
        expect(repoEditService.unpromote).not.toHaveBeenCalled();
        expect(c.state.isEditable).toBe(true);
    });

    it("asks one question naming both commits and uncommitted edits, then forces", async () => {
        const { c, repoEditService, confirm } = await make({ dirty: true, commits: 1 });
        await c.onUnpromote();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm.mock.calls[0][0])
            .toBe("Leave edit mode? 1 local commit and all uncommitted changes will be lost.");
        expect(repoEditService.unpromote).toHaveBeenCalledWith("foo", { force: true });
    });

    it("keeps the uncommitted-edits question when there are no commits", async () => {
        const { c, repoEditService, confirm } = await make({ dirty: true });
        await c.onUnpromote();
        expect(confirm.mock.calls[0][0]).toBe("Leave edit mode? All uncommitted changes will be lost.");
        expect(repoEditService.unpromote).toHaveBeenCalledWith("foo", { force: true });
    });
});

describe("Code tool: resetting to a new baseline", () => {
    beforeEach(() => { factory.readOnlyFs = reader({}); });

    /** The promoted repo "foo", shipped again under a newer build_id. */
    async function drifted(opts: { dirty?: boolean; commits?: number; confirm?: boolean }) {
        const made = await make(opts);
        const repoEditService = Object.assign(made.repoEditService, {
            promoteToEditable: vi.fn().mockResolvedValue(undefined),
            getEditableMeta: vi.fn().mockResolvedValue({ build_id: "new-build" }),
            getShippedBuildId: vi.fn().mockResolvedValue("new-build"),
        });
        Object.assign(made.c.state, { currentArchiveUrl: "/repos/foo.tar.gz", baselineMismatch: true });
        return { ...made, repoEditService };
    }

    it("names the local commits it would delete, and keeps them on refusal", async () => {
        const { c, repoEditService, confirm } = await drifted({ commits: 3, confirm: false });
        await c.onRepromoteBaseline();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm.mock.calls[0][0])
            .toBe("Reset this repo to the new baseline? 3 local commits will be lost.");
        expect(repoEditService.unpromote).not.toHaveBeenCalled();
        expect(repoEditService.promoteToEditable).not.toHaveBeenCalled();
        expect(c.state.isEditable).toBe(true);
    });

    it("names commits and uncommitted edits in one question, then re-promotes", async () => {
        const { c, repoEditService, confirm } = await drifted({ dirty: true, commits: 1 });
        await c.onRepromoteBaseline();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm.mock.calls[0][0]).toBe(
            "Reset this repo to the new baseline? 1 local commit and all uncommitted changes will be lost.",
        );
        expect(repoEditService.unpromote).toHaveBeenCalledWith("foo", { force: true });
        expect(repoEditService.promoteToEditable).toHaveBeenCalledWith("foo", "/repos/foo.tar.gz");
        expect(c.state.isEditable).toBe(true);
        expect(c.state.baselineMismatch).toBe(false);
    });

    it("asks about uncommitted edits alone, without advising a commit", async () => {
        const { c, confirm } = await drifted({ dirty: true });
        await c.onRepromoteBaseline();
        expect(confirm.mock.calls[0][0])
            .toBe("Reset this repo to the new baseline? All uncommitted changes will be lost.");
    });

    // The question keys sit in tables, out of reach of the i18n key scan:
    // every variant of both actions must resolve to a translation, in both
    // languages, with its count filled in.
    it("every variant of both questions is translated", async () => {
        // Every variant of one action opens on the same question.
        const openings = new Map<string, Set<string>>();
        for (const lang of ["en", "fr"]) {
            for (const [dirty, commits] of [[true, 0], [false, 1], [false, 2], [true, 1], [true, 2]] as const) {
                for (const action of ["onUnpromote", "onRepromoteBaseline"]) {
                    const { c, confirm } = await drifted({ dirty, commits, confirm: false });
                    localStorage.setItem("app_lang", lang);
                    await c[action]();
                    const question = confirm.mock.calls[0][0] as string;
                    expect(question, `${lang} ${action} ${dirty} ${commits}`).not.toMatch(/^dialog\./);
                    expect(question.includes(String(commits)), question).toBe(commits > 0);
                    const key = `${lang} ${action}`;
                    openings.set(key, (openings.get(key) ?? new Set()).add(question.split("?")[0]));
                }
            }
        }
        for (const [key, set] of openings) expect([...set], key).toHaveLength(1);
    });

    it("asks nothing when the copy holds nothing of the user's", async () => {
        const { c, repoEditService, confirm } = await drifted({});
        await c.onRepromoteBaseline();
        expect(confirm).not.toHaveBeenCalled();
        expect(repoEditService.unpromote).toHaveBeenCalledWith("foo", { force: false });
        expect(repoEditService.promoteToEditable).toHaveBeenCalledTimes(1);
    });
});

/** The editable copy: a reader plus the git calls the Git tab makes. */
function editable(files: Record<string, string>, committed: Record<string, string>) {
    return {
        ...reader(files),
        status: vi.fn(async () => ({ modified: [], untracked: [], staged: [], deleted: [] })),
        log: vi.fn(async () => []),
        diff: vi.fn(async () => ""),
        resetFile: vi.fn(async (p: string) => { files[p] = committed[p]; }),
        resetAll: vi.fn(async () => {
            for (const p of Object.keys(files)) {
                if (p in committed) files[p] = committed[p];
                else delete files[p];
            }
        }),
    };
}

/**
 * A Code component on the setup screen, after an update: the shipped
 * manifest lists `manifest`, editable_repos holds `editable`.
 */
async function setupAfterUpdate(opts: { manifest?: unknown[]; editable: string[] }) {
    stubGlobals(() => true, opts.manifest);
    const repoEditService = {
        listEditableSlugs: vi.fn().mockResolvedValue(opts.editable),
        hasUncommittedChanges: vi.fn().mockResolvedValue(false),
        localCommitCount: vi.fn().mockResolvedValue(0),
        unpromote: vi.fn().mockResolvedValue(undefined),
        getEditableMeta: vi.fn().mockResolvedValue({ build_id: "older-build" }),
        getShippedBuildId: vi.fn().mockResolvedValue("new-build"),
    };
    const repoExtractorService = { onProgress: () => () => {}, pruneExcept: vi.fn().mockResolvedValue([]) };
    const c = new (OptionsCodeComponent as any)();
    c.env = { serverService: { getServers: async () => [] }, repoEditService, repoExtractorService };
    await c.setup();
    c.state.mode = "ssh-url";
    return { c, repoEditService, repoExtractorService };
}

describe("Code tool: editable repositories the shipped manifest no longer lists", () => {
    beforeEach(() => { factory.editableFs = editable({ "a.txt": "edited\n" }, {}); });

    it("lists them in the Git URL setup, and only them", async () => {
        const { c } = await setupAfterUpdate({ manifest: [PROJECT], editable: ["foo", "gone"] });
        expect(c.state.orphanSlugs).toEqual(["gone"]);
    });

    it("connects to one in edit mode from its Data copy, without a re-promotion offer", async () => {
        const { c } = await setupAfterUpdate({ manifest: [PROJECT], editable: ["gone"] });
        c.onOrphanClick("gone");
        expect(c.connectDisabled).toBe(false);
        expect(c.selectedProjectName).toBe("gone");
        await c.onConnect();
        expect(c.state.error).toBe("");
        expect(getEditableRepoFs).toHaveBeenCalledWith("gone", c.env.repoEditService);
        expect(c.state.phase).toBe("browser");
        expect(c.state.isEditable).toBe(true);
        expect(c.state.currentSlug).toBe("gone");
        expect(c.state.baselineMismatch).toBe(false);
        expect(c.state.dirEntries.map((e: { path: string }) => e.path)).toEqual(["a.txt"]);
    });

    it("leaving edit mode deletes it through the usual question, then returns to the setup", async () => {
        const { c, repoEditService } = await setupAfterUpdate({ manifest: [PROJECT], editable: ["gone"] });
        repoEditService.localCommitCount.mockResolvedValue(1);
        c.onOrphanClick("gone");
        await c.onConnect();
        repoEditService.listEditableSlugs.mockResolvedValue([]);
        await c.onUnpromote();
        const confirm = (globalThis as any).window.confirm;
        expect(confirm.mock.calls[0][0]).toBe("Leave edit mode? 1 local commit will be lost.");
        expect(repoEditService.unpromote).toHaveBeenCalledWith("gone", { force: true });
        expect(c.state.phase).toBe("setup");
        expect(c.state.error).toBe("");
        expect(c.state.orphanSlugs).toEqual([]);
    });

    it("prunes the Cache extractions of unlisted slugs once the manifest is loaded", async () => {
        const { repoExtractorService } = await setupAfterUpdate({ manifest: [PROJECT], editable: [] });
        expect(repoExtractorService.pruneExcept).toHaveBeenCalledWith(["foo"]);
    });

    it("prunes nothing when the manifest could not be read", async () => {
        const { repoExtractorService } = await setupAfterUpdate({ editable: [] });
        expect(repoExtractorService.pruneExcept).not.toHaveBeenCalled();
    });

    it("renders the section from its translations", () => {
        const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
        const component = readFileSync(
            resolve(SRC, "components/options/code/options_code_component.ts"), "utf-8",
        );
        expect(component).toMatch(/t-if="state\.orphanSlugs\.length > 0"/);
        expect(component).toContain("t('label.orphan_repos')");
        expect(component).toContain("t('hint.orphan_repos')");
        expect(component).toMatch(/t-on-click="\(\) => this\.onOrphanClick\(slug\)"/);
    });
});

describe("Code tool: re-extraction", () => {
    it("counts the project's files as the progress total", async () => {
        factory.readOnlyFs = reader({});
        const { c } = await make();
        const forceReextract = vi.fn().mockResolvedValue("repos/foo/tree");
        c.env.repoExtractorService = { forceReextract };
        Object.assign(c.state, {
            isEditable: false, currentArchiveUrl: "/repos/foo.tar.gz",
            manifestProjects: [{ ...PROJECT, fileCount: 190 }],
        });
        await c.onReextract();
        expect(forceReextract).toHaveBeenCalledWith("foo", "/repos/foo.tar.gz", { total: 190 });
    });
});

describe("Code tool: the open file follows the working copy", () => {
    async function openIn(files: Record<string, string>, committed: Record<string, string>, open: string) {
        const ctx = await make();
        ctx.c._repoFs = editable(files, committed);
        await ctx.c.onEntryClick({ type: "file", name: open, path: open });
        // A line left open in the editor, holding the content about to go.
        ctx.c.state.editingLineIndex = 0;
        ctx.c.state.editLineValue = ctx.c.state.fileLines[0];
        return ctx;
    }

    it("↶ on a file reloads its lines and cancels the line being edited", async () => {
        const { c } = await openIn({ "a.txt": "edited\n" }, { "a.txt": "committed\n" }, "a.txt");
        expect(c.state.fileLines).toEqual(["edited"]);
        await c.onEditGitResetFile("a.txt");
        expect(c.state.fileLines).toEqual(["committed"]);
        expect(c.state.editingLineIndex).toBe(-1);
        expect(c.state.editLineValue).toBe("");
    });

    it("discard all reloads the open file, and closes one that no longer exists", async () => {
        const files = { "a.txt": "edited\n", "new.txt": "untracked\n" };
        const { c } = await openIn(files, { "a.txt": "committed\n" }, "a.txt");
        await c.onEditGitResetAll();
        expect(c.state.fileLines).toEqual(["committed"]);

        files["new.txt"] = "untracked\n";
        await c.onEntryClick({ type: "file", name: "new.txt", path: "new.txt" });
        await c.onEditGitResetAll();
        expect(c.state.currentFilePath).toBe("");
        expect(c.state.fileLines).toEqual([]);
        expect(c.state.error).toBe("");
    });

    it("leaving edit mode shows the open file as shipped", async () => {
        factory.readOnlyFs = reader({ "a.txt": "shipped\n" });
        const { c } = await openIn({ "a.txt": "edited\n" }, { "a.txt": "edited\n" }, "a.txt");
        await c.onUnpromote();
        expect(c.state.isEditable).toBe(false);
        expect(c.state.fileLines).toEqual(["shipped"]);
        expect(c.state.editingLineIndex).toBe(-1);
    });

    it("leaving edit mode closes a file the shipped copy does not have", async () => {
        factory.readOnlyFs = reader({});
        const { c } = await openIn({ "a.txt": "edited\n" }, { "a.txt": "edited\n" }, "a.txt");
        await c.onUnpromote();
        expect(c.state.currentFilePath).toBe("");
        expect(c.state.error).toBe("");
    });
});

describe("Code tool: the view while and after leaving edit mode", () => {
    it("leaving from the Git tab lands on the Files tab with the shipped tree", async () => {
        factory.readOnlyFs = reader({ "a.txt": "shipped\n" });
        const { c } = await make();
        c.state.tab = "git";
        await c.onUnpromote();
        expect(c.state.tab).toBe("files");
        expect(c.state.dirEntries.map((e: { path: string }) => e.path)).toEqual(["a.txt"]);
    });

    it("is busy from the click until the view is read-only, and ignores a second click", async () => {
        factory.readOnlyFs = reader({});
        const { c, repoEditService } = await make();
        let finish!: () => void;
        repoEditService.unpromote.mockReturnValue(new Promise<void>((r) => { finish = r; }));
        expect(c.state.unpromoting).toBe(false);
        const leaving = c.onUnpromote();
        expect(c.state.unpromoting).toBe(true);
        await vi.waitFor(() => expect(repoEditService.unpromote).toHaveBeenCalled());
        await c.onUnpromote();
        expect(repoEditService.hasUncommittedChanges).toHaveBeenCalledTimes(1);
        finish();
        await leaving;
        expect(c.state.unpromoting).toBe(false);
        expect(c.state.isEditable).toBe(false);
    });

    it("clears the busy state when the user keeps edit mode", async () => {
        const { c } = await make({ dirty: true, confirm: false });
        await c.onUnpromote();
        expect(c.state.unpromoting).toBe(false);
        expect(c.state.isEditable).toBe(true);
    });

    // Templates are not rendered in this suite: the binding is read from source.
    it("shows the busy label on the disabled exit button", () => {
        const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),
            "../components/options/code/options_code_component.ts"), "utf-8");
        const button = src.slice(src.indexOf('code__btn--unpromote"'), src.indexOf("button.exit_editing"));
        expect(button).toMatch(/t-att-disabled="state\.unpromoting/);
        expect(button).toMatch(/t-if="state\.unpromoting"><t t-esc="t\('button\.unpromoting'\)"/);
    });
});

describe("Code tool: browser header", () => {
    it("shortens a commit-hash revision so the access label stays visible", async () => {
        const { c } = await make();
        c.state.currentBranch = "0123456789abcdef0123456789abcdef01234567";
        expect(c.branchLabel).toBe(`0123456789ab ${c.t("label.editing_paren")}`);
        c.state.currentBranch = "main";
        expect(c.branchLabel).toBe(`main ${c.t("label.editing_paren")}`);
    });

    it("disables Disconnect while a promotion, an exit or a re-extraction runs", () => {
        const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),
            "../components/options/code/options_code_component.ts"), "utf-8");
        expect(src).toMatch(
            /code__btn--disconnect"\s+t-att-disabled="state\.unpromoting or state\.promoting or state\.reextracting"/,
        );
    });
});

describe("Code tool: state left behind by edit mode", () => {
    beforeEach(() => { factory.readOnlyFs = reader({}); });

    it("leaving edit mode hides the stale-baseline warning", async () => {
        const { c } = await make();
        Object.assign(c.state, {
            currentArchiveUrl: "/repos/foo.tar.gz", baselineMismatch: true,
            promotedBuildId: "old-build", shippedBuildId: "new-build",
        });
        await c.onUnpromote();
        expect(c.state.isEditable).toBe(false);
        expect(c.state.baselineMismatch).toBe(false);
        expect(c.state.promotedBuildId).toBe("");
    });

    const DONE = { written: 190, total: 190 };

    it("hides the extraction bar once leaving edit mode is over", async () => {
        const { c } = await make();
        c.state.extractProgress = { ...DONE };
        await c.onUnpromote();
        expect(c.state.extractProgress).toEqual({ written: 0, total: 0 });
    });

    it("hides the extraction bar once a promotion is over, failed or not", async () => {
        const { c, repoEditService } = await make();
        Object.assign(repoEditService, {
            promoteToEditable: vi.fn().mockRejectedValue(new Error("disk full")),
        });
        Object.assign(c.state, { isEditable: false, currentArchiveUrl: "/repos/foo.tar.gz" });
        c.state.extractProgress = { ...DONE };
        await c.onPromoteEdit();
        expect(c.state.error).toContain("disk full");
        expect(c.state.extractProgress).toEqual({ written: 0, total: 0 });
    });

    it("Disconnect hides the extraction bar", async () => {
        const { c } = await make();
        c.state.extractProgress = { ...DONE };
        await c.onDisconnect();
        expect(c.state.extractProgress).toEqual({ written: 0, total: 0 });
    });
});

describe("Code tool: the chosen mode", () => {
    async function fresh(store: Record<string, string>) {
        vi.stubGlobal("localStorage", {
            getItem: (k: string) => store[k] ?? null,
            setItem: (k: string, v: string) => { store[k] = v; },
            removeItem: (k: string) => { delete store[k]; },
        });
        vi.stubGlobal("window", { location: { search: "" }, confirm: vi.fn() });
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
        const c = new (OptionsCodeComponent as any)();
        c.env = { serverService: { getServers: async () => [] }, repoEditService: { listEditableSlugs: async () => [] } };
        await c.setup();
        return c;
    }

    it("is remembered from one opening of the tool to the next", async () => {
        const store: Record<string, string> = { app_lang: "en" };
        const first = await fresh(store);
        expect(first.state.mode).toBe("bundle");
        first.onModeChange("ssh-url");
        const second = await fresh(store);
        expect(second.state.mode).toBe("ssh-url");
    });

    it("falls back to the bundle mode on an unknown stored value", async () => {
        const c = await fresh({ app_lang: "en", "options.code.mode": "ftp" });
        expect(c.state.mode).toBe("bundle");
    });
});
