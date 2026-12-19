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

    it("the status button is 44 px and its text reaches 4.5:1 in every theme", () => {
        const s = sheet(SHEET);
        expect(declsOf(s, ".action-sheet__status--action")["min-height"]).toBe("2.75rem");
        for (const theme of THEMES) {
            const v = themeVars(theme);
            const bg = resolveVar("var(--background)", v);
            for (const sel of [".action-sheet__status--action", ".action-sheet__lines", ".action-sheet__chevron"]) {
                expect(contrast(resolveVar(declsOf(s, sel).color, v), bg), `${sel} in ${theme}`).toBeGreaterThanOrEqual(4.5);
            }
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

    it("the track ⋯ button is 44 px", () => {
        expect(declsOf(sheet("components/track_menu/track_menu_component.scss"), ".track-menu__btn")["min-height"]).toBe("2.75rem");
        expect(declsOf(sheet("components/track_menu/track_menu_component.scss"), ".track-menu__btn")["min-width"]).toBe("2.75rem");
    });

    it.each(THEMES)("theme %s: the ⋯ button and its flash reach 4.5:1, from theme variables only", (theme) => {
        const v = themeVars(theme);
        const s = sheet("components/track_menu/track_menu_component.scss");
        const bg = resolveVar("var(--background)", v);
        for (const sel of [".track-menu__btn", ".track-menu__flash"]) {
            expect(contrast(resolveVar(declsOf(s, sel).color, v), bg), `${sel} in ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(s).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    });

    it("the components index loads the track menu", () => {
        expect(sheet("css/components.scss")).toContain(".track-menu__btn");
    });

    it.each(THEMES)("theme %s: the move picker's search field reads 4.5:1, 48 px, from theme variables only", (theme) => {
        const v = themeVars(theme);
        const s = sheet("components/track_menu/track_move_picker_component.scss");
        const field = declsOf(s, ".track-move-picker__search");
        expect(field["min-height"]).toBe("3rem");
        expect(contrast(resolveVar(field.color, v), resolveVar(field.background, v))).toBeGreaterThanOrEqual(4.5);
        const none = declsOf(s, ".track-move-picker__none");
        expect(contrast(resolveVar(none.color, v), resolveVar("var(--background)", v))).toBeGreaterThanOrEqual(4.5);
        expect(s).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
        expect(sheet("css/components.scss")).toContain(".track-move-picker__search");
    });
});
