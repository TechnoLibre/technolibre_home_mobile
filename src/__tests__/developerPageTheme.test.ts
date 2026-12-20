// @vitest-environment node
// The developer page reads its colours from the theme variables of
// vars.scss: each one must be defined in every theme, and the texts, the
// buttons and the icons built on them must stay readable. The sheet is
// compiled as the app builds it and its rules read back.
import { describe, expect, it } from "vitest";
import { contrast, declsOf, px, resolveVar, rules, sheet, THEMES, themeVars, type Theme } from "./themeSheets";

const CSS = sheet("components/options/developer/options_developer_component.scss");

const CASES: (Theme | null)[] = [null, ...THEMES];
const label = (theme: Theme | null) => theme ?? "default";
const each = CASES.map((t) => [label(t), t] as const);

/** The colour `property` of `selector` resolves to, in `theme`. */
function colour(theme: Theme | null, selector: string, property: string): string {
    return resolveVar(declsOf(CSS, selector)[property], themeVars(theme));
}

describe("developer page theme", () => {
    it.each(each)("%s: every custom property the sheet reads is defined", (_name, theme) => {
        const vars = themeVars(theme);
        const undefinedNames = rules(CSS)
            .flatMap((r) => [...r.props.values()])
            .filter((v) => v.includes("var("))
            .flatMap((v) => {
                try {
                    resolveVar(v, vars);
                    return [];
                } catch (e) {
                    return [(e as Error).message];
                }
            });
        expect([...new Set(undefinedNames)]).toEqual([]);
    });

    it.each(each)("%s: a tool's purpose and « Ouvrir » read at 4.5:1 at least", (_name, theme) => {
        const card = colour(theme, ".developer__tool", "background");
        expect(contrast(colour(theme, ".developer__tool-purpose", "color"), card)).toBeGreaterThanOrEqual(4.5);
        const open = colour(theme, ".developer__open", "background");
        expect(contrast(colour(theme, ".developer__open", "color"), open)).toBeGreaterThanOrEqual(4.5);
    });

    it.each(each)("%s: the « Ouvrir » outline and the tool icon stand out at 3:1 on the card", (_name, theme) => {
        const card = colour(theme, ".developer__tool", "background");
        const border = resolveVar(declsOf(CSS, ".developer__open").border.split(" ").pop()!, themeVars(theme));
        expect(contrast(border, card)).toBeGreaterThanOrEqual(3);
        expect(contrast(colour(theme, ".developer__tool > .options-icon", "color"), card)).toBeGreaterThanOrEqual(3);
    });

    it.each(each)("%s: the empty list reads at 4.5:1 at least on the page", (_name, theme) => {
        const bg = resolveVar("var(--background)", themeVars(theme));
        expect(contrast(colour(theme, ".developer__empty", "color"), bg)).toBeGreaterThanOrEqual(4.5);
    });

    it.each(each)("%s: the turn-off button, its hint, its error and the page notes read at 4.5:1 at least", (_name, theme) => {
        const bg = resolveVar("var(--background)", themeVars(theme));
        const button = colour(theme, ".developer__turn-off-button", "color");
        expect(declsOf(CSS, ".developer__turn-off-button").background).toBe("transparent");
        expect(contrast(button, bg)).toBeGreaterThanOrEqual(4.5);
        for (const selector of [".developer__turn-off-hint", ".developer__error", ".developer__inactive"]) {
            expect(contrast(colour(theme, selector, "color"), bg), selector).toBeGreaterThanOrEqual(4.5);
        }
    });

    it("the turn-off button takes a tap 44 px high at least", () => {
        expect(px(declsOf(CSS, ".developer__turn-off-button")["min-height"])).toBeGreaterThanOrEqual(44);
    });

    it("« Ouvrir » takes a tap on 44 × 44 px at least", () => {
        const d = declsOf(CSS, ".developer__open");
        expect(px(d["min-width"])).toBeGreaterThanOrEqual(44);
        expect(px(d["min-height"])).toBeGreaterThanOrEqual(44);
    });

    it("draws its cards and buttons as the reading pages of Options do", () => {
        expect(declsOf(CSS, ".developer__tool")["border-radius"]).toBe("0.75rem");
        for (const selector of [".developer__open", ".developer__turn-off-button"]) {
            expect(px(declsOf(CSS, selector)["min-height"]), selector).toBe(48);
            expect(declsOf(CSS, selector)["border-radius"], selector).toBe("0.5rem");
        }
    });
});
