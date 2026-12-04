import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// The layout rules of the Code tool that keep its content readable on a
// phone. Styles are not rendered in this suite: the rules are read from
// source.

const SCSS = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../components/options/code/options_code_component.scss"),
    "utf-8",
);

/** The declarations of the first rule matching `selector`, nested rules excluded. */
function rule(selector: string): string {
    const at = SCSS.indexOf(`${selector} {`);
    expect(at, selector).toBeGreaterThanOrEqual(0);
    return SCSS.slice(at + selector.length + 2, SCSS.indexOf("}", at));
}

describe("Code tool layout on a narrow screen", () => {
    it("wraps diff lines, so a change at the end of a long line shows", () => {
        const diff = rule("&__diff");
        expect(diff).toMatch(/white-space: pre-wrap;/);
        expect(diff).toMatch(/overflow-wrap: anywhere;/);
    });

    it("fits a Markdown table to the screen, scrolling only past its words", () => {
        expect(rule("table.md-table")).toMatch(/width: 100%;/);
        expect(rule("table.md-table")).not.toMatch(/max-content/);
        expect(rule(".md-td")).toMatch(/overflow-wrap: break-word;/);
        expect(rule(".md-table-wrap")).toMatch(/overflow-x: auto;/);
    });

    it("wraps a long repository name in the header instead of cutting it", () => {
        const label = rule("&__server-label");
        expect(label).toMatch(/overflow-wrap: anywhere;/);
        expect(label).not.toMatch(/white-space: nowrap;/);
        expect(label).not.toMatch(/text-overflow: ellipsis;/);
    });

    it("separates a section title from the name after its dash", () => {
        const header = SCSS.slice(SCSS.indexOf("&__section-header {"));
        expect(header.slice(0, header.indexOf("&__header-btns"))).toMatch(/em \{[^}]*margin-left: 0\.35em;/);
    });
});
