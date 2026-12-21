// @vitest-environment node
// Text drawn on a fill of --accent-color takes --on-accent, the black or
// white each theme pairs with its accent and with each hue of the accent
// picker. A white written in the sheet reads on a dark accent only: on the
// light shades of the dark themes it falls under 2:1. Every sheet of the
// app is compiled and read back; a rule filled with the accent that sets
// a colour, and a rule under it that sets a white, are checked.
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { rules, sheet, SRC } from "./themeSheets";

/** The .scss files of the app under `dir`, as paths relative to src/; src/public holds copies that are not built. */
function sheets(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = join(dir, e.name);
        if (e.isDirectory()) return relative(SRC, p) === "public" ? [] : sheets(p);
        return e.name.endsWith(".scss") && !e.name.startsWith("_") ? [relative(SRC, p)] : [];
    });
}

const bare = (v: string | undefined) => (v ?? "").replace(/\s*!important$/, "");
const WHITE = /^(#fff|#ffffff|white|rgba?\(255,\s*255,\s*255(,\s*[\d.]+)?\))$/i;

describe("text on an accent fill", () => {
    it.each(sheets(SRC))("%s", (rel) => {
        const all = rules(sheet(rel));
        const filled = all.filter((r) => [r.props.get("background"), r.props.get("background-color")].some((v) => bare(v) === "var(--accent-color)"));
        for (const r of filled) {
            if (r.props.has("color")) expect(bare(r.props.get("color")), r.selector).toBe("var(--on-accent)");
            for (const inner of all.filter((x) => x.selector.startsWith(r.selector + " "))) {
                expect(WHITE.test(bare(inner.props.get("color"))), inner.selector).toBe(false);
                expect(WHITE.test(bare(inner.props.get("background-color"))), inner.selector).toBe(false);
            }
        }
    }, 60_000); // css/components.scss gathers every component sheet: its compile alone takes seconds
});
