import { markup, onMounted, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { t } from "../../../i18n";
import { GESTURE_CARDS, GestureCard, gestureArt } from "./gestureCards";

/** Focusable controls of the dialog, in the order Tab visits them. */
const FOCUSABLE = "button:not([disabled])";

/**
 * True when the system or the app's own setting (`data-reduce-motion` on
 * the root, see graphicPrefs) asks for reduced motion; false where neither
 * can be read.
 */
export function prefersStill(): boolean {
    const w = typeof window !== "undefined" ? window : undefined;
    if (w && typeof w.matchMedia === "function" && w.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return true;
    }
    const root = typeof document !== "undefined" ? document.documentElement : undefined;
    return root?.dataset?.reduceMotion === "true";
}

interface GuideState {
    /** Index of the card shown, from 0 to `GESTURE_CARDS.length - 1`. */
    index: number;
    /** Reduced motion: the illustrations stay on their resting frame, arrows and rings drawn in full. */
    still: boolean;
}

/**
 * Modal guide to the map's gestures, one card per gesture of
 * `GESTURE_CARDS`: an illustration (`gestureArt`), a title, one or two
 * lines and a badge saying whether follow is kept, left or turned on.
 * Précédent and Suivant step through the cards without wrapping; the last
 * card's Suivant becomes Terminer, which closes, as do Fermer and Escape.
 * Each dot jumps to its card.
 *
 * No button leaves the DOM nor turns `disabled` while the guide is open:
 * Suivant and Terminer are one element whose label and action follow the
 * card, and Précédent on the first card is only `aria-disabled`. A
 * focused button that vanished or became disabled would drop the focus to
 * the body, outside the dialog's keydown listener, and Escape and the Tab
 * trap would stop working. Closing only calls `props.onClose`: the
 * Maps screen unmounts the guide, stores that it was seen and puts the
 * focus back on its « ? » button.
 *
 * On mount the focus moves to the dialog, which names itself by its
 * title; Tab and Shift+Tab cycle through its buttons and never leave it.
 */
export class GesturesGuideComponent extends EnhancedComponent {
    static template = xml`
      <div class="gestures-guide" t-att-class="{'gestures-guide--still': state.still}">
        <div class="gestures-guide__box" role="dialog" aria-modal="true"
             aria-labelledby="gestures-guide__title" tabindex="-1"
             t-ref="dialog" t-on-keydown="onKeydown">
          <div class="gestures-guide__head">
            <h2 id="gestures-guide__title" class="gestures-guide__title" t-esc="t('map.gestures.title')"/>
            <span class="gestures-guide__counter" t-esc="counter(state.index)"/>
          </div>
          <div class="gestures-guide__card">
            <div class="gestures-guide__art" t-out="art(card())"/>
            <h3 class="gestures-guide__name" t-esc="t('map.gestures.' + card().id + '.title')"/>
            <p class="gestures-guide__line" t-esc="t('map.gestures.' + card().id + '.how')"/>
            <p t-if="card().effect" class="gestures-guide__line gestures-guide__line--effect"
               t-esc="t('map.gestures.' + card().id + '.effect')"/>
            <span class="gestures-guide__badge" t-att-class="'gestures-guide__badge--' + card().follow"
                  t-esc="t('map.gestures.follow_' + card().follow)"/>
          </div>
          <div class="gestures-guide__dots">
            <t t-foreach="cards" t-as="c" t-key="c.id">
              <button type="button" class="gestures-guide__dot"
                      t-att-class="{'gestures-guide__dot--on': c_index === state.index}"
                      t-att-aria-current="c_index === state.index ? 'step' : false"
                      t-att-aria-label="counter(c_index)"
                      t-on-click="() => this.go(c_index)"/>
            </t>
          </div>
          <div class="gestures-guide__nav">
            <button type="button" class="gestures-guide__btn"
                    t-att-aria-disabled="isFirst() ? 'true' : 'false'"
                    t-on-click="previous" t-esc="t('map.gestures.previous')"/>
            <button type="button" class="gestures-guide__btn gestures-guide__btn--main"
                    t-on-click="onMain" t-esc="t(isLast() ? 'map.gestures.done' : 'map.gestures.next')"/>
          </div>
          <button type="button" class="gestures-guide__close" t-on-click="close"
                  t-esc="t('map.gestures.close')"/>
        </div>
      </div>
    `;

    static props = { onClose: Function };

    state!: GuideState;
    readonly cards = GESTURE_CARDS;
    private dialogRef: { el: HTMLElement | null } | null = null;

    setup() {
        this.state = useState<GuideState>({ index: 0, still: prefersStill() });
        this.dialogRef = useRef("dialog");
        onMounted(() => this.focusIn());
    }

    card(): GestureCard {
        return this.cards[this.state.index];
    }

    /** « Fiche n sur total » for the card at `index`: the counter and each dot's label. */
    counter(index: number): string {
        return t("map.gestures.counter", { n: index + 1, total: this.cards.length });
    }

    art(card: GestureCard) {
        return markup(gestureArt(card));
    }

    isFirst(): boolean {
        return this.state.index === 0;
    }

    isLast(): boolean {
        return this.state.index === this.cards.length - 1;
    }

    next(): void {
        this.go(this.state.index + 1);
    }

    /** Does nothing on the first card, where Précédent stays focusable but `aria-disabled`. */
    previous(): void {
        if (this.isFirst()) return;
        this.go(this.state.index - 1);
    }

    /** The main button: Suivant, or Terminer on the last card. */
    onMain(): void {
        if (this.isLast()) {
            this.close();
        } else {
            this.next();
        }
    }

    /** Shows the card at `index`, held within the first and the last. */
    go(index: number): void {
        this.state.index = Math.max(0, Math.min(this.cards.length - 1, index));
    }

    close(): void {
        this.props.onClose();
    }

    focusIn(): void {
        this.dialogRef?.el?.focus();
    }

    /** Escape closes; Tab and Shift+Tab wrap around the dialog's buttons. */
    onKeydown(ev: KeyboardEvent): void {
        if (ev.key === "Escape") {
            ev.preventDefault();
            this.close();
            return;
        }
        if (ev.key !== "Tab") return;
        const root = this.dialogRef?.el;
        if (!root) return;
        const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = root.ownerDocument?.activeElement ?? null;
        const outside = !items.includes(active as HTMLElement);
        if (ev.shiftKey && (active === first || outside)) {
            ev.preventDefault();
            last.focus();
        } else if (!ev.shiftKey && (active === last || outside)) {
            ev.preventDefault();
            first.focus();
        }
    }
}
