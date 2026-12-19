/**
 * Pure functions backing the Features panel views — extracted so
 * they can be unit-tested without spinning up the Owl component.
 */
import type {
    FeatureNode,
    FeatureI18n,
} from "../../../data/featureCatalog";

export type Lang = "fr" | "en";

export function flatten(nodes: FeatureNode[]): FeatureNode[] {
    const out: FeatureNode[] = [];
    const walk = (n: FeatureNode) => {
        out.push(n);
        n.children?.forEach(walk);
    };
    nodes.forEach(walk);
    return out;
}

export function pickLabel(
    value: FeatureI18n | undefined,
    lang: Lang,
    fallback = "",
): string {
    if (!value) return fallback;
    return value[lang] || value.fr || value.en || fallback;
}

/** Walk the tree to find every ancestor id of `targetId` (excluding
 *  the target itself). Returns null if `targetId` doesn't exist. */
export function ancestorIdsOf(
    targetId: string,
    nodes: FeatureNode[],
): string[] | null {
    const dfs = (list: FeatureNode[], path: string[]): string[] | null => {
        for (const n of list) {
            if (n.id === targetId) return path;
            if (n.children) {
                const r = dfs(n.children, [...path, n.id]);
                if (r !== null) return r;
            }
        }
        return null;
    };
    return dfs(nodes, []);
}

/** Reverse-dependency index: id → ids that declare it in dependsOn. */
export function buildUsedByIndex(
    nodes: FeatureNode[],
): Map<string, string[]> {
    const idx = new Map<string, string[]>();
    for (const n of flatten(nodes)) {
        for (const dep of n.dependsOn ?? []) {
            const list = idx.get(dep) ?? [];
            list.push(n.id);
            idx.set(dep, list);
        }
    }
    return idx;
}

export function subsequence(haystack: string, needle: string): boolean {
    let j = 0;
    for (let i = 0; i < haystack.length && j < needle.length; i++) {
        if (haystack[i] === needle[j]) j++;
    }
    return j === needle.length;
}

/** Lower-case `text`, strip its diacritics (NFD, then the combining
 *  marks dropped) and turn each run of white space, the no-break ones
 *  included, into one space, so « échange » and « Echange » both read
 *  « echange » and « liste  des » reads « liste des ». */
export function normalizeSearchText(text: string): string {
    return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ").toLowerCase();
}

/** Shortest query for which a subsequence counts as a match: below
 *  it, two scattered letters are found in nearly every label. */
export const MIN_SUBSEQUENCE_QUERY = 3;

/** Relevance tier of `node` for `q`, 0 for no match, 1 for an empty
 *  query, which every node matches. Higher = better.
 *
 *  The query and every field are compared after normalizeSearchText.
 *  A substring of the id or the label gives tier 4, a substring of the
 *  description, of a file path or of howItWorks tier 3, and the query
 *  as letters in order, scattered, in the id or the label tier 2. The
 *  best hit alone sets the tier: a prefix and an inner hit, one hit or
 *  many, share it, so nodes of one tier are hits of equal quality.
 *  Scattered letters count only in the id and the label, and only for
 *  a query of MIN_SUBSEQUENCE_QUERY characters or more: in a long
 *  text, almost any word is a subsequence. The issues are not read.
 *
 *  With `titlesOnly`, the label in `lang` is the only field read, and
 *  only as a substring: the label holding the query gives tier 4, any
 *  other node 0, scattered letters and hits in the id or another text
 *  included. */
export function fuzzyTier(
    node: FeatureNode,
    q: string,
    lang: Lang,
    titlesOnly = false,
): number {
    const query = normalizeSearchText(q.trim());
    if (!query) return 1;
    const label = normalizeSearchText(pickLabel(node.label, lang));
    if (titlesOnly) return label.includes(query) ? 4 : 0;
    const id = normalizeSearchText(node.id);
    if (id.includes(query) || label.includes(query)) return 4;
    const holds = (text: string | undefined): boolean =>
        !!text && normalizeSearchText(text).includes(query);
    if (holds(pickLabel(node.description, lang))
        || (node.files ?? []).some(holds)
        || holds(pickLabel(node.howItWorks, lang))) return 3;
    if (query.length >= MIN_SUBSEQUENCE_QUERY
        && (subsequence(id, query) || subsequence(label, query))) return 2;
    return 0;
}

/** Sort key of a label: its leading emoji, symbols and spaces
 *  dropped, so « 📝 Notes » files under N. */
export function labelSortKey(label: string): string {
    return label.replace(/^[^\p{L}\p{N}]+/u, "");
}

