import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { contrast, declsOf, resolveVar, sheet, SRC, THEMES, themeVars } from "./themeSheets";

const ITEM = "components/note_list/item/note_list_item_component.scss";
const BADGE = "#note-list-component .notes-item__sync-badge";
const ERR = "#note-list-component .notes-item__sync-badge--error";

describe("the list's cloud theme", () => {
    it.each(THEMES)("theme %s: the cloud reaches 3:1 and its mark 4.5:1 on the card", (theme) => {
        const v = themeVars(theme);
        // The mark is text in the cloud's colour: 4.5:1 for it covers the icon's 3:1
        for (const sel of [BADGE, ERR]) {
            const fg = resolveVar(declsOf(sheet(ITEM), sel).color, v);
            for (const bg of ["var(--card-bg)", "var(--card-hover-bg)"]) {
                expect(contrast(fg, resolveVar(bg, v)), `${sel} on ${bg} in ${theme}`).toBeGreaterThanOrEqual(4.5);
            }
        }
    });

    it("the cloud is a 44 px target", () => {
        const d = declsOf(sheet(ITEM), BADGE);
        expect(d["min-height"]).toBe("2.75rem");
        expect(d["min-width"]).toBe("2.75rem");
    });

    it("the cloud's colours come from theme variables", () => {
        for (const sel of [BADGE, ERR]) {
            for (const [prop, value] of Object.entries(declsOf(sheet(ITEM), sel))) {
                expect(value, `${sel} ${prop}`).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
            }
        }
    });

    it("no image of the cloud remains", () => {
        const source = readFileSync(resolve(SRC, "components/note_list/item/note_list_item_component.ts"), "utf8");
        expect(source).not.toContain("cloud_sync.svg");
        expect(source).not.toContain("cloudSyncIcon");
    });
});
