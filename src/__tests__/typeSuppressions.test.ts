/**
 * Ratchets on the escape hatches of the type checker. Each threshold is a
 * ceiling: a new suppression, a new double cast in app code or a new
 * explicit `any` fails here, and a removal lets the threshold be lowered.
 * The failure message lists every file with its count, so the new
 * occurrence is found without a search.
 *
 * Scanned: every `src/**\/*.ts`, except the mirrored bundles of
 * `src/public/` and the generated `src/__owl-precompiled__.ts`, which
 * carries its own `@ts-nocheck` header.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const SRC = resolve(root, "src");

const MAX_SUPPRESSIONS = 47;
const MAX_APP_DOUBLE_CASTS = 11;
const MAX_EXPLICIT_ANY = 2935;

const SUPPRESSION = /@ts-(ignore|expect-error|nocheck)\b/g;
const DOUBLE_CAST = /\bas unknown as\b/g;
const EXPLICIT_ANY = /:\s*any\b|<any>|\bas any\b/g;
const TEST_ONLY_DIRS = ["src/__tests__/", "src/__mocks__/", "src/testing/"];

function sourceFiles(): string[] {
    const out: string[] = [];
    const recurse = (dir: string): void => {
        for (const name of readdirSync(dir)) {
            const abs = resolve(dir, name);
            const rel = relative(root, abs).split("\\").join("/");
            if (statSync(abs).isDirectory()) {
                if (rel === "src/public") continue;
                recurse(abs);
            } else if (rel.endsWith(".ts") && rel !== "src/__owl-precompiled__.ts") {
                out.push(rel);
            }
        }
    };
    recurse(SRC);
    return out.sort();
}

/** Counts `pattern` per file; returns the total and the files that match. */
function countMatches(files: string[], pattern: RegExp): { total: number; perFile: string[] } {
    let total = 0;
    const perFile: string[] = [];
    for (const rel of files) {
        const n = (readFileSync(resolve(root, rel), "utf-8").match(pattern) ?? []).length;
        if (n > 0) {
            total += n;
            perFile.push(`${n}\t${rel}`);
        }
    }
    return { total, perFile };
}

function report(what: string, max: number, { total, perFile }: { total: number; perFile: string[] }): string {
    return `\n${total} ${what} (max ${max}):\n  ` + perFile.join("\n  ") + "\n";
}

describe("type-check escape hatches", () => {
    const files = sourceFiles();
    // These files name the patterns, to count them or to check the header.
    const GUARDS = ["src/__tests__/typeSuppressions.test.ts", "src/__tests__/typecheckConfig.test.ts"];
    const scanned = files.filter((rel) => !GUARDS.includes(rel));

    it("no new type-check suppression in src", () => {
        const found = countMatches(scanned, SUPPRESSION);
        expect(found.total, report("ts-ignore/ts-expect-error/ts-nocheck directives in src", MAX_SUPPRESSIONS, found))
            .toBeLessThanOrEqual(MAX_SUPPRESSIONS);
    });

    it("no new double cast in app code", () => {
        const appFiles = scanned.filter((rel) => !TEST_ONLY_DIRS.some((d) => rel.startsWith(d)));
        const found = countMatches(appFiles, DOUBLE_CAST);
        expect(found.total, report(`"as unknown as" in app code`, MAX_APP_DOUBLE_CASTS, found))
            .toBeLessThanOrEqual(MAX_APP_DOUBLE_CASTS);
    });

    it("no new explicit any in src", () => {
        const found = countMatches(scanned, EXPLICIT_ANY);
        expect(found.total, report("explicit any in src", MAX_EXPLICIT_ANY, found))
            .toBeLessThanOrEqual(MAX_EXPLICIT_ANY);
    });
});
