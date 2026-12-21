import type { ColorTheme } from "./graphicPrefs";

/**
 * The custom accent: a colour the user picks on a wheel, stored once as
 * #rrggbb and drawn on each theme in a shade that stays legible there.
 *
 * customShade keeps the colour's HSL hue and saturation and moves its
 * lightness alone, to the nearest value where the shade passes every check
 * the six preset hues pass in vars.scss (accentPasses). HSL rather than
 * OKLCH: with hue and saturation fixed, each sRGB channel, hence the
 * relative luminance and every contrast against a fixed colour, varies
 * monotonically with L from black to white, so a legible shade always lies
 * on the line, and no gamut clipping changes the saturation on the way.
 * The text drawn on the shade is black or white, whichever contrasts more:
 * one of them reaches 4.58:1 on any colour, so the pair always reads.
 */

/** A colour as its three sRGB channels, 0 to 255. */
type Rgb = [number, number, number];

/** What a theme draws accent text on and next to, for the legibility checks. */
export interface ThemeSurfaces {
  /** --background, the page. */
  page: string;
  /** --card-bg. */
  card: string;
  /** The opaque colour of the options rows, which the tints are mixed into. */
  rows: string;
  /** --options__item__color, the text of the rows, also drawn on the tint. */
  text: string;
  /** --options-muted, the grey of states and hints, also drawn on the tint. */
  muted: string;
  /** The contrast accent text needs on page, cards and rows. */
  textMin: number;
  /** The theme's own accent and the text it carries, the fallback of an impossible shade. */
  own: string;
  ownOn: string;
}

/** The surfaces of each theme, as vars.scss and options_component.scss draw them; accentCustom.test.ts compares them. */
export const THEME_SURFACES: Record<ColorTheme, ThemeSurfaces> = {
  dark: { page: "#000000", card: "#151515", rows: "#282828", text: "#eeeeee", muted: "#b8b8b8", textMin: 4.5, own: "#31d53d", ownOn: "#000000" },
  "dark-grey": { page: "#1e1e1e", card: "#252525", rows: "#1c1c1c", text: "#f2f2f2", muted: "#b0b0b0", textMin: 4.5, own: "#60a5fa", ownOn: "#000000" },
  "dark-oled": { page: "#000000", card: "#000000", rows: "#000000", text: "#f5f5f5", muted: "#b3b3b3", textMin: 4.5, own: "#4cc9f0", ownOn: "#000000" },
  "dark-navy": { page: "#0b1628", card: "#13223a", rows: "#122038", text: "#e8eef7", muted: "#a9b8cf", textMin: 4.5, own: "#f5b942", ownOn: "#000000" },
  "light-warm": { page: "#fef9f0", card: "#fde8c4", rows: "#fef5e8", text: "#1c1207", muted: "#6b4c28", textMin: 4.5, own: "#b45309", ownOn: "#ffffff" },
  light: { page: "#f5f5f5", card: "#e8e8e8", rows: "#ffffff", text: "#111111", muted: "#555555", textMin: 4.5, own: "#16a34a", ownOn: "#000000" },
  "light-sepia": { page: "#f1e7d0", card: "#f9f2e2", rows: "#f9f2e2", text: "#33261a", muted: "#5e4a34", textMin: 4.5, own: "#7a4419", ownOn: "#ffffff" },
  "light-contrast": { page: "#ffffff", card: "#ffffff", rows: "#ffffff", text: "#000000", muted: "#333333", textMin: 7, own: "#003a8c", ownOn: "#ffffff" },
};

/** The share of the accent in the tint of the open row and the favourites, and in its border, as vars.scss mixes them. */
export const TINT_WEIGHT = 0.14;
export const TINT_BORDER_WEIGHT = 0.55;
/**
 * The share of the accent in the light fills that carry accent text over a
 * page, a card or a row: 12 % under the calendar's New and the confirm of
 * a note's breadcrumb, 10 % under the reminders' Add button; the larger
 * share covers both, the fill being the closer to the text.
 */
