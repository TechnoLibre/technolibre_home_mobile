import { t } from "../i18n";
import { customShade, parseHexColor } from "./accentCustom";

export type FontFamily = "sans" | "serif" | "mono" | "atkinson" | "opendyslexic" | "lexend";
export type ColorTheme =
  | "dark" | "dark-grey" | "dark-oled" | "dark-navy"
  | "light-warm" | "light" | "light-sepia" | "light-contrast";

/**
 * The accent, one for every theme: each theme's own ("theme"), one of six
 * hues drawn in the shade vars.scss gives it in the theme in force, or the
 * colour the user picked ("custom", GraphicPrefs.customAccent), drawn in
 * the shade customShade derives for that theme.
 */
export type AccentId = "theme" | "green" | "blue" | "violet" | "pink" | "orange" | "teal" | "custom";

export interface GraphicPrefs {
  fontFamily: FontFamily;
  fontSizeScale: number;
  colorTheme: ColorTheme;
  reduceMotion: boolean;
  accent?: AccentId;
  /** The colour picked on the wheel, #rrggbb, kept for every theme; the accent only when `accent` is "custom". */
  customAccent?: string;
}

export const DEFAULT_GRAPHIC_PREFS: GraphicPrefs = {
  fontFamily: "sans",
  fontSizeScale: 1,
  colorTheme: "dark",
  reduceMotion: false,
  accent: "theme",
};

/** The font stack of each family; the bundled ones are @font-face rules of style.scss. */
export const FONT_CSS_VALUES: Record<FontFamily, string> = {
  sans:         '"VarOpenSans", system-ui, sans-serif',
  serif:        'Georgia, "Times New Roman", serif',
  mono:         '"Courier New", Courier, monospace',
  atkinson:     '"Atkinson Hyperlegible", system-ui, sans-serif',
  opendyslexic: '"OpenDyslexic", system-ui, sans-serif',
  lexend:       '"Lexend", system-ui, sans-serif',
};

/**
 * How wide each family sets a word, against the bundled sans (1): the
 * widest ratio over the app's short labels in lower case, rounded up, never
 * under 1. Set on <html> as --app-font-width, it lets a layout size a
 * column for a name in em of the sans, multiplied by it, so that a wide
 * font gets fewer, wider columns instead of words cut in two.
 */
export const FONT_WIDTHS: Record<FontFamily, number> = {
  sans: 1,
  serif: 1,
  mono: 1.2,
  atkinson: 1,
  opendyslexic: 1.6,
  lexend: 1.1,
};

export const FONT_LABELS: Record<FontFamily, string> = {
  get sans()         { return t("font.sans"); },
  get serif()        { return t("font.serif"); },
  get mono()         { return t("font.mono"); },
  get atkinson()     { return t("font.atkinson"); },
  get opendyslexic() { return t("font.opendyslexic"); },
  get lexend()       { return t("font.lexend"); },
} as Record<FontFamily, string>;

/** The i18n key of the line under a reading font's name in the picker: the readers it serves. */
export const FONT_HINT_KEYS: Partial<Record<FontFamily, string>> = {
  atkinson: "font_hint.atkinson",
  opendyslexic: "font_hint.opendyslexic",
  lexend: "font_hint.lexend",
};

/** Whether `value`, as read from storage, names a family of FONT_CSS_VALUES. */
export function isFontFamily(value: string | null | undefined): value is FontFamily {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(FONT_CSS_VALUES, value);
}

export const FONT_SIZE_STEPS: number[] = [0.8, 0.9, 1, 1.15, 1.3];

export const FONT_SIZE_KEYS = [
  "font_size.very_small",
  "font_size.small",
  "font_size.normal",
  "font_size.large",
  "font_size.very_large",
] as const;

export function getFontSizeLabel(index: number): string {
  return t(FONT_SIZE_KEYS[index] ?? "font_size.normal");
}

/** @deprecated use getFontSizeLabel(index) for i18n-aware labels */
export const FONT_SIZE_LABELS: string[] = [
  "Très petit", "Petit", "Normal", "Grand", "Très grand",
];

