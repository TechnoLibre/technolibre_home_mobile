// @vitest-environment node
// The accent chosen, one for every theme: vars.scss gives each of the
// eight themes a block per hue of the picker, every block defining the
// same variables and none touching the green of the action buttons. In
// every theme each hue reads at 4.5:1 as text on the page, the cards and
// the options rows (7:1 on the high contrast page), and its --on-accent at
// 4.5:1 on it; on its own 12 % fill over those surfaces it keeps 4.5:1.
// The options page follows the accent, its « ok » state
// keeping the theme's green, and the theme's own disc shows that green
// beside the theme's accent; the reminders' Add button reads its hue on
// its own tint. The sheets are compiled as the app builds them and read
// back.
import { describe, expect, it } from "vitest";

import { ACCENT_HUES, ACCENT_LABELS, type AccentId } from "../models/graphicPrefs";
import { contrast, declsOf, resolveVar, rules, sheet, THEMES, themeVars, type Theme } from "./themeSheets";

const VARS = sheet("css/vars.scss");
const OPTIONS = sheet("components/options/options_component.scss");
const GRAPHIC = sheet("components/options/graphic/options_graphic_component.scss");
const REMINDERS = sheet("components/options/reminders/options_reminders_component.scss");
const CALENDAR = sheet("components/activities/activity_calendar_component.scss");

// The custom colour has no block in vars.scss: applyGraphicPrefs sets its
// variables inline, and accentCustom.test.ts measures them.
const ACCENT_OPTIONS_ALL: AccentId[] = ["theme", ...ACCENT_HUES];
const HUES: AccentId[] = [...ACCENT_HUES];
const PAIR_VARS = ["--accent-color", "--accent-tint", "--accent-tint-border", "--on-accent"];

/** The declarations of `:root[data-theme=<theme>][data-accent=<hue>]` in vars.scss. */
const pairDecls = (theme: Theme, hue: string) => declsOf(VARS, `:root[data-theme=${theme}][data-accent=${hue}]`);

/** The variables in force on `<html>` for a theme and an accent, "theme" adding no block. */
function accentVars(theme: Theme, accent: AccentId): Record<string, string> {
    const out = themeVars(theme);
    if (accent !== "theme") Object.assign(out, pairDecls(theme, accent));
    return out;
}

/** A variable as `#rrggbb`: a `rgb()` or an `rgba()` whose alpha is 0.98 or more keeps its rgb. */
function colour(vars: Record<string, string>, name: string): string {
    const v = resolveVar(`var(${name})`, vars);
    const m = v.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
    if (!m) return v;
    if (m[4] !== undefined && Number(m[4]) < 0.98) throw new Error(`${name} is too transparent to measure: ${v}`);
    return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
}

/** `$weight` % of `fg` over the opaque `bg`, both `#rrggbb`, as the browser's color-mix() over a surface draws it. */
function over(fg: string, bg: string, weight: number): string {
    const long = (h: string) => (h.length === 4 ? "#" + [...h.slice(1)].map((c) => c + c).join("") : h);
    const ch = (h: string, i: number) => parseInt(long(h).slice(1 + 2 * i, 3 + 2 * i), 16);
    return "#" + [0, 1, 2].map((i) => Math.round((ch(fg, i) * weight + ch(bg, i) * (100 - weight)) / 100).toString(16).padStart(2, "0")).join("");
}

/** The page surfaces accent text is drawn on. */
const SURFACES = ["--background", "--card-bg", "--options__item__background-color"];
const textMin = (theme: Theme) => (theme === "light-contrast" ? 7 : 4.5);

/**
 * Two themes keep an accent of their own that reads under 4.5:1 as text on
 * the page or on the cards: Clair's green and Coloré's amber on its cards.
 * « Celle du thème » leaves them as the theme draws them; each hue of the
 * picker reaches 4.5:1 there.
 */
const OWN_ACCENT_UNDER_TEXT_MIN: Theme[] = ["light", "light-warm"];

