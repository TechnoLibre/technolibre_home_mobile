import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const COMPONENTS = resolve(dirname(fileURLToPath(import.meta.url)), "..", "components");
const SCSS = resolve(COMPONENTS, "hold_button", "hold_button_component.scss");

/**
 * The body of the first block opened by `opener`, braces balanced; the
 * global reduced-motion rule of style.scss sets every animation to 0.01 ms,
 * so the button's own blocks must restate the duration.
 */
function block(text: string, opener: string): string {
    const start = text.indexOf(opener);
    if (start < 0) return "";
    const open = text.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        if (text[i] === "{") depth++;
        else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
    }
    return "";
}

/** A block body without its nested blocks: the rule's own declarations. */
function own(body: string): string {
    let depth = 0;
    let out = "";
    for (const ch of body) {
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
        else if (depth === 0) out += ch;
    }
    return out;
}

function expectUnselectable(body: string, what: string): void {
    expect(body, what).toMatch(/(^|[^-])user-select:\s*none/);
    expect(body, what).toMatch(/-webkit-user-select:\s*none/);
    expect(body, what).toMatch(/-webkit-touch-callout:\s*none/);
}

describe("hold button style", () => {
    const scss = readFileSync(SCSS, "utf8");

    it("reduced motion keeps a stepped fill of the hold duration", () => {
        for (const opener of ["@media (prefers-reduced-motion: reduce)", '[data-reduce-motion="true"]']) {
            const body = block(scss, opener);
            expect(body, opener).toMatch(/animation-duration:\s*var\(--hold-ms[^;]*!important/);
            expect(body, opener).toMatch(/animation-timing-function:\s*steps\(4, end\)\s*!important/);
        }
    });

    it("the fill sweeps from the left over --hold-ms and stays full", () => {
        const holding = block(scss, "&--holding");
        expect(holding).toContain("var(--hold-ms");
        expect(holding).toContain("forwards");
        expect(scss).toMatch(/transform-origin:\s*left/);
        expect(scss).toMatch(/transform:\s*scaleX\(0\)/);
    });

    it("a long touch neither pans the button nor selects anything of the wrapper", () => {
        expect(block(scss, "&__btn")).toMatch(/touch-action:\s*none/);
        expectUnselectable(own(block(scss, ".hold-button {")), ".hold-button");
    });

    it("the bars that host Stop select no text either", () => {
        const map = readFileSync(resolve(COMPONENTS, "map", "map_component.scss"), "utf8");
        expectUnselectable(own(block(map, "&__bar")), "map-component__bar");
        const note = readFileSync(
            resolve(COMPONENTS, "note_entry", "track", "note_entry_track_component.scss"),
            "utf8",
        );
        expectUnselectable(own(block(note, ".note-entry-track__controls")), "note-entry-track__controls");
    });
});
