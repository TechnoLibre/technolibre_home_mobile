import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// getRepoFs opens the Cache or Documents copy of a repo; here it hands back
// whatever reader the test put in `readOnlyFs`.
const { factory } = vi.hoisted(() => ({
    factory: { readOnlyFs: null as unknown },
}));
vi.mock("../services/repoFsFactory", () => ({
    getRepoFs: vi.fn(async () => factory.readOnlyFs),
}));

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

function stubGlobals(confirm: (msg: string) => boolean) {
    const store: Record<string, string> = { app_lang: "en" };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
    vi.stubGlobal("window", { location: { search: "" }, confirm: vi.fn(confirm) });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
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
