import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const STYLE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "css", "style.scss");

/** The declarations of the top-level rule `selector {` of style.scss, nested blocks dropped. */
function rule(text: string, selector: string): string {
    const start = text.search(new RegExp(`^${selector} \\{`, "m"));
    const open = text.indexOf("{", start);
    let depth = 0;
    let out = "";
    for (let i = open; i < text.length; i++) {
        const ch = text[i];
        if (ch === "{") depth++;
        else if (ch === "}" && --depth === 0) break;
        else if (depth === 1) out += ch;
    }
    return out;
}

describe("the page shell never scrolls", () => {
    // scrollIntoView scrolls every scrollable ancestor, overflow: hidden ones
    // included: a row near the end of Options, scrolled into view, would push
    // the whole page up, out of reach. overflow: clip makes html and body no
    // scroll containers at all; #content-component alone scrolls.
    const text = readFileSync(STYLE, "utf8");
    for (const selector of ["html", "body"]) {
        it(`${selector} clips its overflow`, () => {
            const own = rule(text, selector).replace(/\/\/[^\n]*/g, "");
            const values = [...own.matchAll(/overflow:\s*([a-z]+)/g)].map((m) => m[1]);
            expect(values.at(-1)).toBe("clip");
        });
    }
});
