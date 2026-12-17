import { describe, it, expect } from "vitest";
import type { FeatureNode } from "../data/featureCatalog";
import {
    flatten,
    pickLabel,
    ancestorIdsOf,
    buildUsedByIndex,
    subsequence,
    fuzzyScore,
    computeFlatLeaves,
    computeFilteredRoots,
    computeMatrix,
    computeDashboard,
    computeGraphGroups,
    computeFreshness,
    computeSearchOpenIds,
    isNodeExpanded,
    normalizeSearchText,
    toggleNodeExpanded,
    type TreeExpansion,
} from "../components/options/features/featureViewUtils";
import { FEATURE_TREE } from "../data/featureCatalog";

// Synthetic tree used across tests — small but exercises every
// combination (status, perms, deps, tests, howItWorks, demo kinds).
const TREE: FeatureNode[] = [
    {
        id: "alpha",
        label: { en: "Alpha", fr: "Alpha" },
        children: [
            {
                id: "alpha.one",
                label: { en: "Alpha One", fr: "Alpha Un" },
                description: { en: "first leaf", fr: "première feuille" },
                status: "stable",
                files: ["src/alpha/one.ts"],
                tests: ["src/__tests__/one.test.ts"],
                permissions: ["camera"],
                demo: { kind: "route", url: "/alpha/one" },
                howItWorks: { en: "how it works", fr: "comment ça marche" },
            },
            {
                id: "alpha.two",
                label: { en: "Alpha Two", fr: "Alpha Deux" },
                status: "experimental",
                files: ["src/alpha/two.ts"],
                permissions: ["camera", "microphone"],
                dependsOn: ["alpha.one"],
                demo: { kind: "options", sectionId: "alpha-two" },
            },
        ],
    },
    {
        id: "beta",
        label: { en: "Beta", fr: "Bêta" },
        children: [
            {
                id: "beta.one",
                label: { en: "Beta One", fr: "Bêta Un" },
                description: { en: "third leaf", fr: "troisième feuille" },
                status: "broken",
                files: ["src/beta/one.ts"],
                demo: { kind: "none", reason: { en: "—", fr: "—" } },
            },
        ],
    },
];

describe("flatten", () => {
    it("returns every node depth-first", () => {
        const ids = flatten(TREE).map((n) => n.id);
        expect(ids).toEqual(["alpha", "alpha.one", "alpha.two", "beta", "beta.one"]);
    });
});

describe("pickLabel", () => {
    it("picks the requested language", () => {
        expect(pickLabel({ en: "Hi", fr: "Salut" }, "fr")).toBe("Salut");
        expect(pickLabel({ en: "Hi", fr: "Salut" }, "en")).toBe("Hi");
    });
    it("falls back to the other language if requested is empty", () => {
        expect(pickLabel({ en: "Hi", fr: "" }, "fr")).toBe("Hi");
        expect(pickLabel({ en: "", fr: "Salut" }, "en")).toBe("Salut");
    });
    it("uses the fallback string when nothing matches", () => {
        expect(pickLabel(undefined, "fr", "—")).toBe("—");
    });
});

describe("ancestorIdsOf", () => {
    it("returns empty path for a root node", () => {
        expect(ancestorIdsOf("alpha", TREE)).toEqual([]);
    });
    it("returns the chain of parent ids for a deep node", () => {
        expect(ancestorIdsOf("alpha.two", TREE)).toEqual(["alpha"]);
    });
    it("returns null for a missing id", () => {
        expect(ancestorIdsOf("nope", TREE)).toBeNull();
    });
});

describe("buildUsedByIndex", () => {
    it("maps each id to the list of its dependents", () => {
        const idx = buildUsedByIndex(TREE);
        expect(idx.get("alpha.one")).toEqual(["alpha.two"]);
        expect(idx.get("alpha.two")).toBeUndefined();
    });
});

describe("subsequence", () => {
    it("returns true when the needle's chars appear in order", () => {
        expect(subsequence("hello world", "hwd")).toBe(true);
    });
    it("returns false when order is broken", () => {
        expect(subsequence("hello", "lh")).toBe(false);
    });
    it("returns true for empty needle", () => {
        expect(subsequence("anything", "")).toBe(true);
    });
});

