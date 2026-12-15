import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { contrast, declsOf, resolveVar, sheet, THEMES, themeVars } from "./themeSheets";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The text of a file given by its path under src/. */
function read(rel: string): string {
    return readFileSync(resolve(SRC, rel), "utf8");
}

/** The body of the first block opened by `opener`, braces balanced; "" when absent. */
function block(text: string, opener: string): string {
    const start = text.indexOf(opener);
    if (start < 0) return "";
    const open = text.indexOf("{", start);
    if (open < 0) return "";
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

/** An `rgba(r, g, b, a)` colour laid over an opaque `#rrggbb` one, as `#rrggbb`; any other colour is returned as is. */
function over(color: string, below: string): string {
    const m = color.match(/^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/);
    if (!m) return color;
    const a = Number(m[4]);
    const hex = below.replace(/^#/, "");
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
    return "#" + [1, 2, 3].map((k, i) => {
        const b = parseInt(full.slice(i * 2, i * 2 + 2), 16);
        return Math.round(Number(m[k]) * a + b * (1 - a)).toString(16).padStart(2, "0");
    }).join("");
}

/** The value of the `class` attribute in a tag's attribute text, "" when it has none. */
function classOf(attributes: string): string {
    return /(?:^|\s)class="([^"]*)"/.exec(attributes)?.[1] ?? "";
}

/**
 * The class of every `<label …>` whose content, up to its `</label>`, holds a
 * checkbox or a radio; "" for a label without a class.
 */
function boxLabels(source: string): string[] {
    const out: string[] = [];
    for (const m of source.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/g)) {
        if (/type="(checkbox|radio)"/.test(m[2])) out.push(classOf(m[1]));
    }
    return out;
}

/**
 * The class of the first `<p` whose t-esc calls t('<key>') or, for a method
 * such as `quietSpan()`, equals `<key>`; attributes in any order, on any
 * number of lines. null when no such paragraph exists.
 */
function hintClass(source: string, key: string): string | null {
    for (const m of source.matchAll(/<p\b([^>]*?)\/?>/g)) {
        const esc = /(?:^|\s)t-esc="([^"]*)"/.exec(m[1])?.[1];
        if (esc === undefined) continue;
        if (esc === key || esc.includes(`t('${key}'`)) return classOf(m[1]);
    }
    return null;
}

/**
 * The specificity of a plain compound selector: ids; classes, attributes
 * and pseudo-classes; type selectors. `:not`/`:is` are not handled.
 */
