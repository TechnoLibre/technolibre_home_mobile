import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { DEVELOPER_ROW_ID, OPTIONS_ROWS, OPTIONS_SECTIONS } from "../components/options/optionsRegistry";
import { OPTIONS_ICONS } from "../components/options/optionsIcons";
import { matchingRowIds } from "../services/options/optionsSearch";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROUTES = readFileSync(resolve(SRC, "js/routes.ts"), "utf8");

/** A pictograph or arrow at the start of a text, with an optional VS16 (as in i18nIconDuplicate). */
const LEADING_ICON = /^(?:[←-⇿⌀-⏿☀-➿⬀-⯿\u{1F000}-\u{1FAFF}]️?)/u;

/** Icons of the page's own controls and of the developer unlock row: no registry row uses them. */
const NOT_A_ROW_ICON = ["search", "clear", "sort", "grip", "star", "unlock"];

const DICTS: Array<[string, Record<string, string>]> = [["fr", fr], ["en", en]];

/** Source files of the app, every build's: tests, mocks and the bundled copy under public/ left out. */
function sourceFiles(dir: string = SRC): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = resolve(dir, entry.name);
        if (entry.isDirectory()) {
            if (!["__tests__", "__mocks__", "public"].includes(entry.name)) out.push(...sourceFiles(path));
        } else if (entry.name.endsWith(".ts") && !entry.name.startsWith("__")) {
            out.push(path);
        }
    }
    return out;
}

/**
 * Each object literal of the sources holding `debugOnly: true`, by its
 * file relative to src/: the braces around the match, counted outward.
 */
function debugOnlyLiterals(): Array<{ file: string; literal: string }> {
    const found: Array<{ file: string; literal: string }> = [];
    for (const path of sourceFiles()) {
        const text = readFileSync(path, "utf8");
        for (const m of text.matchAll(/\bdebugOnly:\s*true\b/g)) {
            let start = m.index!;
            for (let depth = 0; start > 0; start--) {
                const c = text[start - 1];
                if (c === "}") depth++;
                else if (c === "{" && depth-- === 0) break;
            }
            let end = m.index!;
            for (let depth = 0; end < text.length; end++) {
                const c = text[end];
                if (c === "{") depth++;
                else if (c === "}" && depth-- === 0) break;
            }
            found.push({ file: relative(SRC, path), literal: text.slice(start - 1, end + 1) });
        }
    }
    return found;
}

