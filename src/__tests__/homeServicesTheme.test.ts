// @vitest-environment node
// The home page, the page that customises it and the Services pages
// (applications, servers, their forms, the gallery) take every colour from
// the theme: no sheet of theirs writes a colour of its own. Every text
// colour they set, and every surface they lay under text, is measured at 4.5:1 in each theme with its own accent and
// with each hue of the picker. A text colour is measured on its rule's own
// background, or on the surfaces SURFACES gives for it; a background with no
// text colour of its own carries --text, the inherited one. The sheets are
// compiled as the app builds them and read back. A quick-access note says
// in its accessible name what its stripe, pin and check mark show.
import { describe, expect, it } from "vitest";

import { HomeComponent } from "../components/home/home_component";
import { ACCENT_HUES, type AccentId } from "../models/graphicPrefs";
import { contrast, declsOf, resolveVar, rules, sheet, THEMES, themeVars, type Rule, type Theme } from "./themeSheets";

const SHEETS = [
    "components/home/home_component.scss",
    "components/home/home_widgets_component.scss",
    "components/applications/applications_component.scss",
    "components/applications/add/applications_add_component.scss",
    "components/applications/edit/applications_edit_component.scss",
    "components/applications/gallery/applications_gallery_component.scss",
    "components/applications/item/applications_item_component.scss",
    "components/applications/pair/applications_pair_component.scss",
    "components/applications/pairing/applications_pairing_section_component.scss",
    "components/servers/item/servers_item_component.scss",
    "components/servers/add/servers_add_component.scss",
    "components/servers/edit/servers_edit_component.scss",
    "components/options/home/options_home_component.scss",
];

const ACCENTS: AccentId[] = ["theme", ...ACCENT_HUES];

/** The variables on `<html>` for a theme and an accent of the picker. */
function accentVars(theme: Theme, accent: AccentId): Record<string, string> {
    const out = themeVars(theme);
    if (accent !== "theme") {
        Object.assign(out, declsOf(sheet("css/vars.scss"), `:root[data-theme=${theme}][data-accent=${accent}]`));
        Object.assign(out, declsOf(sheet("css/vars.scss"), ":root[data-accent]"));
    }
    return out;
}

const PAGE = "var(--background)";
const CARD = "var(--card-bg)";

/**
 * The surfaces under a text colour whose rule sets no opaque background, by
 * compiled selector. `@<selector>` is the background of that rule of the
 * same sheet, laid over the surfaces listed for it, or over the page.
 */
