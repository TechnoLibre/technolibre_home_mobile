import { describe, it, expect } from "vitest";
import type { FeatureNode } from "../data/featureCatalog";
import {
    flatten,
    pickLabel,
    ancestorIdsOf,
    buildUsedByIndex,
    subsequence,
    computeFlatLeaves,
    computeFilteredRoots,
    computeMatrix,
    computeDashboard,
    computeGraphGroups,
    computeFreshness,
    computeSearchHitIds,
    computeSearchOpenIds,
    fuzzyTier,
    isNodeExpanded,
    labelComparator,
    labelSortKey,
    sortIdsByLabel,
    sortTreeByLabel,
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

describe("fuzzyTier", () => {
    const node = TREE[0].children![0]; // alpha.one

    it("returns 1 for empty query (everything matches)", () => {
        expect(fuzzyTier(node, "", "fr")).toBe(1);
        expect(fuzzyTier(node, "  ", "fr")).toBe(1);
    });

    it("gives a prefix and an inner substring the same tier", () => {
        expect(fuzzyTier(node, "alpha", "fr")).toBe(fuzzyTier(node, "pha", "fr"));
    });

    it("returns 0 when nothing matches", () => {
        expect(fuzzyTier(node, "zzzzznopezz", "fr")).toBe(0);
    });

    it("matches a subsequence with a non-zero tier", () => {
        // 'aone' is a subsequence of 'alpha.one'
        expect(fuzzyTier(node, "aone", "fr")).toBeGreaterThan(1);
    });

    it("ignores case and accents on both sides", () => {
        expect(fuzzyTier(node, "PREMIERE", "fr")).toBeGreaterThan(1);
        expect(fuzzyTier(node, "comment ca", "fr")).toBeGreaterThan(1);
        const beta = TREE[1];
        expect(fuzzyTier(beta, "beta", "fr")).toBeGreaterThan(1);
        expect(fuzzyTier(beta, "BÉTA", "fr")).toBeGreaterThan(1);
    });

    it("finds a subsequence of 3+ characters in the id or label only", () => {
        // « pfe » : p(remière) f(euill)e, only in the description.
        expect(fuzzyTier(node, "pfe", "fr")).toBe(0);
        // « aun » : A(lpha) U(n)... scattered in the label « Alpha Un ».
        expect(fuzzyTier(node, "aun", "fr")).toBeGreaterThan(1);
    });

    it("needs a substring below 3 characters", () => {
        // « ao » is a subsequence of « alpha.one » but not a substring.
        expect(fuzzyTier(node, "ao", "fr")).toBe(0);
        expect(fuzzyTier(node, "on", "fr")).toBeGreaterThan(1);
    });

    it("does not count issues, nor a subsequence in long texts", () => {
        const n: FeatureNode = {
            id: "x.y",
            label: { en: "X", fr: "X" },
            description: { en: "c l a v a r d a g e", fr: "c l a v a r d a g e" },
            issues: [{ en: "clavardage", fr: "clavardage" }],
        };
        expect(fuzzyTier(n, "clavardage", "fr")).toBe(0);
    });

    it("ranks name substring, then text substring, then scattered letters", () => {
        const inId: FeatureNode = { id: "x.camera", label: { en: "X", fr: "X" } };
        const inLabel: FeatureNode = { id: "y", label: { en: "Camera", fr: "Caméra" } };
        const inDesc: FeatureNode = {
            id: "z", label: { en: "Z", fr: "Z" },
            description: { en: "a camera", fr: "une caméra" },
        };
        const inFile: FeatureNode = {
            id: "w", label: { en: "W", fr: "W" }, files: ["src/camera.ts"],
        };
        const inHow: FeatureNode = {
            id: "v", label: { en: "V", fr: "V" },
            howItWorks: { en: "uses a camera", fr: "utilise une caméra" },
        };
        const scattered: FeatureNode = {
            id: "cxaxmxexrxa", label: { en: "U", fr: "U" },
        };
        const tier = (n: FeatureNode) => fuzzyTier(n, "camera", "fr");
        expect(tier(inId)).toBe(tier(inLabel));
        expect(tier(inDesc)).toBe(tier(inFile));
        expect(tier(inDesc)).toBe(tier(inHow));
        expect(tier(inLabel)).toBeGreaterThan(tier(inDesc));
        expect(tier(inDesc)).toBeGreaterThan(tier(scattered));
        expect(tier(scattered)).toBeGreaterThan(1);
    });

    it("lets the best hit set the tier, whatever the number of hits", () => {
        const one: FeatureNode = {
            id: "a", label: { en: "A", fr: "A" }, files: ["src/sync.ts"],
        };
        const many: FeatureNode = {
            ...one,
            files: ["src/sync.ts", "src/x/sync.ts", "src/y/sync.ts"],
            description: { en: "sync", fr: "sync" },
            howItWorks: { en: "sync", fr: "sync" },
        };
        expect(fuzzyTier(many, "sync", "fr")).toBe(fuzzyTier(one, "sync", "fr"));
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
        // The label hit on « chat » keeps its whole subtree, by label:
        // « Compte… », « Sonde… », « Sources… ».
        expect(roots[0].children?.map((c) => c.id)).toEqual(
            ["chat.unread", "chat.call-spike", "chat.sources"],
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

    it("ranks an id hit and a label hit together, by label", () => {
        const tree: FeatureNode[] = [
            { id: "x.sync", label: { en: "X", fr: "X" } },
            { id: "a", label: { en: "Sync", fr: "Sync" } },
        ];
        expect(computeFlatLeaves(tree, { query: "sync" }).map((n) => n.id))
            .toEqual(["a", "x.sync"]);
    });

    it("ranks a description hit before scattered letters in the id", () => {
        const tree: FeatureNode[] = [
            { id: "s.y.n.c", label: { en: "A", fr: "A" } },
            { id: "b", label: { en: "B", fr: "B" },
              description: { en: "sync", fr: "sync" } },
        ];
        expect(computeFlatLeaves(tree, { query: "sync" }).map((n) => n.id))
            .toEqual(["b", "s.y.n.c"]);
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

    /** Group of `n` for `query`, read from the fields themselves: 3
     *  for a substring of the id or label, 2 for a substring of the
     *  description, a file or how-it-works, 1 for the rest. */
    const group = (n: FeatureNode, query: string): number => {
        const q = normalizeSearchText(query);
        const has = (text: string): boolean => normalizeSearchText(text).includes(q);
        if (has(n.id) || has(pickLabel(n.label, "fr"))) return 3;
        if (has(pickLabel(n.description, "fr"))
            || (n.files ?? []).some(has)
            || has(pickLabel(n.howItWorks, "fr"))) return 2;
        return 1;
    };

    it.each(["odoo", "note", "cam", "gps", "son"])(
        "'%s' lists name substrings, then text substrings, then scattered letters",
        (query) => {
            const flat = computeFlatLeaves(FEATURE_TREE, { query, lang: "fr" });
            const groups = flat.map((n) => group(n, query));
            expect(groups[0]).toBe(3);
            for (let i = 1; i < groups.length; i++) {
                expect(groups[i]).toBeLessThanOrEqual(groups[i - 1]);
            }
            // Inside a group, the label order applies.
            const byLabel = labelComparator("fr");
            for (let i = 1; i < flat.length; i++) {
                if (groups[i] === groups[i - 1]) {
                    expect(byLabel(flat[i - 1], flat[i])).toBeLessThan(0);
                }
            }
        },
    );

    it("'son' lists every label holding « son » before any scattered id", () => {
        const flat = computeFlatLeaves(FEATURE_TREE, { query: "son", lang: "fr" });
        const labelHolds = flat.map((n) =>
            normalizeSearchText(pickLabel(n.label, "fr")).includes("son"));
        const scatteredId = flat.map((n) => group(n, "son") === 1
            && subsequence(normalizeSearchText(n.id), "son"));
        expect(labelHolds).toContain(true);
        expect(scatteredId).toContain(true);
        expect(labelHolds.lastIndexOf(true)).toBeLessThan(scatteredId.indexOf(true));
    });
});

describe("search in the titles only", () => {
    const node = TREE[0].children![0]; // alpha.one, « Alpha Un »

    it("matches the label in the page language, substring first", () => {
        expect(fuzzyTier(node, "alpha un", "fr", true)).toBe(4);
        expect(fuzzyTier(node, "ALPHA", "en", true)).toBe(4);
        // « Alpha One » is the English label: absent in French.
        expect(fuzzyTier(node, "one", "fr", true)).toBe(0);
        expect(fuzzyTier(node, "one", "en", true)).toBe(4);
    });

    it("ignores the id, description, files and how-it-works", () => {
        // Each of these finds alpha.one when every text is searched.
        for (const q of ["alpha.one", "premiere", "src/alpha", "comment ca"]) {
            expect(fuzzyTier(node, q, "fr")).toBeGreaterThan(1);
            expect(fuzzyTier(node, q, "fr", true)).toBe(0);
        }
    });

    it("takes no scattered letters: the label holds the query or not", () => {
        // « aun » : A(lpha) U(n), scattered in « Alpha Un ».
        expect(fuzzyTier(node, "aun", "fr", true)).toBe(0);
        expect(fuzzyTier(node, "au", "fr", true)).toBe(0);
        // Scattered in the id « alpha.one » only.
        expect(fuzzyTier(node, "aoe", "fr", true)).toBe(0);
    });

    it("reads a run of spaces, in the query or the label, as one", () => {
        expect(fuzzyTier(node, "alpha   un", "fr", true)).toBe(4);
        const spaced = { ...node, label: { en: "Alpha One", fr: "Alpha\u00a0 Un" } };
        expect(fuzzyTier(spaced, "alpha un", "fr", true)).toBe(4);
    });

    it("returns 1 for an empty query", () => {
        expect(fuzzyTier(node, " ", "fr", true)).toBe(1);
    });

    it("filters the flat leaves, the tree and the graph alike", () => {
        const opts = { query: "premiere", titlesOnly: true };
        expect(computeFlatLeaves(TREE, opts)).toEqual([]);
        expect(computeFilteredRoots(TREE, opts)).toEqual([]);
        expect(computeGraphGroups(TREE, opts)).toEqual([]);
        expect(computeMatrix(TREE, opts)).toEqual([]);
        expect(computeSearchOpenIds(TREE, opts)).toEqual([]);
        const deux = { query: "deux", titlesOnly: true };
        expect(computeFlatLeaves(TREE, deux).map((n) => n.id)).toEqual(["alpha.two"]);
        expect(computeSearchOpenIds(TREE, deux)).toEqual(["alpha"]);
    });

    it("leaves out a word found only in a description of the catalogue", () => {
        // No id or label of the catalogue holds « maplibre »; a
        // description does.
        const all = computeFlatLeaves(FEATURE_TREE, { query: "maplibre", lang: "fr" });
        expect(all.length).toBeGreaterThan(0);
        expect(computeFlatLeaves(FEATURE_TREE,
            { query: "maplibre", lang: "fr", titlesOnly: true })).toEqual([]);
        expect(computeFilteredRoots(FEATURE_TREE,
            { query: "maplibre", lang: "fr", titlesOnly: true })).toEqual([]);
    });

    it("keeps on the catalogue only the labels that hold the query", () => {
        // « nfc » sits in many ids and in a few labels.
        const flat = computeFlatLeaves(FEATURE_TREE,
            { query: "nfc", lang: "fr", titlesOnly: true });
        const label = (n: FeatureNode) => normalizeSearchText(pickLabel(n.label, "fr"));
        const holds = (n: FeatureNode) => label(n).includes("nfc");
        const exact = flat.filter(holds);
        expect(exact.length).toBeGreaterThan(0);
        expect(flat).toEqual(exact);
        // Every text searched, the id hits come in beside the labels.
        const everyText = computeFlatLeaves(FEATURE_TREE, { query: "nfc", lang: "fr" });
        expect(everyText.length).toBeGreaterThan(flat.length);
        expect(everyText.filter(holds).map((n) => n.id))
            .toEqual(exact.map((n) => n.id));
        const byLabel = labelComparator("fr");
        for (let i = 1; i < exact.length; i++) {
            expect(byLabel(exact[i - 1], exact[i])).toBeLessThan(0);
        }
    });
    it("'liste' keeps only the labels holding it, and their ancestors", () => {
        const opts = { query: "liste", lang: "fr" as const, titlesOnly: true };
        const label = (n: FeatureNode) => normalizeSearchText(pickLabel(n.label, "fr"));
        const flat = computeFlatLeaves(FEATURE_TREE, opts);
        expect(flat.length).toBeGreaterThan(0);
        expect(flat.filter((n) => !label(n).includes("liste"))).toEqual([]);
        // In the tree, a node without « liste » is there for a match
        // above or below it.
        const holds = (n: FeatureNode) => label(n).includes("liste");
        const holdsBelow = (n: FeatureNode): boolean =>
            holds(n) || (n.children ?? []).some(holdsBelow);
        const stray: string[] = [];
        const walk = (n: FeatureNode, inMatch: boolean): void => {
            if (!inMatch && !holdsBelow(n)) stray.push(n.id);
            for (const c of n.children ?? []) walk(c, inMatch || holds(n));
        };
        const roots = computeFilteredRoots(FEATURE_TREE, opts);
        roots.forEach((r) => walk(r, false));
        expect(stray).toEqual([]);
        const kept = flatten(roots);
        // Scattered in it, no « liste » in a row.
        expect(kept.map((n) => pickLabel(n.label, "fr")))
            .not.toContain("Les enregistrements d'une carte vers une note ou le presse-papiers");
    });
});

describe("the rows a search matches itself", () => {
    it("lists the nodes that match, not the parents kept around them", () => {
        expect(computeSearchHitIds(SEARCH_TREE, { query: "jetable" }))
            .toEqual(["chat.call-spike"]);
        // « clavardage » is in the branch label and in one child's.
        expect(computeSearchHitIds(SEARCH_TREE, { query: "clavardage" }))
            .toEqual(["chat", "chat.sources"]);
    });

    it("leaves out the children a matching branch brings along", () => {
        const tree: FeatureNode[] = [{
            id: "r", label: { en: "Root", fr: "Racine" },
            children: [{ id: "r.k", label: { en: "Kid", fr: "Enfant" } }],
        }];
        expect(computeSearchHitIds(tree, { query: "racine" })).toEqual(["r"]);
    });

    it("follows the titles-only switch and the status filter", () => {
        expect(computeSearchHitIds(SEARCH_TREE, { query: "chat.sources" }))
            .toEqual(["chat.sources"]);
        expect(computeSearchHitIds(SEARCH_TREE, { query: "chat.sources", titlesOnly: true }))
            .toEqual([]);
        expect(computeSearchHitIds(SEARCH_TREE, { query: "jetable", statusFilter: "stable" }))
            .toEqual([]);
    });

    it("is empty without a query", () => {
        expect(computeSearchHitIds(SEARCH_TREE, { query: "  " })).toEqual([]);
        expect(computeSearchHitIds(SEARCH_TREE, { statusFilter: "stable" })).toEqual([]);
    });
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
        // By French label: « Alpha Deux » before « Alpha Un ».
        const ids = computeFlatLeaves(TREE).map((n) => n.id);
        expect(ids).toEqual(["alpha.two", "alpha.one", "beta.one"]);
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
    it("returns a sorted copy of the tree when no filters set", () => {
        const result = computeFilteredRoots(TREE);
        expect(result).not.toBe(TREE);
        expect(result.map((n) => n.id)).toEqual(["alpha", "beta"]);
        expect(result[0].children?.map((c) => c.id)).toEqual(["alpha.two", "alpha.one"]);
        expect(TREE[0].children?.map((c) => c.id)).toEqual(["alpha.one", "alpha.two"]);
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

// Labels whose order differs between the declaration, French and
// English, with an emoji, an accent and a number.
const SORT_TREE: FeatureNode[] = [
    {
        id: "z",
        label: { en: "Zebra", fr: "Zèbre" },
        children: [
            { id: "z.10", label: { en: "Step 10", fr: "Étape 10" } },
            { id: "z.2", label: { en: "Step 2", fr: "Étape 2" } },
            { id: "z.f", label: { en: "Ending", fr: "Fin" } },
            { id: "z.d", label: { en: "Departure", fr: "Début" } },
        ],
    },
    {
        id: "n",
        label: { en: "📝 Notes", fr: "📝 Notes" },
        children: [
            { id: "n.t", label: { en: "Text", fr: "Texte" } },
            { id: "n.e", label: { en: "Editor", fr: "Éditeur" } },
        ],
    },
    {
        id: "e",
        label: { en: "Exchange", fr: "Échange" },
        children: [
            { id: "e.x", label: { en: "x", fr: "x" } },
        ],
    },
    { id: "c", label: { en: "Camera", fr: "Caméra" } },
];

describe("alphabetical order", () => {
    const ids = (nodes: FeatureNode[]) => nodes.map((n) => n.id);
    const snapshot = JSON.stringify(SORT_TREE);

    it("drops leading emoji and symbols from the sort key", () => {
        expect(labelSortKey("📝 Notes")).toBe("Notes");
        expect(labelSortKey("🎛️ Stream Deck")).toBe("Stream Deck");
        expect(labelSortKey("Étape 2")).toBe("Étape 2");
    });

    it("sorts roots and children by the French label", () => {
        const roots = computeFilteredRoots(SORT_TREE, { lang: "fr" });
        // « Caméra », « Échange », « 📝 Notes » under N, « Zèbre ».
        expect(ids(roots)).toEqual(["c", "e", "n", "z"]);
        // « Éditeur » with the E, before « Texte ».
        expect(ids(roots[2].children!)).toEqual(["n.e", "n.t"]);
        // « Début », « Étape 2 », « Étape 10 », « Fin ».
        expect(ids(roots[3].children!)).toEqual(["z.d", "z.2", "z.10", "z.f"]);
    });

    it("sorts roots and children by the English label", () => {
        const roots = computeFilteredRoots(SORT_TREE, { lang: "en" });
        expect(ids(roots)).toEqual(["c", "e", "n", "z"]);
        expect(ids(roots[2].children!)).toEqual(["n.e", "n.t"]);
        // « Departure », « Ending », « Step 2 », « Step 10 ».
        expect(ids(roots[3].children!)).toEqual(["z.d", "z.f", "z.2", "z.10"]);
    });

    it("sorts the flat views by label, the language changing the order", () => {
        expect(ids(computeFlatLeaves(SORT_TREE, { lang: "fr" })))
            .toEqual(["c", "z.d", "n.e", "z.2", "z.10", "z.f", "n.t", "e.x"]);
        expect(ids(computeFlatLeaves(SORT_TREE, { lang: "en" })))
            .toEqual(["c", "z.d", "n.e", "z.f", "z.2", "z.10", "n.t", "e.x"]);
        expect(computeMatrix(SORT_TREE, { lang: "en" }).map((r) => r.id))
            .toEqual(["c", "z.d", "n.e", "z.f", "z.2", "z.10", "n.t", "e.x"]);
        expect(ids(computeGraphGroups(SORT_TREE, { lang: "fr" })[0].nodes))
            .toEqual(["c", "z.d", "n.e", "z.2", "z.10", "z.f", "n.t", "e.x"]);
    });

    it("keeps every level sorted under a status filter", () => {
        const tree: FeatureNode[] = [{
            id: "r", label: { en: "R", fr: "R" },
            children: [
                { id: "r.b", label: { en: "B", fr: "B" }, status: "stable" },
                { id: "r.a", label: { en: "A", fr: "A" }, status: "stable" },
                { id: "r.c", label: { en: "C", fr: "C" }, status: "broken" },
            ],
        }];
        const roots = computeFilteredRoots(tree, { statusFilter: "stable" });
        expect(ids(roots[0].children!)).toEqual(["r.a", "r.b"]);
    });

    it("sorts a search by tier, then by label inside a tier", () => {
        const tree: FeatureNode[] = [
            { id: "a", label: { en: "Zulu", fr: "Zoulou" },
              description: { en: "sync", fr: "sync" } },
            { id: "b", label: { en: "Sync later", fr: "Sync plus tard" } },
            { id: "c", label: { en: "Alpha", fr: "Alpha" },
              description: { en: "sync sync", fr: "sync sync" },
              files: ["src/sync.ts"], howItWorks: { en: "sync", fr: "sync" } },
            { id: "d", label: { en: "Auto sync", fr: "Synchro auto" } },
        ];
        expect(fuzzyTier(tree[1], "sync", "en")).toBeGreaterThan(
            fuzzyTier(tree[0], "sync", "en"));
        expect(fuzzyTier(tree[2], "sync", "en"))
            .toBe(fuzzyTier(tree[0], "sync", "en"));
        // Label tier: « Auto sync », « Sync later »; description tier:
        // « Alpha » before « Zulu », whatever its extra hits.
        expect(ids(computeFlatLeaves(tree, { query: "sync", lang: "en" })))
            .toEqual(["d", "b", "c", "a"]);
        // « Sync plus tard » before « Synchro auto » in French.
        expect(ids(computeFlatLeaves(tree, { query: "sync", lang: "fr" })))
            .toEqual(["b", "d", "c", "a"]);
    });

    it("puts any substring hit ahead of scattered letters", () => {
        const tree: FeatureNode[] = [
            { id: "x1", label: { en: "Calm mode", fr: "Mode calme" } },
            { id: "x2", label: { en: "Camera", fr: "Caméra" } },
            { id: "x3", label: { en: "Alpha", fr: "Alpha" },
              description: { en: "camera", fr: "caméra" } },
        ];
        // « Calm mode » sorts first but holds « cam » only as scattered
        // letters; « Camera » holds it as is, and so does the
        // description of « Alpha ».
        expect(fuzzyTier(tree[1], "cam", "en")).toBeGreaterThan(
            fuzzyTier(tree[2], "cam", "en"));
        expect(fuzzyTier(tree[2], "cam", "en")).toBeGreaterThan(
            fuzzyTier(tree[0], "cam", "en"));
        expect(ids(computeFlatLeaves(tree, { query: "cam", lang: "en" })))
            .toEqual(["x2", "x3", "x1"]);
        expect(ids(computeFlatLeaves(tree, { query: "cam", lang: "fr" })))
            .toEqual(["x2", "x3", "x1"]);
    });

    it("returns tier 0 without a match, 1 for an empty query, more for a hit", () => {
        expect(fuzzyTier(SORT_TREE[3], "zzqx", "fr")).toBe(0);
        expect(fuzzyTier(SORT_TREE[3], "  ", "fr")).toBe(1);
        const weakest: FeatureNode = {
            id: "w", label: { en: "W", fr: "W" },
            howItWorks: { en: "uses a camera", fr: "utilise une caméra" },
        };
        expect(fuzzyTier(weakest, "camera", "en")).toBeGreaterThan(1);
    });

    it("sorts the dashboard's missing ids by label, before the cut", () => {
        // No leaf of SORT_TREE has a test, a description or a demo.
        const missing = (lang: "fr" | "en") => computeDashboard(SORT_TREE, lang)
            .missing.find((g) => g.kind === "Sans test")!.ids;
        expect(missing("fr"))
            .toEqual(["c", "z.d", "n.e", "z.2", "z.10", "z.f", "n.t", "e.x"]);
        expect(missing("en"))
            .toEqual(["c", "z.d", "n.e", "z.f", "z.2", "z.10", "n.t", "e.x"]);
        // 25 leaves declared from Z down to A: the 20 kept are the
        // first 20 by label, not the first 20 declared.
        const letters = "ABCDEFGHIJKLMNOPQRSTUVWXY".split("").reverse();
        const many: FeatureNode[] = letters.map((l) => ({
            id: "k" + l, label: { en: l, fr: l },
        }));
        const kept = computeDashboard(many, "fr").missing[0].ids;
        expect(kept).toEqual("ABCDEFGHIJKLMNOPQRST".split("").map((l) => "k" + l));
    });

    it("sorts ids by their label, an unknown id by itself", () => {
        const input = ["z.f", "unknown", "z.2", "c"];
        expect(sortIdsByLabel(input, SORT_TREE, "fr"))
            .toEqual(["c", "z.2", "z.f", "unknown"]);
        expect(sortIdsByLabel(input, SORT_TREE, "en"))
            .toEqual(["c", "z.f", "z.2", "unknown"]);
        expect(input).toEqual(["z.f", "unknown", "z.2", "c"]);
    });

    it("leaves the input tree untouched", () => {
        computeFilteredRoots(SORT_TREE, { lang: "fr" });
        computeFilteredRoots(SORT_TREE, { lang: "en", query: "step" });
        computeFlatLeaves(SORT_TREE, { lang: "en" });
        sortTreeByLabel(SORT_TREE, "fr");
        expect(JSON.stringify(SORT_TREE)).toBe(snapshot);
    });

    it("sorts the real catalogue without changing it", () => {
        const before = JSON.stringify(FEATURE_TREE);
        const coll = new Intl.Collator("fr", { sensitivity: "base", numeric: true });
        const check = (nodes: FeatureNode[]) => {
            const keys = nodes.map((n) => labelSortKey(pickLabel(n.label, "fr")));
            for (let i = 1; i < keys.length; i++) {
                expect(coll.compare(keys[i - 1], keys[i])).toBeLessThanOrEqual(0);
            }
            for (const n of nodes) if (n.children) check(n.children);
        };
        const roots = computeFilteredRoots(FEATURE_TREE, { lang: "fr" });
        check(roots);
        expect(ids(roots)).not.toEqual(ids(FEATURE_TREE));
        expect(JSON.stringify(FEATURE_TREE)).toBe(before);
    });
});