export const SOFT_FILL_WEIGHT = 0.12;

/** `raw` as `#rrggbb` in lower case when it is six hex digits, with or without `#` and spaces around; else null. */
export function parseHexColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^#?([0-9a-fA-F]{6})$/);
  return m ? `#${m[1].toLowerCase()}` : null;
}

function rgbOf(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexOf([r, g, b]: Rgb): string {
  return "#" + [r, g, b].map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("");
}

/** WCAG relative luminance of `#rrggbb`. */
export function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two `#rrggbb` colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `weight` (0 to 1) of `fg` mixed into `bg`, channels rounded, as Sass's color.mix and the browser's color-mix in srgb. */
export function mixHex(fg: string, bg: string, weight: number): string {
  const f = rgbOf(fg);
  const b = rgbOf(bg);
  return hexOf([0, 1, 2].map((i) => Math.round(f[i] * weight + b[i] * (1 - weight))) as Rgb);
}

/** Hue in degrees [0, 360), saturation and lightness 0 to 1. */
export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const [r, g, b] = rgbOf(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  return { h: hueOf(r, g, b, max, d), s, l };
}

export function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  return fromChroma(h, c, l - c / 2);
}

/** Hue in degrees [0, 360), saturation and value 0 to 1. */
export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const [r, g, b] = rgbOf(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  return { h: d === 0 ? 0 : hueOf(r, g, b, max, d), s: max === 0 ? 0 : d / max, v: max };
}

export function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s;
  return fromChroma(h, c, v - c);
}

function hueOf(r: number, g: number, b: number, max: number, d: number): number {
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/** The colour of hue `h`, chroma `c` and smallest channel `m`, all 0 to 1 but h. */
function fromChroma(h: number, c: number, m: number): string {
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r, g, b] =
    hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  return hexOf([(r + m) * 255, (g + m) * 255, (b + m) * 255]);
}

/** Black or white, whichever contrasts more with `hex`: 4.58:1 or more on any colour. */
export function onAccentFor(hex: string): string {
  return contrastRatio("#000000", hex) >= contrastRatio("#ffffff", hex) ? "#000000" : "#ffffff";
}

/** The variables an accent sets on <html>, as vars.scss gives each preset hue. */
export interface AccentShade {
  accent: string;
  onAccent: string;
  tint: string;
  tintBorder: string;
  /** The shade differs from the colour chosen: its lightness moved to stay legible on the theme. */
  adjusted: boolean;
}

function shadeVars(theme: ColorTheme, accent: string, adjusted: boolean): AccentShade {
  const rows = THEME_SURFACES[theme].rows;
  return {
    accent,
    onAccent: onAccentFor(accent),
    tint: mixHex(accent, rows, TINT_WEIGHT),
    // The high contrast page outlines with the accent itself.
    tintBorder: theme === "light-contrast" ? accent : mixHex(accent, rows, TINT_BORDER_WEIGHT),
    adjusted,
  };
}

/**
 * Whether `accent` reads on `theme` as the preset hues do: as text on the
 * page, the cards and the rows (textMin, which also covers 3:1 as a border
 * or a focus ring), with the rows' text and grey at 4.5:1 on its tint, at
 * 3:1 itself on that tint and its border at 1.5:1, and at 4.5:1 on its
 * own soft fill (SOFT_FILL_WEIGHT) laid on the page, a card or a row.
 */
export function accentPasses(accent: string, theme: ColorTheme): boolean {
  const t = THEME_SURFACES[theme];
  if ([t.page, t.card, t.rows].some((bg) => contrastRatio(accent, bg) < t.textMin)) return false;
  const v = shadeVars(theme, accent, false);
  return (
    contrastRatio(t.text, v.tint) >= 4.5 &&
    contrastRatio(t.muted, v.tint) >= 4.5 &&
    contrastRatio(accent, v.tint) >= 3 &&
    contrastRatio(v.tintBorder, v.tint) >= 1.5 &&
    [t.page, t.card, t.rows].every((bg) => contrastRatio(accent, mixHex(accent, bg, SOFT_FILL_WEIGHT)) >= 4.5) &&
    contrastRatio(v.onAccent, accent) >= 4.5
  );
}