describe("accent colours of the themes", () => {
    it("the picker offers the theme's own accent first, then six hues, then the custom colour", () => {
        expect(Object.keys(ACCENT_LABELS)).toEqual(["theme", "green", "blue", "violet", "pink", "orange", "teal", "custom"]);
        expect([...ACCENT_HUES]).toEqual(["green", "blue", "violet", "pink", "orange", "teal"]);
    });

    it("vars.scss has a block for each theme and hue, and none for another accent", () => {
        const pairs = rules(VARS)
            .map((r) => r.selector.match(/^:root\[data-theme=([\w-]+)\]\[data-accent=([\w-]+)\]$/))
            .filter((m): m is RegExpMatchArray => !!m)
            .map((m) => `${m[1]}/${m[2]}`);
        expect(new Set(pairs).size).toBe(pairs.length);
        expect([...pairs].sort()).toEqual(THEMES.flatMap((t) => HUES.map((h) => `${t}/${h}`)).sort());
    });

    it.each(THEMES)("%s: every hue defines the same variables, and never the green of the buttons", (theme) => {
        for (const hue of HUES) expect(Object.keys(pairDecls(theme, hue)).sort(), hue).toEqual(PAIR_VARS);
        for (const accent of ACCENT_OPTIONS_ALL) {
            const v = accentVars(theme, accent);
            for (const name of ["--btn-green-color", "--btn-green-hover-color"]) {
                expect(v[name], `${accent} ${name}`).toBe(themeVars(theme)[name]);
            }
        }
    });

    it.each(THEMES)("%s: the swatches are the accent each choice gives", (theme) => {
        const own = themeVars(theme);
        expect(colour(own, "--accent-swatch-theme")).toBe(colour(own, "--accent-color"));
        for (const hue of HUES) {
            expect(colour(own, `--accent-swatch-${hue}`), hue).toBe(colour(accentVars(theme, hue), "--accent-color"));
        }
    });

    it.each(THEMES)("%s: each hue reads as text on the page, the cards and the rows, its --on-accent on it", (theme) => {
        for (const hue of HUES) {
            const v = accentVars(theme, hue);
            const accent = colour(v, "--accent-color");
            for (const bg of SURFACES) {
                expect(contrast(accent, colour(v, bg)), `${hue} on ${bg}`).toBeGreaterThanOrEqual(textMin(theme));
            }
            expect(contrast(colour(v, "--on-accent"), accent), `--on-accent on ${hue}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it.each(THEMES)("%s: each hue reads at 4.5:1 on its own soft fill laid on the page, the cards and the rows", (theme) => {
        // The calendar's New button: accent text on 12 % of the accent, the
        // largest of these fills, over whatever surface holds it.
        const fill = declsOf(CALENDAR, ".activity-calendar__new");
        expect(fill.color).toBe("var(--accent-color)");
        const weight = Number(fill.background.match(/^color-mix\(in srgb, var\(--accent-color\) (\d+)%, transparent\)$/)![1]);
        expect(weight).toBe(12);
        for (const hue of HUES) {
            const v = accentVars(theme, hue);
            const accent = colour(v, "--accent-color");
            for (const bg of SURFACES) {
                expect(contrast(accent, over(accent, colour(v, bg), weight)), `${hue} on ${weight}% over ${bg}`).toBeGreaterThanOrEqual(4.5);
            }
        }
    });

    it.each(THEMES)("%s: the theme's own accent carries its --on-accent, and reads as text unless listed", (theme) => {
        const v = accentVars(theme, "theme");
        const accent = colour(v, "--accent-color");
        expect(contrast(colour(v, "--on-accent"), accent)).toBeGreaterThanOrEqual(4.5);
        const lowest = Math.min(...SURFACES.map((bg) => contrast(accent, colour(v, bg))));
        if (OWN_ACCENT_UNDER_TEXT_MIN.includes(theme)) expect(lowest).toBeLessThan(textMin(theme));
        else expect(lowest).toBeGreaterThanOrEqual(textMin(theme));
    });

    it.each(THEMES)("%s: the tints keep the row text at 4.5:1 and the accent at 3:1 on them", (theme) => {
        for (const hue of HUES) {
            const v = accentVars(theme, hue);
            const tint = colour(v, "--accent-tint");
            expect(contrast(colour(v, "--options__item__color"), tint), `text on ${hue} tint`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(colour(v, "--accent-color"), tint), `${hue} on its tint`).toBeGreaterThanOrEqual(3);
            expect(contrast(colour(v, "--accent-tint-border"), tint), `${hue} border`).toBeGreaterThanOrEqual(1.5);
        }
    });
});

describe("the options page under a chosen accent", () => {
    /** The options page's variables for a theme and an accent, as the cascade gives them on #options-component. */
    function pageVars(theme: Theme, accent: AccentId): Record<string, string> {
        const out = {
            ...accentVars(theme, accent),
            ...declsOf(OPTIONS, "#options-component"),
            ...declsOf(OPTIONS, `:root[data-theme=${theme}] #options-component`),
        };
        if (accent !== "theme") Object.assign(out, declsOf(OPTIONS, ":root[data-accent] #options-component"));
        return out;
    }

    it("the accent rule comes after every theme's own, which it overrides at equal specificity", () => {
        const at = (sel: RegExp) => rules(OPTIONS).map((r, i) => (sel.test(r.selector) ? i : -1)).filter((i) => i >= 0);
        const accent = at(/^:root\[data-accent\] #options-component$/);
        expect(accent).toHaveLength(1);
        for (const i of at(/^:root\[data-theme=[\w-]+\] #options-component$/)) expect(i).toBeLessThan(accent[0]);
    });

    it.each(THEMES)("%s: icons, checked choice and open row take the hue; the « ok » state keeps the green", (theme) => {
        const own = pageVars(theme, "theme");
        for (const hue of HUES) {
            const v = pageVars(theme, hue);
            const c = (n: string) => colour(v, n);
            expect(c("--options-icon"), hue).toBe(c("--accent-color"));
            expect(c("--options-ok"), hue).toBe(colour(own, "--options-ok"));
            expect(contrast(c("--options-on-icon"), c("--options-icon")), `${hue} checked`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(c("--options__item__color"), c("--options-open-bg")), `${hue} open`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(c("--options-muted"), c("--options-open-bg")), `${hue} muted`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(c("--options-icon"), c("--options-favorite-bg")), `${hue} favourite`).toBeGreaterThanOrEqual(3);
        }
        expect(colour(own, "--options-ok")).toBe(colour(own, "--options-icon"));
    });

    it.each(THEMES)("%s: the theme's own disc shows the green of this page and the accent of the rest", (theme) => {
        const bg = declsOf(GRAPHIC, "#options-component .options-graphic__swatch--own")["background-image"];
        expect(bg).toBe("linear-gradient(135deg, var(--options-ok) 50%, var(--accent-swatch-theme) 50%)");
        const own = pageVars(theme, "theme");
        expect(colour(own, "--options-ok")).toBe(colour(own, "--options-icon"));
        expect(colour(own, "--accent-swatch-theme")).toBe(colour(own, "--accent-color"));
    });

    it.each(THEMES)("%s: the reminders' Add button reads its hue on the tint it lays on the row", (theme) => {
        const add = declsOf(REMINDERS, ".options-reminders__btn--add");
        expect(add.color).toBe("var(--accent-color)");
        const weight = Number(add.background.match(/^color-mix\(in srgb, var\(--accent-color\) (\d+)%, transparent\)$/)![1]);
        for (const hue of HUES) {
            const v = pageVars(theme, hue);
            const accent = colour(v, "--accent-color");
            const tint = over(accent, colour(v, "--options__item__background-color"), weight);
            expect(contrast(accent, tint), `${hue} on ${weight}%`).toBeGreaterThanOrEqual(4.5);
        }
    });
});