export const COLOR_THEME_LABELS: Record<ColorTheme, string> = {
  get dark()             { return t("color_theme.dark"); },
  get "dark-grey"()      { return t("color_theme.dark_grey"); },
  get "dark-oled"()      { return t("color_theme.dark_oled"); },
  get "dark-navy"()      { return t("color_theme.dark_navy"); },
  get "light-warm"()     { return t("color_theme.light_warm"); },
  get light()            { return t("color_theme.light"); },
  get "light-sepia"()    { return t("color_theme.light_sepia"); },
  get "light-contrast"() { return t("color_theme.light_contrast"); },
} as Record<ColorTheme, string>;

/** Whether `value`, as read from storage, names a theme of COLOR_THEME_LABELS. */
export function isColorTheme(value: string | null | undefined): value is ColorTheme {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(COLOR_THEME_LABELS, value);
}

/** The accents in the picker's order, the theme's own first, the custom colour last. */
export const ACCENT_LABELS: Record<AccentId, string> = {
  get theme()  { return t("accent.theme"); },
  get green()  { return t("accent.green"); },
  get blue()   { return t("accent.blue"); },
  get violet() { return t("accent.violet"); },
  get pink()   { return t("accent.pink"); },
  get orange() { return t("accent.orange"); },
  get teal()   { return t("accent.teal"); },
  get custom() { return t("accent.custom"); },
} as Record<AccentId, string>;

/** The six hues vars.scss draws a shade of in every theme, in the picker's order. */
export const ACCENT_HUES = ["green", "blue", "violet", "pink", "orange", "teal"] as const;

/** Whether `value`, as read from storage, names an accent of ACCENT_LABELS. */
export function isAccentId(value: unknown): value is AccentId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(ACCENT_LABELS, value);
}

/** The user preference key holding the accent, one AccentId for every theme. */
export const ACCENT_PREF = "accent_color";

/** The user preference key holding the custom colour, #rrggbb, kept for every theme. */
export const CUSTOM_ACCENT_PREF = "accent_custom";

/**
 * The accent `accent` gives once the custom colour `custom` is known:
 * "custom" without a valid colour falls back to the theme's own, as does
 * anything that names no accent.
 */
export function resolveAccent(accent: unknown, custom: unknown): AccentId {
  const id = parseAccent(accent);
  return id === "custom" && parseHexColor(custom) === null ? "theme" : id;
}

/**
 * The key of the accent kept per theme as a JSON map by an earlier build:
 * readAccent turns it into ACCENT_PREF once, then empties it.
 */
export const LEGACY_ACCENT_BY_THEME_PREF = "accent_by_theme";

/** The accent `raw`, as read from storage, names; anything else gives the theme's own. */
export function parseAccent(raw: unknown): AccentId {
  return isAccentId(raw) ? raw : "theme";
}

/**
 * The accent the per-theme JSON map `raw` held for `theme`: its entry when
 * it names an accent, else the theme's own, also for anything that is not
 * a JSON object.
 */
export function legacyAccentOf(raw: string, theme: string): AccentId {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return "theme";
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "theme";
  const map = value as Record<string, unknown>;
  return Object.prototype.hasOwnProperty.call(map, theme) ? parseAccent(map[theme]) : "theme";
}

/** Where the preferences are read from and written to: the DatabaseService, or a stand-in. */
export interface GraphicPrefsStore {
  getUserGraphicPref(key: string): Promise<string | null>;
  setUserGraphicPref(key: string, value: string): Promise<void>;
}

/**
 * The accent in force on every theme. A per-theme map left by an earlier
 * build is read once: without a stored ACCENT_PREF, its entry for `theme`
 * (the theme in force) becomes ACCENT_PREF; the map is then emptied, so
 * the next read finds ACCENT_PREF alone.
 */