const specificity = (sel: string): [number, number, number] => [
    (sel.match(/#[\w-]+/g) ?? []).length,
    (sel.match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) ?? []).length,
    (sel.match(/(?:^|[\s>+~])[a-z][\w-]*/gi) ?? []).length,
];

/** A class name, not as the prefix of a longer one. */
const OBSOLETE = (name: string): RegExp => new RegExp(name + "(?![\\w-])");

/** Every .ts and .scss file under the given directories of src/. */
function sourcesUnder(dirs: string[]): string[] {
    const out: string[] = [];
    const walk = (dir: string): void => {
        for (const entry of readdirSync(dir)) {
            const path = join(dir, entry);
            if (statSync(path).isDirectory()) walk(path);
            else if (/\.(ts|scss)$/.test(entry)) out.push(path);
        }
    };
    for (const dir of dirs) walk(resolve(SRC, dir));
    return out;
}

const TASK1 = [
    "components/options/sync/options_sync_component.ts",
    "components/options/chat/options_chat_component.ts",
    "components/options/chat_notifications/options_chat_notifications_component.ts",
    "components/options/chat_notifications/options_chat_push_account_component.ts",
];

const TASK2 = [
    "components/options/keep_awake/options_keep_awake_component.ts",
    "components/options/camera_stream/options_camera_stream_component.ts",
    "components/options/streamdeck/options_streamdeck_component.ts",
    "components/options/graphic/options_graphic_component.ts",
    "components/options/sms_gateway/options_sms_gateway_component.ts",
    "components/options/nfc/options_nfc_settings_component.ts",
    "components/options/nfc/writers/wifi_editor.ts",
    "components/options/nfc/nfc_write_component.ts",
];

describe("options check style", () => {
    const scss = read("components/options/options_component.scss");

    it("a check row is 56 px tall, its label on the left, a switch on the right, 12 px apart", () => {
        const check = own(block(scss, ".options-check {"));
        expect(check).toMatch(/display:\s*flex/);
        expect(check).toMatch(/align-items:\s*center/);
        expect(check).toMatch(/min-height:\s*3\.5rem/);
        expect(check).toMatch(/flex-direction:\s*row-reverse/);
        expect(check).toMatch(/justify-content:\s*space-between/);
        expect(check).toMatch(/font-weight:\s*600/);
        expect(check).toMatch(/gap:\s*0\.75rem/);
        // The rule both boxes share comes first: it keeps the radio in the theme accent.
        const both = block(scss, 'input[type="radio"] {');
        expect(both).toMatch(/accent-color:\s*var\(--accent-color\)/);
        expect(both).toMatch(/flex:\s*0 0 auto/);
        // Then the checkbox alone, drawn as a switch: a track and a knob that moves right when checked.
        const box = block(scss, 'input[type="checkbox"] {');
        expect(box).toMatch(/appearance:\s*none/);
        expect(box).toMatch(/width:\s*3rem/);
        expect(box).toMatch(/height:\s*1\.75rem/);
        expect(own(box)).toMatch(/background-color:\s*var\(--surface-btn\)/);
        expect(block(box, "&:checked {")).toMatch(/background-color:\s*var\(--accent-color\)/);
        expect(block(box, "&::before {")).toMatch(/border-radius:\s*50%/);
        expect(block(box, "&:checked::before {")).toMatch(/transform:\s*translateX/);
        expect(scss).not.toMatch(/options-check--(end|field)/);
    });

    it("a hint is regular, smaller, muted, with a fallback outside Options", () => {
        const hint = own(block(scss, ".options-check__hint {"));
        expect(hint).toMatch(/font-weight:\s*400/);
        expect(hint).toMatch(/font-size:\s*0\.8125rem/);
        expect(hint).toMatch(/color:\s*var\(--options-muted,\s*var\(--text-greyed-out\)\)/);
        expect(hint).toMatch(/margin:\s*-0\.25rem 0 0\.75rem 0;/);
        expect(scss).not.toMatch(/#options-component\s+\.options-check/); // unscoped: SMS and NFC use it
    });

    it("a panel body is a padded column of regular text", () => {
        const body = block(scss, ".options-sync__body {");
        expect(own(body)).toMatch(/flex-direction:\s*column/);
        expect(own(body)).toMatch(/padding:\s*0\.25rem 1rem 1rem/);
        expect(own(body)).toMatch(/font-weight:\s*400/);
        expect(block(body, "p.options-sync__info")).toMatch(/var\(--options-muted/);
        expect(block(body, "label.options-sync__info")).toMatch(/min-height:\s*3\.5rem/);
        expect(block(body, "> h4")).toMatch(/text-transform:\s*uppercase/);
    });

    it("a field or list of an open panel is 48 px tall", () => {
        expect(block(scss, ".options-fold__body input,\n.options-fold__body select {")).toMatch(/min-height:\s*3rem/);
    });

    it.each(TASK1)("every box of %s sits in an options-check label", (rel) => {
        const labels = boxLabels(read(rel));
        expect(labels.length).toBeGreaterThan(0);
        for (const cls of labels) expect(cls).toMatch(/(^|\s)options-check(\s|$)/);
    });

    it("hints under a check are options-check__hint", () => {
        const sync = read(TASK1[0]),
            chat = read(TASK1[1]),
            push = read(TASK1[3]);
        // A long help sits behind its ⓘ: the text of an OptionsHelpComponent, no paragraph of its own
        const behindHelp = (source: string, key: string): boolean =>
            new RegExp(`<OptionsHelpComponent\\b[^>]*text="t\\('${key.replace(/\./g, "\\.")}'\\)"`).test(source);
        for (const key of ["sync.allow_http_hint", "sync.calendar_reminders_hint"]) {
            expect(behindHelp(sync, key), key).toBe(true);
            expect(hintClass(sync, key), key).toBeNull();
        }
        for (const key of ["chat.send_read_hint", "chat.ask_compress_hint"]) {
            expect(behindHelp(chat, key), key).toBe(true);
            expect(hintClass(chat, key), key).toBeNull();
        }
        for (const key of ["chat.send_typing_hint", "chat.cache_purge_hint"]) expect(hintClass(chat, key)).toBe("options-check__hint");
        expect(hintClass(push, "chat.push_inbox_mentions_help")).toBe("options-check__hint chat-push-account__sub");
        const pushScss = read("components/options/chat_notifications/options_chat_push_account_component.scss");
        expect(block(pushScss, ".options-check__hint.chat-push-account__sub")).toMatch(/margin-left:\s*3\.5rem/);
        expect(hintClass(push, "quietSpan()")).toBe("options-check__hint"); // follows the quiet check, not a sub label
        // Only an alert pairs the info class, with the banner it shows as
        expect(push).not.toMatch(/class="options-sync__info (?!options-banner")[^"]+"|class="[^"]+ options-sync__info"/);
        expect(push).toContain('<p t-if="state.message" class="options-sync__info options-banner" role="alert"');
    });

    it("an alarm keeps the theme's warning colour over the muted info rule", () => {
        const notif = read(TASK1[2]);
        expect(notif.match(/class="options-sync__info (?:options-banner )?chat-notifications__alarm"/g)).toHaveLength(2);
        // The refused permission is a banner in the card, like the refused exemption
        expect(notif).toContain('<p t-if="state.permDenied" class="options-sync__info options-banner chat-notifications__alarm" role="alert"');
        const chatScss = read("components/options/chat_notifications/options_chat_notifications_component.scss");
        expect(chatScss).not.toMatch(/#c0392b/i);
        const WARN = /color:\s*var\(--options-warn, var\(--status-error-text\)\)/;
        expect(own(block(chatScss, ".chat-notifications__alarm {"))).toMatch(WARN);
        const ALARM = ".options-sync__body p.options-sync__info.chat-notifications__alarm";
        const alarm = own(block(chatScss, ALARM + " {"));
        expect(alarm).toMatch(WARN);
        expect(alarm).toMatch(/font-size:\s*0\.9375rem/);
        expect(block(scss, ".options-sync__body {")).toMatch(/(^|[\s;{}])p\.options-sync__info\s*\{/); // the rule it must beat
        expect(specificity(".options-sync__body p.options-sync__info")).toEqual([0, 2, 1]);
        expect(specificity(ALARM)).toEqual([0, 3, 1]);
    });

    it.each(THEMES)("%s: an alarm keeps 4.5:1 on the card and on the open tint", (theme) => {
        const css = sheet("components/options/options_component.scss");
        const vars = {
            ...themeVars(theme),
            ...declsOf(css, "#options-component"),
            ...declsOf(css, `:root[data-theme=${theme}] #options-component`),
        };
        const v = (name: string) => resolveVar(`var(${name})`, vars);
        const warn = v("--options-warn");
        expect(contrast(warn, over(v("--options__item__background-color"), v("--background")))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(warn, v("--options-open-bg"))).toBeGreaterThanOrEqual(4.5);
    });

    it("« Limite (Mo) » is a label and field row, not a check", () => {
        expect(read(TASK1[1])).toMatch(/<label class="options-sync__info">\s*<t t-esc="t\('chat\.cache_limit'\)"\/>/);
    });

    it("the per-panel sync checkbox classes are gone", () => {
        for (const file of sourcesUnder(["components", "css"]))
            for (const name of ["options-sync__checkbox-label", "options-sync__toggle"])
                expect(readFileSync(file, "utf8"), `${name} in ${file}`).not.toMatch(OBSOLETE(name));
    });

    it.each(TASK2)("every box of %s sits in an options-check label", (rel) => {
        const labels = boxLabels(read(rel));
        expect(labels.length).toBeGreaterThan(0);
        for (const cls of labels) expect(cls).toMatch(/(^|\s)options-check(\s|$)/);
    });

    it("radios share the check row", () => {
        expect(block(scss, ".options-check {")).toMatch(/input\[type="checkbox"\],\s*input\[type="radio"\]\s*\{/);
        expect(boxLabels(read(TASK2[6])).length).toBe(2); // security radio label (in t-foreach) + hidden network
    });

    it("Apparence writes its box first in the label like everywhere, the row draws it on the right", () => {
        expect(read(TASK2[3])).toMatch(/<label class="options-check">\s*<input\s+type="checkbox"/);
    });

    it("hints under a check are options-check__hint on the other screens", () => {
        const cases: [number, string][] = [
            [0, "sleep.screen_on_hint"],
            [0, "sleep.deck_awake_hint"],
            [1, "camera_stream.skip_identical_hint"],
            [1, "camera_stream.face_detect_hint"],
            [2, "streamdeck.power_show_over_lock_screen_hint"],
            [2, "streamdeck.power_keep_awake_hint"],
            [2, "streamdeck.border_compensation_hint"],
            [5, "nfc.setting.tool_hint"],
            [7, "nfc.write.open_app_hint"],
        ];
        for (const [i, key] of cases) expect(hintClass(read(TASK2[i]), key), key).toBe("options-check__hint");
        expect(hintClass(read(TASK2[1]), "camera_stream.quality_hint")).toBe("options-camera-stream__setting-hint");
    });

    it("the duplicate per-screen checkbox styles are gone", () => {
        const names = [
            "options-camera-stream__checkbox-label",
            "options-streamdeck__checkbox-label",
            "sms-gateway__check",
            "nfc__check",
            "options-graphic__toggle-row",
            "options-graphic__toggle",
            "options-graphic__label--inline",
        ];
        for (const file of sourcesUnder(["components", "css"]))
            for (const name of names) expect(readFileSync(file, "utf8"), `${name} in ${file}`).not.toMatch(OBSOLETE(name));
    });

    it("the keep-awake and camera body is inset like the header", () => {
        const cam = read("components/options/camera_stream/options_camera_stream_component.scss");
        expect(own(block(cam, "&__body"))).toMatch(/padding:\s*0\.25rem 1rem 1rem/);
    });

    it("a hint in the NFC write wizard takes the wizard's muted ink, not the theme's grey", () => {
        const nfc = read("components/options/nfc/options_nfc_component.scss");
        expect(own(block(nfc, ".nfc-wizard {"))).toMatch(/--options-muted:\s*var\(--nfc-muted\)/);
        expect(read("components/options/nfc/nfc_write_component.ts")).toMatch(/<section class="nfc-wizard">/);
    });
});