/** Comparator of nodes by their label in `lang`, through an
 *  Intl.Collator of that language: case and accents ignored, so « É »
 *  sorts with « E », and digits compared as numbers. Equal labels
 *  fall back to the id, so the order never depends on the input. */
export function labelComparator(
    lang: Lang,
): (a: FeatureNode, b: FeatureNode) => number {
    const collator = new Intl.Collator(lang, {
        sensitivity: "base",
        numeric: true,
    });
    const keys = new Map<FeatureNode, string>();
    const key = (n: FeatureNode): string => {
        let k = keys.get(n);
        if (k === undefined) {
            k = labelSortKey(pickLabel(n.label, lang, n.id));
            keys.set(n, k);
        }
        return k;
    };
    return (a, b) =>
        collator.compare(key(a), key(b))
        || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Copy of `ids` in labelComparator order of the nodes they name in
 *  `nodes`, searched at every level. An id no node holds sorts by the
 *  id itself, as the page shows it. `ids` is left as is. */
export function sortIdsByLabel(
    ids: string[],
    nodes: FeatureNode[],
    lang: Lang,
): string[] {
    const byId = new Map(flatten(nodes).map((n) => [n.id, n]));
    return ids
        .map((id): FeatureNode => byId.get(id) ?? { id, label: { en: id, fr: id } })
        .sort(labelComparator(lang))
        .map((n) => n.id);
}

/** Copy of `nodes` with every level sorted by labelComparator. The
 *  nodes that hold children are copied too; `nodes` is left as is. */
export function sortTreeByLabel(nodes: FeatureNode[], lang: Lang): FeatureNode[] {
    const byLabel = labelComparator(lang);
    const sortLevel = (list: FeatureNode[]): FeatureNode[] =>
        list
            .map((n) =>
                n.children ? { ...n, children: sortLevel(n.children) } : n)
            .sort(byLabel);
    return sortLevel(nodes);
}

export interface FilterOpts {
    query?: string;
    statusFilter?: string;
    lang?: Lang;
    /** Match the query against the label in `lang` alone, as a
     *  substring (fuzzyTier). Every view filtered through FilterOpts
     *  follows it. */
    titlesOnly?: boolean;
}

/** Leaves only, filtered by status and query, in a new array. Without
 *  a query, the leaves come in labelComparator order. With one, they
 *  come by fuzzyTier, highest first: a substring of the id or the
 *  label, then a substring of the description, the files or
 *  howItWorks, then scattered letters in the id or the label; the
 *  leaves of one tier come in labelComparator order. */
export function computeFlatLeaves(
    nodes: FeatureNode[],
    opts: FilterOpts = {},
): FeatureNode[] {
    const q = (opts.query ?? "").trim();
    const sf = opts.statusFilter ?? "";
    const lang = opts.lang ?? "fr";
    const leaves = flatten(nodes).filter((n) => {
        if (n.children && n.children.length > 0) return false;
        if (sf && (n.status ?? "") !== sf) return false;
        return true;
    });
    const byLabel = labelComparator(lang);
    if (!q) return leaves.sort(byLabel);
    return leaves
        .map((n) => ({ n, t: fuzzyTier(n, q, lang, !!opts.titlesOnly) }))
        .filter((e) => e.t > 0)
        .sort((a, b) => b.t - a.t || byLabel(a.n, b.n))
        .map((e) => e.n);
}

/** Filtered tree (preserves shape), every level in labelComparator
 *  order, built from copies so `nodes` is left as is. A node that
 *  matches the query itself is kept with its whole subtree; any other
 *  branch is kept for the matching nodes below it. The status filter
 *  constrains the leaves only, so a branch whose leaves all fail it
 *  is dropped. */
export function computeFilteredRoots(
    nodes: FeatureNode[],
    opts: FilterOpts = {},
): FeatureNode[] {
    const q = (opts.query ?? "").trim();
    const sf = opts.statusFilter ?? "";
    const lang = opts.lang ?? "fr";
    if (!q && !sf) return sortTreeByLabel(nodes, lang);
    const byLabel = labelComparator(lang);
    const statusOk = (n: FeatureNode): boolean =>
        !sf || (n.status ?? "") === sf;
    const filt = (n: FeatureNode, ancestorMatched: boolean): FeatureNode | null => {
        const matched = ancestorMatched || !q
            || fuzzyTier(n, q, lang, !!opts.titlesOnly) > 0;
        const isLeaf = !n.children || n.children.length === 0;
        if (isLeaf) return matched && statusOk(n) ? { ...n } : null;
        const kids = n.children!
            .map((c) => filt(c, matched))
            .filter((c): c is FeatureNode => c !== null);
        if (kids.length === 0) return null;
        return { ...n, children: kids.sort(byLabel) };
    };
    return nodes
        .map((n) => filt(n, false))
        .filter((n): n is FeatureNode => n !== null)
        .sort(byLabel);
}

/** Ids of the branches a search opens on its own: every ancestor of a
 *  node that matches `opts.query` itself, inside the tree
 *  computeFilteredRoots keeps. Empty for an empty query, where the
 *  manual expansion state applies. */
export function computeSearchOpenIds(
    nodes: FeatureNode[],
    opts: FilterOpts = {},
): string[] {
    const q = (opts.query ?? "").trim();
    if (!q) return [];
    const lang = opts.lang ?? "fr";
    const open = new Set<string>();
    const walk = (n: FeatureNode, path: string[]): void => {
        if (fuzzyTier(n, q, lang, !!opts.titlesOnly) > 0) {
            for (const a of path) open.add(a);
        }
        for (const c of n.children ?? []) walk(c, [...path, n.id]);
    };
    for (const r of computeFilteredRoots(nodes, opts)) walk(r, []);
    return [...open];
}

/** Ids of the nodes that match `opts.query` themselves, inside the
 *  tree computeFilteredRoots keeps, in its order: the parents kept for
 *  a match below them and the children a matching branch brings along
 *  are left out. Empty for an empty query. */
export function computeSearchHitIds(
    nodes: FeatureNode[],
    opts: FilterOpts = {},
): string[] {
    const q = (opts.query ?? "").trim();
    if (!q) return [];
    const lang = opts.lang ?? "fr";
    const hits: string[] = [];
    const walk = (n: FeatureNode): void => {
        if (fuzzyTier(n, q, lang, !!opts.titlesOnly) > 0) hits.push(n.id);
        n.children?.forEach(walk);
    };
    computeFilteredRoots(nodes, opts).forEach(walk);
    return hits;
}

/** Expansion state of the Features tree. `expanded` is the manual
 *  state, the one that applies without a query. During a search,
 *  `searchOpen` holds the branches the search opens and
 *  `searchExpanded` the user's own toggles, which win over it. */
export interface TreeExpansion {
    query: string;
    expanded: Record<string, boolean>;
    searchOpen: Record<string, boolean>;
    searchExpanded: Record<string, boolean>;
}

export function isNodeExpanded(id: string, s: TreeExpansion): boolean {
    if (s.query.trim().length === 0) return !!s.expanded[id];
    const own = s.searchExpanded[id];
    if (own !== undefined) return own;
    return !!s.searchOpen[id];
}

/** Flip the expansion of `id` in place. During a search the flip is
 *  recorded in `searchExpanded` and leaves the manual state alone. */
export function toggleNodeExpanded(id: string, s: TreeExpansion): void {
    const next = !isNodeExpanded(id, s);
    if (s.query.trim().length === 0) s.expanded[id] = next;
    else s.searchExpanded[id] = next;
}

export interface MatrixRow {
    id: string;
    label: FeatureI18n;
    status: string;
    hasTests: boolean;
    hasHowItWorks: boolean;
    demoKind: string;
    permsCount: number;
    filesCount: number;
    depsCount: number;
}

export function computeMatrix(
    nodes: FeatureNode[],
    opts: FilterOpts = {},
): MatrixRow[] {
    return computeFlatLeaves(nodes, opts).map((n) => ({
        id: n.id,
        label: n.label,
        status: n.status ?? "",
        hasTests: (n.tests?.length ?? 0) > 0,
        hasHowItWorks: !!n.howItWorks,
        demoKind: n.demo ? n.demo.kind : "—",
        permsCount: n.permissions?.length ?? 0,
        filesCount: n.files?.length ?? 0,
        depsCount: n.dependsOn?.length ?? 0,
    }));
}

export interface DashboardData {
    total: number;
    testsCoverage: number;
    howItWorksCoverage: number;
    demoCoverage: number;
    byStatus: Array<{ status: string; count: number; pct: number }>;
    perms: Array<{ name: string; count: number }>;
    missing: Array<{ kind: MissingKind; ids: string[] }>;
}

/** What a leaf lacks, one `missing` group of the dashboard each; the
 *  page draws each kind as a label in its language. */
export type MissingKind = "tests" | "description" | "howItWorks" | "demo";

/** A band of computeFreshness; the page draws each kind as a label in
 *  its language. */
export type FreshnessKind = "hot" | "warm" | "cold" | "stale" | "unknown";

/** Counts of the leaves of `nodes`. The `missing` lists hold the ids
 *  of the leaves without a test, description, howItWorks or demo, in
 *  labelComparator order of `lang`, cut to their first 20. */
export function computeDashboard(
    nodes: FeatureNode[],
    lang: Lang = "fr",
): DashboardData {
    const leaves = flatten(nodes)
        .filter((n) => !n.children || n.children.length === 0)
        .sort(labelComparator(lang));
    const total = leaves.length || 1;
    const pct = (n: number) => Math.round((n / total) * 100);

    const statusCount: Record<string, number> = {};
    const permCount: Record<string, number> = {};
    const missingTests: string[] = [];
    const missingHowItWorks: string[] = [];
    const missingDescription: string[] = [];
    const missingDemo: string[] = [];
    for (const n of leaves) {
        const st = n.status ?? "unknown";
        statusCount[st] = (statusCount[st] ?? 0) + 1;
        for (const p of n.permissions ?? []) permCount[p] = (permCount[p] ?? 0) + 1;
        if (!n.tests || n.tests.length === 0) missingTests.push(n.id);
        if (!n.howItWorks) missingHowItWorks.push(n.id);
        if (!n.description) missingDescription.push(n.id);
        if (!n.demo) missingDemo.push(n.id);
    }

    const order = ["broken", "experimental", "stable", "deprecated", "unknown"];
    const byStatus = order
        .filter((s) => (statusCount[s] ?? 0) > 0)
        .map((status) => ({
            status,
            count: statusCount[status],
            pct: pct(statusCount[status]),
        }));
    const perms = Object.entries(permCount)
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count);

    return {
        total: leaves.length,
        testsCoverage: pct(leaves.length - missingTests.length),
        howItWorksCoverage: pct(leaves.length - missingHowItWorks.length),
        demoCoverage: pct(leaves.length - missingDemo.length),
        byStatus,
        perms,
        missing: ([
            { kind: "tests", ids: missingTests.slice(0, 20) },
            { kind: "description", ids: missingDescription.slice(0, 20) },
            { kind: "howItWorks", ids: missingHowItWorks.slice(0, 20) },
            { kind: "demo", ids: missingDemo.slice(0, 20) },
        ] as DashboardData["missing"]).filter((g) => g.ids.length > 0),
    };
}

