// @vitest-environment node
// The custom accent's colour maths: the shade each theme draws a chosen
// colour in, legible there as the preset hues are, the black or white on
// it, the wheel's point ↔ hue and saturation, and the hex field's parsing.
// The surfaces the checks measure against are those the sheets draw.
import { describe, expect, it } from "vitest";

import {
  SOFT_FILL_WEIGHT,
  THEME_SURFACES,
  TINT_BORDER_WEIGHT,
  TINT_WEIGHT,
  accentPasses,
  contrastRatio,
  customShade,
  customShades,
  hexToHsl,
  hexToHsv,
  hslToHex,
  hsvToHex,
  colourNameKey,
  hueNameKey,
  mixHex,
  onAccentFor,
  parseHexColor,
  wheelHueSat,
  wheelPoint,
} from "../models/accentCustom";
import { declsOf, resolveVar, sheet, THEMES, themeVars, type Theme } from "./themeSheets";
import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";

const OPTIONS = sheet("components/options/options_component.scss");
const VARS = sheet("css/vars.scss");

/** A colour of the sheets as `#rrggbb`: `#rgb` doubled, an opaque `rgb()` or a `rgba()` at 0.98 or more. */
function hex6(v: string): string {
  const short = v.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  const m = v.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
  if (m) {
    if (m[4] !== undefined && Number(m[4]) < 0.98) throw new Error(`too transparent: ${v}`);
    return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  }
  return v.toLowerCase();
}

/** The options page's variables on a theme, the cascade of vars.scss then options_component.scss. */
function pageVars(theme: Theme): Record<string, string> {
  return { ...themeVars(theme), ...declsOf(OPTIONS, "#options-component"), ...declsOf(OPTIONS, `:root[data-theme=${theme}] #options-component`) };
}

/** A grid of colours: 24 hues × 6 saturations × 9 lightnesses, greys, black and white. */
const GRID: string[] = [];
for (let h = 0; h < 360; h += 15) {
  for (const s of [0.15, 0.3, 0.5, 0.7, 0.85, 1]) {
    for (const l of [0.05, 0.15, 0.3, 0.4, 0.5, 0.6, 0.7, 0.85, 0.95]) GRID.push(hslToHex(h, s, l));
  }
}
GRID.push("#000000", "#ffffff", "#808080", "#3a3a3a", "#d0d0d0");

describe("the surfaces the custom accent is measured against", () => {
  it.each(THEMES)("%s: THEME_SURFACES holds the colours the sheets draw", (theme) => {
    const v = pageVars(theme);
    const c = (name: string) => hex6(resolveVar(`var(${name})`, v));
    const s = THEME_SURFACES[theme];
    expect(s.page).toBe(c("--background"));
    expect(s.card).toBe(c("--card-bg"));
    expect(s.rows).toBe(c("--options__item__background-color"));
    expect(s.text).toBe(c("--options__item__color"));
    expect(s.muted).toBe(c("--options-muted"));
    expect(s.own).toBe(c("--accent-color"));
    expect(s.ownOn).toBe(c("--on-accent"));
    expect(s.textMin).toBe(theme === "light-contrast" ? 7 : 4.5);
  });

  it("the tints mix as vars.scss mixes the preset hues", () => {
    // vars.scss: 14 % into the rows for the tint, 55 % for its border; the
    // high contrast page borders with the accent itself.
    const blue = declsOf(VARS, ":root[data-theme=light][data-accent=blue]");
    expect(hex6(blue["--accent-tint"])).toBe(mixHex(hex6(blue["--accent-color"]), "#ffffff", TINT_WEIGHT));
    expect(hex6(blue["--accent-tint-border"])).toBe(mixHex(hex6(blue["--accent-color"]), "#ffffff", TINT_BORDER_WEIGHT));
    const hc = declsOf(VARS, ":root[data-theme=light-contrast][data-accent=blue]");
    expect(hc["--accent-tint-border"]).toBe(hc["--accent-color"]);
    expect(SOFT_FILL_WEIGHT).toBe(0.12);
  });

  it.each(THEMES)("%s: the six preset hues pass the same checks", (theme) => {
    for (const hue of ["green", "blue", "violet", "pink", "orange", "teal"]) {
      const shade = hex6(declsOf(VARS, `:root[data-theme=${theme}][data-accent=${hue}]`)["--accent-color"]);
      expect(accentPasses(shade, theme), hue).toBe(true);
    }
  });
});

