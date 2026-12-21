/**
 * Pins the type-check configuration: `npm run typecheck` regenerates the
 * pre-compiled Owl templates, then builds the app project and the test
 * project through the solution file, both strict and emitting nothing;
 * `npm test` runs it before vitest. The class-field mode is pinned because
 * Vite reads it from tsconfig when it transpiles: true keeps the native
 * class fields the build emits without a tsconfig, false moves every field
 * of every Owl component into its constructor, which no other test observes.
 * A component that narrows the base `state` declares it (`declare state`).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const read = (name: string) => readFileSync(resolve(root, name), "utf-8");
const readJson = (name: string) => JSON.parse(read(name));

const pkg = readJson("package.json");
const solution = readJson("tsconfig.json");
const app = readJson("tsconfig.app.json");
const test = readJson("tsconfig.test.json");

describe("typecheck configuration", () => {
    it("typecheck regenerates the templates, then builds both projects", () => {
        expect(pkg.scripts.typecheck).toBe("node scripts/precompile-owl-templates.mjs && tsc -b");
        expect(solution.files).toEqual([]);
        expect(solution.references.map((r: { path: string }) => r.path)).toEqual([
            "./tsconfig.app.json",
            "./tsconfig.test.json",
        ]);
    });

    it("npm test type-checks before running vitest", () => {
        expect(pkg.scripts.test).toBe("npm run typecheck && vitest run");
    });

    it("both projects are strict and emit nothing", () => {
        expect(app.compilerOptions.strict).toBe(true);
        expect(app.compilerOptions.noEmit).toBe(true);
        expect(test.extends).toBe("./tsconfig.app.json");
        expect(test.compilerOptions.strict).toBeUndefined();
    });

    it("app code sees neither Node nor vitest globals", () => {
        expect(app.compilerOptions.types).toEqual([]);
        expect(test.compilerOptions.types).toEqual(["node", "vitest/globals"]);
    });

    it("the app project leaves the tests out but keeps the device test hook app.ts loads", () => {
        expect(app.exclude).toEqual(expect.arrayContaining([
            "src/public/**", "src/__tests__/**", "src/__mocks__/**", "src/testing/**",
        ]));
        expect(app.files).toEqual(["src/testing/deviceTestHook.ts"]);
        expect(read("src/js/app.ts")).toContain("../testing/deviceTestHook");
    });

    it("the mirrored bundles stay out, the generated templates carry ts-nocheck", () => {
        expect(test.exclude).toEqual(["src/public/**"]);
        expect(read("scripts/precompile-owl-templates.mjs")).toMatch(/"\/\/ @ts-nocheck\b/);
    });

    it("class fields keep the build's semantics", () => {
        expect(app.compilerOptions.useDefineForClassFields).toBe(true);
    });

    it("typescript is pinned to a minor", () => {
        expect(pkg.devDependencies.typescript).toBe("~5.9.3");
    });
});
