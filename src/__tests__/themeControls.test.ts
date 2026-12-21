// @vitest-environment node
// Controls the app leaves unstyled take the page's colour and font from a
// zero-specificity rule of style.scss, and each theme declares the colour
// scheme the WebView draws those controls in. The sheets are compiled as
// the app builds them and their rules read back.
import { compileString } from "sass-embedded";
import { describe, expect, it } from "vitest";
import { declsOf, luminance, px, rules, sheet, SRC, themeVars } from "./themeSheets";

describe("theme controls", () => {
    it("style.scss gives every button, input and select the page's colour and font", () => {
        expect(declsOf(sheet("css/style.scss"), ":where(button, input, select)")).toMatchObject({
            color: "inherit",
            font: "inherit",
        });
    });

    it("style.scss styles no control by a bare type selector, which would outrank a component's own rule", () => {
        const own = rules(sheet("css/style.scss")).filter((r) => ["button", "input", "select"].includes(r.selector));
        expect(own.map((r) => r.selector)).toEqual([]);
    });

    it.each([
        ["dark", "dark"],
        ["dark-grey", "dark"],
        ["dark-oled", "dark"],
        ["dark-navy", "dark"],
        ["light-warm", "light"],
        ["light", "light"],
        ["light-sepia", "light"],
        ["light-contrast", "light"],
    ] as const)("theme %s declares color-scheme %s, the scheme of its background", (theme, scheme) => {
        const v = themeVars(theme);
        expect(v["color-scheme"]).toBe(scheme);
        expect(luminance(v["--background"]) < 0.5 ? "dark" : "light").toBe(scheme);
    });

    it("a page without data-theme is Night, dark scheme", () => {
        expect(themeVars(null)["color-scheme"]).toBe("dark");
        expect(themeVars(null)["--background"]).toBe("#000");
    });
});

// The global rule moves these controls from the WebView's 13.33 px system
// font to the page font x --app-font-scale; their own sheets keep them whole.
describe("controls sized for the page font", () => {
    it("the date entry's button shows its whole date, wrapping rather than cutting it", () => {
        const d = declsOf(sheet("components/note_entry/date/note_entry_date_component.scss"),
            ".note-entry-date-component .note-entry__date__button");
        expect(d["white-space"]).toBe("normal");
        expect(px(d["font-size"])).toBeLessThan(16);
    });
    it("the geolocation entry's button keeps the date button's text size", () => {
        const d = declsOf(sheet("components/note_entry/geolocation/note_entry_geolocation_component.scss"),
            ".note-entry-geolocation-component .geolocation__open-popover");
        expect(d["font-size"]).toBeDefined();
        expect(d["font-size"]).toBe(declsOf(sheet("components/note_entry/date/note_entry_date_component.scss"),
            ".note-entry-date-component .note-entry__date__button")["font-size"]);
    });
    it("the map's round buttons hold their glyph in a line box of the glyph's height", () => {
        expect(declsOf(sheet("components/map/map_component.scss"), ".map-component__round")["line-height"]).toBe("1");
    });
});

// The NFC wizard and the cards that borrow its palette are light surfaces,
// the approach overlay a dark one, whatever the app theme: each declares its
// own scheme, so a field or checkbox it leaves without a background is drawn
// by the WebView on a surface of its own lightness.
describe("NFC surfaces declare their own colour scheme", () => {
    const nfc = () => sheet("components/options/nfc/nfc_wizard.scss");
    it.each([
        [".nfc-wizard", "light"],
        [".nfc-palette", "light"],
        [".nfc-approach", "dark"],
    ] as const)("%s declares color-scheme %s", (selector, scheme) => {
        expect(declsOf(nfc(), selector)["color-scheme"]).toBe(scheme);
    });
});

// mixins.button() is called bare: the fill is blue, and its text the white
// of --btn-on-color-text, whatever form the colour name takes.
describe("the button mixin", () => {
    const compiled = (body: string) =>
        compileString(`@use "css/mixins.scss";\n${body}`, { loadPaths: [SRC] }).css;

    it("a bare call fills blue and writes white", () => {
        const css = compiled(".b { @include mixins.button(); }");
        expect(declsOf(css, ".b")).toMatchObject({
            "background-color": "var(--btn-blue-color)",
            color: "var(--btn-on-color-text)",
        });
    });

    it.each(["blue", "red", "green", '"red"'])("%s, quoted or not, writes white", (name) => {
        const d = declsOf(compiled(`.b { @include mixins.button(${name}); }`), ".b");
        expect(d.color).toBe("var(--btn-on-color-text)");
        expect(d["background-color"]).toBe(`var(--btn-${name.replace(/"/g, "")}-color)`);
    });

    it.each(["grey", "back"])("the muted fill %s writes the theme's text colour", (name) => {
        expect(declsOf(compiled(`.b { @include mixins.button(${name}); }`), ".b").color).toBe("var(--text)");
    });

    it("the date entry's button writes white on its blue", () => {
        expect(declsOf(sheet("components/note_entry/date/note_entry_date_component.scss"),
            ".note-entry-date-component .note-entry__date__button").color).toBe("var(--btn-on-color-text)");
    });
});
