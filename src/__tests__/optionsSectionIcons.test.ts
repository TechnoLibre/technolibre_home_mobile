import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = (path: string): string => readFileSync(resolve(SRC, path), "utf8");

/**
 * Each collapsible Options section opens on the icon the page gives it
 * through its `icon` slot (a stroke icon of optionsIcons.ts, hidden from
 * screen readers), then its title: no pictograph of its own.
 */
const SECTIONS: Array<[string, string]> = [
    ["components/options/streamdeck/options_streamdeck_component.ts", "options.streamdeck"],
    ["components/options/camera_stream/options_camera_stream_component.ts", "section.camera_to_deck"],
    ["components/options/sync/options_sync_component.ts", "button.odoo_sync"],
    ["components/options/chat/options_chat_component.ts", "chat.options"],
    ["components/options/chat_notifications/options_chat_notifications_component.ts", "chat.push_title"],
    ["components/options/reminders/options_reminders_component.ts", "button.reminders"],
    ["components/options/graphic/options_graphic_component.ts", "button.appearance"],
    ["components/options/code_style/options_code_style_component.ts", "section.code_style"],
    ["components/options/keep_awake/options_keep_awake_component.ts", "section.sleep"],
    ["components/options/licenses/options_licenses_component.ts", "options.licenses"],
];

/** A pictograph, as i18nIconDuplicate counts them. */
const PICTOGRAPH = /[\u2600-\u27BF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}]/u;

describe("Options section icons", () => {
    it.each(SECTIONS)("%s titles its section with its icon slot before its title", (path, key) => {
        const header = source(path).split('class="options-fold__header"')[1].split("</div>")[0];
        expect(header).toMatch(
            new RegExp(`<t t-slot="icon"/>\\s*<span class="options-fold__title" t-esc="t\\('${key.replace(/\./g, "\\.")}'\\)"/>`),
        );
        expect(header).not.toMatch(PICTOGRAPH);
    });

    it("turns the chevron of an open section upside down", () => {
        const scss = source("components/options/options_component.scss");
        const rule = scss.split('.options-fold__header[aria-expanded="true"] .options-fold__chevron')[1] ?? "";
        expect(rule.slice(0, rule.indexOf("}"))).toMatch(/transform:\s*rotate\(180deg\)/);
    });
});
