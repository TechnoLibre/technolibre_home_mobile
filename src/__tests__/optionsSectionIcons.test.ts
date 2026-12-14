import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = (path: string): string => readFileSync(resolve(SRC, path), "utf8");

/**
 * Each collapsible Options section opens on the icon the page gives it
 * through its `icon` slot (a stroke icon of optionsIcons.ts, hidden from
 * screen readers), then its label: no pictograph of its own.
 */
const SECTIONS: Array<[string, string]> = [
    ["components/options/chat/options_chat_component.ts", "chat.options"],
    ["components/options/chat_notifications/options_chat_notifications_component.ts", "chat.push_title"],
    ["components/options/licenses/options_licenses_component.ts", "options.licenses"],
];

/** A pictograph, as i18nIconDuplicate counts them (▲ and ▼ are not). */
const PICTOGRAPH = /[\u2600-\u27BF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}]/u;

describe("Options section icons", () => {
    it.each(SECTIONS)("%s titles its section with its icon slot before its label", (path, key) => {
        const header = source(path).split('class="options-sync__header"')[1].split("</div>")[0];
        expect(header).toMatch(new RegExp(`<t t-slot="icon"/>\\s*<span t-esc="t\\('${key.replace(/\./g, "\\.")}'\\)"/>`));
        expect(header.replace(/[▲▼]/g, "")).not.toMatch(PICTOGRAPH);
    });

    it("puts the ▼ of a collapsible section at the right of its header, as the other sections do", () => {
        const rule = source("components/options/options_component.scss").split(".options-sync__header")[1] ?? "";
        expect(rule).toMatch(/display:\s*flex/);
        expect(rule).toMatch(/span:last-child\s*\{\s*margin-left:\s*auto/);
    });
});