const SURFACES: Record<string, string[]> = {
    "#title": [PAGE],
    "#home-stats": [PAGE],
    ".home-stats__value": [PAGE],
    ".home-stats__sep": [PAGE],
    ".home-stats__item--deploy": [PAGE],
    ".home-stats__item--deploy .home-stats__value": [PAGE],
    ".home-action-card__label": ["@.home-action-card", "@.home-action-card:active", "@.home-action-card--accent", "@.home-action-card--accent:active"],
    ".home-quick-notes__heading": [PAGE],
    ".home-quick-note__date": ["@.home-quick-note"],
    ".home-quick-note__done": ["@.home-quick-note"],
    ".home-tags__heading": [PAGE],
    "#startup-time": [PAGE],
    ".home-widget__title": ["@.home-widget"],
    ".home-widget__muted": ["@.home-widget"],
    ".home-widget__empty": ["@.home-widget"],
    ".home-widget__detail": ["@.home-widget", "@.home-widget__main"],
    ".home-widget__main:hover .home-widget__detail": ["@.home-widget__main:hover"],
    ".home-widget__main:active .home-widget__detail": ["@.home-widget__main:active"],
    ".home-widget__when": ["@.home-widget__main", "@.home-widget__main:active"],
    ".home-widget__state": ["@.home-widget"],
    ".home-widget__alert": ["@.home-widget"],
    ".home-widget__state--alert": ["@.home-widget"],
    ".home-widget__status": ["@.home-widget"],
    "#applications-component .scan-results__close": ["@#applications-component .scan-results__header"],
    "#applications-component .scan-host__hostname": ["@#applications-component #servers-scan-results"],
    "#applications-component .scan-host__banner": ["@#applications-component #servers-scan-results"],
    "#applications-component .scan-host__tag--added": ["@#applications-component #servers-scan-results"],
    "#applications-component .scan-host__tag--exists": ["@#applications-component #servers-scan-results"],
    "#applications-component .servers-item__address": ["@#applications-component .servers-item"],
    "#applications-component .servers-item__path": ["@#applications-component .servers-item"],
    ".gallery__status": [PAGE],
    ".gallery__status--error": [PAGE],
    ".gallery__viewer__btn": ["var(--media-bg)"],
    ".gallery__viewer__btn:hover:not(:disabled)": ["var(--media-bg)"],
    ".gallery__viewer__caption": ["var(--media-bg)"],
    ".gallery__viewer__counter": ["@.gallery__viewer__caption"],
    ".app-address-dialog__status": ["@.app-address-dialog"],
    ".app-info-dialog__close": ["@.app-info-dialog__header"],
    ".app-info-dialog__close:hover": ["@.app-info-dialog__header"],
    ".app-info-dialog__status": ["@.app-info-dialog"],
    ".app-info-dialog__model-total": ["@.app-info-dialog"],
    ".app-info-dialog__note": ["@.app-info-dialog"],
    ".app-info-dialog__model-btn": ["@.app-info-dialog"],
    ".app-info-dialog__model-btn:hover": ["@.app-info-dialog"],
    ".app-info-dialog__model-btn:active": ["@.app-info-dialog"],
    ".app-info-dialog__model-technical": ["@.app-info-dialog"],
    ".app-info-dialog__model-label": ["@.app-info-dialog"],
    ".app-info-dialog__model-count": ["@.app-info-dialog"],
    ".app-info-dialog__model-chevron": ["@.app-info-dialog"],
    ".app-info-dialog__field-loading": ["@.app-info-dialog__fields"],
    ".app-info-dialog__field-row:hover": ["@.app-info-dialog__fields"],
    ".app-info-dialog__field-name": ["@.app-info-dialog__fields"],
    ".app-info-dialog__field-desc": ["@.app-info-dialog__fields"],
    "#app-pairing .app-pairing__line": ["@#app-pairing"],
    "#app-pairing .app-pairing__status--expired": ["@#app-pairing"],
    "#app-pairing .app-pairing__status--needs_code": ["@#app-pairing"],
    "#app-pairing .app-pairing__status--needs_login": ["@#app-pairing"],
    "#app-pairing .app-pairing__status--revoked": ["@#app-pairing"],
    "#app-pairing .app-pairing__message": ["@#app-pairing"],
    ".home-custom__intro": [PAGE],
    ".home-custom__hint": [PAGE],
    ".home-custom__title": [PAGE],
    ".home-custom__label": [PAGE],
    ".home-custom__check": [PAGE],
    ".home-custom__handle": ["@.home-custom__shortcut"],
    ".home-custom__name-hint": ["@.home-custom__shortcut"],
    ".home-custom__shortcut--off .home-custom__name-text > :first-child": ["@.home-custom__shortcut"],
    ".home-custom__name-hint--missing": ["@.home-custom__shortcut"],
    ".home-custom__picker-hint": ["@.home-custom__picker"],
    ".home-custom__search-label": ["@.home-custom__picker"],
    ".home-custom__pick-detail": ["@.home-custom__pick"],
};

/** The form pages: their muted, hint and error lines sit on the page or in a card of it. */
function formSurfaces(selector: string): string[] | undefined {
    if (/^#(applications|servers)-(add|edit|pair)-component /.test(selector)) return [PAGE, CARD];
    return undefined;
}

/** Rules whose background carries no text. */
const NO_TEXT = new Set([
    ".home-stats__deploy-dot",
    ".gallery__tile",
    ".gallery__viewer",
    ".app-address-overlay",
    ".app-info-overlay",
    "#applications-component .app-list__item__url-hit",
    ".home-custom__switch",
    ".home-custom__switch::before",
    ".home-custom__switch:checked",
    ".home-custom__switch:checked::before",
]);

type RGBA = [number, number, number, number];

function hexRGBA(hex: string): RGBA {
    let h = hex.replace(/^#/, "");
    if (h.length === 3) h = [...h].map((c) => c + c).join("");
    return [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16)).concat(1) as RGBA;
}

/** The top-level comma-separated arguments of `fn(…)`. */
function args(value: string, fn: string): string[] {
    const inner = value.slice(fn.length + 1, -1);
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < inner.length; i++) {
        if (inner[i] === "(") depth++;
        else if (inner[i] === ")") depth--;
        else if (inner[i] === "," && depth === 0) {
            out.push(inner.slice(start, i).trim());
            start = i + 1;
        }
    }
    out.push(inner.slice(start).trim());
    return out;
}

