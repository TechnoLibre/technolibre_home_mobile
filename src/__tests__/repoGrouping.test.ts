import { describe, it, expect } from "vitest";
import {
    odooVersionOfPath,
    orgFromUrl,
    allVersions,
    allOrgs,
    groupByVersion,
} from "../components/options/code/repoGrouping";
import type { ManifestProject } from "../models/manifestProject";

function makeProject(name: string, path: string, url: string): ManifestProject {
    return {
        name,
        url,
        path,
        slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        revision: "main",
        archive: `repos/${name}.tar.gz`,
        indexUrl: `repos/${name}.index.json`,
        fileCount: 0,
        uncompressedBytes: 0,
        compressedBytes: 0,
    };
}

const P18 = makeProject("web18",    "odoo18.0/addons/web",    "https://example.invalid/OCA/web.git");
const P17 = makeProject("web17",    "odoo17.0/addons/web",    "https://example.invalid/OCA/web.git");
const P16 = makeProject("web16",    "odoo16.0/addons/web",    "https://example.invalid/OCA/web.git");
const PMOB = makeProject("mobile",   "mobile/erplibre_home",   "https://example.invalid/TL/mobile.git");
const PGAME = makeProject("game",    "script/games",           "https://example.invalid/TL/game.git");

const ALL = [P18, P17, P16, PMOB, PGAME];

describe("odooVersionOfPath", () => {
    it("extracts version from odoo18.0/ prefix", () => {
        expect(odooVersionOfPath("odoo18.0/addons/web")).toBe("18.0");
    });
    it("extracts version from odoo16.0/ prefix", () => {
        expect(odooVersionOfPath("odoo16.0/modules/x")).toBe("16.0");
    });
    it("returns empty for non-versioned paths", () => {
        expect(odooVersionOfPath("mobile/erplibre_home")).toBe("");
        expect(odooVersionOfPath("script/games")).toBe("");
        expect(odooVersionOfPath("")).toBe("");
    });
});

describe("orgFromUrl", () => {
    it("extracts org from a GitHub URL", () => {
        expect(orgFromUrl("https://github.com/OCA/web.git")).toBe("OCA");
    });
    it("extracts org from another host", () => {
        expect(orgFromUrl("https://example.invalid/TechnoLibre/mobile.git")).toBe("TechnoLibre");
    });
    it("returns empty for malformed URLs", () => {
        expect(orgFromUrl("not-a-url")).toBe("");
    });
});

describe("allVersions", () => {
    it("returns unique versions sorted newest-first", () => {
        expect(allVersions(ALL)).toEqual(["18.0", "17.0", "16.0"]);
    });
    it("returns empty when no versioned projects", () => {
        expect(allVersions([PMOB, PGAME])).toEqual([]);
    });
});

describe("allOrgs", () => {
    it("returns sorted unique orgs", () => {
        expect(allOrgs(ALL)).toEqual(["OCA", "TL"]);
    });
});

describe("groupByVersion", () => {
    it("groups by version newest-first with an Other group at the end", () => {
        const groups = groupByVersion(ALL);
        expect(groups.map((g) => g.key)).toEqual(["18.0", "17.0", "16.0", ""]);
        expect(groups[0].projects).toHaveLength(1);
        expect(groups[0].projects[0].name).toBe("web18");
        expect(groups[3].projects.map((p) => p.name)).toEqual(
            expect.arrayContaining(["mobile", "game"]),
        );
    });

    it("omits the Other group when every project has a version", () => {
        const groups = groupByVersion([P18, P17, P16]);
        expect(groups.map((g) => g.key)).toEqual(["18.0", "17.0", "16.0"]);
    });

    it("returns a single Other group when no project has a version", () => {
        const groups = groupByVersion([PMOB, PGAME]);
        expect(groups).toHaveLength(1);
        expect(groups[0].key).toBe("");
    });

    it("returns empty for empty input", () => {
        expect(groupByVersion([])).toHaveLength(0);
    });
});
