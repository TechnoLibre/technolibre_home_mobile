import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = ["__tests__", "__mocks__", "i18n", "public"];

function sources(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        if (SKIP.includes(name) || name === "__owl-precompiled__.ts") continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) sources(p, out);
        else if (name.endsWith(".ts")) out.push(p);
    }
    return out;
}

/** Pictographs and arrows used as button / label icons, with an optional VS16. */
const ICON = "(?:[\\u2190-\\u21FF\\u2300-\\u23FF\\u2600-\\u27BF\\u2B00-\\u2BFF\\u{1F000}-\\u{1FAFF}]\\uFE0F?)";

/**
 * An icon written in the source right before a translation call: in an Owl
 * template (`📂 <t t-esc="t('k')"/>`, also across a line break), in a
 * template string (`📂 ${t("k")}`) or in a concatenation (`"📂 " + t("k")`).
 */
const ICON_THEN_CALL = new RegExp(
    `(${ICON})\\s*(?:<[a-z]+\\b[^>]*?t-(?:esc|out)="|\\$\\{\\s*|["'\`]\\s*\\+\\s*)` +
        `t\\(\\s*['"]([a-z0-9_.]+)['"]\\s*[),]`,
    "gu",
);
const LEADING_ICON = new RegExp(`^${ICON}`, "u");

describe("icons carried by translations", () => {
    // The icon lives in the translation; a second one in the template shows
    // up twice on screen.
    it("no template repeats the icon its translation already starts with", () => {
        const doubles: string[] = [];
        for (const file of sources(ROOT)) {
            const text = readFileSync(file, "utf-8");
            for (const m of text.matchAll(ICON_THEN_CALL)) {
                const key = m[2];
                if (LEADING_ICON.test(fr[key] ?? "") || LEADING_ICON.test(en[key] ?? "")) {
                    const line = text.slice(0, m.index).split("\n").length;
                    doubles.push(`${file.slice(ROOT.length + 1)}:${line} ${m[1]} + ${key}`);
                }
            }
        }
        expect(doubles, `icon written twice:\n  ${doubles.join("\n  ")}`).toEqual([]);
    });

    it("no translation starts with two icons", () => {
        const twice = new RegExp(`^${ICON}\\s*${ICON}`, "u");
        const bad = [...Object.entries(fr), ...Object.entries(en)]
            .filter(([, v]) => twice.test(v) && !/^[\u{1F1E6}-\u{1F1FF}]{2}/u.test(v))
            .map(([k, v]) => `${k}: ${v}`);
        expect(bad).toEqual([]);
    });
});
