import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { OPTIONS_ROWS } from "../components/options/optionsRegistry";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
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

/** The source file declaring `export class <name>`. */
function sourceOf(className: string): string {
    const found = optionSources().find(([, src]) => src.includes(`export class ${className} `));
    if (!found) throw new Error(`no source for ${className}`);
    return found[1];
}

/** The markup between the backticks of the component's xml`…`, comments removed. */
function templateOf(className: string): string {
    const m = sourceOf(className).match(/static template = xml`([\s\S]*?)`;/);
    if (!m) throw new Error(`no template for ${className}`);
    return m[1].replace(/<!--[\s\S]*?-->/g, "");
}

/** Tags of a template, attribute values with `>` included. */
const TAG = /<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;

/** Depths, counted from the root `<li>` (depth 1 = its children), of each `<t t-slot="<name>"/>`. */
function slotDepths(template: string, name: string): number[] {
    const depths: number[] = [];
    let depth = 0;
    for (const m of template.matchAll(TAG)) {
        const [whole, close, , , selfClosing] = m;
        if (close) depth -= 1;
        else if (selfClosing) {
            if (whole.includes(`t-slot="${name}"`)) depths.push(depth);
        } else depth += 1;
    }
    return depths;
}

/** A pictograph, as i18nIconDuplicate counts them. */
const PICTOGRAPH = /[\u2600-\u27BF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}]/u;

const COMPONENT_ROWS = OPTIONS_ROWS.filter((r) => r.component);

/** Rows whose header label is computed: a deck count, a version number. */
const DYNAMIC_TITLE = ["streamdeck", "changelog"];

describe("Options row components", () => {
    it("covers the sixteen action and panel rows", () => {
        expect(COMPONENT_ROWS).toHaveLength(16);
    });

    it.each(COMPONENT_ROWS.map((r) => [r.id, r.component.name]))("%s renders <li id> with the hidden prop", (id, name) => {
        const root = templateOf(name).match(/<li\b[^>]*>/)![0];
        expect(root).toContain(`id="${id}"`);
        expect(root).toContain('t-att-hidden="props.hidden"');
    });

    it.each(COMPONENT_ROWS.map((r) => [r.id, r.component.name]))("%s places one aside slot as a direct child of its <li>", (_id, name) => {
        expect(slotDepths(templateOf(name), "aside")).toEqual([1]);
    });

    it.each(COMPONENT_ROWS.map((r) => [r.id, r.component.name]))(
        "%s opens its header on the icon slot, and writes no pictograph of its own in it",
        (_id, name) => {
            const template = templateOf(name);
            expect(slotDepths(template, "icon")).toEqual([2]);
            // The tag after the <li>'s opening is the header's; the icon slot comes next.
            const [li, header, next] = [...template.matchAll(TAG)];
            expect(li[2], name).toBe("li");
            expect(next[0], name).toBe('<t t-slot="icon"/>');
            expect(["a", "div"], name).toContain(header[2]);
            const head = template.slice(0, template.indexOf('<t t-slot="aside"/>'));
            expect(head.replace(/[▲▼]/g, "")).not.toMatch(PICTOGRAPH);
        },
    );

    it.each(COMPONENT_ROWS.filter((r) => !DYNAMIC_TITLE.includes(r.id)).map((r) => [r.id, r.component.name, r.titleKey]))(
        "%s shows its registry title",
        (_id, name, key) => {
            expect(templateOf(name)).toContain(`t('${key}')`);
        },
    );

    it.each([["biometry"], ["keep-awake"]])("%s announces a change of the state its row shows", (id) => {
        const row = OPTIONS_ROWS.find((r) => r.id === id)!;
        expect(row.status).toBeDefined();
        expect(sourceOf(row.component.name)).toContain(".trigger(Events.OPTIONS_STATUS_CHANGED");
    });

    it.each(OPTIONS_ROWS.filter((r) => r.kind === "panel").map((r) => [r.id, r.component.name]))(
        "%s unfolds on a deep link or a reveal through useFeatureSection",
        (id, name) => {
            expect(sourceOf(name)).toContain(`useFeatureSection("${id}"`);
        },
    );

    it.each(OPTIONS_ROWS.filter((r) => r.kind === "panel").map((r) => [r.id, r.component.name]))(
        "%s opens on a header that takes the focus before the aside's star",
        (_id, name) => {
            const template = templateOf(name);
            const header = Math.min(
                ...['role="button"', "<a href", "<button"].map((m) => template.indexOf(m)).filter((i) => i >= 0),
            );
            expect(header).toBeLessThan(template.indexOf('t-slot="aside"'));
        },
    );

    it.each(OPTIONS_ROWS.filter((r) => r.kind === "action").map((r) => [r.id, r.component.name]))(
        "%s marks the one control a shortcut touches",
        (_id, name) => {
            expect(templateOf(name).match(/\bdata-options-primary\b/g)).toHaveLength(1);
        },
    );
});
