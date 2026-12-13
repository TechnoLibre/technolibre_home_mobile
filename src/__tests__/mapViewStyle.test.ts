import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "sass-embedded";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SHEET = join(ROOT, "src", "components", "map", "map_view", "map_view_component.scss");
const MAPLIBRE_CSS = createRequire(import.meta.url).resolve("maplibre-gl/dist/maplibre-gl.css");

/** Class the view puts on the element it hands to MapLibre as container. */
const CONTAINER = "map-view__map";
/** Class MapLibre adds to that same element. */
const MAPLIBRE_CONTAINER = "maplibregl-map";

interface Rule {
    selector: string;
    props: Map<string, string>;
}

/**
 * The style rules of a flat CSS text, one per selector of each selector
 * list. Rules inside an at-rule block come out as plain rules: the guard
 * compares rules that can apply together, whatever the media.
 */
function rules(css: string): Rule[] {
    const out: Rule[] = [];
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const props = new Map<string, string>();
        for (const decl of m[2].split(";")) {
            const i = decl.indexOf(":");
            if (i > 0) props.set(decl.slice(0, i).trim(), decl.slice(i + 1).trim());
        }
        for (const selector of m[1].split(",")) out.push({ selector: selector.trim(), props });
    }
    return out;
}

/** [ids, classes + attributes + pseudo-classes, types + pseudo-elements] of a selector. */
function specificity(selector: string): [number, number, number] {
    let s = selector.replace(/::[\w-]+/g, () => " x ");
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) ?? []).length;
    s = s.replace(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|:[\w-]+(\([^)]*\))?/g, " ");
    const types = (s.match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
    return [ids, classes, types];
}

function outranks(a: [number, number, number], b: [number, number, number]): boolean {
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
}

/** Classes of the rightmost compound selector: the element the rule styles. */
function subjectClasses(selector: string): string[] {
    const last = selector.split(/[\s>+~]+/).filter(Boolean).pop() ?? "";
    return [...last.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
}

const ours = rules(compile(SHEET).css);
const theirs = rules(readFileSync(MAPLIBRE_CSS, "utf8")).filter((r) => {
    const classes = subjectClasses(r.selector);
    return classes.length > 0 && classes.every((c) => c === MAPLIBRE_CONTAINER);
});
const containerRules = ours.filter((r) => subjectClasses(r.selector).includes(CONTAINER));

describe("MapViewComponent stylesheet", () => {
    it("measures specificity the way the cascade does", () => {
        expect(specificity(".a")).toEqual([0, 1, 0]);
        expect(specificity(".a .b")).toEqual([0, 2, 0]);
        expect(specificity("div.a > p:hover::before")).toEqual([0, 2, 3]);
        expect(outranks([0, 2, 0], [0, 1, 0])).toBe(true);
        expect(outranks([0, 1, 0], [0, 1, 0])).toBe(false);
    });

    it("finds MapLibre's container rule and the view's", () => {
        expect(theirs.some((r) => r.props.get("position") === "relative")).toBe(true);
        const positioned = containerRules.filter((r) => r.props.get("position") === "absolute");
        expect(positioned.length).toBeGreaterThan(0);
        expect(positioned.every((r) => r.props.get("inset") === "0")).toBe(true);
    });

    // MapLibre's sheet is imported with the library, after the app's: at
    // equal specificity it wins, and the container falls back to
    // `position: relative` with no height, so the canvas is clipped to 0 px.
    it("outranks MapLibre on every property both set on the container", () => {
        const losing: string[] = [];
        for (const mine of containerRules) {
            for (const other of theirs) {
                for (const prop of mine.props.keys()) {
                    if (other.props.has(prop) && !outranks(specificity(mine.selector), specificity(other.selector))) {
                        losing.push(`${mine.selector} { ${prop} } vs ${other.selector}`);
                    }
                }
            }
        }
        expect(losing).toEqual([]);
    });
});
