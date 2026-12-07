import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = (path: string): string => readFileSync(resolve(SRC, path), "utf8");

/** Each collapsible Options section opens on an icon, hidden from screen readers. */
const SECTIONS: Array<[string, string, string]> = [
    ["components/options/chat/options_chat_component.ts", "chat.options", "💬"],
    ["components/options/chat_notifications/options_chat_notifications_component.ts", "chat.push_title", "📳"],
    ["components/options/licenses/options_licenses_component.ts", "options.licenses", "⚖️"],
];

describe("Options section icons", () => {
    it.each(SECTIONS)("%s titles its section with an icon before its label", (path, key, icon) => {
        const header = source(path).split('class="options-sync__header"')[1].split("</div>")[0];
        expect(header).toContain(`<span aria-hidden="true">${icon}</span> <t t-esc="t('${key}')"/>`);
    });

    it("puts the ▼ of a collapsible section at the right of its header, as the other sections do", () => {
        const rule = source("components/options/options_component.scss").split(".options-sync__header")[1] ?? "";
        expect(rule).toMatch(/display:\s*flex/);
        expect(rule).toMatch(/span:last-child\s*\{\s*margin-left:\s*auto/);
    });
});
