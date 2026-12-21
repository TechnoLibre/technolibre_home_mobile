import { describe, expect, it } from "vitest";

import { contrast, declsOf, resolveVar, sheet, THEMES, themeVars } from "./themeSheets";

const SHEET = "components/note/conflict_sheet/note_conflict_sheet_component.scss";

describe("Note conflict sheet theme", () => {
    it.each(THEMES)("theme %s: cards, shortcuts and messages reach 4.5:1 on the sheet", (theme) => {
        const v = themeVars(theme);
        const bg = resolveVar("var(--background)", v);
        for (const sel of [
            ".note-conflict-sheet__card", ".note-conflict-sheet__shortcut", ".note-conflict-sheet__notice",
            ".note-conflict-sheet__error", ".note-conflict-sheet__line", ".note-conflict-sheet__legend",
        ]) {
            const color = resolveVar(declsOf(sheet(SHEET), sel).color, v);
            expect(contrast(color, bg), `${sel} in ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it.each(THEMES)("theme %s: a changed line and Apply reach 4.5:1 on their own background", (theme) => {
        const v = themeVars(theme);
        for (const sel of [".note-conflict-sheet__line--changed", ".note-conflict-sheet__apply", ".note-conflict-sheet__apply:disabled"]) {
            const d = declsOf(sheet(SHEET), sel);
            const bg = resolveVar(d["background-color"] ?? d.background, v);
            expect(contrast(resolveVar(d.color, v), bg), `${sel} in ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it("cards, shortcuts and Apply are 44 px at least", () => {
        expect(declsOf(sheet(SHEET), ".note-conflict-sheet__card")["min-height"]).toBe("2.75rem");
        expect(declsOf(sheet(SHEET), ".note-conflict-sheet__shortcut")["min-height"]).toBe("2.75rem");
        expect(declsOf(sheet(SHEET), ".note-conflict-sheet__apply")["min-height"]).toBe("3rem");
    });

    it("the sheet's colours come from theme variables only", () => {
        expect(sheet(SHEET)).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    });

    it("the components index loads the sheet", () => {
        expect(sheet("css/components.scss")).toContain(".note-conflict-sheet__card");
    });
});
