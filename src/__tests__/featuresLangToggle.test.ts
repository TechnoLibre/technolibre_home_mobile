// @vitest-environment jsdom
// Options › Fonctionnalités: the FR | EN control of the header shows
// which language the catalogue is in, both choices in view and the
// current one pressed, and choosing the other one redraws, in every
// view, the catalogue's labels and descriptions as well as the texts
// the page writes itself: counters, status list, matrix head, card
// footers, dashboard and the detail's section titles, none left in the
// language it was drawn in. With no language kept, the page starts in
// the app language, French when that is neither French nor English. The
// search field, its switch and the header title follow the app language
// instead.
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the screen on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { EventBus, mount } from "@odoo/owl";
import { OptionsFeaturesComponent } from "../components/options/features/options_features_component";
import { FEATURE_TREE } from "../data/featureCatalog";
import {
    buildUsedByIndex,
    computeDashboard,
    computeFlatLeaves,
    computeMatrix,
    flatten,
    pickLabel,
    type Lang,
} from "../components/options/features/featureViewUtils";
import type { FeatureNode } from "../data/featureCatalog";

let destroy: (() => void) | null = null;
let component: any = null;

/** The view mounted with the page language `lang` stored, null for
 *  none, and `appLang` as the app language. */
async function mounted(lang: Lang | null, appLang = "fr"): Promise<HTMLElement> {
    const store: Record<string, string> = { app_lang: appLang };
    if (lang !== null) store["options.features.lang"] = lang;
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    history.replaceState(null, "", "/options/features");
    const host = document.createElement("div");
    document.body.appendChild(host);
    component = await mount(OptionsFeaturesComponent as any, host,
        { env: { eventBus: new EventBus() } } as any);
    destroy = () => component.__owl__.app.destroy();
    return host;
}

async function settle(): Promise<void> {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 10));
}

const branches = flatten(FEATURE_TREE).filter((n) => n.children?.length);

/** Every branch of the tree opened, then the page settled. */
async function expandAll(): Promise<void> {
    for (const b of branches) component.state.expanded[b.id] = true;
    await settle();
}

const langButton = (host: HTMLElement, lang: Lang): HTMLButtonElement =>
    host.querySelector(`.features__lang button[lang='${lang}']`) as HTMLButtonElement;

/** The language the control shows pressed, null when none or both are. */
function pressedLang(host: HTMLElement): Lang | null {
    const on = (["fr", "en"] as const)
        .filter((l) => langButton(host, l).getAttribute("aria-pressed") === "true");
    return on.length === 1 ? on[0] : null;
}

/** Choose the language the page is not in. */
async function toggleLang(host: HTMLElement): Promise<void> {
    langButton(host, component.state.lang === "fr" ? "en" : "fr").click();
    await settle();
}

const texts = (host: HTMLElement, selector: string): string[] =>
    [...host.querySelectorAll(selector)].map((e) => e.textContent!.trim());

const sorted = (list: string[]): string[] => [...list].sort();

/** Labels of every node of the catalogue, in `lang`. */
const allLabels = (lang: Lang): string[] =>
    flatten(FEATURE_TREE).map((n) => pickLabel(n.label, lang).trim());

afterEach(() => {
    destroy?.();
    destroy = null;
    component = null;
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
});

