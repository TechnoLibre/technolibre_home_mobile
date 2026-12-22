import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { OPTIONS_ROWS } from "../components/options/optionsRegistry";
import { CALL_PROBE_OPTIONS_ROWS } from "../call_probe/options";
import { contrast, declsOf, resolveVar, rules, sheet, SRC, THEMES, themeVars } from "./themeSheets";

const OPTIONS_DIR = resolve(SRC, "components/options");

/** Every .ts file under components/options, with its source. */
function optionSources(dir = OPTIONS_DIR, out: Array<[string, string]> = []): Array<[string, string]> {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) optionSources(p, out);
        else if (name.endsWith(".ts")) out.push([p, readFileSync(p, "utf8")]);
    }
    return out;
}

/** The source file declaring `export class <name>`, under components/options or call_probe. */
function sourceOf(className: string): string {
    const found = [...optionSources(), ...optionSources(resolve(SRC, "call_probe"))].find(([, src]) => src.includes(`export class ${className} `));
    if (!found) throw new Error(`no source for ${className}`);
    return found[1];
}

/** The eleven expandable rows of the page and the source of each one's component. */
const PANELS: Array<[string, string]> = OPTIONS_ROWS.filter((r) => r.kind === "panel").map((r) => [
    r.id,
    sourceOf(r.component.name),
]);

/** The call probe's panel, in a CALL_SPIKE=1 build only: the suite's registry has none. */
const PROBE_PANELS: Array<[string, string]> = CALL_PROBE_OPTIONS_ROWS.filter((r) => r.kind === "panel").map((r) => [
    r.id,
    sourceOf(r.component.name),
]);

/** The panels whose body already opens on its one-line intro. */
const INTRO_DONE = [
    "sync", "chat", "chat-notifications", "reminders", "graphic", "code-style", "keep-awake",
    "licenses", "streamdeck", "camera-stream", "permissions",
];

/** The intro key of a panel: `options.intro.<id>`, except the licences' own older key. */
const introKey = (id: string): string => (id === "licenses" ? "options.licenses_intro" : `options.intro.${id}`);

const source = (id: string): string => PANELS.find(([p]) => p === id)![1];

const CSS = sheet("components/options/options_component.scss");

describe("Options expandable rows", () => {
    it("counts the eleven panel rows", () => {
        expect(PANELS.map(([id]) => id)).toEqual([
            "streamdeck", "camera-stream", "sync", "chat", "chat-notifications",
            "reminders", "graphic", "code-style", "keep-awake", "permissions", "licenses",
        ]);
    });

    it("finds the call probe's panel row", () => {
        expect(PROBE_PANELS.map(([id]) => id)).toEqual(["call-probe"]);
    });

    it.each([...PANELS, ...PROBE_PANELS])("%s opens on the common header", (id, src) => {
        expect(src).toContain('class="options-fold__header"');
        expect(src).toContain(`aria-controls="options-${id}__body"`);
        expect(src).toContain(`id="options-${id}__body"`);
        expect(src).toContain("name=\"'chevron'\"");
        expect(src).not.toMatch(/[▲▼]/);
        expect(src).toContain(`useOptionsFold("${id}"`);
        expect(src).toMatch(/class="options-list__item[^"]*options-fold/);
        expect(src).toContain(`t-att-class="{ 'options-fold--open': state.expanded }"`);
        expect(src).toContain(`useFeatureSection("${id}", () => this.fold.open(false))`);
    });

    it.each(INTRO_DONE)("%s opens its body on one intro line", (id) => {
        expect(source(id)).toContain(`<p class="options-fold__intro" t-esc="t('${introKey(id)}')"/>`);
    });

    it.each(PANELS)("%s keeps long texts off the list: no <pre>", (_id, src) => {
        expect(src).not.toContain("<pre");
    });

    it("Caméra vers Stream Deck keeps its long help behind its ⓘ", () => {
        const src = source("camera-stream");
        expect(src).toMatch(/<OptionsHelpComponent[^>]*text="t\('camera_stream\.hint'\)"/);
        expect(src).not.toMatch(/<p[^>]*\n?[^>]*t-esc="t\('camera_stream\.hint'\)"/);
    });

    it("Apparence offers theme, accent and font as radio groups", () => {
        const src = source("graphic");
        expect(src.match(/role="radiogroup"/g)).toHaveLength(3);
        expect(src).toContain(`t-att-aria-label="t('label.theme')"`);
        expect(src).toContain(`t-att-aria-label="t('label.accent')"`);
        expect(src).toContain(`t-att-aria-label="t('label.font')"`);
        expect(src.match(/role="radio"\s/g)).toHaveLength(3);
        expect(src.match(/t-att-aria-checked=/g)).toHaveLength(3);
        expect(src.match(/class="options-segmented__item[" ]/g)).toHaveLength(3);
    });

    it("Style du code writes no French of its own", () => {
        const src = source("code-style");
        expect(src).not.toContain("Chaque couleur");
        expect(src).not.toContain("Tout réinitialiser");
        expect(src).toContain("t('code_style.reset_all')");
        expect(src).toMatch(/<OptionsHelpComponent[^>]*text="t\('code_style\.reset_help'\)"/);
    });

    it.each(THEMES)("%s: open header, segmented choice and muted text keep 4.5:1", (theme) => {
        const vars = {
            ...themeVars(theme),
            ...declsOf(CSS, "#options-component"),
            ...declsOf(CSS, `:root[data-theme=${theme}] #options-component`),
        };
        const v = (name: string) => resolveVar(`var(${name})`, vars);
        expect(contrast(v("--options__item__color"), v("--options-open-bg"))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v("--options-on-icon"), v("--options-icon"))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v("--options-muted"), v("--options-open-bg"))).toBeGreaterThanOrEqual(4.5);
    });

    it("an open row clips its tinted header and aside to its rounded outline", () => {
        const open = declsOf(CSS, "#options-component .options-fold--open");
        expect(open["border-radius"]).toBe(declsOf(CSS, "#options-component .options-section .options-list")["border-radius"]);
        expect(open.overflow).toBe("hidden");
        // clipping is safe: focus rings inside the card are drawn inward
        expect(declsOf(CSS, "#options-component .options-section .options-list :focus-visible")["outline-offset"]).toBe("-2px");
    });

    it("the open row and the segmented choice take their colours from the page's variables", () => {
        const open = declsOf(CSS, "#options-component .options-fold--open > .options-fold__header");
        expect(open["background-color"]).toBe("var(--options-open-bg)");
        expect(declsOf(CSS, "#options-component .options-fold--open > .options-fold__header .options-fold__title")["font-weight"]).toBe("700");
        const chosen = declsOf(CSS, "#options-component .options-segmented__item[aria-checked=true]");
        expect(chosen["background-color"]).toBe("var(--options-icon)");
        expect(chosen.color).toBe("var(--options-on-icon)");
    });

    it("labels wrap: no segmented item, fold title or check row sets nowrap or ellipsis", () => {
        const wrapping = /\.options-segmented__item|\.options-fold__title|\.options-check(?![\w-])/;
        const offenders = rules(CSS)
            .filter((r) => wrapping.test(r.selector))
            .filter((r) => r.props.get("white-space") === "nowrap" || r.props.get("text-overflow") === "ellipsis")
            .map((r) => r.selector);
        expect(offenders).toEqual([]);
        const item = declsOf(CSS, "#options-component .options-segmented__item");
        expect(item["white-space"]).toBe("normal");
        expect(item["overflow-wrap"]).toBe("anywhere");
        expect(item["min-height"]).toBe("3rem");
    });
});
