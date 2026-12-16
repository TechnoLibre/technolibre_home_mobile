import { describe, expect, it } from "vitest";

import { contrast, declsOf, resolveVar, sheet, THEMES, themeVars } from "./themeSheets";

const SHEET = "components/sync_history/sync_history_component.scss";
/** The sync sheet sits on --background, the data map's boxes on --card-bg. */
const BACKGROUNDS = ["var(--background)", "var(--card-bg)"];

describe("Sync history theme", () => {
    it("rows and the restore button are 44 px, filters 48 px", () => {
        expect(declsOf(sheet(SHEET), ".sync-history__row")["min-height"]).toBe("2.75rem");
        expect(declsOf(sheet(SHEET), ".sync-history__restore")["min-height"]).toBe("2.75rem");
        expect(declsOf(sheet(SHEET), ".sync-history__filter select")["min-height"]).toBe("3rem");
    });

    it("the restore button is drawn as an outline", () => {
        expect(declsOf(sheet(SHEET), ".sync-history__restore").background).toBe("transparent");
    });

    it.each(THEMES)("theme %s: the restore button reaches 4.5:1 where it is shown", (theme) => {
        const v = themeVars(theme);
        for (const bg of BACKGROUNDS) {
            const color = resolveVar(declsOf(sheet(SHEET), ".sync-history__restore").color, v);
            expect(contrast(color, resolveVar(bg, v)), `${bg} in ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it.each(THEMES)("theme %s: every text of the view reaches 4.5:1 where it is shown", (theme) => {
        const v = themeVars(theme);
        const css = sheet(SHEET);
        for (const sel of [".sync-history__row", ".sync-history__meta", ".sync-history__detail", ".sync-history__empty",
            ".sync-history__message", ".sync-history__filter select"]) {
            const color = resolveVar(declsOf(css, sel).color, v);
            for (const bg of BACKGROUNDS) {
                expect(contrast(color, resolveVar(bg, v)), `${sel} on ${bg} in ${theme}`).toBeGreaterThanOrEqual(4.5);
            }
        }
    });

    it("the sheet's colours come from theme variables only", () => {
        expect(sheet(SHEET)).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    });

    it("the components index loads the sheet", () => {
        expect(sheet("css/components.scss")).toContain(".sync-history__row");
    });
});