describe("Fonctionnalités: the language control", () => {
    it("shows both languages, the page's one pressed", async () => {
        const host = await mounted("fr");
        const group = host.querySelector(".features__header .features__lang")!;
        expect(group.getAttribute("role")).toBe("group");
        expect(group.getAttribute("aria-label")).toBe("Langue du catalogue");
        expect(texts(host, ".features__lang button")).toEqual(["FR", "EN"]);
        expect(langButton(host, "fr").getAttribute("aria-label")).toBe("Français");
        expect(langButton(host, "en").getAttribute("aria-label")).toBe("English");
        expect(pressedLang(host)).toBe("fr");
    });

    it("presses the language chosen, and keeps it", async () => {
        const host = await mounted("fr");
        langButton(host, "en").click();
        await settle();
        expect(pressedLang(host)).toBe("en");
        expect(localStorage.getItem("options.features.lang")).toBe("en");
        expect(texts(host, ".features__tree .features__label")).toContain("Card content");
        // Choosing the language already on changes nothing.
        langButton(host, "en").click();
        await settle();
        expect(pressedLang(host)).toBe("en");
        langButton(host, "fr").click();
        await settle();
        expect(pressedLang(host)).toBe("fr");
        expect(texts(host, ".features__tree .features__label")).toContain("Contenu des cartes");
    });

    it("starts on the language kept from the last visit", async () => {
        const host = await mounted("en");
        expect(pressedLang(host)).toBe("en");
    });

    it("keeps the page's language over the app's", async () => {
        expect(pressedLang(await mounted("fr", "en"))).toBe("fr");
        destroy?.();
        document.body.innerHTML = "";
        expect(pressedLang(await mounted("en", "fr"))).toBe("en");
    });

    for (const appLang of ["fr", "en"] as const) {
        it(`starts in the app language, ${appLang}, when none is kept`, async () => {
            const host = await mounted(null, appLang);
            expect(pressedLang(host)).toBe(appLang);
            expect(localStorage.getItem("options.features.lang")).toBeNull();
            const label = appLang === "en" ? "Card content" : "Contenu des cartes";
            expect(texts(host, ".features__tree .features__label")).toContain(label);
        });
    }

    it("starts in French when the app language is neither French nor English",
        async () => {
            expect(pressedLang(await mounted(null, "es"))).toBe("fr");
        });

    it("stores the language chosen when none was kept", async () => {
        const host = await mounted(null, "en");
        langButton(host, "fr").click();
        await settle();
        expect(localStorage.getItem("options.features.lang")).toBe("fr");
    });

    it("redraws every row of the opened tree in the other language", async () => {
        const host = await mounted("en");
        await expandAll();
        const rows = ".features__tree .features__label";
        expect(sorted(texts(host, rows))).toEqual(sorted(allLabels("en")));
        await toggleLang(host);
        expect(sorted(texts(host, rows))).toEqual(sorted(allLabels("fr")));
        await toggleLang(host);
        expect(sorted(texts(host, rows))).toEqual(sorted(allLabels("en")));
    });

    it("redraws « Card content » as « Contenu des cartes »", async () => {
        const host = await mounted("en");
        await expandAll();
        const rows = ".features__tree .features__label";
        expect(texts(host, rows)).toContain("Card content");
        await toggleLang(host);
        expect(texts(host, rows)).toContain("Contenu des cartes");
        expect(texts(host, rows)).not.toContain("Card content");
    });

    it("redraws the rows of a search in the other language", async () => {
        const host = await mounted("en");
        const input = host.querySelector(".features__search") as HTMLInputElement;
        input.value = "card";
        input.dispatchEvent(new Event("input"));
        await settle();
        await toggleLang(host);
        const shown = texts(host, ".features__tree .features__label");
        expect(shown.length).toBeGreaterThan(0);
        const fr = new Set(allLabels("fr"));
        expect(shown.filter((l) => !fr.has(l))).toEqual([]);
    });

    for (const view of ["cards", "matrix", "graph"] as const) {
        it(`redraws the ${view} view in the other language`, async () => {
            const host = await mounted("en");
            component.onViewChange(view);
            await settle();
            await toggleLang(host);
            const sel = view === "cards" ? ".features__card h3"
                : view === "matrix" ? ".features__matrix-label"
                : ".features__graph-node > .features__label";
            const want = computeFlatLeaves(FEATURE_TREE, { lang: "fr" })
                .map((n) => pickLabel(n.label, "fr").trim());
            expect(sorted(texts(host, sel))).toEqual(sorted(want));
        });
    }

    it("redraws the card descriptions in the other language", async () => {
        const host = await mounted("en");
        component.onViewChange("cards");
        await settle();
        await toggleLang(host);
        const want = computeFlatLeaves(FEATURE_TREE, { lang: "fr" })
            .filter((n) => n.description)
            .map((n) => pickLabel(n.description, "fr").trim());
        expect(sorted(texts(host, ".features__card-desc"))).toEqual(sorted(want));
    });

    it("redraws the open detail in the other language", async () => {
        const host = await mounted("en");
        component.onSelect("card");
        await settle();
        expect(host.querySelector(".features__detail h2")!.textContent).toBe("Card content");
        await toggleLang(host);
        expect(host.querySelector(".features__detail h2")!.textContent)
            .toBe("Contenu des cartes");
    });

    it("redraws the counters, the status list and the card footers", async () => {
        const host = await mounted("en");
        component.onViewChange("cards");
        await settle();
        const stats = (): string[] => texts(host, ".features__stats span:not(.sep)");
        const n = component.state.counts;
        const demoTags = (): string[] => texts(host, ".features__card-foot span")
            .filter((x) => x.startsWith("▶"));
        const check = (lang: Lang) => {
            const t = PAGE[lang];
            expect(stats()).toEqual([`${n.features} ${t.features}`,
                `${n.files} ${t.files}`, `${n.demoable} ${t.demos}`]);
            expect(texts(host, ".features__status-filter option")).toEqual(t.statusOptions);
            expect(demoTags().length).toBeGreaterThan(0);
            expect(new Set(demoTags())).toEqual(new Set([t.demoTag]));
        };
        check("en");
        await toggleLang(host);
        check("fr");
        await toggleLang(host);
        check("en");
    });

    it("redraws the matrix head and its status and demo cells", async () => {
        const host = await mounted("en");
        component.onViewChange("matrix");
        await settle();
        const check = (lang: Lang) => {
            const t = PAGE[lang];
            expect(texts(host, ".features__matrix th")).toEqual(t.matrixHead);
            const want = computeMatrix(FEATURE_TREE, { lang }).map((r) => [
                r.status ? STATUS[lang][r.status] : "—",
                DEMO_KIND[lang][r.demoKind] ?? r.demoKind,
            ]);
            const shown = [...host.querySelectorAll(".features__matrix tbody tr")]
                .map((tr) => {
                    const td = tr.querySelectorAll("td");
                    return [td[1].textContent!.trim(), td[4].textContent!.trim()];
                });
            expect(shown).toEqual(want);
            expect(shown.some(([, demo]) => demo === DEMO_KIND[lang].none)).toBe(true);
        };
        check("en");
        await toggleLang(host);
        check("fr");
    });

    it("redraws every text of the dashboard", async () => {
        const host = await mounted("en");
        // One leaf per freshness band, the others without a date.
        const leaves = computeFlatLeaves(FEATURE_TREE, { lang: "en" });
        const day = 86400 * 1000;
        const touched: Record<string, { ts: number; iso: string }> = {};
        [5, 30, 100, 300].forEach((age, i) => {
            touched[leaves[i].id] = { ts: Date.now() - age * day, iso: "" };
        });
        component.state.touched = touched;
        component.onViewChange("dashboard");
        await settle();
        const dash = computeDashboard(FEATURE_TREE, "en");
        const charts = (): Element[] =>
            [...host.querySelectorAll(".features__dashboard .features__bar-chart")];
        const lists = (): Element[] =>
            [...host.querySelectorAll(".features__dashboard .features__todo")];
        const check = (lang: Lang) => {
            const t = DASHBOARD[lang];
            expect(texts(host, ".features__stat-label")).toEqual(t.stats);
            expect(texts(host, ".features__dashboard h3")).toEqual(t.titles);
            expect([...charts()[0].querySelectorAll(".features__bar-label")]
                .map((e) => e.textContent!.trim()))
                .toEqual(dash.byStatus.map((r) => STATUS[lang][r.status]));
            expect([...lists()[0].querySelectorAll("strong")]
                .map((e) => e.textContent!.trim()))
                .toEqual(dash.missing.map((g) => t.missing[g.kind]));
            expect([...charts()[1].querySelectorAll(".features__bar-label")]
                .map((e) => e.textContent!.trim()))
                .toEqual(t.freshness);
            const ages = [...lists()[1].querySelectorAll(".features__bar-num")]
                .map((e) => e.textContent!.replace(/\s+/g, " ").trim());
            expect(ages.length).toBe(4);
            for (const a of ages) expect(a).toMatch(new RegExp(`^\\d+ ${t.day}$`));
        };
        check("en");
        await toggleLang(host);
        check("fr");
        await toggleLang(host);
        check("en");
    });

    it("redraws the section titles and the demo button of the detail", async () => {
        const host = await mounted("en");
        const usedBy = buildUsedByIndex(FEATURE_TREE);
        const sections = (n: FeatureNode): Section[] => SECTIONS.filter((k) => {
            switch (k) {
                case "permissions": return (n.permissions?.length ?? 0) > 0;
                case "howItWorks": return !!n.howItWorks;
                case "issues": return (n.issues?.length ?? 0) > 0;
                case "demo": return !!n.demo;
                case "files": return (n.files?.length ?? 0) > 0;
                case "tests": return (n.tests?.length ?? 0) > 0;
                case "dependsOn": return (n.dependsOn?.length ?? 0) > 0;
                case "usedBy": return (usedBy.get(n.id)?.length ?? 0) > 0;
            }
        });
        // A few nodes that together show every section and both demo
        // buttons.
        const picked: FeatureNode[] = [];
        const seen = new Set<string>();
        for (const n of flatten(FEATURE_TREE)) {
            const adds = [...sections(n), `demo:${n.demo?.kind}`].filter((k) => !seen.has(k));
            if (adds.length === 0) continue;
            picked.push(n);
            adds.forEach((k) => seen.add(k));
        }
        for (const k of [...SECTIONS, "demo:route", "demo:options", "demo:none"]) {
            expect(seen.has(k), k).toBe(true);
        }
        const demoText = (n: FeatureNode, lang: Lang): string | null =>
            n.demo?.kind === "route" ? `${PAGE[lang].open} ${n.demo.url}`
            : n.demo?.kind === "options" ? PAGE[lang].openOptions
            : null;
        for (const n of picked) {
            component.onSelect(n.id);
            component.state.lang = "en";
            await settle();
            for (const lang of ["en", "fr"] as const) {
                if (component.state.lang !== lang) await toggleLang(host);
                expect(texts(host, ".features__detail h3"), n.id)
                    .toEqual(sections(n).map((k) => SECTION_TITLE[lang][k]));
                const btn = host.querySelector(".features__demo-btn");
                expect(btn?.textContent!.replace(/\s+/g, " ").trim() ?? null, n.id)
                    .toBe(demoText(n, lang));
            }
        }
    });
});

