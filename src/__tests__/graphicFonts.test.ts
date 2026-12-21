// @vitest-environment node
// The font families of Options › Apparence: each has a label in both
// languages, a bundled one has its @font-face faces in style.scss, every
// font file shipped is used by a face and named in Options › Licences
// tierces under the SIL Open Font License 1.1, at the version its file
// names, and the note's own text follows the family chosen.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { FONT_OPTIONS } from "../components/options/graphic/options_graphic_component";
import { THIRD_PARTY_NOTICES } from "../components/options/licenses/options_licenses_component";
import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";
import { FONT_CSS_VALUES, FONT_HINT_KEYS, FONT_LABELS, isFontFamily, type FontFamily } from "../models/graphicPrefs";
import { declsOf, rules, sheet, SRC } from "./themeSheets";

const FONTS_DIR = join(SRC, "assets/fonts");
const FONT_FILES = readdirSync(FONTS_DIR).filter((f) => /\.(ttf|otf|woff2?)$/.test(f)).sort();
const FAMILIES = Object.keys(FONT_CSS_VALUES) as FontFamily[];

/** The @font-face rules of style.scss: family name without quotes, and the file each `url()` points to. */
function fontFaces(): { family: string; weight: string; file: string }[] {
    return rules(sheet("css/style.scss"))
        .filter((r) => r.selector === "@font-face")
        .map((r) => ({
            family: (r.props.get("font-family") ?? "").replace(/["']/g, ""),
            weight: r.props.get("font-weight") ?? "",
            file: (r.props.get("src") ?? "").match(/url\(["']?[^"')]*\/([^/"')]+)["']?\)/)?.[1] ?? "",
        }));
}

/** The first family of a font stack, without quotes. */
const firstFamily = (stack: string) => stack.split(",")[0].trim().replace(/["']/g, "");

/**
 * The font's version as its `name` table gives it (« Version 1.006 », three
 * decimals, unlike the « Version 1.1 » of the licence it names): read
 * from the file's bytes, a WOFF2 file being one Brotli stream after its
 * table directory, whose start is found by trying each offset after the
 * 48-byte header.
 */
function fontVersion(file: string): string {
    let bytes: Buffer = readFileSync(join(FONTS_DIR, file));
    if (file.endsWith(".woff2")) {
        const total = bytes.readUInt32BE(20);
        let out: Buffer | null = null;
        for (let at = 48; at < 2048 && !out; at++) {
            try {
                const d = brotliDecompressSync(bytes.subarray(at, at + total));
                if (d.length > 1024) out = d;
            } catch { /* not the stream's start */ }
        }
        if (!out) throw new Error(`no Brotli stream in ${file}`);
        bytes = out;
    }
    const m = bytes.toString("latin1").replace(/\0/g, "").match(/Version (\d+\.\d{3})(?!\d)/);
    if (!m) throw new Error(`no version in ${file}`);
    return m[1];
}

/** The notice of a font file: the one whose name, spaces removed, starts the file name. */
const noticeOf = (file: string) =>
    THIRD_PARTY_NOTICES.find((n) => n.license === "OFL-1.1" && file.startsWith(n.name.replace(/\s+/g, "")));

/** The words of an OFL text from its preamble on: the licence itself, whatever its line breaks. */
const oflWords = (text: string) => text.slice(text.indexOf("PREAMBLE")).split(/\s+/).filter(Boolean);

describe("font families", () => {
    it("the picker offers every family, each with a label in both languages", () => {
        expect(FONT_OPTIONS.map((o) => o.key)).toEqual(FAMILIES);
        expect(Object.keys(FONT_LABELS).sort()).toEqual([...FAMILIES].sort());
        for (const f of FAMILIES) {
            expect(en[`font.${f}`], f).toBeTruthy();
            expect(fr[`font.${f}`], f).toBeTruthy();
        }
    });

    it("Atkinson Hyperlegible, OpenDyslexic and Lexend name the readers they serve, in both languages", () => {
        expect(Object.keys(FONT_HINT_KEYS).sort()).toEqual(["atkinson", "lexend", "opendyslexic"]);
        for (const key of Object.values(FONT_HINT_KEYS)) {
            expect(en[key!], key).toBeTruthy();
            expect(fr[key!], key).toBeTruthy();
        }
        expect(fr["font_hint.opendyslexic"]).toBe("Dyslexie");
    });

    it("isFontFamily accepts the families and refuses an unknown or missing value", () => {
        for (const f of FAMILIES) expect(isFontFamily(f)).toBe(true);
        for (const v of ["", "comic", "toString", "__proto__", null, undefined]) expect(isFontFamily(v)).toBe(false);
    });

    it("a family whose first font is bundled has a regular and a bold face, each file shipped", () => {
        const faces = fontFaces();
        const bundled = FAMILIES.map((f) => firstFamily(FONT_CSS_VALUES[f])).filter((name) => faces.some((x) => x.family === name));
        expect(bundled.sort()).toEqual(["Atkinson Hyperlegible", "Lexend", "OpenDyslexic", "VarOpenSans"]);
        for (const name of bundled) {
            const own = faces.filter((x) => x.family === name);
            for (const face of own) expect(FONT_FILES, face.file).toContain(face.file);
            if (name === "VarOpenSans") continue; // the original face: one variable file, no weight range declared
            const covers = (w: number) => own.some((x) => {
                const [lo, hi = lo] = x.weight.split(/\s+/).map(Number);
                return lo <= w && w <= hi;
            });
            expect(covers(400), `${name} regular`).toBe(true);
            expect(covers(700), `${name} bold`).toBe(true);
        }
    });

    it("every shipped font file is used by a face", () => {
        const used = new Set(fontFaces().map((x) => x.file));
        expect(FONT_FILES.filter((f) => !used.has(f))).toEqual([]);
    });

    it("the note's title and text entries follow the chosen family", () => {
        expect(declsOf(sheet("components/note/content/note_content_component.scss"),
            "#note-component #note__title")["font-family"]).toBe("var(--app-font-family)");
        expect(declsOf(sheet("components/note_entry/text/note_entry_text_component.scss"),
            ".note-entry-text-component .note-entry__text")["font-family"]).toBe("var(--app-font-family)");
    });
});

describe("bundled fonts in Licences tierces", () => {
    it.each(FONT_FILES)("%s is named under OFL-1.1, at the version its file names, with the licence it ships with", (file) => {
        const n = noticeOf(file);
        expect(n, file).toBeDefined();
        expect(n!.version).toBe(fontVersion(file));
        expect(n!.licenseText).toContain("SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007");
        expect(n!.authorsNotice.startsWith("Copyright")).toBe(true);
        expect(n!.licenseText).toContain(n!.authorsNotice);
        expect(n!.sourceUrl).toMatch(/^https:\/\/github\.com\//);
        expect(n!.useKey).toBe("options.licenses_use_font");
    });

    it("each font licence is the whole OFL 1.1, word for word", () => {
        const fonts = THIRD_PARTY_NOTICES.filter((n) => n.license === "OFL-1.1");
        expect(fonts.map((n) => n.id)).toEqual(["open-sans", "atkinson-hyperlegible", "opendyslexic", "lexend"]);
        const reference = oflWords(fonts[0].licenseText);
        expect(reference.length).toBeGreaterThan(600);
        for (const n of fonts) expect(oflWords(n.licenseText), n.name).toEqual(reference);
    });

    it("says what the fonts are, in both languages", () => {
        for (const text of [en["options.licenses_use_font"], fr["options.licenses_use_font"]]) {
            expect(text).toContain("{name}");
            expect(text).toContain("{license}");
        }
        expect(fr["options.licenses_intro"]).toContain("polices");
        expect(en["options.licenses_intro"]).toContain("fonts");
    });
});