describe("customShade", () => {
  it.each(THEMES)("%s: every colour of the grid gets a legible shade of its own hue", (theme) => {
    const t = THEME_SURFACES[theme];
    for (const hex of GRID) {
      const v = customShade(hex, theme);
      expect(accentPasses(v.accent, theme), `${hex} → ${v.accent}`).toBe(true);
      // Never the fallback: a shade of the colour itself.
      const a = hexToHsl(hex);
      const b = hexToHsl(v.accent);
      if (a.s > 0.05 && b.s > 0.05 && b.l > 0.04 && b.l < 0.96) {
        const dh = Math.abs(a.h - b.h);
        expect(Math.min(dh, 360 - dh), `${hex} → ${v.accent} hue`).toBeLessThan(8);
      }
      for (const bg of [t.page, t.card, t.rows]) expect(contrastRatio(v.accent, bg)).toBeGreaterThanOrEqual(t.textMin);
      expect(contrastRatio(v.accent, t.page)).toBeGreaterThanOrEqual(3);
      expect(["#000000", "#ffffff"]).toContain(v.onAccent);
      expect(contrastRatio(v.onAccent, v.accent), `on ${v.accent}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.text, v.tint)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.muted, v.tint)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(v.accent, v.tint)).toBeGreaterThanOrEqual(3);
      for (const bg of [t.page, t.card, t.rows]) {
        expect(contrastRatio(v.accent, mixHex(v.accent, bg, SOFT_FILL_WEIGHT)), `${v.accent} on its fill`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("reads on its own soft fill where a shade at the page's threshold would not", () => {
    // These shades reach 4.5:1 on the bare page or card, and fall under it
    // once 12 % of themselves lightens that surface.
    for (const [hex, theme] of [["#7f7c67", "dark-grey"], ["#72302b", "dark-grey"], ["#717c71", "dark-oled"]] as const) {
      const t = THEME_SURFACES[theme];
      const v = customShade(hex, theme);
      for (const bg of [t.page, t.card, t.rows]) {
        expect(contrastRatio(v.accent, mixHex(v.accent, bg, SOFT_FILL_WEIGHT)), `${hex} → ${v.accent}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps a colour that already reads, and says when it moved one", () => {
    // A mid blue reads on the dark pages as chosen, and is darkened on the light ones.
    const blue = "#60a5fa";
    expect(customShade(blue, "dark")).toMatchObject({ accent: blue, adjusted: false });
    const light = customShade(blue, "light");
    expect(light.adjusted).toBe(true);
    expect(hexToHsl(light.accent).l).toBeLessThan(hexToHsl(blue).l);
    // A dark red is lightened on the dark pages.
    const red = "#5a0f14";
    const dark = customShade(red, "dark-navy");
    expect(dark.adjusted).toBe(true);
    expect(hexToHsl(dark.accent).l).toBeGreaterThan(hexToHsl(red).l);
    expect(customShade(red, "light-contrast")).toMatchObject({ accent: red, adjusted: false });
  });

  it("moves the lightness no further than needed", () => {
    for (const theme of THEMES) {
      for (const hex of ["#4f9df7", "#e5484d", "#5a0f14", "#ffd400"]) {
        const v = customShade(hex, theme);
        if (!v.adjusted) continue;
        const { h, s } = hexToHsl(hex);
        const from = hexToHsl(hex).l;
        const to = hexToHsl(v.accent).l;
        // One step less towards the target would not pass.
        const back = hslToHex(h, s, to + (from > to ? 0.01 : -0.01));
        expect(accentPasses(back, theme), `${hex} on ${theme}`).toBe(false);
      }
    }
  });

  it("customShades gives the eight themes", () => {
    const all = customShades("#7c3aed");
    expect(Object.keys(all).sort()).toEqual([...THEMES].sort());
    for (const theme of THEMES) expect(all[theme]).toEqual(customShade("#7c3aed", theme));
  });

  it("black or white always reaches 4.58:1 on a colour, so the text on any shade reads", () => {
    for (let n = 0; n < 256; n++) {
      for (const hex of [`#${n.toString(16).padStart(2, "0").repeat(3)}`, hsvToHex(n * 1.4, 1, n / 255), hslToHex(n * 1.4, 0.8, n / 255)]) {
        expect(contrastRatio(onAccentFor(hex), hex), hex).toBeGreaterThanOrEqual(4.58);
      }
    }
  });
});

describe("the hex field", () => {
  it("accepts six hex digits, with or without #, and normalises them", () => {
    expect(parseHexColor("#3A7BD5")).toBe("#3a7bd5");
    expect(parseHexColor("3a7bd5")).toBe("#3a7bd5");
    expect(parseHexColor("  #00ff7F ")).toBe("#00ff7f");
  });

  it("refuses anything else", () => {
    for (const bad of ["", "#", "#fff", "#12345", "#1234567", "#12345g", "rgb(1,2,3)", "blue", "##123456", null, undefined, 123456]) {
      expect(parseHexColor(bad), String(bad)).toBeNull();
    }
  });
});

describe("the wheel", () => {
  it("hue 0 is at the top and grows clockwise, saturation from the centre", () => {
    const p = (h: number, s: number) => {
      const { x, y } = wheelPoint(h, s);
      return [Math.round(x * 1000) / 1000 + 0, Math.round(y * 1000) / 1000 + 0];
    };
    expect(p(0, 1)).toEqual([0, -1]);
    expect(p(90, 1)).toEqual([1, 0]);
    expect(p(180, 0.5)).toEqual([0, 0.5]);
    expect(p(270, 1)).toEqual([-1, 0]);
    expect(wheelHueSat(0, 0)).toEqual({ h: 0, s: 0 });
    expect(wheelHueSat(3, 4)).toMatchObject({ s: 1 });
  });

  it("point ↔ hue and saturation round-trips", () => {
    for (let h = 0; h < 360; h += 7.5) {
      for (const s of [0.05, 0.25, 0.5, 0.75, 1]) {
        const { x, y } = wheelPoint(h, s);
        const back = wheelHueSat(x, y);
        expect(back.s).toBeCloseTo(s, 9);
        expect(Math.min(Math.abs(back.h - h), 360 - Math.abs(back.h - h))).toBeLessThan(1e-9);
      }
    }
  });

  it("draws the rim in the hue the HSV maths names", () => {
    expect(hsvToHex(0, 1, 1)).toBe("#ff0000");
    expect(hsvToHex(120, 1, 1)).toBe("#00ff00");
    expect(hsvToHex(240, 1, 1)).toBe("#0000ff");
    expect(hsvToHex(200, 0, 1)).toBe("#ffffff");
    for (const hex of ["#3a7bd5", "#00ff7f", "#123456", "#fedcba", "#808080"]) {
      const { h, s, v } = hexToHsv(hex);
      expect(hsvToHex(h, s, v)).toBe(hex);
      const hsl = hexToHsl(hex);
      expect(hslToHex(hsl.h, hsl.s, hsl.l)).toBe(hex);
    }
  });

  it("names every hue in words, in both languages", () => {
    expect(hueNameKey(0)).toBe("hue.red");
    expect(hueNameKey(210)).toBe("hue.blue");
    expect(hueNameKey(359)).toBe("hue.red");
    expect(hueNameKey(120)).toBe("hue.green");
    expect(fr[hueNameKey(210)]).toBe("bleu");
    for (let h = 0; h < 360; h++) {
      expect(fr[hueNameKey(h)], `${h}`).toBeTruthy();
      expect(en[hueNameKey(h)], `${h}`).toBeTruthy();
    }
  });

  it("names a colour in a word: its hue, or black, white or grey without one", () => {
    expect(colourNameKey("#7b3fa0")).toBe("hue.violet");
    expect(colourNameKey("#2f8f6b")).toBe("hue.green");
    expect(colourNameKey("#ffffff")).toBe("hue.white");
    expect(colourNameKey("#808080")).toBe("hue.grey");
    expect(colourNameKey("#050505")).toBe("hue.black");
    for (const key of ["hue.grey", "hue.white", "hue.black", "hue.none"]) {
      expect(fr[key], key).toBeTruthy();
      expect(en[key], key).toBeTruthy();
    }
  });
});
