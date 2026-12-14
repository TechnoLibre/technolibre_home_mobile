import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";

import {
    authorsNoticeShown,
    copyrightOf,
    OptionsLicensesComponent,
    paragraphsOf,
    THIRD_PARTY_NOTICES,
} from "../components/options/licenses/options_licenses_component";

function make() {
    const c = new (OptionsLicensesComponent as any)();
    c.setup();
    return c;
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
        const source = readFileSync("src/components/options/licenses/options_licenses_component.ts", "utf8");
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

    it("shows the GPL text only on request", () => {
        const c = make();
        expect(c.state.base).toBe(false);
        c.toggleBase();
        expect(c.state.base).toBe(true);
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
        expect(en["options.licenses_authors_emoji"]).toBe(emoji.authorsNotice);
        expect(fr["options.licenses_authors_emoji"]).not.toBe(emoji.authorsNotice);
        for (const text of [en["options.licenses_use_emoji"], fr["options.licenses_use_emoji"]]) {
            expect(text).toContain("{license}");
            expect(text).toContain("Odoo 18");
            expect(text).toContain("LGPL-3.0");
        }
    });

    it("renders the emoji entry with no base licence button", () => {
        const emoji = THIRD_PARTY_NOTICES.find((n) => n.name === "Unicode CLDR emoji data")!;
        expect(emoji.baseLicenseName).toBeUndefined();
        expect(emoji.baseLicenseText).toBeUndefined();
        const template = readFileSync("src/components/options/licenses/options_licenses_component.ts", "utf8");
        expect(template).toMatch(/<button t-if="notice\.baseLicenseName"/);
        expect(template).toMatch(/<pre t-if="notice\.baseLicenseText and state\.base"/);
        expect(template).toContain("t(notice.useKey or 'options.licenses_use'");
        expect(THIRD_PARTY_NOTICES[0].useKey).toBeUndefined();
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

    it("shows the authors' notice unless the licence text already carries it", () => {
        const by = (name: string) => THIRD_PARTY_NOTICES.find((n) => n.name === name)!;
        expect(authorsNoticeShown(by("qrcode"))).toBe(false);
        expect(authorsNoticeShown(by("dijkstrajs"))).toBe(false);
        expect(authorsNoticeShown(by("@breezystack/lamejs"))).toBe(true);
        expect(authorsNoticeShown(by("Unicode CLDR emoji data"))).toBe(true);
        expect(authorsNoticeShown({ ...by("qrcode"), authorsNotice: "  " })).toBe(false);
        for (const n of THIRD_PARTY_NOTICES)
            expect(authorsNoticeShown(n) || n.licenseText.includes(n.authorsNotice), n.name).toBe(true);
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
        for (const key of ["options.licenses", "options.licenses_intro", "options.licenses_use", "options.licenses_source", "options.licenses_authors", "options.licenses_base"]) {
            expect(en[key]).toBeTruthy();
            expect(fr[key]).toBeTruthy();
        }
    });
});
