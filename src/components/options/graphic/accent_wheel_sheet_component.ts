import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import {
  customShade,
  hexToHsv,
  hsvToHex,
  hueNameKey,
  parseHexColor,
  wheelHueSat,
  wheelPoint,
  type AccentShade,
} from "../../../models/accentCustom";
import type { ColorTheme } from "../../../models/graphicPrefs";
import { BackEntry } from "../../chat/chatBackEntry";
import { SheetFocus } from "../../chat/chatSheetFocus";

/**
 * « Couleur personnalisée »: a sheet over the whole window (.chat-sheet,
 * fixed) where the user picks the custom accent.
 *
 * A colour wheel, hue around and saturation from the white centre to the
 * pure rim, all at full HSV value; a touch or a drag (pointer events,
 * captured by the disc) moves its marker and picks the colour under it.
 * The disc is hidden from screen readers: under it, « Teinte » (0 to 359,
 * read as « 210° · bleu », « sans teinte » at no saturation) and
 * « Saturation » (0 to 100 %) are range inputs doing the same from the
 * keyboard or TalkBack, named by their word alone: the value written
 * beside it is hidden from them, aria-valuetext saying it. « Code
 * hexadécimal » takes any #rrggbb, whose value the wheel and the sliders
 * then show; touched again, they pick at full value as the disc draws it.
 * A code that is not six hex digits is announced and changes nothing.
 *
 * The preview draws the colour as the app will on `theme`: customShade's
 * shade as a link on the page and on a card, and as a button's fill with
 * its black or white text; when that shade differs from the colour picked,
 * both discs are shown, named, with a sentence saying it was adjusted.
 *
 * « Appliquer » calls onApply with the colour, then closes; « Annuler »,
 * Escape, Android's back and a tap on the shade close with nothing
 * changed. The sheet closes over its own history entry (BackEntry
 * "accentWheel"), onClose being called once from its popstate; the focus
 * moves to the panel and comes back on close.
 */
export class AccentWheelSheetComponent extends EnhancedComponent {
  static props = {
    /** The colour the sheet opens on, #rrggbb. */
    initial: String,
    theme: String,
    onApply: Function,
    onClose: Function,
  };

