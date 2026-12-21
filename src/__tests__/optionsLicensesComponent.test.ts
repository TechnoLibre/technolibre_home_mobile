import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";

import {
    copyrightOf,
    NATIVE_GROUPS,
    nativeCountLabel,
    nativeGroupBySlug,
    nativeGroupLabel,
    nativeGroupSlug,
    OptionsLicensesComponent,
    paragraphsOf,
    THIRD_PARTY_NOTICES,
} from "../components/options/licenses/options_licenses_component";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { t } from "../i18n";
import { LICENCE_FAMILY_TEXTS, NATIVE_NOTICES, groupByLicence } from "../services/licences/nativeLicences";

function make() {
    const c = new (OptionsLicensesComponent as any)();
    c.setup();
    return c;
}

/** The body of the first block opened by `opener`, braces balanced; "" when absent. */
function block(text: string, opener: string): string {
    const start = text.indexOf(opener);
    if (start < 0) return "";
    const open = text.indexOf("{", start);
    if (open < 0) return "";
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        if (text[i] === "{") depth++;
        else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
    }
    return "";
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("OptionsLicensesComponent", () => {
    it("starts collapsed and toggles", () => {
        const c = make();
        expect(c.state.expanded).toBe(false);
        c.toggleExpanded();
        expect(c.state.expanded).toBe(true);
    });

    it("names the MP3 encoder under LGPL-3.0 with a source link", () => {
        const lame = THIRD_PARTY_NOTICES.find((n) => n.name === "@breezystack/lamejs");
        expect(lame?.license).toBe("LGPL-3.0");
        expect(lame?.sourceUrl).toMatch(/^https:\/\//);
    });

    it("acknowledges LAME with a link to its site, as the authors' notice asks", async () => {
        const lame = THIRD_PARTY_NOTICES[0];
        expect(lame.authorsNotice).toContain("lame.sourceforge.net");
        expect(lame.basedOn).toEqual({ name: "LAME", url: "https://lame.sourceforge.net" });
        const source = readFileSync("src/components/options/licenses/options_license_reader_component.ts", "utf8");
        expect(source).toMatch(/t-att-href="notice\.basedOn\.url"/);
        const en = (await import("../i18n/en")).translations;
        const fr = (await import("../i18n/fr")).translations;
        expect(en["options.licenses_based_on"]).toContain("{name}");
        expect(fr["options.licenses_based_on"]).toContain("{name}");
    });

    it("carries the licence text the package ships", () => {
        const lame = THIRD_PARTY_NOTICES[0];
        expect(lame.authorsNotice).toContain("LGPL");
        expect(lame.licenseText).toContain("GNU LESSER GENERAL PUBLIC LICENSE");
        expect(lame.licenseText).toContain("Version 3, 29 June 2007");
        expect(lame.baseLicenseText).toContain("GNU GENERAL PUBLIC LICENSE");
        expect(lame.baseLicenseText).toContain("Version 3, 29 June 2007");
    });

    it("keeps no shared open state for the base licence", () => {
        const c = make();
        expect(c.state).toEqual({ expanded: false });
        expect(c.toggleBase).toBeUndefined();
    });

    it("lists the version the app depends on", () => {
        const pkg = JSON.parse(readFileSync("package.json", "utf8"));
        const wanted = pkg.dependencies["@breezystack/lamejs"];
        expect(wanted.replace(/^[\^~]/, "")).toBe(THIRD_PARTY_NOTICES[0].version);
    });

    it("names the emoji data under the Unicode licence and the converted file under LGPL-3.0", async () => {
        const emoji = THIRD_PARTY_NOTICES.find((n) => n.name === "Unicode CLDR emoji data")!;
        expect(emoji.license).toBe("Unicode-DFS-2016");
        expect(emoji.sourceUrl).toBe("https://github.com/unicode-org/cldr");
        expect(emoji.licenseText.startsWith("UNICODE, INC. LICENSE AGREEMENT")).toBe(true);
        expect(emoji.useKey).toBe("options.licenses_use_emoji");
        const en = (await import("../i18n/en")).translations;
        const fr = (await import("../i18n/fr")).translations;
        expect(emoji.authorsKey).toBe("options.licenses_authors_emoji");
        expect(en["options.licenses_authors_emoji"]).toBe(emoji.authorsNotice.replace("licence", "license"));
        expect(fr["options.licenses_authors_emoji"]).not.toBe(emoji.authorsNotice);
        for (const text of [en["options.licenses_use_emoji"], fr["options.licenses_use_emoji"]]) {
            expect(text).toContain("{license}");
            expect(text).toContain("Odoo 18");
            expect(text).toContain("LGPL-3.0");
        }
    });

    it("renders the emoji entry with no base licence text", () => {
        const emoji = THIRD_PARTY_NOTICES.find((n) => n.name === "Unicode CLDR emoji data")!;
        expect(emoji.baseLicenseName).toBeUndefined();
        expect(emoji.baseLicenseText).toBeUndefined();
        expect(THIRD_PARTY_NOTICES[0].useKey).toBeUndefined();
    });

    it("lists one › row per library and no licence text", () => {
        const source = readFileSync("src/components/options/licenses/options_licenses_component.ts", "utf8");
        const template = source.match(/static template = xml`([\s\S]*?)`;/)![1];
        const list = template.split('<ul class="options-licenses__list">')[1].split("</ul>")[0];
        expect(list).toContain('t-foreach="notices" t-as="notice" t-key="notice.id"');
        expect(list.match(/<button /g)).toHaveLength(1);
        expect(list).toContain('<button type="button" class="options-licenses__row" t-on-click="() => this.openNotice(notice.id)">');
        for (const shown of ['t-esc="notice.name"', 't-esc="notice.version"', 't-esc="notice.license"', "t(notice.purposeKey)", "name=\"'next'\""])
            expect(list).toContain(shown);
        for (const gone of ["<details", "<pre", "<summary", "paragraphs(", "licenseText", "authorsNotice", "<a "])
            expect(template).not.toContain(gone);
        expect(template).toContain(`<p class="options-fold__intro" t-esc="t('options.licenses_intro')"/>`);
        expect(template).toContain('<span class="options-fold__status" t-esc="libraryCount"/>');
    });

    function lockedVersion(pkg: string): string {
        const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
        return lock.packages[`node_modules/${pkg}`].version;
    }

    it("names qrcode under MIT with its text and the locked version", () => {
        const qr = THIRD_PARTY_NOTICES.find((n) => n.name === "qrcode")!;
        expect(qr).toBeDefined();
        expect(qr.license).toBe("MIT");
        expect(qr.licenseText).toContain("Permission is hereby granted");
        expect(qr.licenseText).toBe(readFileSync("node_modules/qrcode/license", "utf8"));
        expect(qr.version).toBe(lockedVersion("qrcode"));
        expect(qr.sourceUrl).toBe("https://github.com/soldair/node-qrcode");
        expect(qr.authorsNotice).toBe("Copyright (c) 2012 Ryan Day");
        expect(qr.useKey).toBe("options.licenses_use_qrcode");
    });

    it("names dijkstrajs, which qrcode bundles, under MIT with its text and the locked version", () => {
        const dj = THIRD_PARTY_NOTICES.find((n) => n.name === "dijkstrajs")!;
        expect(dj).toBeDefined();
        expect(dj.license).toBe("MIT");
        expect(dj.licenseText).toBe(readFileSync("node_modules/dijkstrajs/LICENSE.md", "utf8"));
        expect(dj.version).toBe(lockedVersion("dijkstrajs"));
        expect(dj.sourceUrl).toBe("https://github.com/tcort/dijkstrajs");
        expect(dj.authorsNotice.startsWith("Copyright (C) 2008")).toBe(true);
        expect(dj.authorsNotice).toContain("All rights reserved");
        expect(dj.licenseText).toContain(dj.authorsNotice);
        expect(dj.useKey).toBe("options.licenses_use_dijkstrajs");
    });

    it("takes the copyright notice up to the blank line that ends it, empty without one", () => {
        expect(copyrightOf("MIT\n\nCopyright (C) 2001\n  Jeanne Exemple\n\nPermission")).toBe("Copyright (C) 2001\n  Jeanne Exemple");
        expect(copyrightOf("MIT\r\nCopyright (c) 2001 Jeanne Exemple")).toBe("Copyright (c) 2001 Jeanne Exemple");
        expect(copyrightOf("no notice here")).toBe("");
    });

    const words = (s: string) => s.split(/\s+/).filter(Boolean);

    it("joins hard-wrapped lines and splits on blank lines and list items", () => {
        expect(paragraphsOf("a\nb\n\nc")).toEqual(["a b", "c"]);
        expect(paragraphsOf("a\r\nb\r\n\r\nc")).toEqual(["a b", "c"]);
        expect(paragraphsOf("Intro:\na) one\nwrapped\n(b) two\n1. three\n- four"))
            .toEqual(["Intro:", "a) one wrapped", "(b) two", "1. three", "- four"]);
        expect(paragraphsOf("```\nText\n```\n")).toEqual(["Text"]);
    });

    it("does not cut a wrapped sentence that opens like a list item", () => {
        expect(paragraphsOf("under section\n7.  This requirement")).toHaveLength(1);
        expect(paragraphsOf("versions of\nit) with")).toHaveLength(1);
        expect(paragraphsOf("part of\nit.  (Additional")).toHaveLength(1);
        const gplText = readFileSync("src/assets/licenses/GPL-3.0.txt", "utf8");
        for (const p of paragraphsOf(gplText)) {
            expect(p).not.toMatch(/^7\.  This/);
            expect(p).not.toMatch(/^it\b/);
        }
        expect(paragraphsOf(gplText).some((p) => p.startsWith("17. Interpretation of Sections 15 and 16."))).toBe(true);
        expect(paragraphsOf(gplText).some((p) => p.startsWith("f) Requiring indemnification"))).toBe(true);
    });

    it("keeps every word of every shipped text", () => {
        for (const n of THIRD_PARTY_NOTICES) {
            for (const text of [n.licenseText, n.baseLicenseText, n.authorsNotice].filter((t): t is string => !!t)) {
                const paras = paragraphsOf(text);
                expect(words(paras.join(" "))).toEqual(words(text.replace(/^```\s*$/gm, "")));
                for (const p of paras) { expect(p).not.toContain("\n"); expect(p).not.toContain("```"); }
            }
        }
    });

    it("lists no qrcode dependency that stays out of the browser bundle", () => {
        const names = THIRD_PARTY_NOTICES.map((n) => n.name);
        expect(names).not.toContain("pngjs");
        expect(names).not.toContain("yargs");
    });

    it("says what the app uses qrcode and dijkstrajs for, in both languages", async () => {
        const en = (await import("../i18n/en")).translations;
        const fr = (await import("../i18n/fr")).translations;
        for (const key of ["options.licenses_use_qrcode", "options.licenses_use_dijkstrajs"]) {
            for (const text of [en[key], fr[key]]) {
                expect(text).toContain("{name}");
                expect(text).toContain("{license}");
                expect(text).not.toContain("MP3");
            }
        }
    });

    it("has its strings in both languages", async () => {
        const en = (await import("../i18n/en")).translations;
        const fr = (await import("../i18n/fr")).translations;
        for (const key of ["options.licenses", "options.licenses_intro", "options.licenses_use", "options.licenses_source", "options.licenses_source_link", "options.licenses_base_text",
            "options.licenses_tab_license", "options.licenses_tab_authors", "options.licenses_copy", "options.licenses_larger",
            "options.licenses_copied", "options.licenses_copy_failed", "options.licenses_missing", "options.licenses_back"]) {
            expect(en[key]).toBeTruthy();
            expect(fr[key]).toBeTruthy();
        }
    });

    it("gives every library a purpose line in both languages", async () => {
        const en = (await import("../i18n/en")).translations;
        const fr = (await import("../i18n/fr")).translations;
        for (const n of THIRD_PARTY_NOTICES) {
            expect(en[n.purposeKey], n.name).toBeTruthy();
            expect(fr[n.purposeKey], n.name).toBeTruthy();
        }
    });

    it("no longer points « above » and spells license in English", async () => {
        const en = (await import("../i18n/en")).translations;
        const fr = (await import("../i18n/fr")).translations;
        expect(fr["options.licenses_use_emoji"]).not.toContain("plus haut");
        expect(en["options.licenses_use_emoji"]).not.toContain("above");
        for (const t of [en["options.licenses_use_emoji"], fr["options.licenses_use_emoji"]]) expect(t).toContain("@breezystack/lamejs");
        for (const [k, v] of Object.entries(en))
            if (k.startsWith("options.licenses")) expect(v, k).not.toMatch(/licence/i);
    });

    it("rows are whole-width buttons of 56 px in a plain column", () => {
        const scss = readFileSync("src/components/options/licenses/options_licenses_component.scss", "utf8");
        const row = block(scss, "#options-component .options-licenses__row {");
        expect(row).toMatch(/min-height:\s*3\.5rem/);
        expect(row).toMatch(/width:\s*100%/);
        expect(row).toMatch(/border:\s*1px solid var\(--options-field-border\)/);
        expect(block(scss, ".options-licenses__badge {")).toMatch(/white-space:\s*nowrap/);
        // Cards: no bullet, spaced.
        const list = block(scss, "#options-component .options-licenses__list {");
        expect(list).toMatch(/list-style:\s*none/);
        expect(list).toMatch(/display:\s*flex/);
        expect(list).toMatch(/flex-direction:\s*column/);
        expect(list).toMatch(/gap:\s*0\.5rem/);
        expect(list).toMatch(/padding:\s*0;/);
        expect(scss).not.toMatch(/pre-wrap|monospace|details|summary/);
    });

    it("the feature catalog describes the cards", () => {
        const walk = (ns: FeatureNode[]): FeatureNode | undefined =>
            ns.map((n) => (n.id === "meta.licenses" ? n : walk(n.children ?? []))).find(Boolean);
        const node = walk(FEATURE_TREE)!;
        expect(node.howItWorks!.en).toContain("paragraphsOf");
        expect(node.howItWorks!.fr).toContain("paragraphsOf");
        // The file names nativeLicences.ts and native-licences.mjs keep their spelling.
        const prose = node.howItWorks!.en.replace(/\bnativeLicences(Script)?(\.test)?\.ts\b|\bnative-licences\.(mjs|d\.mts)\b|src\/services\/licences\//g, "");
        expect(prose).not.toMatch(/licence/i);
        expect(node.howItWorks!.en).toContain("native-android.json");
        expect(node.howItWorks!.fr).toContain("native-android.json");
        expect(node.howItWorks!.en).toContain("/options/licenses/native/");
        expect(node.howItWorks!.fr).toContain("/options/licenses/native/");
        expect(node.howItWorks!.en).not.toMatch(/fold/i);
        expect(node.howItWorks!.fr).not.toMatch(/repli/i);
    });
});

describe("Android native licence rows", () => {
    const source = readFileSync("src/components/options/licenses/options_licenses_component.ts", "utf8");
    const template = source.match(/static template = xml`([\s\S]*?)`;/)![1];
    const native = template.split("t('options.licenses_native')")[1];
    const words = (s: string) => s.split(/\s+/).filter(Boolean);

    it("groups the native libraries by licence, Google's terms and undeclared last", () => {
        expect(NATIVE_GROUPS).toEqual(groupByLicence(NATIVE_NOTICES));
        expect(make().nativeGroups).toBe(NATIVE_GROUPS);
        // The header counts every library its body lists, native ones included.
        expect(make().libraryCount).toBe(THIRD_PARTY_NOTICES.length + NATIVE_NOTICES.length);
        const licenses = NATIVE_GROUPS.map((g) => g.license);
        expect(licenses.slice(-2).every((l) => l.startsWith("LicenseRef-"))).toBe(true);
        expect(licenses).toContain("Apache-2.0");
    });

    it("lists one › row per group under a heading and an intro, after the web rows", () => {
        expect(template.indexOf("t('options.licenses_native')")).toBeGreaterThan(template.indexOf("this.openNotice(notice.id)"));
        expect(template).toContain(`<p class="options-licenses__intro" t-esc="t('options.licenses_native_intro')"/>`);
        const list = native.split('<ul class="options-licenses__list">')[1].split("</ul>")[0];
        expect(list).toContain('t-foreach="nativeGroups" t-as="group" t-key="group.license"');
        expect(list.match(/<button /g)).toHaveLength(1);
        expect(list).toContain('<button type="button" class="options-licenses__row" t-on-click="() => this.openNativeGroup(group.license)">');
        for (const shown of ["groupLabel(group.license)", "countLabel(group.notices.length)", "name=\"'next'\""])
            expect(list).toContain(shown);
    });

    it("gives each group a distinct slug that finds it back", () => {
        const slugs = NATIVE_GROUPS.map((g) => nativeGroupSlug(g.license));
        expect(new Set(slugs).size).toBe(slugs.length);
        for (const g of NATIVE_GROUPS) expect(nativeGroupBySlug(nativeGroupSlug(g.license))).toBe(g);
        expect(nativeGroupSlug("Apache-2.0 WITH LLVM-exception")).toBe("apache-2.0-with-llvm-exception");
        expect(nativeGroupSlug("LicenseRef-Google-Terms")).toBe("google-terms");
        expect(nativeGroupSlug("(MIT OR Apache-2.0)")).toBe("mit-or-apache-2.0");
        expect(nativeGroupBySlug("no-such-licence")).toBeUndefined();
        expect(nativeGroupBySlug("")).toBeUndefined();
    });

    it("names a group by its licence, or by a sentence for Google's terms and an undeclared licence", () => {
        expect(nativeGroupLabel("Apache-2.0", t)).toBe("Apache-2.0");
        expect(nativeGroupLabel("LicenseRef-Google-Terms", t)).toBe(t("options.licenses_native_google"));
        expect(nativeGroupLabel("LicenseRef-Undeclared", t)).toBe(t("options.licenses_native_undeclared"));
        expect(nativeCountLabel(1, t)).toBe(t("options.licenses_native_count_one", { count: 1 }));
        expect(nativeCountLabel(37, t)).toBe(t("options.licenses_native_count", { count: 37 }));
    });

    it("openNativeGroup replaces the entry with /options#licenses before navigating", () => {
        const calls: string[] = [];
        vi.stubGlobal("history", {
            state: null,
            replaceState: (_s: unknown, _t: string, url: string) => calls.push("replace " + url),
        });
        const c = new (OptionsLicensesComponent as any)();
        c.navigate = (url: string) => calls.push("navigate " + url);
        c.openNativeGroup("Apache-2.0 WITH LLVM-exception");
        expect(calls).toEqual(["replace /options#licenses", "navigate /options/licenses/native/apache-2.0-with-llvm-exception"]);
    });

    it("keeps every word of every native text", () => {
        const texts = [
            ...NATIVE_NOTICES.map((n) => n.text).filter((x): x is string => !!x),
            ...Object.values(LICENCE_FAMILY_TEXTS),
        ];
        expect(texts.length).toBeGreaterThan(0);
        for (const text of texts)
            expect(words(paragraphsOf(text).join(" "))).toEqual(words(text.replace(/^```\s*$/gm, "")));
    });

    it("the native strings exist in both languages", async () => {
        const en = (await import("../i18n/en")).translations;
        const fr = (await import("../i18n/fr")).translations;
        expect(en["options.licenses_native"]).toBe("Android native libraries");
        expect(fr["options.licenses_native"]).toBe("Bibliothèques natives Android");
        expect(en["options.licenses_native_count"]).toBe("{count} libraries");
        expect(fr["options.licenses_native_count"]).toBe("{count} bibliothèques");
        expect(en["options.licenses_native_count_one"]).toBe("{count} library");
        expect(fr["options.licenses_native_count_one"]).toBe("{count} bibliothèque");
        for (const key of ["options.licenses_native_intro", "options.licenses_native_undeclared", "options.licenses_native_google",
            "options.licenses_native_use", "options.licenses_native_use_google", "options.licenses_native_use_undeclared",
            "options.licenses_native_tab_libraries", "options.licenses_native_own", "options.licenses_native_missing", "options.licenses_text"]) {
            expect(en[key], key).toBeTruthy();
            expect(fr[key], key).toBeTruthy();
        }
        expect(en["options.licenses_native_use"]).toContain("{license}");
        expect(fr["options.licenses_native_use"]).toContain("{license}");
        expect(en["options.licenses_native_group"]).toBeUndefined();
        expect(en["options.licenses_native_text"]).toBeUndefined();
    });
});
