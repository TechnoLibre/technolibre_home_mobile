import { describe, expect, it } from "vitest";

import { contrast, declsOf, resolveVar, sheet, THEMES, themeVars } from "./themeSheets";

const SHEET = "components/action_sheet/action_sheet_component.scss";

describe("Action sheet theme", () => {
    it.each(THEMES)("theme %s: sheet text, group titles and the delete row reach 4.5:1 on the sheet", (theme) => {
        const v = themeVars(theme);
        const bg = resolveVar("var(--background)", v);
        for (const sel of [
            ".action-sheet__item",
            ".action-sheet__group-title",
            ".action-sheet__item--danger",
            ".action-sheet__hint",
            ".action-sheet__status",
            ".action-sheet__subtitle",
            ".action-sheet__cancel",
        ]) {
            const color = resolveVar(declsOf(sheet(SHEET), sel).color, v);
            expect(contrast(color, bg), `${sel} in ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it("rows are 56 px, Annuler 48 px", () => {
        const s = sheet(SHEET);
        expect(declsOf(s, ".action-sheet__item")["min-height"]).toBe("3.5rem");
        expect(declsOf(s, ".action-sheet__cancel")["min-height"]).toBe("3rem");
    });

    it("the sheet's colours come from theme variables only", () => {
        const s = sheet(SHEET);
        expect(s).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    });

    it("the components index loads the sheet", () => {
        expect(sheet("css/components.scss")).toContain(".action-sheet__item");
    });
});
