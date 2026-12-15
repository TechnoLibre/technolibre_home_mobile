import { describe, expect, it } from "vitest";

import { contrast, declsOf, resolveVar, sheet, THEMES, themeVars } from "./themeSheets";

const SHEET = "components/note/sync_sheet/note_sync_sheet_component.scss";
const NOTE = "components/note/note_component.scss";

describe("Note sync sheet theme", () => {
    it.each(THEMES)("theme %s: rows, Odoo ↗ and the result line reach 4.5:1 on the sheet", (theme) => {
        const v = themeVars(theme);
        const bg = resolveVar("var(--background)", v);
        for (const sel of [".note-sync-sheet__record", ".note-sync-sheet__open", ".note-sync-sheet__result"]) {
            const color = resolveVar(declsOf(sheet(SHEET), sel).color, v);
            expect(contrast(color, bg), `${sel} in ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it.each(THEMES)("theme %s: ⋯ beside ⟳ reaches 4.5:1 on its button colour", (theme) => {
        const v = themeVars(theme);
        const d = declsOf(sheet(NOTE), ".breadcrumb__sync-more");
        expect(contrast(resolveVar(d.color, v), resolveVar(d["background-color"], v))).toBeGreaterThanOrEqual(4.5);
    });

    it("record rows are 48 px, Odoo ↗ and ⋯ 44 px", () => {
        expect(declsOf(sheet(SHEET), ".note-sync-sheet__record")["min-height"]).toBe("3rem");
        expect(declsOf(sheet(SHEET), ".note-sync-sheet__open")["min-height"]).toBe("2.75rem");
        expect(declsOf(sheet(SHEET), ".note-sync-sheet__open")["min-width"]).toBe("2.75rem");
        expect(declsOf(sheet(NOTE), ".breadcrumb__sync-more")["min-height"]).toBe("2.75rem");
        expect(declsOf(sheet(NOTE), ".breadcrumb__sync-more")["min-width"]).toBe("2.75rem");
    });

    it("the sheet's colours come from theme variables only", () => {
        expect(sheet(SHEET)).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    });

    it("the components index loads the sheet", () => {
        expect(sheet("css/components.scss")).toContain(".note-sync-sheet__record");
    });
});
