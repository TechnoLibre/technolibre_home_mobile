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
    nativeGroupBySlug,
    nativeGroupSlug,
    NATIVE_GROUPS,
    paragraphsOf,
} from "../components/options/licenses/options_licenses_component";
import { OptionsNativeLicenseReaderComponent } from "../components/options/licenses/options_native_license_reader_component";
import { LICENCE_FAMILY_TEXTS } from "../services/licences/nativeLicences";
import { declsOf, sheet } from "./themeSheets";
import { t } from "../i18n";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

let host: HTMLElement;
let app: { destroy(): void } | null = null;
let navigated: string[];

/** Mounts the page as the router would for /options/licenses/native/<slug>[/<lib>]. */
async function mountPage(slug: string, lib?: string): Promise<any> {
    const params = new Map([["slug", slug]]);
    if (lib !== undefined) params.set("lib", lib);
    const env = { router: { getRouteParams: () => params } };
    const c: any = await mount(OptionsNativeLicenseReaderComponent as any, host, { props: {}, env } as any);
    c.navigate = (url: string) => navigated.push(url);
    app = { destroy: () => c.__owl__.app.destroy() };
    await flush();
    return c;
}

const tabs = () => [...host.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]')];
const panelParas = () => [...host.querySelectorAll('[role="tabpanel"].license-reader__text p')].map((p) => p.textContent);
const button = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);

const apache = nativeGroupBySlug("apache-2.0")!;
/** A library of the MIT group that ships its own LICENSE. */
const mitWithText = nativeGroupBySlug("mit")!.notices.find((n) => n.text)!;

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

describe("native licence group page", () => {
    it("shows the licence, its count and every library with its source link", async () => {
        await mountPage("apache-2.0");
        const card = host.querySelector(".license-reader__card")!;
        expect(card.textContent).toContain("Apache-2.0");
        expect(card.textContent).toContain(t("options.licenses_native_count", { count: apache.notices.length }));
        expect(card.textContent).toContain(t("options.licenses_native_use", { license: "Apache-2.0" }));
        expect(host.querySelector(".heading-stub")!.textContent).toBe("Apache-2.0");
        const items = [...host.querySelectorAll(".native-licenses__item")];
        expect(items).toHaveLength(apache.notices.length);
        for (const [i, n] of apache.notices.entries()) {
            expect(items[i].textContent).toContain(n.name);
            expect(items[i].textContent).toContain(n.version);
            const link = items[i].querySelector<HTMLAnchorElement>("a");
            if (n.url) {
                expect(link!.getAttribute("href")).toBe(n.url);
                expect(link!.getAttribute("target")).toBe("_blank");
            } else expect(link).toBeNull();
        }
        expect(host.querySelector("details, summary")).toBeNull();
    });

    it("opens on the libraries tab, the licence text one tap away with Copy and Larger", async () => {
        await mountPage("apache-2.0");
        expect(tabs().map((b) => b.textContent!.trim())).toEqual([
            t("options.licenses_native_tab_libraries"),
            t("options.licenses_text", { license: "Apache-2.0" }),
        ]);
        expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
        expect(button(t("options.licenses_copy"))).toBeUndefined();
        tabs()[1].click();
        await flush();
        expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
        expect(host.querySelector(".native-licenses__item")).toBeNull();
        expect(panelParas()).toEqual(paragraphsOf(LICENCE_FAMILY_TEXTS["Apache-2.0"]));
        const larger = button(t("options.licenses_larger"))!;
        larger.click();
        await flush();
        expect(larger.getAttribute("aria-pressed")).toBe("true");
        expect(host.querySelector(".license-reader__text--large")).not.toBeNull();
    });

    it("copies the licence text raw and says so", async () => {
        const writeText = vi.fn(async (_s: string) => undefined);
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        await mountPage("apache-2.0");
        tabs()[1].click();
        await flush();
        button(t("options.licenses_copy"))!.click();
        await flush();
        expect(writeText).toHaveBeenCalledWith(LICENCE_FAMILY_TEXTS["Apache-2.0"]);
        expect(host.querySelector('p[role="status"]')!.textContent).toBe(t("options.licenses_copied"));
    });

    it("Google's terms: a sentence for a name, the libraries only, no licence tab", async () => {
        await mountPage("google-terms");
        expect(host.querySelector(".heading-stub")!.textContent).toBe(t("options.licenses_native_google"));
        expect(host.querySelector(".license-reader__card")!.textContent).toContain(t("options.licenses_native_use_google"));
        expect(tabs().map((b) => b.textContent!.trim())).toEqual([t("options.licenses_native_tab_libraries")]);
        await mountPageAgain("undeclared");
        expect(host.querySelector(".license-reader__card")!.textContent).toContain(t("options.licenses_native_use_undeclared"));
    });

    it("says « 1 bibliothèque » for a group of one", async () => {
        const single = NATIVE_GROUPS.find((g) => g.notices.length === 1)!;
        await mountPage(nativeGroupSlug(single.license));
        expect(host.querySelector(".license-reader__card")!.textContent).toContain(t("options.licenses_native_count_one", { count: 1 }));
    });

    it("a library with its own LICENSE has a button to its page, described by its name", async () => {
        await mountPage("mit");
        const mit = nativeGroupBySlug("mit")!;
        const opens = [...host.querySelectorAll<HTMLButtonElement>(".native-licenses__open")];
        expect(opens).toHaveLength(mit.notices.filter((n) => n.text).length);
        const i = mit.notices.indexOf(mitWithText);
        const open = host.querySelectorAll(".native-licenses__item")[i].querySelector<HTMLButtonElement>(".native-licenses__open")!;
        expect(open.textContent!.trim()).toBe(t("options.licenses_native_own"));
        expect(document.getElementById(open.getAttribute("aria-describedby")!)!.textContent).toContain(mitWithText.name);
        open.click();
        expect(navigated).toEqual(["/options/licenses/native/mit/" + encodeURIComponent(mitWithText.name)]);
    });

    it("an unknown slug says so with a button back to the licences row", async () => {
        await mountPage("no-such-licence");
        expect(host.textContent).toContain(t("options.licenses_native_missing"));
        expect(host.querySelector('[role="tablist"]')).toBeNull();
        button(t("options.licenses_back"))!.click();
        expect(navigated).toEqual(["/options#licenses"]);
    });
});