/** The texts the page writes itself outside the dashboard and the
 *  detail, in each language. */
const PAGE = {
    en: {
        features: "features", files: "files", demos: "demos",
        statusOptions: ["All statuses", "Stable", "Experimental", "Deprecated", "Broken"],
        demoTag: "▶ demo",
        matrixHead: ["Feature", "Status", "Tests", "Doc", "Demo", "Perms", "Files", "Deps"],
        open: "Open", openOptions: "Open Options",
    },
    fr: {
        features: "fonctionnalités", files: "fichiers", demos: "démos",
        statusOptions: ["Tous statuts", "Stable", "Expérimental", "Déprécié", "Cassé"],
        demoTag: "▶ démo",
        matrixHead: ["Fonctionnalité", "Statut", "Tests", "Doc", "Démo", "Perms",
            "Fichiers", "Dép."],
        open: "Ouvrir", openOptions: "Ouvrir Options",
    },
};

const STATUS: Record<Lang, Record<string, string>> = {
    en: { stable: "Stable", experimental: "Experimental", deprecated: "Deprecated",
        broken: "Broken", unknown: "Unknown" },
    fr: { stable: "Stable", experimental: "Expérimental", deprecated: "Déprécié",
        broken: "Cassé", unknown: "Inconnu" },
};

