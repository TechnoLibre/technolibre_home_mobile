import { onMounted, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { useFeatureSection } from "../../../utils/featureSection";
import {
  COLOR_THEME_LABELS,
  DEFAULT_GRAPHIC_PREFS,
  FONT_CSS_VALUES,
  FONT_LABELS,
  FONT_SIZE_STEPS,
  getFontSizeLabel,
  applyGraphicPrefs,
} from "../../../models/graphicPrefs";
import type { ColorTheme, FontFamily, GraphicPrefs } from "../../../models/graphicPrefs";

const FONT_OPTIONS: { key: FontFamily; label: string; cssValue: string }[] = (
  Object.keys(FONT_LABELS) as FontFamily[]
).map((key) => ({ key, label: FONT_LABELS[key], cssValue: FONT_CSS_VALUES[key] }));

const THEME_OPTIONS: { key: ColorTheme; label: string; icon: string }[] = [
  { key: "light",       label: COLOR_THEME_LABELS.light,        icon: "☀️"  },
  { key: "light-warm",  label: COLOR_THEME_LABELS["light-warm"], icon: "🌅" },
  { key: "dark-grey",   label: COLOR_THEME_LABELS["dark-grey"],  icon: "🌆" },
  { key: "dark",        label: COLOR_THEME_LABELS.dark,          icon: "🌙" },
];

export class OptionsGraphicComponent extends EnhancedComponent {
  static template = xml`
    <li id="graphic" class="options-list__item options-graphic" t-att-hidden="props.hidden">
      <div
        class="options-graphic__header"
        role="button"
        tabindex="0"
        t-att-aria-expanded="state.expanded ? 'true' : 'false'"
        t-on-click="toggleExpanded"
        t-on-keydown="(ev) => ev.key === 'Enter' || ev.key === ' ' ? toggleExpanded() : null"
      >
        <t t-slot="icon"/>
        <span t-esc="t('button.appearance')"/>
        <span t-esc="state.expanded ? '▲' : '▼'"/>
      </div>
      <t t-slot="aside"/>

      <div t-if="state.expanded" class="options-graphic__body">

        <div class="options-graphic__section">
          <p class="options-graphic__label" t-esc="t('label.theme')"/>
          <div class="options-graphic__theme-grid">
            <t t-foreach="themeOptions" t-as="opt" t-key="opt.key">
              <button
                type="button"
                t-att-class="'options-graphic__theme-btn' + (state.colorTheme === opt.key ? ' options-graphic__theme-btn--active' : '')"
                t-on-click="() => this.setTheme(opt.key)"
              ><span class="options-graphic__theme-icon" t-esc="opt.icon"/><span t-esc="opt.label"/></button>
            </t>
          </div>
        </div>

        <div class="options-graphic__section">
          <p class="options-graphic__label" t-esc="t('label.font')"/>
          <div class="options-graphic__font-row">
            <t t-foreach="fontOptions" t-as="opt" t-key="opt.key">
              <button
                type="button"
                t-att-class="'options-graphic__font-btn' + (state.fontFamily === opt.key ? ' options-graphic__font-btn--active' : '')"
                t-att-style="'font-family: ' + opt.cssValue"
                t-on-click="() => this.setFont(opt.key)"
              ><t t-esc="opt.label"/></button>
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
          <label class="options-graphic__toggle-row">
            <span class="options-graphic__label options-graphic__label--inline" t-esc="t('label.reduce_motion')"/>
            <input
              type="checkbox"
              class="options-graphic__toggle"
              t-att-checked="state.reduceMotion"
              t-on-change="(ev) => this.setReduceMotion(ev.target.checked)"
            />
          </label>
        </div>

      </div>
    </li>
  `;

  fontOptions = FONT_OPTIONS;
  fontSizeSteps = FONT_SIZE_STEPS;
  themeOptions = THEME_OPTIONS;

  setup() {
    useFeatureSection("graphic", () => { this.state.expanded = true; });
    this.state = useState({
      expanded: false,
      fontFamily: DEFAULT_GRAPHIC_PREFS.fontFamily as FontFamily,
      fontSizeStepIndex: 2, // index of 1.0 in FONT_SIZE_STEPS
      colorTheme: DEFAULT_GRAPHIC_PREFS.colorTheme as ColorTheme,
      reduceMotion: DEFAULT_GRAPHIC_PREFS.reduceMotion,
    });
    onMounted(() => this.loadPrefs());
  }

  private async loadPrefs() {
    const fontFamily = await this.databaseService.getUserGraphicPref("font_family");
    const fontSizeScale = await this.databaseService.getUserGraphicPref("font_size_scale");
    const colorTheme = await this.databaseService.getUserGraphicPref("color_theme");
    const reduceMotionRaw = await this.databaseService.getUserGraphicPref("reduce_motion");
    if (fontFamily) this.state.fontFamily = fontFamily as FontFamily;
    if (fontSizeScale) {
      const scale = parseFloat(fontSizeScale);
      const idx = FONT_SIZE_STEPS.indexOf(scale);
      if (idx !== -1) this.state.fontSizeStepIndex = idx;
    }
    if (colorTheme === "dark" || colorTheme === "dark-grey" || colorTheme === "light-warm" || colorTheme === "light") {
      this.state.colorTheme = colorTheme;
    }
    if (reduceMotionRaw !== null) {
      this.state.reduceMotion = reduceMotionRaw === "true";
    }
  }

  toggleExpanded() {
    this.state.expanded = !this.state.expanded;
  }

  private currentPrefs(): GraphicPrefs {
    return {
      fontFamily: this.state.fontFamily,
      fontSizeScale: FONT_SIZE_STEPS[this.state.fontSizeStepIndex],
      colorTheme: this.state.colorTheme,
      reduceMotion: this.state.reduceMotion,
    };
  }

  async setTheme(key: ColorTheme) {
    this.state.colorTheme = key;
    await this.databaseService.setUserGraphicPref("color_theme", key);
    applyGraphicPrefs({ ...this.currentPrefs(), colorTheme: key });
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

  get currentFontCss(): string {
    return FONT_CSS_VALUES[this.state.fontFamily];
  }

  get fontSizeLabel(): string {
    return getFontSizeLabel(this.state.fontSizeStepIndex);
  }
}
