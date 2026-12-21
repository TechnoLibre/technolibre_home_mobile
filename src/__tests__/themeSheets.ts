/**
 * Shared helpers of the theme tests: compiled sheets, their rules, the
 * custom properties of each theme, and the colour and length arithmetic
 * the assertions run on. Not a test file: vitest only collects *.test.ts.
 */
import { compile } from "sass-embedded";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute path of `src/`. */
export const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const compiled = new Map<string, string>();

/** Compiled CSS of `src/<relPath>`, compiled once per test file. */
export function sheet(relPath: string): string {
    let css = compiled.get(relPath);
    if (css === undefined) {
        css = compile(resolve(SRC, relPath), { loadPaths: [SRC] }).css;
        compiled.set(relPath, css);
    }
    return css;
}

export interface Rule {
    selector: string;
    props: Map<string, string>;
}

/**
 * Splits a selector list on its top-level commas: a comma inside
 * parentheses (`:where(a, b)`, `:not(a, b)`) or brackets stays in its
 * selector.
 */
function splitSelectors(list: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c === "(" || c === "[") depth++;
        else if (c === ")" || c === "]") depth--;
        else if (c === "," && depth === 0) {
            out.push(list.slice(start, i));
            start = i + 1;
        }
    }
    out.push(list.slice(start));
    return out.map((s) => s.trim()).filter(Boolean);
}

/**
 * The style rules of a CSS text, one per selector of each selector list,
 * comments dropped. A rule nested in an at-rule block (`@media`, …) comes
 * out as a plain rule: the at-rule prelude is never taken for a selector,
 * since only the innermost `{…}` holding no brace is read as a rule body.
 */
export function rules(css: string): Rule[] {
    const out: Rule[] = [];
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const props = new Map<string, string>();
        for (const decl of m[2].split(";")) {
            const i = decl.indexOf(":");
            if (i > 0) props.set(decl.slice(0, i).trim(), decl.slice(i + 1).trim());
        }
        for (const selector of splitSelectors(m[1])) out.push({ selector, props });
    }
    return out;
}

/** Declarations of every rule whose selector is exactly `selector`, a later rule overriding an earlier one. */
export function declsOf(css: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const r of rules(css)) {
        if (r.selector !== selector) continue;
        for (const [k, v] of r.props) out[k] = v;
    }
    return out;
}

export type Theme = "dark" | "dark-grey" | "dark-oled" | "dark-navy" | "light-warm" | "light" | "light-sepia" | "light-contrast";
export const THEMES: Theme[] = ["dark", "dark-grey", "dark-oled", "dark-navy", "light-warm", "light", "light-sepia", "light-contrast"];

/**
 * The custom properties (and other declarations) in force on `<html>` for
 * a theme: the `:root` rules of vars.scss in source order, then the
 * `:root[data-theme=<theme>]` ones. `null` is a page whose `<html>` has
 * no `data-theme`, which only the `:root` rules reach.
 */
export function themeVars(theme: Theme | null): Record<string, string> {
    const css = sheet("css/vars.scss");
    const out = declsOf(css, ":root");
    if (theme !== null) Object.assign(out, declsOf(css, `:root[data-theme=${theme}]`));
    return out;
}

/**
 * `value` with every `var(--x[, fallback])` replaced by `vars["--x"]`,
 * itself resolved. A fallback is never used: an undefined `--x` throws
 * `Error("undefined --x")`, so a test cannot pass on a value no theme sets.
 */
export function resolveVar(value: string, vars: Record<string, string>, seen: string[] = []): string {
    let out = "";
    let i = 0;
    while (i < value.length) {
        const at = value.indexOf("var(", i);
        if (at < 0) {
            out += value.slice(i);
            break;
        }
        out += value.slice(i, at);
        let depth = 1;
        let j = at + 4;
        while (j < value.length && depth > 0) {
            if (value[j] === "(") depth++;
            else if (value[j] === ")") depth--;
            j++;
        }
        const inner = value.slice(at + 4, j - 1);
        const comma = inner.indexOf(",");
        const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
        if (!(name in vars)) throw new Error(`undefined ${name}`);
        if (seen.includes(name)) throw new Error(`cyclic ${name}`);
        out += resolveVar(vars[name], vars, [...seen, name]);
        i = j;
    }
    return out;
}

function rgb(hex: string): [number, number, number] {
    let h = hex.trim().replace(/^#/, "");
    if (h.length === 3) h = [...h].map((c) => c + c).join("");
    if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`not a #rgb/#rrggbb colour: ${hex}`);
    return [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16)) as [number, number, number];
}

/** WCAG 2 relative luminance of a `#rgb`/`#rrggbb` colour, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
    const [r, g, b] = rgb(hex).map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio of two colours, 1 to 21, whichever is lighter. */
export function contrast(fg: string, bg: string): number {
    const a = luminance(fg);
    const b = luminance(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** [ids, classes + attributes + pseudo-classes, types + pseudo-elements] of a selector. */
export function specificity(selector: string): [number, number, number] {
    let s = selector.replace(/::[\w-]+/g, () => " x ");
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) ?? []).length;
    s = s.replace(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|:[\w-]+(\([^)]*\))?/g, " ");
    const types = (s.match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
    return [ids, classes, types];
}

export function outranks(a: [number, number, number], b: [number, number, number]): boolean {
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
}

/** A px or rem length in px (1rem = 16px), NaN for anything else or undefined. */
export function px(value: string | undefined): number {
    const m = value?.match(/^(-?[\d.]+)(px|rem)$/);
    if (!m) return NaN;
    return Number(m[1]) * (m[2] === "rem" ? 16 : 1);
}