  static template = xml`
    <div class="chat-sheet chat-sheet--fixed accent-wheel" t-on-pointerdown.self="onShadeDown" t-on-click.self="onShade">
      <div class="chat-sheet__panel action-sheet__panel accent-wheel__panel" role="dialog" aria-modal="true" tabindex="-1"
           t-ref="panel" aria-labelledby="accent-wheel-title" aria-describedby="accent-wheel-hint">
        <h2 id="accent-wheel-title" class="action-sheet__title" t-esc="t('accent_wheel.title')"/>
        <p id="accent-wheel-hint" class="action-sheet__subtitle" t-esc="t('accent_wheel.hint')"/>

        <div class="accent-wheel__disc" t-ref="disc" aria-hidden="true"
             t-on-pointerdown="onDiscDown" t-on-pointermove="onDiscMove"
             t-on-pointerup="onDiscUp" t-on-pointercancel="onDiscUp">
          <span class="accent-wheel__marker" t-att-style="markerStyle"/>
        </div>

        <div class="accent-wheel__field">
          <label for="accent-wheel-hue" class="accent-wheel__label">
            <span id="accent-wheel-hue-name" t-esc="t('accent_wheel.hue')"/>
            <span class="accent-wheel__value" aria-hidden="true" t-esc="hueText"/>
          </label>
          <input id="accent-wheel-hue" class="accent-wheel__slider accent-wheel__slider--hue" type="range" min="0" max="359" step="1"
                 aria-labelledby="accent-wheel-hue-name" t-att-value="state.h" t-att-aria-valuetext="hueText"
                 t-on-input="onHueInput"/>
        </div>

        <div class="accent-wheel__field">
          <label for="accent-wheel-sat" class="accent-wheel__label">
            <span id="accent-wheel-sat-name" t-esc="t('accent_wheel.saturation')"/>
            <span class="accent-wheel__value" aria-hidden="true" t-esc="satText"/>
          </label>
          <input id="accent-wheel-sat" class="accent-wheel__slider accent-wheel__slider--sat" type="range" min="0" max="100" step="1"
                 aria-labelledby="accent-wheel-sat-name" t-att-value="state.s" t-att-style="'--slider-end: ' + pureHue" t-att-aria-valuetext="satText"
                 t-on-input="onSatInput"/>
        </div>

        <div class="accent-wheel__field">
          <label for="accent-wheel-hex" class="accent-wheel__label" t-esc="t('accent_wheel.hex')"/>
          <input id="accent-wheel-hex" class="accent-wheel__hex" type="text" t-ref="hex"
                 inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="7"
                 t-att-value="state.hexText"
                 t-att-aria-invalid="hexInvalid ? 'true' : 'false'"
                 t-att-aria-describedby="hexInvalid ? 'accent-wheel-hex-error' : undefined"
                 t-on-input="onHexInput" t-on-change="onHexChange"/>
          <p t-if="hexInvalid" id="accent-wheel-hex-error" class="accent-wheel__error" role="alert"
             t-esc="t('accent_wheel.hex_invalid')"/>
        </div>

        <section class="accent-wheel__preview" aria-labelledby="accent-wheel-preview-title" t-att-style="previewStyle">
          <h3 id="accent-wheel-preview-title" class="accent-wheel__preview-title" t-esc="t('accent_wheel.preview')"/>
          <p class="accent-wheel__sample accent-wheel__sample--page" t-esc="t('accent_wheel.on_page')"/>
          <p class="accent-wheel__sample accent-wheel__sample--card" t-esc="t('accent_wheel.on_card')"/>
          <span class="accent-wheel__sample-button" t-esc="t('accent_wheel.button')"/>
          <div t-if="shade.adjusted" class="accent-wheel__adjusted">
            <p class="accent-wheel__note" t-esc="t('accent_wheel.adjusted')"/>
            <span class="accent-wheel__pair">
              <span class="accent-wheel__dot" aria-hidden="true" t-att-style="'background-color: ' + state.hex"/>
              <span t-esc="t('accent_wheel.chosen')"/>
            </span>
            <span class="accent-wheel__pair">
              <span class="accent-wheel__dot" aria-hidden="true" t-att-style="'background-color: ' + shade.accent"/>
              <span t-esc="t('accent_wheel.drawn')"/>
            </span>
          </div>
        </section>

        <div class="accent-wheel__actions">
          <button type="button" class="action-sheet__cancel accent-wheel__cancel" t-on-click="() => this.close()"
                  t-esc="t('button.cancel')"/>
          <button type="button" class="accent-wheel__apply" t-on-click="() => this.apply()"
                  t-esc="t('accent_wheel.apply')"/>
        </div>
      </div>
    </div>`;

