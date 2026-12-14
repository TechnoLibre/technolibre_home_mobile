import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { OPTIONS_ROWS, OPTIONS_SECTIONS } from "../components/options/optionsRegistry";
import { OPTIONS_ICONS } from "../components/options/optionsIcons";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROUTES = readFileSync(resolve(SRC, "js/routes.ts"), "utf8");

/** A pictograph or arrow at the start of a text, with an optional VS16 (as in i18nIconDuplicate). */
const LEADING_ICON = /^(?:[←-⇿⌀-⏿☀-➿⬀-⯿\u{1F000}-\u{1FAFF}]️?)/u;

/** Icons of the page's own controls and of the developer unlock row: no registry row uses them. */
const NOT_A_ROW_ICON = ["search", "clear", "sort", "grip", "star", "unlock"];

const DICTS: Array<[string, Record<string, string>]> = [["fr", fr], ["en", en]];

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
            tools: ["nfc", "qr", "transcription", "translation", "processes", "code", "streamdeck", "camera-stream"],
            "sync-odoo": ["sync", "sync-data", "erplibre", "sms-gateway"],
            communication: ["chat", "chat-notifications", "reminders"],
            display: ["language", "graphic", "code-style", "keep-awake"],
            "security-device": ["biometry", "permissions", "device-info", "resources"],
            about: ["changelog", "features", "licenses", "migration-history", "clear-cache", "database"],
        });
        expect(OPTIONS_ROWS).toHaveLength(29);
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

    it("hides only the database row outside developer mode", () => {
        expect(OPTIONS_ROWS.filter((r) => r.debugOnly).map((r) => r.id)).toEqual(["database"]);
    });

    it("gives a route row a url the router knows, and no component", () => {
        for (const row of OPTIONS_ROWS.filter((r) => r.kind === "route")) {
            expect(row.url, row.id).toMatch(/^\/options\//);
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
            "biometry", "permissions", "device-info", "changelog", "migration-history", "clear-cache",
        ]);
        expect(kinds("panel")).toEqual([
            "streamdeck", "camera-stream", "sync", "chat", "chat-notifications", "reminders",
            "graphic", "code-style", "keep-awake", "licenses",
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
            "sync", "erplibre", "language", "keep-awake", "biometry",
        ]);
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