describe("fuzzyScore", () => {
    const node = TREE[0].children![0]; // alpha.one

    it("returns 1 for empty query (everything matches)", () => {
        expect(fuzzyScore(node, "", "fr")).toBeGreaterThan(0);
    });

    it("scores a prefix match higher than a substring match", () => {
        const prefix = fuzzyScore(node, "alpha", "fr");
        const sub = fuzzyScore(node, "pha", "fr");
        expect(prefix).toBeGreaterThan(sub);
    });

    it("returns 0 when nothing matches", () => {
        expect(fuzzyScore(node, "zzzzznopezz", "fr")).toBe(0);
    });

    it("matches a subsequence with a non-zero score", () => {
        // 'aone' is a subsequence of 'alpha.one'
        expect(fuzzyScore(node, "aone", "fr")).toBeGreaterThan(0);
    });

    it("ignores case and accents on both sides", () => {
        expect(fuzzyScore(node, "PREMIERE", "fr")).toBeGreaterThan(0);
        expect(fuzzyScore(node, "comment ca", "fr")).toBeGreaterThan(0);
        const beta = TREE[1];
        expect(fuzzyScore(beta, "beta", "fr")).toBeGreaterThan(0);
        expect(fuzzyScore(beta, "BÉTA", "fr")).toBeGreaterThan(0);
    });

    it("finds a subsequence of 3+ characters in the id or label only", () => {
        // « pfe » : p(remière) f(euill)e, only in the description.
        expect(fuzzyScore(node, "pfe", "fr")).toBe(0);
        // « aun » : A(lpha) U(n)... scattered in the label « Alpha Un ».
        expect(fuzzyScore(node, "aun", "fr")).toBeGreaterThan(0);
    });

    it("needs a substring below 3 characters", () => {
        // « ao » is a subsequence of « alpha.one » but not a substring.
        expect(fuzzyScore(node, "ao", "fr")).toBe(0);
        expect(fuzzyScore(node, "on", "fr")).toBeGreaterThan(0);
    });

    it("does not count issues, nor a subsequence in long texts", () => {
        const n: FeatureNode = {
            id: "x.y",
            label: { en: "X", fr: "X" },
            description: { en: "c l a v a r d a g e", fr: "c l a v a r d a g e" },
            issues: [{ en: "clavardage", fr: "clavardage" }],
        };
        expect(fuzzyScore(n, "clavardage", "fr")).toBe(0);
    });
});

describe("normalizeSearchText", () => {
    it("lower-cases and strips diacritics", () => {
        expect(normalizeSearchText("Échange à Noël")).toBe("echange a noel");
    });
});

// A chat subtree beside a notes list whose long description holds
// every letter of « clavardage », in order but scattered.
const SEARCH_TREE: FeatureNode[] = [
    {
        id: "notes",
        label: { en: "Notes", fr: "Notes" },
        children: [
            {
                id: "notes.list",
                label: { en: "Note list", fr: "Liste des notes" },
                description: {
                    en: "x",
                    fr: "Chaque ligne affiche le titre, avec la vue arrangée "
                        + "par date, le glisser pour agir sur la note.",
                },
                status: "stable",
            },
        ],
    },
    {
        id: "chat",
        label: { en: "Chat", fr: "Clavardage" },
        children: [
            {
                id: "chat.sources",
                label: { en: "Chat sources", fr: "Sources de clavardage" },
                status: "experimental",
            },
            {
                id: "chat.call-spike",
                label: { en: "Call spike (throwaway)", fr: "Sonde d'appel (jetable)" },
                status: "experimental",
            },
            {
                id: "chat.unread",
                label: { en: "Unread count", fr: "Compte de non lus" },
                description: {
                    en: "Unread messages of a conversation.",
                    fr: "Les messages non lus d'un échange.",
                },
                status: "stable",
            },
        ],
    },
];