/** Destroys the mounted page and mounts the group `slug` in its place. */
async function mountPageAgain(slug: string): Promise<void> {
    app?.destroy();
    host.replaceChildren();
    await mountPage(slug);
}

describe("native library page", () => {
    it("shows the library's card, its own LICENSE first, then the licence text", async () => {
        await mountPage("mit", mitWithText.name);
        const card = host.querySelector(".license-reader__card")!;
        expect(card.textContent).toContain(mitWithText.name);
        expect(card.textContent).toContain(mitWithText.version);
        expect(card.querySelector(".license-reader__badge")!.textContent).toBe("MIT");
        expect(card.querySelector(`a[href="${mitWithText.url}"]`)).not.toBeNull();
        expect(host.querySelector(".heading-stub")!.textContent).toBe(mitWithText.name);
        expect(tabs().map((b) => b.textContent!.trim())).toEqual([
            t("options.licenses_native_own"),
            t("options.licenses_text", { license: "MIT" }),
        ]);
        expect(panelParas()).toEqual(paragraphsOf(mitWithText.text!));
        tabs()[1].click();
        await flush();
        expect(panelParas()).toEqual(paragraphsOf(LICENCE_FAMILY_TEXTS["MIT"]));
    });

    it("leads back to Options, the licences row and the group", () => {
        const c = new (OptionsNativeLicenseReaderComponent as any)();
        c.group = nativeGroupBySlug("mit");
        c.library = mitWithText;
        c.onLibraryPage = true;
        expect(c.breadcrumbs).toEqual([
            { label: t("options.title"), url: "/options" },
            { label: t("options.licenses"), url: "/options#licenses" },
            { label: "MIT", url: "/options/licenses/native/mit" },
        ]);
    });

    it("an unknown library of a known group says so with a button back", async () => {
        await mountPage("mit", "no:such-library");
        expect(host.textContent).toContain(t("options.licenses_missing"));
        expect(host.querySelector(".license-reader__card")).toBeNull();
        button(t("options.licenses_back"))!.click();
        expect(navigated).toEqual(["/options#licenses"]);
    });
});

describe("native pages sheet and routes", () => {
    const CSS = sheet("components/options/licenses/options_native_license_reader_component.scss");

    it("the button to a library's licence is 48 px, in theme colours", () => {
        const open = declsOf(CSS, ".native-licenses__open");
        expect(open["min-height"]).toBe("3rem");
        expect(open.color).toBe("var(--text)");
        expect(open.background).toBe("var(--surface-btn)");
        expect(CSS).not.toMatch(/details|summary|#[0-9a-f]{3,6}\b/i);
    });

    it("a long library name wraps inside the page title", () => {
        expect(declsOf(CSS, "#options-native-license-reader-component h1.page-heading")["overflow-wrap"]).toBe("anywhere");
    });

    it("routes the group and library pages before /options/licenses/:id", () => {
        const routes = readFileSync("src/js/routes.ts", "utf8");
        const reader = routes.indexOf('"/options/licenses/:id"');
        const group = routes.indexOf('"/options/licenses/native/:slug"');
        const library = routes.indexOf('"/options/licenses/native/:slug/:lib"');
        expect(group).toBeGreaterThan(0);
        expect(library).toBeGreaterThan(0);
        expect(group).toBeLessThan(reader);
        expect(library).toBeLessThan(reader);
    });
});
