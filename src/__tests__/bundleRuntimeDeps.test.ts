import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Source scans that pin how the bundle runtime is wired: which
 * dependencies it ships, which code may extract or promote a repository,
 * and that isomorphic-git stays out of the startup bundle. Each test reads
 * the source as text, so it fails on the edit that breaks the rule rather
 * than on a device.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = resolve(SRC, "..");

/** Fixtures, mocks and the bundled copies of other repositories are not app code. */
const SKIP = ["__tests__", "__mocks__", "public"];

function appSources(dir: string = SRC, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        if (SKIP.includes(name) || name === "__owl-precompiled__.ts") continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) appSources(p, out);
        else if (name.endsWith(".ts")) out.push(p);
    }
    return out;
}

/** Drops block and line comments, so a doc example is not taken for a call site. */
function stripComments(src: string): string {
    return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

const rel = (p: string) => relative(SRC, p).split("\\").join("/");

/** Files (relative to src/) whose code calls `.name(`. */
function callers(name: string): string[] {
    const re = new RegExp(`\\.${name}\\(`);
    return appSources()
        .filter((f) => re.test(stripComments(readFileSync(f, "utf-8"))))
        .map(rel)
        .sort();
}

/**
 * Name of the class member that encloses line `index` of a component file:
 * the closest preceding line indented by exactly four spaces that opens a
 * method or a field (`async foo(`, `private bar(`, `static template =`).
 */
function enclosingMember(lines: string[], index: number): string | null {
    const header = /^ {4}(?:(?:static|private|public|protected|readonly)\s+)*(?:async\s+)?([A-Za-z_]\w*)\s*[(=<:]/;
    for (let i = index; i >= 0; i--) {
        const m = lines[i].match(header);
        if (m) return m[1];
    }
    return null;
}

/** Source of member `name` of a component file, up to the next member. */
function memberBody(lines: string[], name: string): string {
    const start = lines.findIndex((l, i) => enclosingMember(lines, i) === name);
    expect(start, `member ${name}`).toBeGreaterThanOrEqual(0);
    let end = start + 1;
    while (end < lines.length && enclosingMember(lines, end) === name) end++;
    return lines.slice(start, end).join("\n");
}

const CODE_COMPONENT = "components/options/code/options_code_component.ts";

describe("bundle runtime dependencies", () => {
    it("ships no pako nor fflate: gunzip goes through the WebView's DecompressionStream", () => {
        const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"));
        const deps = { ...pkg.dependencies, ...pkg.devDependencies };
        expect(Object.keys(deps).filter((d) => d === "pako" || d === "fflate")).toEqual([]);
    });

    it("loads isomorphic-git only through a dynamic import()", () => {
        const staticImports: string[] = [];
        const dynamicImports: string[] = [];
        for (const f of appSources()) {
            const text = stripComments(readFileSync(f, "utf-8"));
            if (/\bfrom\s+["']isomorphic-git["']/.test(text) || /^\s*import\s+["']isomorphic-git["']/m.test(text)) {
                staticImports.push(rel(f));
            }
            if (/\bimport\(\s*["']isomorphic-git["']\s*\)/.test(text)) dynamicImports.push(rel(f));
        }
        expect(staticImports).toEqual([]);
        // The loader installs the Buffer global isomorphic-git needs first.
        expect(dynamicImports.sort()).toEqual(["services/git/loadIsomorphicGit.ts"]);
    });
});

describe("extraction happens on view, never at startup", () => {
    it("ensureExtracted is called only by the services that open a repository", () => {
        expect(callers("ensureExtracted")).toEqual([
            "services/bundleCodeService.ts",
            "services/repoEditService.ts",
            "services/repoExtractorService.ts", // forceReextract, after its rmdir
        ]);
    });

    it("forceReextract is called only from the Code tool, on a user action", () => {
        for (const f of callers("forceReextract")) expect(f).toBe(CODE_COMPONENT);
    });

    it("the boot code never extracts, opens nor promotes a repository", () => {
        const boot = appSources().filter((f) => rel(f).startsWith("js/"));
        expect(boot.map(rel)).toContain("js/app.ts");
        for (const f of boot) {
            const text = stripComments(readFileSync(f, "utf-8"));
            for (const call of ["ensureExtracted(", "forceReextract(", "getRepoFs(", "promoteToEditable("]) {
                expect(text.includes(call), `${rel(f)} calls ${call}`).toBe(false);
            }
        }
    });
});

describe("promotion to edit mode is a user action only", () => {
    const lines = readFileSync(join(SRC, CODE_COMPONENT), "utf-8").split("\n");

    it("promoteToEditable is called only inside onPromoteEdit of the Code tool", () => {
        expect(callers("promoteToEditable")).toEqual([CODE_COMPONENT]);
        const sites = lines
            .map((l, i) => (l.includes(".promoteToEditable(") ? i : -1))
            .filter((i) => i >= 0);
        expect(sites.length).toBe(1);
        expect(enclosingMember(lines, sites[0])).toBe("onPromoteEdit");
    });

    it("onPromoteEdit runs only from the Edit button and onRepromoteBaseline", () => {
        const sites = lines
            .map((l, i) => (/\bonPromoteEdit\(\)/.test(l) && !/^\s*async onPromoteEdit\(/.test(l) ? i : -1))
            .filter((i) => i >= 0);
        const where = sites.map((i) => {
            const member = enclosingMember(lines, i);
            if (member !== "template") return member;
            // In the template: the call must be the t-on-click of the Edit button.
            expect(lines[i]).toMatch(/t-on-click="\(\) => this\.onPromoteEdit\(\)"/);
            let b = i;
            while (b > 0 && !lines[b].includes("<button")) b--;
            expect(lines.slice(b, i + 1).join(" ")).toContain("code__btn--edit");
            return "Edit button";
        });
        expect(where.sort()).toEqual(["Edit button", "onRepromoteBaseline"]);
    });
});

describe("leaving edit mode asks only when work would be lost", () => {
    const lines = readFileSync(join(SRC, CODE_COMPONENT), "utf-8").split("\n");

    // The answers themselves are exercised in codeEditMode.test.ts.
    it("_confirmAndUnpromote reads the git status and the local commits before its one confirm", () => {
        const body = memberBody(lines, "_confirmAndUnpromote");
        const status = body.indexOf(".hasUncommittedChanges(");
        const commits = body.indexOf(".localCommitCount(");
        expect(status).toBeGreaterThanOrEqual(0);
        expect(commits).toBeGreaterThanOrEqual(0);
        expect(body.match(/window\.confirm\(/g)?.length).toBe(1);
        expect(Math.max(status, commits)).toBeLessThan(body.indexOf("window.confirm("));
        expect(body).toContain("this._unpromote(question !== null)");
        expect(memberBody(lines, "_unpromote")).toContain("unpromote(this.state.currentSlug, { force })");
    });

    it("leaving edit mode and resetting to a new baseline both ask through it", () => {
        for (const name of ["onUnpromote", "onRepromoteBaseline"]) {
            const body = memberBody(lines, name);
            expect(body, name).toContain("this._confirmAndUnpromote(");
            expect(body, name).not.toContain("window.confirm(");
            expect(body, name).not.toContain("this._unpromote(");
        }
    });
});

describe("the Code tool re-extracts and shows extraction progress", () => {
    const text = readFileSync(join(SRC, CODE_COMPONENT), "utf-8");
    const lines = text.split("\n");

    it("a Re-extract button, shown only for a read-only manifest repo, runs onReextract", () => {
        const i = lines.findIndex((l) => l.includes('t-on-click="() => this.onReextract()"'));
        expect(i).toBeGreaterThanOrEqual(0);
        let b = i;
        while (b > 0 && !lines[b].includes("<button")) b--;
        expect(lines.slice(b, i + 1).join(" ")).toContain("code__btn--reextract");
        // The enclosing t-if: the closest one indented less than the button.
        const indent = (l: string) => l.length - l.trimStart().length;
        let g = b;
        while (g > 0 && !(/<t t-if=/.test(lines[g]) && indent(lines[g]) < indent(lines[b]))) g--;
        expect(lines[g]).toContain("state.mode === 'ssh-url' and !state.isEditable");
    });

    it("onReextract forces the extraction, then rebuilds the reader and reloads the tree", () => {
        const body = memberBody(lines, "onReextract");
        const order = [".forceReextract(", "getRepoFs(", "this._loadDir("].map((c) => body.indexOf(c));
        for (const at of order) expect(at).toBeGreaterThanOrEqual(0);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    it("subscribes to extraction progress, unsubscribes on destroy, and draws a progress bar", () => {
        const setup = memberBody(lines, "setup");
        expect(setup).toMatch(/const offProgress = this\.env\.repoExtractorService\??\.onProgress\(/);
        expect(setup).toMatch(/onWillDestroy\(\(\) => offProgress\??\.?\(\)\)/);
        expect(text).toMatch(/<progress[^>]*t-att-max="state\.extractProgress\.total"[^>]*t-att-value="state\.extractProgress\.written"/);
    });
});