/** The step of the lightness search: finer than one sRGB step of the lightest channel. */
const L_STEP = 1 / 512;

/**
 * The shade of `hex` drawn on `theme`: the colour itself when it passes
 * accentPasses there, else the same hue and saturation at the nearest HSL
 * lightness that passes, searched both ways from its own. Were no lightness
 * to pass, the theme's own accent would be drawn; accentCustom.test.ts
 * shows no colour of a hue × saturation × lightness grid gets there.
 */
export function customShade(hex: string, theme: ColorTheme): AccentShade {
  if (accentPasses(hex, theme)) return shadeVars(theme, hex, false);
  const { h, s, l } = hexToHsl(hex);
  for (let step = 1; step * L_STEP <= 1; step++) {
    for (const lightness of [l - step * L_STEP, l + step * L_STEP]) {
      if (lightness < 0 || lightness > 1) continue;
      const shade = hslToHex(h, s, lightness);
      if (accentPasses(shade, theme)) return shadeVars(theme, shade, true);
    }
  }
  const own = THEME_SURFACES[theme];
  return { ...shadeVars(theme, own.own, true), onAccent: own.ownOn };
}

/** The shade of `hex` on each of the eight themes. */
export function customShades(hex: string): Record<ColorTheme, AccentShade> {
  const out = {} as Record<ColorTheme, AccentShade>;
  for (const theme of Object.keys(THEME_SURFACES) as ColorTheme[]) out[theme] = customShade(hex, theme);
  return out;
}

// ─── The wheel ───────────────────────────────────────────────────────────────
// The disc draws hue around and saturation from the centre (white) to the
// rim (pure hue), all at full HSV value: hue 0 (red) at the top, growing
// clockwise as CSS conic-gradient draws it. A point is given in the disc's
// own frame: x to the right and y downwards from the centre, the radius
// being 1.

/** The point of hue `h` (degrees) and saturation `s` (0 to 1) on the unit disc. */
export function wheelPoint(h: number, s: number): { x: number; y: number } {
  const a = (h * Math.PI) / 180;
  return { x: s * Math.sin(a), y: -s * Math.cos(a) };
}

/** The hue (degrees, [0, 360)) and saturation (0 to 1) under the point (x, y); a point past the rim gives the rim's. */
export function wheelHueSat(x: number, y: number): { h: number; s: number } {
  const s = Math.min(1, Math.hypot(x, y));
  if (s === 0) return { h: 0, s: 0 };
  const h = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
  return { h, s };
}

/** The i18n key naming hue `h` in words (« bleu »), each band starting at its degree. */
const HUE_BANDS: [number, string][] = [
  [0, "hue.red"],
  [15, "hue.orange"],
  [45, "hue.yellow"],
  [70, "hue.green"],
  [165, "hue.cyan"],
  [195, "hue.blue"],
  [255, "hue.violet"],
  [285, "hue.magenta"],
  [330, "hue.pink"],
  [345, "hue.red"],
];

export function hueNameKey(h: number): string {
  const deg = ((h % 360) + 360) % 360;
  let key = HUE_BANDS[0][1];
  for (const [start, k] of HUE_BANDS) if (deg >= start) key = k;
  return key;
}

/**
 * The i18n key naming the colour `hex` in a word: « noir » when it is
 * almost black, « blanc » or « gris » when it has almost no hue, else the
 * name of its hue.
 */
export function colourNameKey(hex: string): string {
  const { h, s, v } = hexToHsv(hex);
  if (v < 0.12) return "hue.black";
  if (s < 0.1) return v > 0.94 ? "hue.white" : "hue.grey";
  return hueNameKey(h);
}