describe("search on a chat subtree", () => {
    it("'clavardage' keeps the chat subtree only", () => {
        // The notes.list description holds « clavardage » as a
        // subsequence, which no longer counts in a long text.
        const desc = SEARCH_TREE[0].children![0].description!.fr;
        expect(subsequence(normalizeSearchText(desc), "clavardage")).toBe(true);
        const roots = computeFilteredRoots(SEARCH_TREE, { query: "clavardage" });
        expect(roots.map((r) => r.id)).toEqual(["chat"]);
        // The label hit on « chat » keeps its whole subtree.
        expect(roots[0].children?.map((c) => c.id)).toEqual(
            ["chat.sources", "chat.call-spike", "chat.unread"],
        );
        const flat = computeFlatLeaves(SEARCH_TREE, { query: "Clavardage" });
        expect(flat.map((n) => n.id)).toEqual(["chat.sources"]);
    });

    it("'sonde' finds the call spike by its label, first", () => {
        const flat = computeFlatLeaves(SEARCH_TREE, { query: "sonde", lang: "fr" });
        expect(flat.map((n) => n.id)).toEqual(["chat.call-spike"]);
    });

    it("'echange' finds « échange »", () => {
        const flat = computeFlatLeaves(SEARCH_TREE, { query: "echange" });
        expect(flat.map((n) => n.id)).toEqual(["chat.unread"]);
    });

    it("ranks a label hit before a description hit", () => {
        const tree: FeatureNode[] = [
            { id: "a", label: { en: "A", fr: "A" },
              description: { en: "about sync", fr: "à propos de sync" } },
            { id: "b", label: { en: "Sync", fr: "Sync" } },
        ];
        expect(computeFlatLeaves(tree, { query: "sync" }).map((n) => n.id))
            .toEqual(["b", "a"]);
    });

    it("ranks a lone label hit before many hits in lower fields", () => {
        const tree: FeatureNode[] = [
            { id: "a", label: { en: "A", fr: "A" },
              description: { en: "sync first", fr: "sync d'abord" },
              files: ["src/sync/one.ts", "src/sync/two.ts"],
              howItWorks: { en: "sync then", fr: "sync puis" } },
            { id: "b", label: { en: "Note sync", fr: "Note sync" } },
        ];
        expect(computeFlatLeaves(tree, { query: "sync" }).map((n) => n.id))
            .toEqual(["b", "a"]);
    });

    it("ranks an id hit before a label hit", () => {
        const tree: FeatureNode[] = [
            { id: "a", label: { en: "Sync", fr: "Sync" },
              description: { en: "sync", fr: "sync" } },
            { id: "x.sync", label: { en: "X", fr: "X" } },
        ];
        expect(computeFlatLeaves(tree, { query: "sync" }).map((n) => n.id))
            .toEqual(["x.sync", "a"]);
    });

    it("counts the files as one field, by their best hit", () => {
        const one: FeatureNode = {
            id: "a", label: { en: "A", fr: "A" }, files: ["src/sync.ts"],
        };
        const three: FeatureNode = {
            ...one, files: ["src/sync.ts", "src/x/sync.ts", "src/y/sync.ts"],
        };
        expect(fuzzyScore(three, "sync", "fr"))
            .toBe(fuzzyScore(one, "sync", "fr"));
    });

    it("finds nothing for a query no field holds", () => {
        expect(computeFilteredRoots(SEARCH_TREE, { query: "zzqx" })).toEqual([]);
        expect(computeFlatLeaves(SEARCH_TREE, { query: "zzqx" })).toEqual([]);
        expect(computeGraphGroups(SEARCH_TREE, { query: "zzqx" })).toEqual([]);
    });
});

describe("search on the real catalogue", () => {
    it("'Clavardage' keeps the chat root and leaves notes out", () => {
        const roots = computeFilteredRoots(FEATURE_TREE, { query: "Clavardage" });
        const ids = roots.map((r) => r.id);
        expect(ids).toContain("chat");
        expect(ids).not.toContain("notes");
        const flat = computeFlatLeaves(FEATURE_TREE, { query: "clavardage" });
        expect(flat.map((n) => n.id)).not.toContain("notes.list");
        expect(flat[0].id.startsWith("chat.")).toBe(true);
        const leaves = flatten(FEATURE_TREE)
            .filter((n) => !n.children || n.children.length === 0);
        expect(flat.length).toBeLessThan(leaves.length / 4);
    });

    it.each(["odoo", "note"])(
        "'%s' lists every id or label hit before the others",
        (query) => {
            const q = normalizeSearchText(query);
            // From 3 characters, a subsequence on the id or the label
            // counts as a hit there; a substring is one too.
            const top = (n: FeatureNode): boolean =>
                subsequence(normalizeSearchText(n.id), q)
                || subsequence(normalizeSearchText(pickLabel(n.label, "fr")), q);
            const flat = computeFlatLeaves(FEATURE_TREE, { query, lang: "fr" });
            const tops = flat.map(top);
            expect(tops).toContain(true);
            expect(tops).toContain(false);
            // Once a leaf without an id or label hit appears, none with
            // one follows.
            expect(tops.slice(tops.indexOf(false))).not.toContain(true);
        },
    );
});

