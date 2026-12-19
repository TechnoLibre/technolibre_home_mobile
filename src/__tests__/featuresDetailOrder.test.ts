// @vitest-environment jsdom
// Options › Fonctionnalités lists, besides the tree and the search
// results, the features still to complete on the dashboard, each graph
// node's dependencies and, in a feature's detail, what it depends on
// and what uses it. Each of these lists shows labels and follows the
// label order of the page language.
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the screen on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { EventBus, mount } from "@odoo/owl";
import { OptionsFeaturesComponent } from "../components/options/features/options_features_component";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import {
    buildUsedByIndex,
    computeDashboard,
    computeGraphGroups,
    flatten,
    labelSortKey,
    pickLabel,
} from "../components/options/features/featureViewUtils";

let destroy: (() => void) | null = null;
let component: any = null;

/** The view mounted on the detail of feature `id`, through `?id=`. */
async function mounted(id: string): Promise<HTMLElement> {
    const store: Record<string, string> = { app_lang: "fr" };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    history.replaceState(null, "", "/options/features?id=" + id);
    const host = document.createElement("div");
    document.body.appendChild(host);
    component = await mount(OptionsFeaturesComponent as any, host,
        { env: { eventBus: new EventBus() } } as any);
    destroy = () => component.__owl__.app.destroy();
    for (let i = 0; i < 50 && !host.querySelector(".features__detail"); i++) {
        await new Promise((r) => setTimeout(r, 10));
    }
    return host;
}

async function nextRender(): Promise<void> {
    const before = document.body.innerHTML;
    for (let i = 0; i < 50 && document.body.innerHTML === before; i++) {
        await new Promise((r) => setTimeout(r, 10));
    }
}

afterEach(() => {
    destroy?.();
    destroy = null;
    component = null;
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
});

const ALL = flatten(FEATURE_TREE);
const BY_ID = new Map(ALL.map((n) => [n.id, n]));
const COLLATOR = new Intl.Collator("fr", { sensitivity: "base", numeric: true });
const labelOf = (id: string): string =>
    labelSortKey(pickLabel(BY_ID.get(id)?.label, "fr", id));
const sorted = (ids: string[]): boolean =>
    ids.every((id, i) => i === 0 || COLLATOR.compare(labelOf(ids[i - 1]), labelOf(id)) <= 0);

/** The labels of the list under the detail heading `title`. */
function listUnder(host: HTMLElement, title: string): string[] {
    const h3 = [...host.querySelectorAll(".features__detail h3")]
        .find((h) => h.textContent?.trim() === title);
    const ul = h3?.nextElementSibling;
    return [...(ul?.querySelectorAll("button.features__dep") ?? [])]
        .map((b) => b.textContent!.trim());
}

const frLabels = (ids: string[]): string[] =>
    ids.map((id) => pickLabel(BY_ID.get(id)?.label, "fr", id));
const shownSorted = (labels: string[]): boolean =>
    labels.every((l, i) => i === 0
        || COLLATOR.compare(labelSortKey(labels[i - 1]), labelSortKey(l)) <= 0);

describe("Fonctionnalités: lists beside the tree follow the label order", () => {
    it("« Dépend de » lists the dependencies by label", async () => {
        // A feature whose declared dependencies are out of label order.
        const node = ALL.find((n) => (n.dependsOn?.length ?? 0) > 1
            && !sorted(n.dependsOn!)) as FeatureNode;
        expect(node).toBeDefined();
        const host = await mounted(node.id);
        const shown = listUnder(host, "Dépend de");
        const want = [...node.dependsOn!].sort((a, b) =>
            COLLATOR.compare(labelOf(a), labelOf(b)));
        expect(shown).toEqual(frLabels(want));
        expect(shown).not.toEqual(frLabels(node.dependsOn!));
    });

    it("« Utilisé par » lists the dependents by label", async () => {
        const index = buildUsedByIndex(FEATURE_TREE);
        const [id, users] = [...index.entries()]
            .find(([, ids]) => ids.length > 1 && !sorted(ids))!;
        const host = await mounted(id);
        const shown = listUnder(host, "Utilisé par");
        const want = [...users].sort((a, b) => COLLATOR.compare(labelOf(a), labelOf(b)));
        expect(shown).toEqual(frLabels(want));
        expect(shown).not.toEqual(frLabels(users));
    });

    it("the dashboard's « À compléter » chips show labels, by label", async () => {
        const host = await mounted("");
        component.onViewChange("dashboard");
        await nextRender();
        const groups = [...host.querySelectorAll(".features__todo")][0]
            .querySelectorAll("li");
        expect(groups.length).toBeGreaterThan(0);
        const missing = computeDashboard(FEATURE_TREE, "fr").missing;
        expect(groups.length).toBe(missing.length);
        groups.forEach((li, i) => {
            const shown = [...li.querySelectorAll("button.features__dep")]
                .map((b) => b.textContent!.trim());
            expect(shown.length).toBeGreaterThan(0);
            // The chips read as labels, and the labels read in order.
            expect(shown).toEqual(frLabels(missing[i].ids));
            expect(shownSorted(shown)).toBe(true);
        });
    });

    it("the graph view lists each node's dependencies by label", async () => {
        const host = await mounted("");
        component.onViewChange("graph");
        await nextRender();
        // One row per leaf, in the order of the status groups.
        const leaves = computeGraphGroups(FEATURE_TREE, { lang: "fr" })
            .flatMap((g) => g.nodes);
        const rows = [...host.querySelectorAll(".features__graph-node")];
        expect(rows.length).toBe(leaves.length);
        let unsortedSeen = 0;
        leaves.forEach((n, i) => {
            const shown = [...rows[i].querySelectorAll(
                ".features__graph-deps button.features__dep")]
                .map((b) => b.textContent!.trim());
            const deps = n.dependsOn ?? [];
            const want = [...deps].sort((a, b) =>
                COLLATOR.compare(labelOf(a), labelOf(b)));
            expect(shown).toEqual(frLabels(want));
            if (!sorted(deps)) unsortedSeen++;
        });
        // The catalogue declares some dependencies out of label order.
        expect(unsortedSeen).toBeGreaterThan(0);
    });
});