/** Map each leaf id to a "freshness bucket" based on last-touch ts.
 *  - hot:   touched in last 14 days
 *  - warm:  14–60 days
 *  - cold:  60–180 days
 *  - stale: >180 days
 *  - unknown: no timestamp
 *  Plus a sorted list of the staleest leaves for surfacing.
 */
export interface FreshnessData {
    buckets: Array<{ kind: FreshnessKind; count: number; ids: string[] }>;
    staleest: Array<{ id: string; ts: number; ageDays: number }>;
}

const DAY = 86400 * 1000;

export function computeFreshness(
    nodes: FeatureNode[],
    touchMap: Record<string, { ts: number }>,
    now: number = Date.now(),
): FreshnessData {
    const leaves = flatten(nodes).filter(
        (n) => !n.children || n.children.length === 0,
    );
    const hot: string[] = [];
    const warm: string[] = [];
    const cold: string[] = [];
    const stale: string[] = [];
    const unknown: string[] = [];
    const ages: Array<{ id: string; ts: number; ageDays: number }> = [];
    for (const n of leaves) {
        const t = touchMap[n.id]?.ts;
        if (!t) { unknown.push(n.id); continue; }
        const ageDays = Math.floor((now - t) / DAY);
        ages.push({ id: n.id, ts: t, ageDays });
        if (ageDays <= 14) hot.push(n.id);
        else if (ageDays <= 60) warm.push(n.id);
        else if (ageDays <= 180) cold.push(n.id);
        else stale.push(n.id);
    }
    const buckets = ([
        { kind: "hot",     count: hot.length,     ids: hot },
        { kind: "warm",    count: warm.length,    ids: warm },
        { kind: "cold",    count: cold.length,    ids: cold },
        { kind: "stale",   count: stale.length,   ids: stale },
        { kind: "unknown", count: unknown.length, ids: unknown },
    ] as FreshnessData["buckets"]).filter((b) => b.count > 0);
    const staleest = ages.sort((a, b) => b.ageDays - a.ageDays).slice(0, 10);
    return { buckets, staleest };
}

export function computeGraphGroups(
    nodes: FeatureNode[],
    opts: FilterOpts = {},
): Array<{ status: string; nodes: FeatureNode[] }> {
    const order = ["broken", "experimental", "stable", "deprecated", "unknown"];
    const buckets: Record<string, FeatureNode[]> = {};
    for (const k of order) buckets[k] = [];
    for (const n of computeFlatLeaves(nodes, opts)) {
        buckets[n.status ?? "unknown"].push(n);
    }
    return order
        .filter((s) => buckets[s].length > 0)
        .map((status) => ({ status, nodes: buckets[status] }));
}
