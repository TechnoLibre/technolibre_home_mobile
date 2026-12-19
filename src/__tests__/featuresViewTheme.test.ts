// @vitest-environment node
// The Fonctionnalités view reads its colours from custom properties of its
// own; each one must resolve to a theme variable of vars.scss in every
// theme, and the texts and surfaces built on them must stay readable. The
// sheet is compiled as the app builds it and its rules read back.
import { describe, expect, it } from "vitest";
import {
    contrast,
    declsOf,
    outranks,
    px,
    resolveVar,
    rules,
    sheet,
    specificity,
    THEMES,
    themeVars,
    type Theme,
} from "./themeSheets";

const CSS = sheet("components/options/features/options_features_component.scss");

/** The custom properties in force on `#options-features` for a theme, `null` being no `data-theme`. */
function featureVars(theme: Theme | null): Record<string, string> {
    return {
        ...themeVars(theme),
        ...declsOf(CSS, "#options-features"),
        ...(theme === null
            ? declsOf(CSS, ":root:not([data-theme]) #options-features")
            : theme === "dark"
              ? declsOf(CSS, ":root[data-theme=dark] #options-features")
              : {}),
    };
}

const CASES: (Theme | null)[] = [null, ...THEMES];
const label = (theme: Theme | null) => theme ?? "default";

describe("features view theme", () => {
    it.each(CASES.map((t) => [label(t), t] as const))(
        "%s: every custom property the sheet reads is defined",
        (_name, theme) => {
            const vars = featureVars(theme);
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
        },
    );

    it.each(CASES.map((t) => [label(t), t] as const))(
        "%s: links, descriptions, context rows and the count chip read at 4.5:1 at least",
        (_name, theme) => {
            const vars = featureVars(theme);
            const bg = resolveVar("var(--background)", vars);
            const card = resolveVar("var(--card-bg)", vars);
            const color = (selector: string) => resolveVar(declsOf(CSS, selector).color, vars);
            expect(contrast(color("#options-features .features__dep"), bg)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(color("#options-features .features__file"), bg)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(color("#options-features .features__description"), bg)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(color("#options-features .features__card-desc"), card)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(color("#options-features .features__demo-reason"), bg)).toBeGreaterThanOrEqual(4.5);
            // A row a search keeps only for the matches around it; selected, it keeps the text colour.
            const context = color(
                "#options-features .features__row--context:not(.features__row--selected) .features__label");
            expect(contrast(context, bg)).toBeGreaterThanOrEqual(4.5);
            // The count chip draws its own surface: its digits read against it, not the page.
            expect(contrast(color("#options-features .features__count"), resolveVar("var(--row-selected-bg)", vars)))
                .toBeGreaterThanOrEqual(4.5);
        },
    );

    it.each(CASES.map((t) => [label(t), t] as const))(
        "%s: the « Titres seulement » knob reads at 3:1 at least on its track, off and on",
        (_name, theme) => {
            const vars = featureVars(theme);
            const bg = (selector: string) => resolveVar(declsOf(CSS, selector).background, vars);
            // The on rule moves the knob without repainting it: it keeps the off colour.
            const knob = bg("#options-features .features__switch-knob::after");
            expect(contrast(knob, bg("#options-features .features__switch-knob"))).toBeGreaterThanOrEqual(3);
            expect(contrast(knob, bg("#options-features .features__switch--on .features__switch-knob")))
                .toBeGreaterThanOrEqual(3);
        },
    );

    it.each(CASES.map((t) => [label(t), t] as const))(
        "%s: the pressed catalogue language reads at 4.5:1 at least on its surface",
        (_name, theme) => {
            const vars = featureVars(theme);
            const on = declsOf(CSS, "#options-features .features__header .features__lang .features__lang--on");
            expect(contrast(resolveVar("var(--text)", vars), resolveVar(on.background, vars)))
                .toBeGreaterThanOrEqual(4.5);
        },
    );

    it("the pressed catalogue language outranks the header's transparent button rule, in bold", () => {
        const on = "#options-features .features__header .features__lang .features__lang--on";
        expect(declsOf(CSS, on).background).toBe("var(--surface-btn-active)");
        expect(declsOf(CSS, on)["font-weight"]).toBe("600");
        expect(outranks(specificity(on), specificity("#options-features .features__header button"))).toBe(true);
        expect(outranks(specificity(on),
            specificity("#options-features .features__header .features__lang button"))).toBe(true);
    });

    it("the view takes the theme's text colour", () => {
        expect(declsOf(CSS, "#options-features").color).toBe("var(--text)");
    });

    it("the search field and the status filter take the field background, the view picker the button surface", () => {
        expect(declsOf(CSS, "#options-features .features__search").background).toBe("var(--input-bg)");
        expect(declsOf(CSS, "#options-features .features__status-filter").background).toBe("var(--input-bg)");
        expect(declsOf(CSS, "#options-features .features__view-picker-btn").background).toBe("var(--surface-btn)");
    });

    it("the active view-menu item outranks the menu's transparent button rule", () => {
        const active = rules(CSS).find(
            (r) => r.selector.endsWith(".features__view-menu-item--active button") && r.props.has("background"),
        )!;
        expect(active.props.get("background")).toBe("var(--surface-btn-active)");
        expect(
            outranks(specificity(active.selector), specificity("#options-features .features__view-menu li button")),
        ).toBe(true);
    });

    it("a graph node's label keeps its width instead of shrinking to a column of words", () => {
        expect(declsOf(CSS, "#options-features .features__graph-node > .features__label").flex).toBe("0 1 auto");
    });
});

describe("Fonctionnalités touch targets", () => {
    it.each([
        ["#options-features .features__header button", 40, 40],
        ["#options-features .features__detail-close", 36, 36],
        ["#options-features .features__toggle", 36, 36],
        ["#options-features .features__demo-btn", 0, 44],
    ])("%s takes a tap on %d × %d px at least", (selector, w, h) => {
        const d = declsOf(CSS, selector);
        expect(Math.max(px(d["min-width"]) || 0, px(d.width) || 0)).toBeGreaterThanOrEqual(w);
        expect(Math.max(px(d["min-height"]) || 0, px(d.height) || 0)).toBeGreaterThanOrEqual(h);
    });
    it("the « · » spacer keeps the toggle's width and gets no min-height", () => {
        const spacer = declsOf(CSS, "#options-features .features__toggle-spacer");
        expect(spacer.width).toBe(declsOf(CSS, "#options-features .features__toggle").width);
        expect(spacer["min-height"]).toBeUndefined();
    });
});
