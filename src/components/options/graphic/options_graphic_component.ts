import { onMounted, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { useFeatureSection } from "../../../utils/featureSection";
import { useOptionsFold, type OptionsFold } from "../fold/optionsFold";
import { OptionsIconComponent } from "../optionsIcons";
import { AccentWheelSheetComponent } from "./accent_wheel_sheet_component";
import { colourNameKey, parseHexColor } from "../../../models/accentCustom";
import {
  ACCENT_LABELS,
  ACCENT_PREF,
  COLOR_THEME_LABELS,
  CUSTOM_ACCENT_PREF,
  DEFAULT_GRAPHIC_PREFS,
  FONT_CSS_VALUES,
  FONT_HINT_KEYS,
  FONT_LABELS,
  FONT_SIZE_STEPS,
  getFontSizeLabel,
  applyGraphicPrefs,
  isColorTheme,
  isFontFamily,
  readAccent,
  resolveAccent,
} from "../../../models/graphicPrefs";
import type { AccentId, ColorTheme, FontFamily, GraphicPrefs } from "../../../models/graphicPrefs";

/** Each family of the picker, drawn in its own font; a reading font adds the readers it serves. */
export const FONT_OPTIONS: { key: FontFamily; label: string; cssValue: string; hintKey?: string }[] = (
  Object.keys(FONT_LABELS) as FontFamily[]
).map((key) => ({ key, label: FONT_LABELS[key], cssValue: FONT_CSS_VALUES[key], hintKey: FONT_HINT_KEYS[key] }));

// Two columns: the light themes on the first rows, the dark ones below.
export const THEME_OPTIONS: { key: ColorTheme; label: string; icon: string }[] = [
  { key: "light",          label: COLOR_THEME_LABELS.light,              icon: "☀️"  },
  { key: "light-warm",     label: COLOR_THEME_LABELS["light-warm"],     icon: "🌅" },
  { key: "light-sepia",    label: COLOR_THEME_LABELS["light-sepia"],    icon: "📜" },
  { key: "light-contrast", label: COLOR_THEME_LABELS["light-contrast"], icon: "🔲" },
  { key: "dark-grey",      label: COLOR_THEME_LABELS["dark-grey"],      icon: "🌆" },
  { key: "dark",           label: COLOR_THEME_LABELS.dark,              icon: "🌙" },
  { key: "dark-navy",      label: COLOR_THEME_LABELS["dark-navy"],      icon: "🌌" },
  { key: "dark-oled",      label: COLOR_THEME_LABELS["dark-oled"],      icon: "🌑" },
];

/** The accents of the picker, in its order: each theme's own, then the six hues; « Personnalisée » follows once a colour is picked. */
export const ACCENT_OPTIONS = (Object.keys(ACCENT_LABELS) as AccentId[]).filter((k) => k !== "custom");

/** The colour the wheel opens on when no custom colour was picked yet. */
const WHEEL_DEFAULT = "#3a7bd5";

export class OptionsGraphicComponent extends EnhancedComponent {
  static template = xml`
    <li id="graphic" class="options-list__item options-fold options-graphic" t-att-class="{ 'options-fold--open': state.expanded }" t-att-hidden="props.hidden">
      <div class="options-fold__header" role="button" tabindex="0"
           t-att-aria-expanded="state.expanded ? 'true' : 'false'" aria-controls="options-graphic__body"
           t-on-click="() => this.fold.toggle()" t-on-keydown="(ev) => this.fold.onKey(ev)">
        <t t-slot="icon"/>
        <span class="options-fold__title" t-esc="t('button.appearance')"/>
        <span t-if="props.status" class="options-fold__status" t-esc="props.status"/>
        <span class="options-fold__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
      </div>
      <t t-slot="aside"/>

      <div t-if="state.expanded" id="options-graphic__body" class="options-fold__body options-graphic__body">
        <p class="options-fold__intro" t-esc="t('options.intro.graphic')"/>

        <div class="options-graphic__section">
          <p class="options-graphic__label" aria-hidden="true" t-esc="t('label.theme')"/>
          <div class="options-segmented options-graphic__theme-grid" role="radiogroup" t-att-aria-label="t('label.theme')">
            <t t-foreach="themeOptions" t-as="opt" t-key="opt.key">
              <button
                type="button"
                class="options-segmented__item"
                role="radio"
                t-att-aria-checked="state.colorTheme === opt.key ? 'true' : 'false'"
                t-on-click="() => this.setTheme(opt.key)"
              ><span class="options-graphic__theme-icon" aria-hidden="true" t-esc="opt.icon"/><span t-esc="opt.label"/></button>
            </t>
          </div>
        </div>

        <div class="options-graphic__section options-graphic__accent">
          <p class="options-graphic__label" aria-hidden="true" t-esc="t('label.accent')"/>
          <div class="options-segmented options-graphic__accent-choices" role="radiogroup" t-att-aria-label="t('label.accent')"
               t-att-data-font="state.fontFamily">
            <t t-foreach="accentChoices" t-as="key" t-key="key">
              <button
                type="button"
                class="options-segmented__item options-graphic__accent-option"
                t-att-class="{ 'options-graphic__accent-option--custom': key === 'custom' }"
                role="radio"
                t-att-aria-checked="currentAccent === key ? 'true' : 'false'"
                t-att-data-accent-option="key"
                t-on-click="() => this.setAccent(key)"
              ><span class="options-graphic__swatch" t-att-class="{ 'options-graphic__swatch--own': key === 'theme' }"
                     aria-hidden="true" t-att-style="swatchStyle(key)"/><span class="options-graphic__accent-name"><span t-esc="accentLabel(key)"/><span
                     t-if="key === 'custom'" class="options-graphic__accent-hint" t-esc="customColourName"/></span></button>
            </t>
          </div>
          <button type="button" class="options-graphic__accent-wheel-open" aria-haspopup="dialog"
                  t-on-click="openWheel">
            <span class="options-graphic__wheel-icon" aria-hidden="true"/>
            <span t-esc="t('accent.choose_custom')"/>
          </button>
          <AccentWheelSheetComponent t-if="state.wheelOpen" initial="wheelStart" theme="state.colorTheme"
                                     onApply.bind="applyCustom" onClose.bind="closeWheel"/>
        </div>

        <div class="options-graphic__section">
          <p class="options-graphic__label" aria-hidden="true" t-esc="t('label.font')"/>
          <div class="options-segmented options-graphic__font-grid" role="radiogroup" t-att-aria-label="t('label.font')">
            <t t-foreach="fontOptions" t-as="opt" t-key="opt.key">
              <button
                type="button"
                class="options-segmented__item"
                t-att-class="{ 'options-graphic__font--reading': !!opt.hintKey }"
                role="radio"
                t-att-aria-checked="state.fontFamily === opt.key ? 'true' : 'false'"
                t-att-style="'font-family: ' + opt.cssValue"
                t-on-click="() => this.setFont(opt.key)"
              ><span t-esc="opt.label"/><span t-if="opt.hintKey" class="options-graphic__font-hint" t-esc="t(opt.hintKey)"/></button>
            </t>
          </div>
          <p class="options-graphic__preview" t-att-style="'font-family: ' + currentFontCss"
             t-esc="t('label.font_preview')"/>
        </div>

        <div class="options-graphic__section">
          <p class="options-graphic__label" t-esc="t('label.font_size', {size: fontSizeLabel})"/>
          <div class="options-graphic__size-row">
            <button
              type="button"
              class="options-graphic__size-btn"
              t-att-disabled="state.fontSizeStepIndex &lt;= 0"
              t-on-click="decreaseFont"
            >A−</button>
            <div class="options-graphic__size-dots">
              <t t-foreach="fontSizeSteps" t-as="step" t-key="step_index">
                <span
                  t-att-class="'options-graphic__size-dot' + (step_index === state.fontSizeStepIndex ? ' options-graphic__size-dot--active' : '')"
                  t-on-click="() => this.setFontSizeStep(step_index)"
                />
              </t>
            </div>
            <button
              type="button"
              class="options-graphic__size-btn"
              t-att-disabled="state.fontSizeStepIndex >= fontSizeSteps.length - 1"
              t-on-click="increaseFont"
            >A+</button>
          </div>
        </div>

        <div class="options-graphic__section">
          <label class="options-check">
            <input
              type="checkbox"
              t-att-checked="state.reduceMotion"
              t-on-change="(ev) => this.setReduceMotion(ev.target.checked)"
            />
            <span t-esc="t('label.reduce_motion')"/>
          </label>
        </div>

      </div>
    </li>
  `;

  static components = { OptionsIconComponent, AccentWheelSheetComponent };

  accentOptions = ACCENT_OPTIONS;
  fontOptions = FONT_OPTIONS;
  fontSizeSteps = FONT_SIZE_STEPS;
  themeOptions = THEME_OPTIONS;

  fold!: OptionsFold;

  setup() {
    this.fold = useOptionsFold("graphic", {
      isOpen: () => this.state.expanded,
      setOpen: (open) => { this.state.expanded = open; },
    });
    useFeatureSection("graphic", () => this.fold.open(false));
    this.state = useState({
      expanded: false,
      fontFamily: DEFAULT_GRAPHIC_PREFS.fontFamily as FontFamily,
      fontSizeStepIndex: 2, // index of 1.0 in FONT_SIZE_STEPS
      colorTheme: DEFAULT_GRAPHIC_PREFS.colorTheme as ColorTheme,
      reduceMotion: DEFAULT_GRAPHIC_PREFS.reduceMotion,
      accent: DEFAULT_GRAPHIC_PREFS.accent as AccentId,
      customAccent: null as string | null,
      wheelOpen: false,
    });
    onMounted(() => this.loadPrefs());
  }

  private async loadPrefs() {
    const fontFamily = await this.databaseService.getUserGraphicPref("font_family");
    const fontSizeScale = await this.databaseService.getUserGraphicPref("font_size_scale");
    const colorTheme = await this.databaseService.getUserGraphicPref("color_theme");
    const reduceMotionRaw = await this.databaseService.getUserGraphicPref("reduce_motion");
    if (isFontFamily(fontFamily)) this.state.fontFamily = fontFamily;
    if (fontSizeScale) {
      const scale = parseFloat(fontSizeScale);
      const idx = FONT_SIZE_STEPS.indexOf(scale);
      if (idx !== -1) this.state.fontSizeStepIndex = idx;
    }
    if (isColorTheme(colorTheme)) this.state.colorTheme = colorTheme;
    this.state.customAccent = parseHexColor(await this.databaseService.getUserGraphicPref(CUSTOM_ACCENT_PREF));
    this.state.accent = resolveAccent(await readAccent(this.databaseService, this.state.colorTheme), this.state.customAccent);
    if (reduceMotionRaw !== null) {
      this.state.reduceMotion = reduceMotionRaw === "true";
    }
  }

  toggleExpanded() {
    this.fold.toggle();
  }

  private currentPrefs(): GraphicPrefs {
    return {
      fontFamily: this.state.fontFamily,
      fontSizeScale: FONT_SIZE_STEPS[this.state.fontSizeStepIndex],
      colorTheme: this.state.colorTheme,
      reduceMotion: this.state.reduceMotion,
      accent: this.state.accent,
      customAccent: this.state.customAccent ?? undefined,
    };
  }

  async setTheme(key: ColorTheme) {
    this.state.colorTheme = key;
    await this.databaseService.setUserGraphicPref("color_theme", key);
    applyGraphicPrefs({ ...this.currentPrefs(), colorTheme: key });
  }

  /** Chooses the accent of every theme and applies it at once. */
  async setAccent(key: AccentId) {
    this.state.accent = key;
    await this.databaseService.setUserGraphicPref(ACCENT_PREF, key);
    applyGraphicPrefs(this.currentPrefs());
  }

  openWheel() {
    this.state.wheelOpen = true;
  }

  closeWheel() {
    this.state.wheelOpen = false;
  }

  /** The colour picked on the wheel becomes the custom colour and the accent of every theme. */
  async applyCustom(hex: string) {
    this.state.customAccent = hex;
    this.state.accent = "custom";
    await this.databaseService.setUserGraphicPref(CUSTOM_ACCENT_PREF, hex);
    await this.databaseService.setUserGraphicPref(ACCENT_PREF, "custom");
    applyGraphicPrefs(this.currentPrefs());
  }

  /** The choices of the radio group: the seven presets, then « Personnalisée » once a colour was picked. */
  get accentChoices(): AccentId[] {
    return this.state.customAccent ? [...ACCENT_OPTIONS, "custom"] : ACCENT_OPTIONS;
  }

  /**
   * The colour the wheel opens on: the custom one, else the shade of the
   * accent in force on the page, else a mid blue.
   */
  get wheelStart(): string {
    if (this.state.customAccent) return this.state.customAccent;
    const drawn = getComputedStyle(document.documentElement).getPropertyValue("--accent-color");
    return parseHexColor(drawn) ?? WHEEL_DEFAULT;
  }

  async setFont(key: FontFamily) {
    this.state.fontFamily = key;
    await this.databaseService.setUserGraphicPref("font_family", key);
    applyGraphicPrefs({ ...this.currentPrefs(), fontFamily: key });
  }

  async setFontSizeStep(index: number) {
    this.state.fontSizeStepIndex = index;
    await this.databaseService.setUserGraphicPref("font_size_scale", String(FONT_SIZE_STEPS[index]));
    applyGraphicPrefs({ ...this.currentPrefs(), fontSizeScale: FONT_SIZE_STEPS[index] });
  }

  async setReduceMotion(value: boolean) {
    this.state.reduceMotion = value;
    await this.databaseService.setUserGraphicPref("reduce_motion", value ? "true" : "false");
    applyGraphicPrefs({ ...this.currentPrefs(), reduceMotion: value });
  }

  async increaseFont() {
    if (this.state.fontSizeStepIndex < FONT_SIZE_STEPS.length - 1) {
      await this.setFontSizeStep(this.state.fontSizeStepIndex + 1);
    }
  }

  async decreaseFont() {
    if (this.state.fontSizeStepIndex > 0) {
      await this.setFontSizeStep(this.state.fontSizeStepIndex - 1);
    }
  }

  /** The accent in force, on every theme. */
  get currentAccent(): AccentId {
    return this.state.accent;
  }

  accentLabel(key: AccentId): string {
    return ACCENT_LABELS[key];
  }

  /** The custom colour in a word (« violet », « gris »), written under « Personnalisée »: its disc is not its only sign. */
  get customColourName(): string {
    return this.state.customAccent ? this.t(colourNameKey(this.state.customAccent)) : "";
  }

  /**
   * The disc of `key`: its shade in the theme in force, the custom colour's
   * being set on <html> by applyGraphicPrefs; the theme's own is split in
   * two by its CSS class.
   */
  swatchStyle(key: AccentId): string {
    return `background-color: var(--accent-swatch-${key})`;
  }

  get currentFontCss(): string {
    const fontFamily: FontFamily = this.state.fontFamily;
    return FONT_CSS_VALUES[fontFamily];
  }

  get fontSizeLabel(): string {
    return getFontSizeLabel(this.state.fontSizeStepIndex);
  }
}
