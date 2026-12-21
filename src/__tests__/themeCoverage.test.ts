// @vitest-environment node
// Every colour theme of vars.scss defines the same custom properties, the
// picker offers exactly those themes, and the main text, control and border
// pairs of each theme reach their WCAG contrast. Overrides that per-component
// sheets write for a group of themes name every theme of the group, and
// blue text reads --link, never a button fill. The sheets are compiled as
// the app builds them and read back.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { THEME_OPTIONS } from "../components/options/graphic/options_graphic_component";
import { COLOR_THEME_LABELS, isColorTheme } from "../models/graphicPrefs";
import { contrast, declsOf, resolveVar, rules, sheet, SRC, THEMES, themeVars, type Theme } from "./themeSheets";

const VARS = sheet("css/vars.scss");

/** The theme names vars.scss gives a `:root[data-theme=…]` block, in source order. */
function themesOfVars(): string[] {
    const names = rules(VARS)
        .map((r) => r.selector.match(/^:root\[data-theme=["']?([\w-]+)["']?\]$/)?.[1])
        .filter((n): n is string => !!n);
    return [...new Set(names)];
}

/**
 * The declarations of a theme's own block, without the shared `:root` one:
 * the dark block's selector list also holds a bare `:root`, which `rules`
 * reads as a rule of its own.
 */
function ownDecls(theme: string): Record<string, string> {
    return declsOf(VARS, `:root[data-theme=${theme}]`);
}

/** A theme variable as a `#rrggbb` colour: an rgba() keeps its rgb, its alpha being 0.98 or more. */
function colour(vars: Record<string, string>, name: string): string {
    const v = resolveVar(`var(${name})`, vars);
    const m = v.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
    if (!m) return v;
    if (m[4] !== undefined && Number(m[4]) < 0.98) throw new Error(`${name} is too transparent to measure: ${v}`);
    return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
}

const isLight = (theme: Theme) => themeVars(theme)["color-scheme"] === "light";

/** Text pairs every theme keeps at 4.5:1 at least: body, muted, links, navigation, tags, accent, status and tinted surfaces. */
const TEXT_PAIRS: [string, string][] = [
    ["--text", "--background"],
    ["--text", "--card-bg"],
    ["--text", "--card-hover-bg"],
    ["--text", "--input-bg"],
    ["--text", "--surface-btn"],
    ["--text", "--surface-btn-active"],
    ["--text", "--btn-back-color"],
    ["--text-greyed-out", "--background"],
    ["--text-greyed-out", "--card-bg"],
    ["--link", "--background"],
    ["--link", "--card-bg"],
    ["--options__item__color", "--options__item__background-color"],
    ["--nav-text-color", "--nav-background-color"],
    // The current tab writes --text, pressed --nav-text-color-selected-active.
    ["--text", "--nav-active-bg"],
    ["--text", "--nav-active-subpath-bg"],
    ["--nav-text-color-selected-active", "--nav-active-bg"],
    ["--nav-text-color-selected-active", "--nav-active-subpath-bg"],
    ["--tag-color", "--tag-bg"],
    ["--on-accent", "--accent-color"],
    ["--status-error-text", "--background"],
    ["--status-error-text", "--card-bg"],
    ["--status-error-text", "--status-error-bg"],
    ["--status-warning-text", "--background"],
    ["--status-warning-text", "--card-bg"],
    ["--status-ok-text", "--background"],
    ["--status-ok-text", "--card-bg"],
    ["--text", "--status-error-bg"],
    ["--text", "--status-warning-bg"],
    ["--text", "--status-debug-bg"],
];

/**
 * The Sépia, high-contrast, OLED and navy themes hold more pairs: white
 * text on every button fill, muted text on the options rows, the field
 * borders and the inactive dots at 3:1. The four other themes keep fills
 * that carry white text under 4.5:1 and field borders under 3:1.
 */
const STRICT: Theme[] = ["light-sepia", "light-contrast", "dark-oled", "dark-navy"];
const STRICT_TEXT_PAIRS: [string, string][] = [
    ...["red", "blue", "green", "grey"].flatMap((c): [string, string][] => [
        ["--btn-on-color-text", `--btn-${c}-color`],
        ["--btn-on-color-text", `--btn-${c}-hover-color`],
    ]),
    ["--text-greyed-out", "--options__item__background-color"],
    ["--nav-text-color-deselected-active", "--nav-active-bg"],
];
const STRICT_UI_PAIRS: [string, string][] = [
    ["--input-border", "--input-bg"],
    ["--surface-subtle", "--background"],
    ["--accent-color", "--background"],
];

describe("colour themes", () => {
    it("the picker's themes are the themes of vars.scss, and the tests cover them all", () => {
        expect(themesOfVars().sort()).toEqual(Object.keys(COLOR_THEME_LABELS).sort());
        expect([...THEMES].sort()).toEqual(Object.keys(COLOR_THEME_LABELS).sort());
    });

    it("the picker offers each theme once, the light ones on the first rows", () => {
        const keys = THEME_OPTIONS.map((o) => o.key);
        expect([...keys].sort()).toEqual(Object.keys(COLOR_THEME_LABELS).sort());
        const schemes = keys.map((k) => (isLight(k) ? "light" : "dark"));
        expect(schemes).toEqual([...schemes].sort((a, b) => (a === b ? 0 : a === "light" ? -1 : 1)));
        for (const o of THEME_OPTIONS) expect(o.icon, o.key).toBeTruthy();
    });

    it.each(THEMES)("%s defines every variable the dark and light themes define, and no other", (theme) => {
        const names = (t: string) => Object.keys(ownDecls(t)).sort();
        expect(names(theme)).toEqual(names("light"));
        expect(names(theme)).toEqual(names("dark"));
    });

    it("isColorTheme accepts the themes and refuses an unknown or missing value", () => {
        for (const theme of THEMES) expect(isColorTheme(theme)).toBe(true);
        for (const value of ["", "sepia", "toString", "__proto__", null, undefined]) expect(isColorTheme(value)).toBe(false);
    });

    it.each(THEMES)("%s: body, muted, navigation, tag, accent and status text reach 4.5:1", (theme) => {
        const v = themeVars(theme);
        for (const [fg, bg] of TEXT_PAIRS) {
            expect(contrast(colour(v, fg), colour(v, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it.each(THEMES)("%s: the text on a pulled entry reaches 11:1", (theme) => {
        const v = themeVars(theme);
        expect(contrast(colour(v, "--text"), colour(v, "--pulled-bg"))).toBeGreaterThanOrEqual(11);
    });

    it.each(STRICT)("%s: white on every button fill and muted text on the rows reach 4.5:1", (theme) => {
        const v = themeVars(theme);
        for (const [fg, bg] of STRICT_TEXT_PAIRS) {
            expect(contrast(colour(v, fg), colour(v, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it.each(STRICT)("%s: the current tab's fill stands apart from the navigation bar", (theme) => {
        const v = themeVars(theme);
        const bar = colour(v, "--nav-background-color");
        expect(contrast(colour(v, "--nav-active-bg"), bar)).toBeGreaterThanOrEqual(1.2);
        expect(contrast(colour(v, "--nav-active-subpath-bg"), bar)).toBeGreaterThanOrEqual(1.15);
    });

    it.each(STRICT)("%s: field borders, inactive dots and the accent reach 3:1 on their background", (theme) => {
        const v = themeVars(theme);
        for (const [fg, bg] of STRICT_UI_PAIRS) {
            expect(contrast(colour(v, fg), colour(v, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
        }
    });

    it("high contrast: body, muted, row and navigation text reach 7:1 (AAA) and borders are black", () => {
        const v = themeVars("light-contrast");
        for (const [fg, bg] of [...TEXT_PAIRS, ...STRICT_TEXT_PAIRS]) {
            expect(contrast(colour(v, fg), colour(v, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(7);
        }
        expect(colour(v, "--section-border-color")).toBe("#000");
        expect(colour(v, "--input-border")).toBe("#000");
    });

    it("OLED: page, cards, fields and navigation are pure black, cards keep a border at 3:1", () => {
        const v = themeVars("dark-oled");
        for (const name of ["--background", "--card-bg", "--input-bg", "--nav-background-color", "--options__item__background-color"]) {
            expect(colour(v, name), name).toBe("#000");
        }
        expect(contrast(colour(v, "--section-border-color"), "#000")).toBeGreaterThanOrEqual(3);
    });

    it("the new themes are told apart from the old ones by their background", () => {
        const bg = (t: Theme) => colour(themeVars(t), "--background");
        expect(bg("light-sepia")).not.toBe(bg("light-warm"));
        expect(contrast(bg("light-sepia"), bg("light-warm"))).toBeGreaterThan(1.1);
        expect(bg("dark-navy")).not.toBe(bg("dark-grey"));
        // Navy: blue clearly dominates red in the page colour.
        const [r, , b] = [1, 3, 5].map((i) => parseInt(bg("dark-navy").slice(i, i + 2), 16));
        expect(b - r).toBeGreaterThan(20);
    });
});

/** The themes a per-component sheet writes `:root[data-theme=<theme>] <rest>` rules for, `<rest>` starting with `scope`. */
function themesOverriding(file: string, scope: string): string[] {
    const out = new Set<string>();
    for (const r of rules(sheet(file))) {
        const m = r.selector.match(/^:root\[data-theme=["']?([\w-]+)["']?\] (.*)$/);
        if (m && m[2].startsWith(scope)) out.add(m[1]);
    }
    return [...out].sort();
}

describe("per-component theme overrides", () => {
    it.each([
        ["components/note/bottom_controls/note_bottom_controls_component.scss", "#note__control__"],
        ["components/map/gestures_guide/gestures_guide_component.scss", ".gestures-guide"],
    ])("%s writes its light-theme override for every light theme and no dark one", (file, scope) => {
        expect(themesOverriding(file, scope)).toEqual(THEMES.filter(isLight).sort());
    });

    it("the current tab and the tab of a sub-page take their theme fill", () => {
        const css = sheet("components/navbar/item/navbar_item_component.scss");
        expect(declsOf(css, ".nav-list__item.active")["background-color"]).toBe("var(--nav-active-bg)");
        expect(declsOf(css, ".nav-list__item.active-subpath")["background-color"]).toBe("var(--nav-active-subpath-bg)");
    });

    it("no sheet writes text in a button fill blue: blue text reads --link", () => {
        const offenders: string[] = [];
        const walk = (dir: string) => {
            for (const e of readdirSync(dir, { withFileTypes: true })) {
                const p = join(dir, e.name);
                if (e.isDirectory()) walk(p);
                else if (e.name.endsWith(".scss")) {
                    readFileSync(p, "utf8").split("\n").forEach((line, i) => {
                        if (/(^|[^-\w])color:\s*var\(--btn-blue/.test(line)) offenders.push(`${relative(SRC, p)}:${i + 1}`);
                    });
                }
            }
        };
        walk(join(SRC, "components"));
        expect(offenders).toEqual([]);
    });
});