/** A resolved colour value as RGBA: hex, rgb(a), transparent/none, or color-mix(in srgb, A p%, B). */
function rgba(value: string): RGBA {
    const v = value.trim();
    if (v === "transparent" || v === "none") return [0, 0, 0, 0];
    if (v.startsWith("#")) return hexRGBA(v);
    if (/^rgba?\(/.test(v)) {
        const n = args(v, v.startsWith("rgba") ? "rgba" : "rgb").map(Number);
        return [n[0], n[1], n[2], n[3] ?? 1];
    }
    if (v.startsWith("color-mix(")) {
        const [space, a, b] = args(v, "color-mix");
        if (space !== "in srgb") throw new Error(`colour space: ${v}`);
        const m = a.match(/^(.*\S)\s+([\d.]+)%$/);
        if (!m) throw new Error(`mix weight: ${v}`);
        const p = Number(m[2]) / 100;
        const c1 = rgba(m[1]);
        const c2 = rgba(b);
        const alpha = c1[3] * p + c2[3] * (1 - p);
        if (alpha === 0) return [0, 0, 0, 0];
        const ch = (i: number) => (c1[i] * c1[3] * p + c2[i] * c2[3] * (1 - p)) / alpha;
        return [ch(0), ch(1), ch(2), alpha];
    }
    throw new Error(`not a colour: ${v}`);
}

/** `top` laid over the opaque `under`, as `#rrggbb`. */
function flatten(top: RGBA, under: RGBA): string {
    return "#" + [0, 1, 2].map((i) => Math.round(top[i] * top[3] + under[i] * (1 - top[3])).toString(16).padStart(2, "0")).join("");
}

const bgOf = (r: Rule) => r.props.get("background") ?? r.props.get("background-color");
const isOpaque = (value: string, vars: Record<string, string>) => rgba(resolveVar(value, vars))[3] >= 0.98;
const base = (selector: string) => selector.replace(/:(hover|active|focus)|:not\(:disabled\)/g, "");
const SKIP_COLOURS = new Set(["inherit", "currentColor", "currentcolor", "transparent"]);

interface Pair {
    file: string;
    selector: string;
    fg: string;
    /** The background expressions, laid in order: the last is the top one. */
    layers: string[];
}

/** The surfaces under a rule, each as background layers over the page. */
function surfaces(file: string, selector: string): string[][] {
    const list = SURFACES[selector] ?? SURFACES[base(selector)] ?? formSurfaces(selector);
    if (!list) throw new Error(`${file}: no surface given for ${selector}`);
    return list.flatMap((s) => {
        if (!s.startsWith("@")) return [[PAGE, s]];
        const ref = s.slice(1);
        const bg = declsOf(sheet(file), ref);
        const value = bg.background ?? bg["background-color"];
        if (!value) throw new Error(`${file}: ${s} sets no background`);
        const unders = SURFACES[ref] || SURFACES[base(ref)] ? surfaces(file, ref) : [[PAGE]];
        return unders.map((under) => [...under, value]);
    });
}

/** Every text-on-surface pair of the sheets. */
function pairs(vars: Record<string, string>): Pair[] {
    const out: Pair[] = [];
    for (const file of SHEETS) {
        for (const r of rules(sheet(file))) {
            const color = r.props.get("color")?.replace(/\s*!important$/, "");
            const bg = bgOf(r);
            if (color && !SKIP_COLOURS.has(color)) {
                if (bg && isOpaque(bg, vars)) out.push({ file, selector: r.selector, fg: color, layers: [bg] });
                else for (const under of surfaces(file, r.selector)) out.push({ file, selector: r.selector, fg: color, layers: bg ? [...under, bg] : under });
            } else if (bg && !color && !NO_TEXT.has(r.selector)) {
                const fg = declsOf(sheet(file), base(r.selector)).color ?? "var(--text)";
                if (isOpaque(bg, vars)) out.push({ file, selector: r.selector, fg, layers: [bg] });
                else for (const under of surfaces(file, r.selector)) out.push({ file, selector: r.selector, fg, layers: [...under, bg] });
            }
        }
    }
    return out;
}

/** The colour the layers draw, bottom first, the first one opaque. */
function drawn(layers: string[], vars: Record<string, string>): string {
    let acc = rgba(resolveVar(layers[0], vars));
    if (acc[3] < 0.98) throw new Error(`bottom layer not opaque: ${layers[0]}`);
    for (const layer of layers.slice(1)) acc = hexRGBA(flatten(rgba(resolveVar(layer, vars)), acc));
    return flatten(acc, acc);
}

describe("home and Services pages follow the theme", () => {
    it.each(SHEETS)("%s writes no colour of its own", (file) => {
        const css = sheet(file);
        expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
        const named = /(^|[\s,(])(white|black|red|green|blue|grey|gray|orange|yellow|teal|purple|silver)([\s,)]|$)/i;
        for (const r of rules(css)) {
            for (const [prop, value] of r.props) {
                if (/color|background|border|outline|shadow|fill|stroke/.test(prop)) expect(value, `${r.selector} ${prop}`).not.toMatch(named);
            }
        }
    });

    for (const theme of THEMES) {
        it.each(ACCENTS)(`theme ${theme}, accent %s: every text reaches 4.5:1 on its surface`, (accent) => {
            const vars = accentVars(theme, accent);
            const failures: string[] = [];
            for (const p of pairs(vars)) {
                const fg = flatten(rgba(resolveVar(p.fg, vars)), hexRGBA(drawn(p.layers, vars)));
                const ratio = contrast(fg, drawn(p.layers, vars));
                if (ratio < 4.5) failures.push(`${p.file.split("/").pop()} ${p.selector}: ${ratio.toFixed(2)} (${p.fg} on ${p.layers.join(" < ")})`);
            }
            expect(failures).toEqual([]);
        });
    }

    it.each(THEMES)("theme %s: the priority stripes and the deployment dot reach 3:1 on the card and the page", (theme) => {
        const vars = themeVars(theme);
        const css = sheet("components/home/home_component.scss");
        for (const n of [1, 2, 3, 4]) {
            const stripe = declsOf(css, `.home-quick-note--priority-${n}`)["border-left"].replace(/^\S+\s+solid\s+/, "");
            expect(contrast(resolveVar(stripe, vars), resolveVar(CARD, vars)), `priority ${n}`).toBeGreaterThanOrEqual(3);
        }
        const dot = declsOf(css, ".home-stats__deploy-dot").background;
        expect(contrast(resolveVar(dot, vars), resolveVar(PAGE, vars))).toBeGreaterThanOrEqual(3);
    });

    it("the « Nouvelle » card, the badges and the main actions take the accent", () => {
        const home = sheet("components/home/home_component.scss");
        expect(declsOf(home, ".home-action-card--accent")["border-color"]).toBe("var(--accent-color)");
        expect(declsOf(home, ".home-action-card--accent").background).toContain("var(--accent-color)");
        expect(declsOf(home, ".home-action-card__badge").background).toBe("var(--accent-color)");
        const apps = sheet("components/applications/applications_component.scss");
        expect(declsOf(apps, "#applications-component #applications-add")["background-color"]).toBe("var(--accent-color)");
        expect(declsOf(apps, "#applications-component #servers-add")["background-color"]).toBe("var(--accent-color)");
    });

    // The stripe is a decoration, the card's border outlining the card; it
    // reaches 3:1 on the card and on the pressed card with the theme's own
    // accent and with each hue, Clair's own green through a darker shade.
    it.each(THEMES)("theme %s: the accent stripe atop each shortcut reaches 3:1 on the card with each hue", (theme) => {
        const home = sheet("components/home/home_component.scss");
        const stripe = declsOf(home, ".home-action-card")["box-shadow"];
        expect(stripe).toMatch(/^inset 0 \S+ 0 var\(--accent-stripe\)$/);
        for (const accent of ACCENTS) {
            const vars = accentVars(theme, accent);
            const color = resolveVar("var(--accent-stripe)", vars);
            expect(contrast(color, resolveVar(CARD, vars)), accent).toBeGreaterThanOrEqual(3);
            expect(contrast(color, resolveVar("var(--card-hover-bg)", vars)), `${accent} pressed`).toBeGreaterThanOrEqual(3);
        }
    });

    it("the stripe follows a chosen accent on Clair, the darker green standing only for Clair's own", () => {
        expect(accentVars("light", "theme")["--accent-stripe"]).toBe("#15803d");
        for (const hue of ACCENT_HUES) {
            const vars = accentVars("light", hue);
            expect(resolveVar("var(--accent-stripe)", vars), hue).toBe(resolveVar("var(--accent-color)", vars));
        }
    });

    it("the home's buttons are 48 px tall at least", () => {
        const home = sheet("components/home/home_component.scss");
        for (const sel of [".home-action-card", ".home-quick-note", ".home-tag-chip"]) {
            expect(declsOf(home, sel)["min-height"], sel).toBe("3rem");
        }
    });
});

describe("home information cards", () => {
    const css = () => sheet("components/home/home_widgets_component.scss");

    it("carry the accent stripe of the shortcuts along their top edge", () => {
        expect(declsOf(css(), ".home-widget")["box-shadow"]).toBe(declsOf(sheet("components/home/home_component.scss"), ".home-action-card")["box-shadow"]);
    });

    it("keep the line of « Synchroniser » rendered while empty, a live region the screen reader already knows", () => {
        const empty = declsOf(css(), ".home-widget__status:empty");
        expect(empty.display).toBeUndefined();
        expect(empty.visibility).toBeUndefined();
        expect(declsOf(css(), ".home-widget__status").display).toBeUndefined();
    });

    it("give every button a 48 px target", () => {
        for (const sel of [".home-widget__main", ".home-widget__link", ".home-widget__action"]) {
            expect(declsOf(css(), sel)["min-height"], sel).toBe("3rem");
        }
    });

    it("fill « Synchroniser » and the unread counts with the accent, their text --on-accent", () => {
        for (const sel of [".home-widget__action--accent", ".home-widget__count"]) {
            expect(declsOf(css(), sel).background, sel).toBe("var(--accent-color)");
            expect(declsOf(css(), sel).color, sel).toBe("var(--on-accent)");
        }
    });
});

describe("home quick-access notes", () => {
    it("say their pin, priority and done state in their name, the stripe and marks only showing them", () => {
        const h = new (HomeComponent as any)();
        const label = (note: object) => h.quickNoteLabel({ id: "n", title: "Courses", ...note });
        expect(label({})).toBe("Courses");
        expect(label({ title: "" })).toBe(h.t("label.untitled"));
        expect(label({ pinned: true, priority: 1, done: true })).toBe(
            ["Courses", h.t("label.pinned"), h.t("home.priority.1"), h.t("label.done")].join(", "));
        for (const n of [1, 2, 3, 4]) expect(h.t(`home.priority.${n}`)).not.toBe(`home.priority.${n}`);
    });
});

describe("home customisation page", () => {
    const page = () => sheet("components/options/home/options_home_component.scss");

    it("gives every control a 48 px target", () => {
        const css = page();
        for (const sel of [".home-custom__move", ".home-custom__handle"]) {
            expect(declsOf(css, sel).height, sel).toBe("3rem");
        }
        expect(declsOf(css, ".home-custom__move").width).toBe("3rem");
        for (const sel of [".home-custom__name", ".home-custom__segment", ".home-custom__reset"]) {
            expect(declsOf(css, sel)["min-height"], sel).toBe("3rem");
        }
        expect(declsOf(css, ".home-custom__shortcut")["min-height"]).toBe("3.5rem");
        expect(declsOf(sheet("components/home/home_component.scss"), ".home-customize")["min-height"]).toBe("3rem");
    });

    it.each(THEMES)("theme %s: a switch's knob reaches 3:1 on its track, off and on with each accent", (theme) => {
        const css = page();
        const off = themeVars(theme);
        const knobOff = declsOf(css, ".home-custom__switch::before")["background-color"];
        const trackOff = declsOf(css, ".home-custom__switch")["background-color"];
        expect(contrast(resolveVar(knobOff, off), resolveVar(trackOff, off))).toBeGreaterThanOrEqual(3);
        for (const accent of ACCENTS) {
            const vars = accentVars(theme, accent);
            const knob = declsOf(css, ".home-custom__switch:checked::before")["background-color"];
            const track = declsOf(css, ".home-custom__switch:checked")["background-color"];
            expect(contrast(resolveVar(knob, vars), resolveVar(track, vars)), accent).toBeGreaterThanOrEqual(3);
        }
    });

    it("marks the chosen segment by a check mark as well as by the accent", () => {
        const css = page();
        expect(declsOf(css, '.home-custom__segment[aria-checked=true]').background).toBe("var(--accent-color)");
        expect(declsOf(css, '.home-custom__segment[aria-checked=true]::before').content).toContain("✓");
    });
});
