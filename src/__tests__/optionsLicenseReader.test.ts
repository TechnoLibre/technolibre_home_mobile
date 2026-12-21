// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});

import { mount } from "@odoo/owl";
import {
    noticeById,
    OptionsLicensesComponent,
    paragraphsOf,
    THIRD_PARTY_NOTICES,
} from "../components/options/licenses/options_licenses_component";
import { OptionsLicenseReaderComponent } from "../components/options/licenses/options_license_reader_component";
import { copyText } from "../components/options/reader/readerText";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { contrast, declsOf, resolveVar, sheet, THEMES, themeVars } from "./themeSheets";
import { t } from "../i18n";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

let host: HTMLElement;
let app: { destroy(): void } | null = null;
let navigated: string[];

/** Mounts the reading page as the router would for /options/licenses/<id>. */
async function mountReader(id: string): Promise<any> {
    const env = { router: { getRouteParams: () => new Map([["id", id]]) } };
    const c: any = await mount(OptionsLicenseReaderComponent as any, host, { props: {}, env } as any);
    c.navigate = (url: string) => navigated.push(url);
    app = { destroy: () => c.__owl__.app.destroy() };
    await flush();
    return c;
}

const tabs = () => [...host.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]')];
const panelParas = () => [...host.querySelectorAll('[role="tabpanel"] p')].map((p) => p.textContent);
const button = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);

beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    navigated = [];
});

afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("noticeById", () => {
    it("noticeById finds each library by a stable id", () => {
        expect(THIRD_PARTY_NOTICES.map((n) => n.id)).toEqual([
            "lamejs", "cldr-emoji", "qrcode", "dijkstrajs", "open-sans", "atkinson-hyperlegible", "opendyslexic", "lexend",
        ]);
        for (const n of THIRD_PARTY_NOTICES) expect(noticeById(n.id)).toBe(n);
        expect(noticeById("nope")).toBeUndefined();
        expect(noticeById("")).toBeUndefined();
    });
});

describe("OptionsLicensesComponent.openNotice", () => {
    it("openNotice replaces the entry with /options#licenses before navigating", () => {
        const calls: string[] = [];
        vi.stubGlobal("history", {
            state: null,
            replaceState: (_s: unknown, _t: string, url: string) => calls.push("replace " + url),
        });
        const c = new (OptionsLicensesComponent as any)();
        c.navigate = (url: string) => calls.push("navigate " + url);
        c.openNotice("qrcode");
        expect(calls).toEqual(["replace /options#licenses", "navigate /options/licenses/qrcode"]);
    });
});

describe("OptionsLicenseReaderComponent", () => {
    it("shows the library's card, its tabs and the licence text first", async () => {
        const qr = noticeById("qrcode")!;
        await mountReader("qrcode");
        const card = host.querySelector(".license-reader__card")!;
        expect(card.textContent).toContain(qr.name);
        expect(card.textContent).toContain(qr.version);
        expect(card.querySelector(".license-reader__badge")!.textContent).toBe("MIT");
        expect(card.querySelector<HTMLAnchorElement>(`a[href="${qr.sourceUrl}"]`)).not.toBeNull();
        expect(tabs().map((b) => b.textContent!.trim())).toEqual([
            t("options.licenses_tab_license"),
            t("options.licenses_tab_authors"),
        ]);
        expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
        expect(tabs()[1].getAttribute("aria-selected")).toBe("false");
        expect(panelParas()).toEqual(paragraphsOf(qr.licenseText));
        expect(host.querySelector(".heading-stub")!.textContent).toBe(qr.name);
    });

    it("lamejs keeps its base licence and the LAME link on its page", async () => {
        const lame = noticeById("lamejs")!;
        await mountReader("lamejs");
        const third = t("options.licenses_base_text", { name: "GPL-3.0" });
        expect(tabs().map((b) => b.textContent!.trim())).toEqual([
            t("options.licenses_tab_license"),
            t("options.licenses_tab_authors"),
            third,
        ]);
        expect(host.querySelector('a[href="https://lame.sourceforge.net"]')).not.toBeNull();
        tabs()[2].click();
        await flush();
        expect(tabs()[2].getAttribute("aria-selected")).toBe("true");
        expect(panelParas()).toEqual(paragraphsOf(lame.baseLicenseText!));
    });

    it("Auteurs shows the authors' notice, translated when the entry has one", async () => {
        await mountReader("cldr-emoji");
        expect(tabs()).toHaveLength(2);
        tabs()[1].click();
        await flush();
        expect(panelParas()).toEqual([t("options.licenses_authors_emoji")]);
    });

    it("offers no Auteurs tab when the authors' notice is blank", async () => {
        const qr = noticeById("qrcode")!;
        const saved = qr.authorsNotice;
        qr.authorsNotice = "  ";
        try {
            await mountReader("qrcode");
            expect(tabs().map((b) => b.textContent!.trim())).toEqual([t("options.licenses_tab_license")]);
        } finally {
            qr.authorsNotice = saved;
        }
    });

    it("copies the text of the open tab and says so; a refused clipboard says it could not copy", async () => {
        const writeText = vi.fn(async (_s: string) => undefined);
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        const qr = noticeById("qrcode")!;
        await mountReader("qrcode");
        tabs()[1].click();
        await flush();
        button(t("options.licenses_copy"))!.click();
        await flush();
        expect(writeText).toHaveBeenCalledWith(qr.authorsNotice);
        expect(host.querySelector('p[role="status"]')!.textContent).toBe(t("options.licenses_copied"));

        writeText.mockRejectedValueOnce(new Error("denied"));
        button(t("options.licenses_copy"))!.click();
        await flush();
        expect(host.querySelector('p[role="status"]')!.textContent).toBe(t("options.licenses_copy_failed"));
    });

    it("Agrandir le texte enlarges the text and says it is pressed", async () => {
        await mountReader("qrcode");
        const larger = button(t("options.licenses_larger"))!;
        expect(larger.getAttribute("aria-pressed")).toBe("false");
        expect(host.querySelector(".license-reader__text--large")).toBeNull();
        larger.click();
        await flush();
        expect(larger.getAttribute("aria-pressed")).toBe("true");
        expect(host.querySelector('[role="tabpanel"]')!.classList.contains("license-reader__text--large")).toBe(true);
    });

    it("unknown id shows the missing line and the back button", async () => {
        await mountReader("no-such-library");
        expect(host.textContent).toContain(t("options.licenses_missing"));
        expect(host.querySelector('[role="tablist"]')).toBeNull();
        button(t("options.licenses_back"))!.click();
        expect(navigated).toEqual(["/options#licenses"]);
    });

    it("leads back to Options and to its licences row", () => {
        const c = new (OptionsLicenseReaderComponent as any)();
        expect(c.breadcrumbs).toEqual([
            { label: t("options.title"), url: "/options" },
            { label: t("options.licenses"), url: "/options#licenses" },
        ]);
    });

    it("reflows a text once, whatever the number of renders", () => {
        const c = new (OptionsLicenseReaderComponent as any)();
        const gpl = noticeById("lamejs")!.baseLicenseText!;
        expect(c.paragraphs(gpl)).toBe(c.paragraphs(gpl));
    });
});

