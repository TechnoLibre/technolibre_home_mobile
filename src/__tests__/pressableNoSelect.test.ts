import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const STYLE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "css", "style.scss");

/** The declarations of the first rule whose selector starts with `:where(` and lists `button`. */
function pressableRule(text: string): { selector: string; body: string } {
    const re = /:where\(([^)]*)\)\s*\{([^}]*)\}/g;
    for (const m of text.matchAll(re)) {
        const items = m[1].split(",").map((s) => s.trim());
        if (items.includes("button") && /user-select/.test(m[2])) return { selector: m[1], body: m[2] };
    }
    return { selector: "", body: "" };
}

describe("a long press on a pressable control selects nothing", () => {
    // A long press on a button selected its label and opened the copy menu,
    // which cancels the press; one global rule covers every pressable control.
    const { selector, body } = pressableRule(readFileSync(STYLE, "utf8"));

    it("covers buttons, role=button, tabs, input buttons and summary", () => {
        for (const s of ["button", '[role="button"]', '[role="tab"]', 'input[type="button"]', 'input[type="submit"]', "summary"]) {
            expect(selector).toContain(s);
        }
    });

    it("leaves fields selectable", () => {
        expect(selector).not.toMatch(/\binput\s*(,|$)/);
        expect(selector).not.toContain("textarea");
        expect(selector).not.toContain("contenteditable");
    });

    it("turns off selection and the callout", () => {
        expect(body).toMatch(/(^|\s)user-select:\s*none/);
        expect(body).toMatch(/-webkit-user-select:\s*none/);
        expect(body).toMatch(/-webkit-touch-callout:\s*none/);
    });
});