export async function readAccent(store: GraphicPrefsStore, theme: string): Promise<AccentId> {
  const raw = await store.getUserGraphicPref(ACCENT_PREF);
  const legacy = await store.getUserGraphicPref(LEGACY_ACCENT_BY_THEME_PREF);
  if (!legacy) return parseAccent(raw);
  const accent = raw === null ? legacyAccentOf(legacy, theme) : parseAccent(raw);
  if (raw === null) await store.setUserGraphicPref(ACCENT_PREF, accent);
  await store.setUserGraphicPref(LEGACY_ACCENT_BY_THEME_PREF, "");
  return accent;
}

/**
 * The preferences the app starts with, read from the store before the
 * first render: a preference never stored takes its DEFAULT_GRAPHIC_PREFS
 * value, the accent goes through readAccent.
 */
export async function readGraphicPrefs(store: GraphicPrefsStore): Promise<GraphicPrefs> {
  const fontFamily = (await store.getUserGraphicPref("font_family")) as FontFamily | null;
  const fontSizeScale = await store.getUserGraphicPref("font_size_scale");
  const colorTheme = (await store.getUserGraphicPref("color_theme")) as ColorTheme | null;
  const reduceMotion = await store.getUserGraphicPref("reduce_motion");
  const theme = colorTheme ?? DEFAULT_GRAPHIC_PREFS.colorTheme;
  const customAccent = parseHexColor(await store.getUserGraphicPref(CUSTOM_ACCENT_PREF)) ?? undefined;
  return {
    fontFamily: fontFamily ?? DEFAULT_GRAPHIC_PREFS.fontFamily,
    fontSizeScale: fontSizeScale ? parseFloat(fontSizeScale) : DEFAULT_GRAPHIC_PREFS.fontSizeScale,
    colorTheme: theme,
    reduceMotion: reduceMotion === "true",
    accent: resolveAccent(await readAccent(store, theme), customAccent),
    customAccent,
  };
}

/** The variables a custom accent sets on <html>, in the place of a data-accent block of vars.scss. */
const CUSTOM_ACCENT_VARS = ["--accent-color", "--on-accent", "--accent-tint", "--accent-tint-border"] as const;

/**
 * Sets the preferences on <html>: the font variables (family, scale and
 * width), data-theme,
 * data-reduce-motion, and data-accent for a chosen accent, whatever the
 * theme. Without one data-accent is removed, and the theme's own accent
 * applies. A custom colour sets --accent-swatch-custom, its shade on the
 * theme in force, for the picker's disc; chosen, its shade's variables are
 * set inline on <html>, over the theme's, and removed for any other
 * accent. Called again on a theme switch, it recomputes them.
 */
export function applyGraphicPrefs(prefs: GraphicPrefs): void {
  const root = document.documentElement;
  root.style.setProperty("--app-font-family", FONT_CSS_VALUES[prefs.fontFamily]);
  root.style.setProperty("--app-font-scale", String(prefs.fontSizeScale));
  root.style.setProperty("--app-font-width", String(FONT_WIDTHS[prefs.fontFamily] ?? 1));
  root.dataset.theme = prefs.colorTheme;
  root.dataset.reduceMotion = prefs.reduceMotion ? "true" : "false";
  const custom = parseHexColor(prefs.customAccent);
  const theme = isColorTheme(prefs.colorTheme) ? prefs.colorTheme : DEFAULT_GRAPHIC_PREFS.colorTheme;
  const shade = custom === null ? null : customShade(custom, theme);
  if (shade) root.style.setProperty("--accent-swatch-custom", shade.accent);
  else root.style.removeProperty("--accent-swatch-custom");
  const accent = resolveAccent(prefs.accent, custom);
  if (accent === "theme") delete root.dataset.accent;
  else root.dataset.accent = accent;
  if (accent === "custom" && shade) {
    const values = [shade.accent, shade.onAccent, shade.tint, shade.tintBorder];
    CUSTOM_ACCENT_VARS.forEach((name, i) => root.style.setProperty(name, values[i]));
  } else {
    for (const name of CUSTOM_ACCENT_VARS) root.style.removeProperty(name);
  }
}