  private panel = useRef("panel");
  private disc = useRef("disc");
  private hexInput = useRef("hex");
  private entry!: BackEntry;
  private focus = new SheetFocus();
  /** The press on the shade started there (not a drag that began on the panel). */
  shadeDown = false;
  private dragging: number | null = null;
  private applied = false;
  private onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") this.close();
  };

  setup() {
    const start = parseHexColor(this.props.initial) ?? "#3a7bd5";
    const { h, s } = hexToHsv(start);
    this.state = useState({
      h: Math.round(h) % 360,
      s: Math.round(s * 100),
      hex: start,
      hexText: start,
      hexTouched: false,
    });
    this.entry = new BackEntry("accentWheel", () => this.props.onClose());
    onMounted(() => {
      this.entry.open();
      document.addEventListener("keydown", this.onKey);
      this.focus.take(this.panel.el);
    });
    onWillUnmount(() => {
      document.removeEventListener("keydown", this.onKey);
      this.entry.dispose();
      this.focus.give(this.panel.el);
    });
  }

  /** The colour at hue `h` (degrees) and saturation `s` (%), at full value as the disc draws it. */
  setHueSat(h: number, s: number): void {
    this.state.h = ((Math.round(h) % 360) + 360) % 360;
    this.state.s = Math.min(100, Math.max(0, Math.round(s)));
    this.state.hex = hsvToHex(this.state.h, this.state.s / 100, 1);
    this.state.hexText = this.state.hex;
    this.state.hexTouched = false;
  }

  onHueInput(ev: Event): void {
    this.setHueSat(Number((ev.target as HTMLInputElement).value), this.state.s);
  }

  onSatInput(ev: Event): void {
    this.setHueSat(this.state.h, Number((ev.target as HTMLInputElement).value));
  }

  onHexInput(ev: Event): void {
    this.setHexText((ev.target as HTMLInputElement).value);
  }

  /** The field left: from now on an invalid code is announced. */
  onHexChange(): void {
    this.state.hexTouched = true;
  }

  /** The field as typed; six hex digits set the colour, the text staying as typed. */
  setHexText(text: string): void {
    this.state.hexText = text;
    const hex = parseHexColor(text);
    if (hex === null) return;
    const { h, s } = hexToHsv(hex);
    this.state.h = Math.round(h) % 360;
    this.state.s = Math.round(s * 100);
    this.state.hex = hex;
  }

  /** The field holds something other than a colour, once it was left or « Appliquer » touched. */
  get hexInvalid(): boolean {
    return this.state.hexTouched && parseHexColor(this.state.hexText) === null;
  }

  /** The hue in degrees and in a word; at no saturation the colour has none, whatever the slider's place. */
  get hueText(): string {
    const name = this.state.s === 0 ? "hue.none" : hueNameKey(this.state.h);
    return this.t("accent_wheel.hue_value", { deg: this.state.h, name: this.t(name) });
  }

  get satText(): string {
    return this.t("accent_wheel.saturation_value", { pct: this.state.s });
  }

  get shade(): AccentShade {
    return customShade(this.state.hex, this.props.theme as ColorTheme);
  }

  get markerStyle(): string {
    const { x, y } = wheelPoint(this.state.h, this.state.s / 100);
    return `left: ${50 + x * 50}%; top: ${50 + y * 50}%; background-color: ${this.state.hex}`;
  }

  /** The rim of the wheel at the hue picked: the end of the saturation track. */
  get pureHue(): string {
    return hsvToHex(this.state.h, 1, 1);
  }

  get previewStyle(): string {
    const shade = this.shade;
    return `--preview-accent: ${shade.accent}; --preview-on-accent: ${shade.onAccent}`;
  }

  onDiscDown(ev: PointerEvent): void {
    this.dragging = ev.pointerId;
    (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    ev.preventDefault();
    this.pickAt(ev);
  }

  onDiscMove(ev: PointerEvent): void {
    if (this.dragging === ev.pointerId) this.pickAt(ev);
  }

  onDiscUp(ev: PointerEvent): void {
    if (this.dragging === ev.pointerId) this.dragging = null;
  }

  /** The colour under the pointer, a point past the rim taking the rim's. */
  pickAt(ev: { clientX: number; clientY: number }): void {
    const el = this.disc.el;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    const x = (ev.clientX - (r.left + r.width / 2)) / (r.width / 2);
    const y = (ev.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const { h, s } = wheelHueSat(x, y);
    this.setHueSat(h, s * 100);
  }

  /** The colour applied, then closed; a code left invalid in the field is announced and focused instead. */
  apply(): void {
    if (this.applied) return;
    if (parseHexColor(this.state.hexText) === null) {
      this.state.hexTouched = true;
      this.hexInput.el?.focus();
      return;
    }
    this.applied = true;
    this.props.onApply(this.state.hex);
    this.close();
  }

  onShadeDown(): void {
    this.shadeDown = true;
  }

  onShade(): void {
    if (this.shadeDown) this.close();
    this.shadeDown = false;
  }

  close(): void {
    this.entry.close();
  }
}
