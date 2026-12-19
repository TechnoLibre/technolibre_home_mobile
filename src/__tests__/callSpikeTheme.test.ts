import { describe, expect, it } from "vitest";

import { contrast, declsOf, px, resolveVar, sheet, THEMES, themeVars, type Theme } from "./themeSheets";

const SHEET = "components/debug/call_spike_component.scss";
const FILLED = ["call", "answer", "hangup"];

/**
 * The custom properties in force on the page for a theme: the theme's own,
 * then the ones the page sets on `.call-spike`, then its per-theme override.
 */
function pageVars(theme: Theme): Record<string, string> {
    const s = sheet(SHEET);
    return {
        ...themeVars(theme),
        ...declsOf(s, ".call-spike"),
        ...declsOf(s, `:root[data-theme=${theme}] .call-spike`),
    };
}

/** Largest length of a `max(a, b, …)` or plain px/rem value, in px. */
function maxPx(value: string | undefined): number {
    const m = value?.match(/^max\((.*)\)$/);
    return m ? Math.max(...m[1].split(",").map((a) => px(a.trim()))) : px(value);
}

describe("call spike theme", () => {
    it("the filled buttons' text is large text: 700 weight from 18.66 px", () => {
        const s = sheet(SHEET);
        for (const kind of FILLED) {
            const d = declsOf(s, `.call-spike__btn--${kind}`);
            expect(d["font-weight"], kind).toBe("700");
            expect(maxPx(d["font-size"]), kind).toBeGreaterThanOrEqual(18.66);
        }
    });

    it.each(THEMES)("theme %s: filled buttons reach 3:1, at rest and pressed", (theme) => {
        const s = sheet(SHEET);
        const v = pageVars(theme);
        for (const kind of FILLED) {
            const sel = `.call-spike__btn--${kind}`;
            const text = resolveVar(declsOf(s, sel).color, v);
            for (const fillSel of [sel, `${sel}:active:not(:disabled)`]) {
                const fill = resolveVar(declsOf(s, fillSel).background, v);
                expect(contrast(text, fill), `${fillSel} in ${theme}`).toBeGreaterThanOrEqual(3);
            }
        }
    });

    it.each(THEMES)("theme %s: the level meter reaches 3:1 for its parts and 4.5:1 for its text", (theme) => {
        const s = sheet(SHEET);
        const v = pageVars(theme);
        const color = (sel: string, prop: string) => {
            const d = declsOf(s, `.call-spike__meter-${sel}`);
            const value = prop === "border" ? d.border?.split(" ").slice(2).join(" ") : d[prop];
            return resolveVar(value, v);
        };
        const page = resolveVar("var(--background)", v);
        const track = color("track", "background");
        const pairs: [string, string, string, number][] = [
            ["track border on page", color("track", "border"), page, 3],
            ["fill on track", color("fill", "background"), track, 3],
            ["tick on track", color("tick", "background"), track, 3],
            ["tick on page", color("tick", "background"), page, 3],
            ["value on page", color("value", "color"), page, 4.5],
            ["label on page", color("label", "color"), page, 4.5],
            ["mark on page", color("mark", "color"), page, 4.5],
        ];
        for (const [what, fg, bg, min] of pairs) {
            expect(contrast(fg, bg), `${what} in ${theme}`).toBeGreaterThanOrEqual(min);
        }
    });

    it("the meter ticks overhang the track, so a fill of close luminance never hides them", () => {
        const d = declsOf(sheet(SHEET), ".call-spike__meter-tick");
        expect(px(d.top)).toBeLessThan(-2);
        expect(px(d.bottom)).toBeLessThan(-2);
    });

    it("the PiP layout hides the app and its navigation, and shows the video alone over the viewport", () => {
        const s = sheet(SHEET);
        expect(declsOf(s, "html.call-spike-pip body *").visibility).toBe("hidden !important");
        expect(declsOf(s, "html.call-spike-pip #nav").display).toBe("none !important");
        const video = declsOf(s, "html.call-spike-pip .call-spike__video");
        expect(video).toMatchObject({
            visibility: "visible !important",
            display: "block !important",
            position: "fixed",
            inset: "0",
            "object-fit": "contain",
            background: "#000",
        });
    });

    it("leaves the app-wide --btn-on-color-text alone", () => {
        expect(sheet(SHEET)).not.toMatch(/--btn-on-color-text\s*:/);
    });
});