describe("copyText", () => {
    it("says copied when the clipboard takes the text, failed on any refusal", async () => {
        const writeText = vi.fn(async (_s: string) => undefined);
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        expect(await copyText("abc")).toBe("copied");
        expect(writeText).toHaveBeenCalledWith("abc");
        writeText.mockRejectedValueOnce(new Error("denied"));
        expect(await copyText("abc")).toBe("failed");
        vi.stubGlobal("navigator", {});
        expect(await copyText("abc")).toBe("failed");
    });
});

describe("reading page sheet", () => {
    const CSS = sheet("components/options/licenses/options_license_reader_component.scss");

    it("sets the text in monospace, wrapped anywhere, larger on demand", () => {
        const text = declsOf(CSS, ".license-reader__text");
        expect(text["font-family"]).toBe("monospace");
        expect(text["overflow-wrap"]).toBe("anywhere");
        expect(declsOf(CSS, ".license-reader__text--large")["font-size"]).toBe("1.125rem");
        expect(declsOf(CSS, ".license-reader__action")["min-height"]).toBe("3rem");
    });

    it("links read as links", () => {
        const link = declsOf(CSS, ".license-reader a");
        expect(link["text-decoration"]).toBe("underline");
        expect(link["min-height"]).toBe("2.75rem");
    });

    it.each(THEMES)("%s: the text, the muted lines and the chosen tab keep 4.5:1", (theme) => {
        const vars = themeVars(theme);
        const v = (name: string) => resolveVar(`var(${name})`, vars);
        expect(contrast(v("--text"), v("--input-bg"))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v("--text-greyed-out"), v("--background"))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v("--on-accent"), v("--accent-color"))).toBeGreaterThanOrEqual(4.5);
        expect(declsOf(CSS, ".license-reader__text").color).toBe("var(--text)");
        expect(declsOf(CSS, ".license-reader__text").background).toBe("var(--input-bg)");
        expect(declsOf(CSS, ".license-reader__muted").color).toBe("var(--text-greyed-out)");
        const chosen = declsOf(CSS, ".license-reader__tab[aria-selected=true]");
        expect(chosen.background).toBe("var(--accent-color)");
        expect(chosen.color).toBe("var(--on-accent)");
    });
});

describe("meta.licenses in the catalog", () => {
    it("lists the reading page and says how it reads", () => {
        const walk = (ns: FeatureNode[]): FeatureNode | undefined =>
            ns.map((n) => (n.id === "meta.licenses" ? n : walk(n.children ?? []))).find(Boolean);
        const node = walk(FEATURE_TREE)!;
        expect(node.files).toContain("src/components/options/licenses/options_license_reader_component.ts");
        expect(node.files).toContain("src/components/options/licenses/options_license_reader_component.scss");
        expect(node.files).toContain("src/components/options/reader/readerText.ts");
        expect(node.howItWorks!.en).toContain("/options/licenses/");
        expect(node.howItWorks!.fr).toContain("/options/licenses/");
    });

    it("routes /options/licenses/:id before /options", () => {
        const routes = readFileSync("src/js/routes.ts", "utf8");
        const reader = routes.indexOf('"/options/licenses/:id"');
        expect(reader).toBeGreaterThan(0);
        expect(reader).toBeLessThan(routes.indexOf('{ pathname: "/options", '));
    });
});
