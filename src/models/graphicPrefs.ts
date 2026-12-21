import { t } from "../i18n";

export type FontFamily = "sans" | "serif" | "mono" | "atkinson" | "opendyslexic" | "lexend";
export type ColorTheme =
  | "dark" | "dark-grey" | "dark-oled" | "dark-navy"
  | "light-warm" | "light" | "light-sepia" | "light-contrast";

export interface GraphicPrefs {
  fontFamily: FontFamily;
  fontSizeScale: number;
  colorTheme: ColorTheme;
  reduceMotion: boolean;
}

export const DEFAULT_GRAPHIC_PREFS: GraphicPrefs = {
  fontFamily: "sans",
  fontSizeScale: 1,
  colorTheme: "dark",
  reduceMotion: false,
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

export function applyGraphicPrefs(prefs: GraphicPrefs): void {
  const root = document.documentElement;
  root.style.setProperty("--app-font-family", FONT_CSS_VALUES[prefs.fontFamily]);
  root.style.setProperty("--app-font-scale", String(prefs.fontSizeScale));
  root.dataset.theme = prefs.colorTheme;
  root.dataset.reduceMotion = prefs.reduceMotion ? "true" : "false";
}