const DEMO_KIND: Record<Lang, Record<string, string>> = {
    en: { route: "Screen", options: "Options", none: "None" },
    fr: { route: "Écran", options: "Options", none: "Aucune" },
};

const DASHBOARD = {
    en: {
        stats: ["Features", "With tests", "Documented", "Demoable"],
        titles: ["Status", "Permissions used", "To complete",
            "Freshness (last commit per feature)", "Top 10 oldest features"],
        missing: { tests: "No test", description: "No description",
            howItWorks: "No how it works", demo: "No demo" } as Record<string, string>,
        freshness: ["Recent (≤14d)", "Warm (14–60d)", "Cold (60–180d)", "Stale (>180d)",
            "Unknown"],
        day: "d",
    },
    fr: {
        stats: ["Fonctionnalités", "Avec tests", "Documentées", "Démontrables"],
        titles: ["Statut", "Permissions utilisées", "À compléter",
            "Fraîcheur (dernier commit par fonctionnalité)",
            "Top 10 des fonctionnalités les plus anciennes"],
        missing: { tests: "Sans test", description: "Sans description",
            howItWorks: "Sans fonctionnement", demo: "Sans démo" } as Record<string, string>,
        freshness: ["Récent (≤14j)", "Tiède (14–60j)", "Froid (60–180j)", "Périmé (>180j)",
            "Inconnu"],
        day: "j",
    },
};

/** The detail's sections, in the order the page shows them. */
const SECTIONS = ["permissions", "howItWorks", "issues", "demo", "files", "tests",
    "dependsOn", "usedBy"] as const;
type Section = typeof SECTIONS[number];

const SECTION_TITLE: Record<Lang, Record<Section, string>> = {
    en: { permissions: "Permissions", howItWorks: "How it works",
        issues: "Known limitations", demo: "Demo", files: "Code", tests: "Tests",
        dependsOn: "Depends on", usedBy: "Used by" },
    fr: { permissions: "Permissions", howItWorks: "Fonctionnement",
        issues: "Limitations connues", demo: "Démo", files: "Code", tests: "Tests",
        dependsOn: "Dépend de", usedBy: "Utilisé par" },
};