describe("tree expansion during a search", () => {
    const fresh = (query: string): TreeExpansion => ({
        query,
        expanded: { notes: true },
        searchOpen: Object.fromEntries(
            computeSearchOpenIds(SEARCH_TREE, { query }).map((id) => [id, true]),
        ),
        searchExpanded: {},
    });

    it("opens the ancestors of a match", () => {
        const s = fresh("sonde");
        expect(isNodeExpanded("chat", s)).toBe(true);
        expect(isNodeExpanded("notes", s)).toBe(false);
    });

    it("opens the parent of a matching leaf, not a matching branch", () => {
        expect(computeSearchOpenIds(SEARCH_TREE, { query: "jetable" })).toEqual(["chat"]);
        // A branch that matches by itself shows folded, its children kept.
        const tree: FeatureNode[] = [{
            id: "r", label: { en: "Root", fr: "Racine" },
            children: [{ id: "r.k", label: { en: "Kid", fr: "Enfant" } }],
        }];
        expect(computeSearchOpenIds(tree, { query: "racine" })).toEqual([]);
        expect(computeFilteredRoots(tree, { query: "racine" })[0].children?.map((c) => c.id))
            .toEqual(["r.k"]);
    });

    it("a toggle folds an auto-opened branch and unfolds it again", () => {
        const s = fresh("sonde");
        toggleNodeExpanded("chat", s);
        expect(isNodeExpanded("chat", s)).toBe(false);
        toggleNodeExpanded("chat", s);
        expect(isNodeExpanded("chat", s)).toBe(true);
        toggleNodeExpanded("chat", s);
        expect(isNodeExpanded("chat", s)).toBe(false);
        // The manual state is left alone during the search.
        expect(s.expanded).toEqual({ notes: true });
    });

    it("the manual state applies again once the search is cleared", () => {
        const s = fresh("sonde");
        toggleNodeExpanded("chat", s);
        s.query = "";
        s.searchExpanded = {};
        expect(isNodeExpanded("chat", s)).toBe(false);
        expect(isNodeExpanded("notes", s)).toBe(true);
        toggleNodeExpanded("chat", s);
        expect(s.expanded.chat).toBe(true);
    });

    it("opens nothing without a query", () => {
        expect(computeSearchOpenIds(SEARCH_TREE, { query: "  " })).toEqual([]);
    });
});

describe("computeFlatLeaves", () => {
    it("returns leaves only", () => {
        const ids = computeFlatLeaves(TREE).map((n) => n.id);
        expect(ids).toEqual(["alpha.one", "alpha.two", "beta.one"]);
    });
    it("filters by status", () => {
        const ids = computeFlatLeaves(TREE, { statusFilter: "broken" }).map((n) => n.id);
        expect(ids).toEqual(["beta.one"]);
    });
    it("filters by fuzzy query", () => {
        const ids = computeFlatLeaves(TREE, { query: "beta" }).map((n) => n.id);
        expect(ids).toEqual(["beta.one"]);
    });
});

describe("computeFilteredRoots", () => {
    it("returns the original tree when no filters set", () => {
        expect(computeFilteredRoots(TREE)).toBe(TREE);
    });
    it("prunes branches with no matches", () => {
        const result = computeFilteredRoots(TREE, { query: "beta" });
        expect(result.map((n) => n.id)).toEqual(["beta"]);
        expect(result[0].children?.map((c) => c.id)).toEqual(["beta.one"]);
    });
    it("keeps a branch when any descendant matches", () => {
        const result = computeFilteredRoots(TREE, { query: "alpha.two" });
        expect(result.map((n) => n.id)).toEqual(["alpha"]);
        expect(result[0].children?.map((c) => c.id)).toEqual(["alpha.two"]);
    });
    it("status filter only constrains leaves", () => {
        const result = computeFilteredRoots(TREE, { statusFilter: "experimental" });
        expect(result.map((n) => n.id)).toEqual(["alpha"]);
        expect(result[0].children?.map((c) => c.id)).toEqual(["alpha.two"]);
    });
});

describe("computeMatrix", () => {
    it("flattens leaves with all attribute presence flags", () => {
        const rows = computeMatrix(TREE);
        expect(rows).toHaveLength(3);

        const one = rows.find((r) => r.id === "alpha.one")!;
        expect(one.hasTests).toBe(true);
        expect(one.hasHowItWorks).toBe(true);
        expect(one.demoKind).toBe("route");
        expect(one.permsCount).toBe(1);
        expect(one.filesCount).toBe(1);
        expect(one.depsCount).toBe(0);
        expect(one.status).toBe("stable");

        const two = rows.find((r) => r.id === "alpha.two")!;
        expect(two.hasTests).toBe(false);
        expect(two.demoKind).toBe("options");
        expect(two.depsCount).toBe(1);
    });
});

