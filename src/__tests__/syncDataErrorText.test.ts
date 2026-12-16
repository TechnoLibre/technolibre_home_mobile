import { describe, it, expect } from "vitest";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "sass-embedded";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIR = join(ROOT, "src", "components", "options", "sync_data");
const DIALOG = join(DIR, "data_where_dialog_component.scss");
const PAGE = join(DIR, "options_sync_data_component.scss");

/**
 * The declarations of each selector of a flat CSS text, merged when a
 * selector appears in several rules (the later one wins, as in the cascade).
 */
function declarations(css: string): Map<string, Map<string, string>> {
    const out = new Map<string, Map<string, string>>();
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        for (const selector of m[1].split(",").map((s) => s.trim())) {
            const props = out.get(selector) ?? new Map<string, string>();
            for (const decl of m[2].split(";")) {
                const i = decl.indexOf(":");
                if (i > 0) props.set(decl.slice(0, i).trim(), decl.slice(i + 1).trim());
            }
            out.set(selector, props);
        }
    }
    return out;
}

// --btn-red-color is a button fill: in the dark theme it is too dark to read
// as text on the dialog or page background. Error TEXT takes
// --status-error-text, which every theme defines for that background.
describe("sync data error text", () => {
    const dialog = declarations(compile(DIALOG).css);
    const page = declarations(compile(PAGE).css);

    it.each([
        [".data-where-dialog__state--error", dialog],
        [".data-where-dialog__line--error", dialog],
        [".data-where-dialog__op-error", dialog],
        [".sync-data__state-line--error", page],
    ])("%s is coloured with the theme's error text", (selector, sheet) => {
        expect(sheet.get(selector)?.get("color")).toMatch(/^var\(--status-error-text\b/);
    });

    it("keeps the red button colour for the error count's border", () => {
        expect(page.get(".sync-data__count--error")?.get("border-color")).toBe("var(--btn-red-color)");
    });
});
