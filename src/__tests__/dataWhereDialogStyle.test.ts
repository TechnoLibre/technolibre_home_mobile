// @vitest-environment node
// The → and ↗ buttons of the « Où est cette note ? » inspector lay an accent
// tint (color-mix of the accent with transparent) over the dialog surface,
// var(--card-hover-bg) of the global .error-dialog box. Their label must
// read at 4.5:1 on that tinted surface, at rest and pressed, in every theme;
// the sheet is compiled as the app builds it and its rules read back.
import { describe, expect, it } from "vitest";
import { contrast, declsOf, resolveVar, rules, sheet, THEMES, themeVars } from "./themeSheets";

const CSS = sheet("components/options/sync_data/data_where_dialog_component.scss");
const BTN = ".data-where-dialog__go-btn";

/** `#rrggbb` of `fg` laid at `alpha` (0 to 1) over the opaque `bg`. */
function over(fg: string, alpha: number, bg: string): string {
    const ch = (hex: string, k: number) => parseInt(hex.replace(/^#/, "").slice(k, k + 2), 16);
    return (
        "#" +
        [0, 2, 4]
            .map((k) => Math.round(ch(fg, k) * alpha + ch(bg, k) * (1 - alpha)))
            .map((v) => v.toString(16).padStart(2, "0"))
            .join("")
    );
}

/** The surface a `color-mix(in srgb, <colour> N%, transparent)` background draws over `base`. */
function tinted(background: string, vars: Record<string, string>, base: string): string {
    const m = background.match(/^color-mix\(in srgb, (.+) (\d+)%, transparent\)$/);
    if (!m) throw new Error(`not an accent tint: ${background}`);
    return over(resolveVar(m[1], vars), Number(m[2]) / 100, base);
}

/**
 * Declarations the cascade gives an element carrying exactly `classes`:
 * every rule whose selector is a compound of class selectors all held by
 * the element applies, the one with more classes winning, then the later
 * one in the sheet at equal specificity, as the browser resolves them.
 */
function cascaded(css: string, classes: string[]): Record<string, string> {
    const applying = rules(css)
        .map((r, order) => ({ r, order, own: /^(\.[\w-]+)+$/.test(r.selector) ? r.selector.slice(1).split(".") : null }))
        .filter((x) => x.own !== null && x.own.every((c) => classes.includes(c)))
        .sort((a, b) => a.own!.length - b.own!.length || a.order - b.order);
    const out: Record<string, string> = {};
    for (const { r } of applying) for (const [k, v] of r.props) out[k] = v;
    return out;
}

describe("data where dialog buttons", () => {
    it.each(THEMES.map((t) => [t]))("%s: the label reads at 4.5:1 on the tint, at rest and pressed", (theme) => {
        const vars = themeVars(theme);
        const surface = resolveVar("var(--card-hover-bg)", vars);
        const btn = declsOf(CSS, BTN);
        const label = resolveVar(btn.color, vars);
        expect(contrast(label, tinted(btn.background, vars, surface))).toBeGreaterThanOrEqual(4.5);
        const pressed = declsOf(CSS, `${BTN}:active`).background;
        expect(contrast(label, tinted(pressed, vars, surface))).toBeGreaterThanOrEqual(4.5);
    });

    it("keeps the accent on the border, the tint and the aria-hidden sign", () => {
        const btn = declsOf(CSS, BTN);
        expect(btn.border).toContain("var(--accent-color)");
        expect(btn.background).toContain("var(--accent-color)");
        expect(declsOf(CSS, `${BTN} > [aria-hidden=true]`).color).toBe("var(--accent-color)");
    });

    it("the in-app and ↗ buttons of a record keep the go button's label colour and tint", () => {
        const own = rules(CSS).filter((r) => /__in-app|__external/.test(r.selector));
        expect(own.length).toBeGreaterThan(0);
        for (const r of own) {
            for (const prop of ["color", "background", "background-color", "opacity"]) {
                expect(r.props.has(prop), `${r.selector} sets ${prop}`).toBe(false);
            }
        }
    });

    it("the ↗ keeps the width of its sign and the in-app button takes the rest of the row", () => {
        const external = cascaded(CSS, [BTN.slice(1), "data-where-dialog__external"]);
        expect(external.width).toBe("auto");
        expect(external["justify-content"]).toBe("center");
        expect(external.flex).toBe("0 0 auto");
        const inApp = cascaded(CSS, [BTN.slice(1), "data-where-dialog__in-app"]);
        expect(inApp.flex).toBe("1 1 auto");
        expect(inApp["min-width"]).toBe("0");
    });

    it.each(THEMES.map((t) => [t]))("%s: the record label reads at 4.5:1 on the dialog", (theme) => {
        const vars = themeVars(theme);
        const label = declsOf(CSS, ".data-where-dialog__odoo-label");
        expect(label.color).toBe("var(--text)");
        expect(contrast(resolveVar(label.color, vars), resolveVar("var(--card-hover-bg)", vars))).toBeGreaterThanOrEqual(4.5);
    });
});
