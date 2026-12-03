import { describe, it, expect } from "vitest";
import { filterRepos } from "../components/options/code/repoFilter";
import type { ManifestProject } from "../models/manifestProject";

function makeProject(name: string, url: string): ManifestProject {
    return {
        name,
        url,
        path: `addons/${name}`,
        slug: name.toLowerCase().replace(/\s+/g, "-"),
        revision: "main",
        archive: `repos/${name}.tar.gz`,
        indexUrl: `repos/${name}.index.json`,
        fileCount: 0,
        uncompressedBytes: 0,
        compressedBytes: 0,
    };
}

const PROJECTS: ManifestProject[] = [
    makeProject("erplibre_addons", "https://example.invalid/erplibre/erplibre_addons.git"),
    makeProject("erplibre_base",   "https://example.invalid/erplibre/erplibre_base.git"),
    makeProject("owl_ui_kit",      "https://example.invalid/techno/owl_ui_kit.git"),
    makeProject("capacitor_core",  "https://example.invalid/cap/core.git"),
];

describe("filterRepos", () => {
    it("returns all projects when query is empty", () => {
        expect(filterRepos(PROJECTS, "")).toHaveLength(PROJECTS.length);
    });

    it("returns all projects when query is whitespace", () => {
        expect(filterRepos(PROJECTS, "   ")).toHaveLength(PROJECTS.length);
    });

    it("matches by name, case-insensitively", () => {
        const result = filterRepos(PROJECTS, "ERPLIBRE");
        expect(result).toHaveLength(2);
        expect(result.map((p) => p.name)).toEqual(
            expect.arrayContaining(["erplibre_addons", "erplibre_base"]),
        );
    });

    it("matches by url segment, case-insensitively", () => {
        const result = filterRepos(PROJECTS, "TECHNO");
        expect(result).toHaveLength(1);
        expect(result[0].name).toBe("owl_ui_kit");
    });

    it("returns empty array when no match and no selection", () => {
        const result = filterRepos(PROJECTS, "xyzzy_no_match");
        expect(result).toHaveLength(0);
    });

    it("always keeps the selected project even when filtered out", () => {
        const selectedSlug = PROJECTS[3].slug; // capacitor_core
        const result = filterRepos(PROJECTS, "erplibre", selectedSlug);
        const names = result.map((p) => p.name);
        expect(names).toContain("erplibre_addons");
        expect(names).toContain("erplibre_base");
        expect(names).toContain("capacitor_core"); // kept because selected by slug
        expect(names).not.toContain("owl_ui_kit");
    });

    it("does not mutate the input array", () => {
        const copy = [...PROJECTS];
        filterRepos(PROJECTS, "owl");
        expect(PROJECTS).toEqual(copy);
    });
});