describe("options registry", () => {
    it("lists the six sections in display order", () => {
        expect(OPTIONS_SECTIONS.map((s) => s.id)).toEqual([
            "tools", "sync-odoo", "communication", "display", "security-device", "about",
        ]);
    });

    it("places every row of the page in its section, in display order", () => {
        const bySection = Object.fromEntries(OPTIONS_SECTIONS.map((s) => [
            s.id, OPTIONS_ROWS.filter((r) => r.section === s.id).map((r) => r.id),
        ]));
        expect(bySection).toEqual({
            tools: ["nfc", "nfc-transfer", "qr", "transcription", "translation", "processes", "code", "streamdeck", "camera-stream", "torch", "media-library"],
            "sync-odoo": ["sync", "sync-data", "erplibre", "sms-gateway"],
            communication: ["chat", "chat-notifications", "reminders"],
            display: ["language", "graphic", "home-layout", "code-style", "keep-awake"],
            "security-device": ["security", "biometry", "permissions", "device-info", "resources", "repair-guide", "free-os-guide"],
            about: ["changelog", "features", "licenses", "migration-history", "clear-cache", "developer", "database"],
        });
        expect(OPTIONS_ROWS).toHaveLength(37);
    });

    it("keeps the rows of one section together, so the array order is the display order", () => {
        const order = OPTIONS_SECTIONS.map((s) => s.id);
        const ranks = OPTIONS_ROWS.map((r) => order.indexOf(r.section));
        expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    });

    it("gives each row a unique kebab-case id", () => {
        const ids = OPTIONS_ROWS.map((r) => r.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) expect(id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
    });

    it("hides only the developer row and its tools outside developer mode", () => {
        expect(OPTIONS_ROWS.filter((r) => r.debugOnly).map((r) => r.id)).toEqual([DEVELOPER_ROW_ID, "database"]);
    });

    it.each(DICTS)("gives each developer tool a purpose in %s, the developer row none", (_lang, dict) => {
        for (const row of OPTIONS_ROWS.filter((r) => r.debugOnly && r.id !== DEVELOPER_ROW_ID)) {
            expect(row.purposeKey, row.id).toBe(`options.purpose.${row.id}`);
            expect(dict[row.purposeKey!]?.trim(), row.id).toBeTruthy();
        }
        expect(OPTIONS_ROWS.find((r) => r.id === DEVELOPER_ROW_ID)!.purposeKey).toBeUndefined();
        expect(OPTIONS_ROWS.filter((r) => !r.debugOnly && r.purposeKey).map((r) => r.id)).toEqual([]);
    });

    // The registry above is the suite's build: a row that only another build
    // adds (spread in from a build alias) is read here from its source, so
    // that a developer row written anywhere under src/ needs its purpose too.
    it("gives a purpose to every developer row written under src/, in any build", () => {
        const found = debugOnlyLiterals();
        expect(found.map((f) => f.file)).toContain("components/options/optionsRegistry.ts");
        const missing = found
            .filter((f) => !/\bid:\s*DEVELOPER_ROW_ID\b/.test(f.literal) && !/\bpurposeKey\s*:/.test(f.literal))
            .map((f) => `${f.file}: ${f.literal.match(/\bid:\s*("[^"]*"|\w+)/)?.[1] ?? f.literal.slice(0, 60)}`);
        expect(missing).toEqual([]);
    });

    // The developer page lists its tools without asking whether they apply:
    // a developer row with an `available` reader would need the page to ask it.
    it("gives no developer row an availability reader", () => {
        expect(OPTIONS_ROWS.filter((r) => r.debugOnly && r.available).map((r) => r.id)).toEqual([]);
    });

    // The NFC transfer screens are also opened from the media library, a
    // note's photo and Android's share menu: they live outside /options/.
    const OUTSIDE_OPTIONS: Record<string, string> = { "nfc-transfer": "/nfc_transfer" };

    it("gives a route row a url the router knows, and no component", () => {
        for (const row of OPTIONS_ROWS.filter((r) => r.kind === "route")) {
            if (row.id in OUTSIDE_OPTIONS) expect(row.url, row.id).toBe(OUTSIDE_OPTIONS[row.id]);
            else expect(row.url, row.id).toMatch(/^\/options\//);
            expect(ROUTES, row.id).toContain(`pathname: "${row.url}"`);
            expect(row.component, row.id).toBeUndefined();
        }
    });

    it("gives an action or panel row its component, and no url", () => {
        for (const row of OPTIONS_ROWS.filter((r) => r.kind !== "route")) {
            expect(["action", "panel"]).toContain(row.kind);
            expect(typeof row.component, row.id).toBe("function");
            expect(row.url, row.id).toBeUndefined();
        }
    });

    it("sorts the rows into the kinds they already have", () => {
        const kinds = (k: string) => OPTIONS_ROWS.filter((r) => r.kind === k).map((r) => r.id);
        expect(kinds("action")).toEqual([
            "biometry", "device-info", "changelog", "migration-history", "clear-cache",
        ]);
        expect(kinds("panel")).toEqual([
            "streamdeck", "camera-stream", "sync", "chat", "chat-notifications", "reminders",
            "graphic", "code-style", "keep-awake", "permissions", "licenses",
        ]);
    });

    it.each(DICTS)("finds every section title, row title and keyword list in %s", (_lang, dict) => {
        const keys = [
            ...OPTIONS_SECTIONS.map((s) => s.titleKey),
            ...OPTIONS_ROWS.flatMap((r) => [r.titleKey, r.keywordsKey]),
        ];
        expect(keys.filter((k) => !dict[k]?.trim())).toEqual([]);
    });

    it("shows a state only on the rows where one helps", () => {
        expect(OPTIONS_ROWS.filter((r) => r.status).map((r) => r.id)).toEqual([
            "sync", "erplibre", "language", "keep-awake", "biometry", "developer",
        ]);
    });

    // The settings and readings Ressources holds, as a user searches for them
    it.each([
        ["fr", fr, ["luminosité", "ecran", "volume", "sonnerie", "micro", "boutons", "usb", "debogage", "haut-parleurs", "pixels", "chargeur", "rapport"]],
        ["en", en, ["brightness", "screen", "volume", "ringer", "microphone", "buttons", "usb", "debugging", "speakers", "pixels", "charger", "report"]],
    ] as Array<[string, Record<string, string>, string[]]>)("finds Ressources by what its sections show in %s", (_lang, dict, words) => {
        const read = {
            title: (r: { titleKey: string }) => dict[r.titleKey],
            keywords: (r: { keywordsKey: string }) => dict[r.keywordsKey],
            isShown: () => true,
        };
        for (const w of words) expect(matchingRowIds(OPTIONS_ROWS, w, read)).toContain("resources");
    });

    it("gives each row its own keyword key", () => {
        for (const row of OPTIONS_ROWS) expect(row.keywordsKey).toBe(`options.keywords.${row.id}`);
    });

    it("gives each row a drawn icon of its own", () => {
        const icons = OPTIONS_ROWS.map((r) => r.icon);
        for (const row of OPTIONS_ROWS) {
            expect(OPTIONS_ICONS[row.icon], row.id).toMatch(/^M/);
            expect(NOT_A_ROW_ICON, row.id).not.toContain(row.icon);
        }
        expect(new Set(icons).size).toBe(icons.length);
    });

    it("draws each icon once: no two names share a path", () => {
        const paths = Object.values(OPTIONS_ICONS);
        expect(new Set(paths).size).toBe(paths.length);
    });

    it.each(DICTS)("titles no row with a pictograph in %s: the row draws its icon", (_lang, dict) => {
        const wrong = OPTIONS_ROWS.filter((r) => LEADING_ICON.test(dict[r.titleKey]))
            .map((r) => `${r.id}: ${dict[r.titleKey]}`);
        expect(wrong).toEqual([]);
    });
});