describe("computeDashboard", () => {
    it("counts leaves and computes percentages", () => {
        const d = computeDashboard(TREE);
        expect(d.total).toBe(3);
        // 1 of 3 has tests = 33%
        expect(d.testsCoverage).toBe(33);
        // 1 of 3 has howItWorks = 33%
        expect(d.howItWorksCoverage).toBe(33);
        // 3 of 3 have a demo (route, options, none) = 100%
        expect(d.demoCoverage).toBe(100);
    });

    it("groups by status with percentages summing to ≤100", () => {
        const d = computeDashboard(TREE);
        const sum = d.byStatus.reduce((s, r) => s + r.pct, 0);
        expect(sum).toBeLessThanOrEqual(100);
        const labels = d.byStatus.map((r) => r.status);
        expect(labels).toContain("stable");
        expect(labels).toContain("experimental");
        expect(labels).toContain("broken");
    });

    it("aggregates permissions sorted by count", () => {
        const d = computeDashboard(TREE);
        // camera in 2 nodes, microphone in 1
        const camera = d.perms.find((p) => p.name === "camera")!;
        const mic = d.perms.find((p) => p.name === "microphone")!;
        expect(camera.count).toBe(2);
        expect(mic.count).toBe(1);
        expect(d.perms[0].name).toBe("camera"); // sorted
    });

    it("emits 'missing' groups only when non-empty", () => {
        const d = computeDashboard(TREE);
        const kinds = d.missing.map((g) => g.kind);
        expect(kinds).toContain("Sans test");
        expect(kinds).toContain("Sans how-it-works");
        // every leaf has a description in our fixture? alpha.two has none
        expect(d.missing.find((g) => g.kind === "Sans description")?.ids)
            .toContain("alpha.two");
    });
});

describe("computeGraphGroups", () => {
    it("groups leaves by status in the documented order", () => {
        const groups = computeGraphGroups(TREE);
        expect(groups.map((g) => g.status)).toEqual(["broken", "experimental", "stable"]);
    });

    it("respects status filter", () => {
        const groups = computeGraphGroups(TREE, { statusFilter: "broken" });
        expect(groups).toHaveLength(1);
        expect(groups[0].nodes.map((n) => n.id)).toEqual(["beta.one"]);
    });

    it("respects fuzzy query", () => {
        const groups = computeGraphGroups(TREE, { query: "alpha.one" });
        expect(groups.flatMap((g) => g.nodes.map((n) => n.id))).toEqual(["alpha.one"]);
    });
});

describe("computeFreshness", () => {
    const NOW = 1_000_000_000_000; // arbitrary fixed reference
    const day = 86400 * 1000;

    it("buckets by age and surfaces the staleest 10", () => {
        const map = {
            "alpha.one":  { ts: NOW - 5 * day },        // hot
            "alpha.two":  { ts: NOW - 30 * day },       // warm
            "beta.one":   { ts: NOW - 200 * day },      // stale
        };
        const r = computeFreshness(TREE, map, NOW);
        const byKind = Object.fromEntries(r.buckets.map((b) => [b.kind, b.ids]));
        expect(byKind["Récent (≤14j)"]).toEqual(["alpha.one"]);
        expect(byKind["Tiède (14–60j)"]).toEqual(["alpha.two"]);
        expect(byKind["Périmé (>180j)"]).toEqual(["beta.one"]);
        expect(r.staleest[0].id).toBe("beta.one");
        expect(r.staleest[0].ageDays).toBe(200);
    });

    it("collects leaves with no timestamp under 'Inconnu'", () => {
        const r = computeFreshness(TREE, {}, NOW);
        const unknown = r.buckets.find((b) => b.kind === "Inconnu");
        expect(unknown!.count).toBe(3);
    });

    it("omits buckets that are empty", () => {
        const map = { "alpha.one":  { ts: NOW - 1 * day },
                      "alpha.two":  { ts: NOW - 2 * day },
                      "beta.one":   { ts: NOW - 3 * day } };
        const r = computeFreshness(TREE, map, NOW);
        expect(r.buckets.every((b) => b.count > 0)).toBe(true);
        expect(r.buckets.some((b) => b.kind === "Périmé (>180j)")).toBe(false);
    });
});
