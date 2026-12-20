import { describe, expect, it } from "vitest";

import { contrast, declsOf, outranks, resolveVar, sheet, specificity, THEMES, themeVars } from "./themeSheets";

const ENTRY = "components/note_entry/note_entry_component.scss";
const NOTE = "components/note/note_component.scss";
const CONTENT = "components/note/content/note_content_component.scss";
const ITEM = "components/note_list/item/note_list_item_component.scss";
const ROOT = "components/root/root_component.scss";

const ENTRY_SEL = ".note-entry-component--pulled";
const TITLE_SEL = "#note-component #note__title.note__title--pulled";
const BANNER_SEL = ".note-pulled-banner";
const BTN_SEL = ".note-pulled-banner__btn";
const CLOSE_SEL = ".note-pulled-banner__close";
const BADGE_SEL = ".notes-item__pulled-badge";
const RUN_SEL = ".pulled-run";
const RUN_BTN_SEL = ".pulled-run__btn";

/** Each new selector with its sheet. */
const PULLED: [string, string][] = [
    [ENTRY, ENTRY_SEL], [NOTE, BANNER_SEL], [NOTE, BTN_SEL], [NOTE, CLOSE_SEL], [CONTENT, TITLE_SEL],
    [ITEM, BADGE_SEL], [ROOT, RUN_SEL], [ROOT, RUN_BTN_SEL],
];

describe("pulled changes theme", () => {
    it.each(THEMES)("theme %s: the highlight, the banner and its buttons reach 4.5:1", (theme) => {
        const v = themeVars(theme);
        const banner = declsOf(sheet(NOTE), BANNER_SEL);
        const bannerBg = resolveVar(banner["background-color"], v);
        for (const [file, sel] of [[ENTRY, ENTRY_SEL], [NOTE, BANNER_SEL], [CONTENT, TITLE_SEL]]) {
            const d = declsOf(sheet(file), sel);
            const ratio = contrast(resolveVar(d.color, v), resolveVar(d["background-color"], v));
            expect(ratio, `${sel} in ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
        const btn = declsOf(sheet(NOTE), BTN_SEL);
        expect(contrast(resolveVar(btn.color, v), bannerBg), `${BTN_SEL} in ${theme}`).toBeGreaterThanOrEqual(4.5);
    });

    it.each(THEMES)("theme %s: the list's badge and the run message reach 4.5:1", (theme) => {
        const v = themeVars(theme);
        for (const [file, sel] of [[ITEM, BADGE_SEL], [ROOT, RUN_SEL]]) {
            const d = declsOf(sheet(file), sel);
            const ratio = contrast(resolveVar(d.color, v), resolveVar(d["background-color"], v));
            expect(ratio, `${sel} in ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
        const runBg = resolveVar(declsOf(sheet(ROOT), RUN_SEL)["background-color"], v);
        const btn = declsOf(sheet(ROOT), RUN_BTN_SEL);
        expect(contrast(resolveVar(btn.color, v), runBg), `${RUN_BTN_SEL} in ${theme}`).toBeGreaterThanOrEqual(4.5);
    });

    it.each(THEMES)("theme %s: the list's « En conflit » mark and its « Résoudre » reach 4.5:1", (theme) => {
        const v = themeVars(theme);
        const mark = declsOf(sheet(ITEM), ".notes-item__conflict-badge");
        expect(contrast(resolveVar(mark.color, v), resolveVar(mark["background-color"], v)), `mark in ${theme}`)
            .toBeGreaterThanOrEqual(4.5);
        const btn = declsOf(sheet(ITEM), ".notes-item__conflict-resolve");
        for (const bg of ["var(--card-bg)", "var(--card-hover-bg)"]) {
            expect(contrast(resolveVar(btn.color, v), resolveVar(bg, v)), `resolve on ${bg} in ${theme}`)
                .toBeGreaterThanOrEqual(4.5);
        }
    });

    it("the list's « Résoudre » is 44 px tall", () => {
        expect(declsOf(sheet(ITEM), ".notes-item__conflict-resolve")["min-height"]).toBe("2.75rem");
    });

    it("the run message's buttons are 44 px tall", () => {
        expect(declsOf(sheet(ROOT), RUN_BTN_SEL)["min-height"]).toBe("2.75rem");
    });

    it("the title's highlight outranks the title's own colours", () => {
        expect(outranks(specificity(TITLE_SEL), specificity("#note-component #note__title"))).toBe(true);
    });

    it("reduced motion keeps a fixed highlight, without animation", () => {
        const esc = (s: string) => s.replace(/[.#*+?^${}()|[\]\\]/g, "\\$&");
        for (const [file, sel] of [[ENTRY, ENTRY_SEL], [CONTENT, TITLE_SEL]]) {
            const re = new RegExp(String.raw`@media \(prefers-reduced-motion: reduce\)[\s\S]*?${esc(sel)}[\s\S]*?animation:\s*none`);
            expect(sheet(file), `${sel}`).toMatch(re);
        }
    });

    it("the banner's buttons are 44 px tall", () => {
        expect(declsOf(sheet(NOTE), BTN_SEL)["min-height"]).toBe("2.75rem");
    });

    it.each(THEMES)("theme %s: the banner's ✕ reaches 4.5:1", (theme) => {
        const v = themeVars(theme);
        const bannerBg = resolveVar(declsOf(sheet(NOTE), BANNER_SEL)["background-color"], v);
        const close = declsOf(sheet(NOTE), CLOSE_SEL);
        expect(contrast(resolveVar(close.color, v), bannerBg), `${CLOSE_SEL} in ${theme}`).toBeGreaterThanOrEqual(4.5);
    });

    it("the banner's ✕ is 44 px", () => {
        const close = declsOf(sheet(NOTE), CLOSE_SEL);
        expect(close["min-height"]).toBe("2.75rem");
        expect(close["min-width"]).toBe("2.75rem");
    });

    it("the new rules take their colours from theme variables only", () => {
        for (const [file, sel] of PULLED) {
            const d = declsOf(sheet(file), sel);
            expect(Object.keys(d).length, `${sel} has rules`).toBeGreaterThan(0);
            for (const [prop, value] of Object.entries(d)) {
                expect(value, `${sel} ${prop}`).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
            }
        }
    });
});
