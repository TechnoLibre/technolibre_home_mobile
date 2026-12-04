import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// The extraction progress label is one translated sentence with the counter
// in it: Owl drops the whitespace-only text between two t-esc nodes, so a
// label and a counter written side by side render glued together.

describe("Code extraction progress label", () => {
    afterEach(() => vi.unstubAllGlobals());

    it.each([
        ["fr", "Extraction 80 / 191"],
        ["en", "Extracting 80 / 191"],
    ])("reads with a space before the counter in %s", async (lang, expected) => {
        vi.stubGlobal("localStorage", { getItem: () => lang });
        const { t } = await import("../i18n/index");
        expect(t("label.extract_progress", { written: 80, total: 191 })).toBe(expected);
    });

    it("is rendered from that single translation", () => {
        const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
        const component = readFileSync(
            resolve(SRC, "components/options/code/options_code_component.ts"), "utf-8",
        );
        const start = component.indexOf('class="code__extract-progress-label"');
        const label = component.slice(start, component.indexOf("</div>", start));
        expect(label).toMatch(/t-esc="t\('label\.extract_progress', \{ written: state\.extractProgress\.written, total: state\.extractProgress\.total \}\)"/);
        expect(label).not.toMatch(/<t t-esc="state\.extractProgress/);
    });
});
