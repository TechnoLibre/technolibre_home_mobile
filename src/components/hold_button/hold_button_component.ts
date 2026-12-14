import { Component, onWillUnmount, onWillUpdateProps, useState, xml } from "@odoo/owl";

import { HOLD_TO_CONFIRM_MS, HoldGesture } from "../../utils/holdGesture";

/** How long the hint bubble stays up after a hold released too early, in ms. */
export const HOLD_HINT_MS = 2000;

/** Numbers the hint elements, so each instance's aria-describedby is unique. */
let hintCounter = 0;

interface HoldButtonState {
    holding: boolean;
    hintShown: boolean;
}

/**
 * A button that acts only once held for `holdMs` (HOLD_TO_CONFIRM_MS by
 * default), by a primary pointer or by Enter / Space. While held, the
 * `--holding` class runs a CSS fill across the button over `--hold-ms`;
 * the confirm comes from the HoldGesture timer, never from the animation.
 *
 * Releasing, moving the pointer off the button, a pointercancel or leaving
 * it before the delay drops the hold and shows `hint` in a bubble for
 * HOLD_HINT_MS; a blur drops a key hold only, a pointer hold ending on its
 * own pointer's events alone. A click never confirms: it is
 * default-prevented and stopped, so neither a tap nor the release of a hold
 * reaches a parent. Turning disabled or unmounting mid-hold drops the hold
 * without the hint.
 *
 * A 1 s touch is a long-press for an Android WebView: it selects the
 * nearest selectable text and takes the touch over with a pointercancel.
 * The button's touchstart is default-prevented, so the WebView runs no
 * gesture for that touch (no long-press, selection, callout nor tap) while
 * pointer events still arrive; selectstart is default-prevented over the
 * whole wrapper, and a selection made anyway during a hold is cleared
 * without ending it.
 *
 * The accessible name is the label alone (icon and fill are aria-hidden).
 * A hidden element always holds `hint` as the button's aria-describedby;
 * the bubble is a status region that holds the text only while shown, so
 * the text appearing is what a screen reader announces.
 */
export class HoldButtonComponent extends Component {
    static props = {
        label: String,
        hint: String,
        onConfirm: Function,
        icon: { type: String, optional: true },
        disabled: { type: Boolean, optional: true },
        btnClass: { type: String, optional: true },
        holdMs: { type: Number, optional: true },
    };

    static template = xml`
      <span class="hold-button" t-on-selectstart="onSelectStart">
        <button type="button"
                t-att-class="buttonClass()"
                t-att-style="'--hold-ms: ' + holdMs() + 'ms'"
                t-att-disabled="props.disabled"
                t-att-aria-describedby="hintId"
                t-on-touchstart="onTouchStart"
                t-on-pointerdown="onPointerDown"
                t-on-pointermove="onPointerMove"
                t-on-pointerup="onPointerEnd"
                t-on-pointercancel="onPointerEnd"
                t-on-pointerleave="onPointerEnd"
                t-on-keydown="onKeyDown"
                t-on-keyup="onKeyUp"
                t-on-blur="onBlur"
                t-on-contextmenu="onContextMenu"
                t-on-click="onClick">
          <span class="hold-button__fill" aria-hidden="true"/>
          <span t-if="props.icon" class="hold-button__icon" aria-hidden="true" t-esc="props.icon"/>
          <span class="hold-button__label" t-esc="props.label"/>
        </button>
        <span t-att-id="hintId" class="hold-button__desc" hidden="" t-esc="props.hint"/>
        <span role="status"
              t-att-class="{'hold-button__hint': true, 'hold-button__hint--shown': state.hintShown}"
              t-esc="state.hintShown ? props.hint : ''"/>
      </span>`;

    state!: HoldButtonState;
    readonly hintId: string = `hold-button-hint-${++hintCounter}`;
    private gesture!: HoldGesture;
    /** The pointer that started the running hold; null for a key or no hold. */
    private pointerId: number | null = null;
    /** The key that started the running hold. */
    private heldKey: string | null = null;
    private hintTimer: ReturnType<typeof setTimeout> | null = null;
    /** Whether the document's selectionchange is listened to (a hold runs). */
    private watchingSelection = false;

    setup(): void {
        this.state = useState<HoldButtonState>({ holding: false, hintShown: false });
        this.gesture = new HoldGesture(() => this.confirmed(), () => this.aborted(), { holdMs: this.holdMs() });
        onWillUpdateProps((next: { disabled?: boolean }) => {
            if (next.disabled && this.gesture.holding) this.drop();
        });
        onWillUnmount(() => {
            this.gesture.dispose();
            this.unwatchSelection();
            this.clearHintTimer();
        });
    }

    holdMs(): number {
        return this.props.holdMs ?? HOLD_TO_CONFIRM_MS;
    }

    buttonClass(): string {
        const classes = ["hold-button__btn"];
        if (this.props.btnClass) classes.push(this.props.btnClass);
        if (this.state.holding) classes.push("hold-button__btn--holding");
        return classes.join(" ");
    }

    // ── Pointer ────────────────────────────────────────────────────────

    onPointerDown(ev: PointerEvent): void {
        if (this.props.disabled || ev.button !== 0 || ev.isPrimary === false) return;
        if (this.gesture.holding) return;
        this.pointerId = ev.pointerId;
        // Explicit capture gives every WebView the same stream: moves reach
        // the button off its box, pointerleave comes only once the capture
        // ends (after up or cancel). A capture loss alone does not end the
        // hold: a pointer then outside the button gets its pointerleave.
        try {
            (ev.currentTarget as Element | null)?.setPointerCapture?.(ev.pointerId);
        } catch {
            // The pointer is no longer active: its up or cancel follows.
        }
        this.begin();
    }

    /** A touch is captured by the button: a move off its box is the only sign the finger slid away. */
    onPointerMove(ev: PointerEvent): void {
        if (!this.ownPointer(ev)) return;
        const r = this.buttonRect(ev);
        if (!r) return;
        if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) {
            this.gesture.end();
        }
    }

    onPointerEnd(ev: PointerEvent): void {
        if (!this.ownPointer(ev)) return;
        this.pointerId = null;
        this.gesture.end();
    }

    private ownPointer(ev: PointerEvent): boolean {
        return this.pointerId !== null && ev.pointerId === this.pointerId;
    }

    private buttonRect(ev: Event): DOMRect | null {
        const el = ev.currentTarget as HTMLElement | null;
        return el ? el.getBoundingClientRect() : null;
    }

    // ── Keyboard ───────────────────────────────────────────────────────

    onKeyDown(ev: KeyboardEvent): void {
        if (ev.key !== "Enter" && ev.key !== " ") return;
        ev.preventDefault();
        if (ev.repeat || this.props.disabled || this.gesture.holding) return;
        this.heldKey = ev.key;
        this.begin();
    }

    onKeyUp(ev: KeyboardEvent): void {
        if (ev.key !== this.heldKey) return;
        ev.preventDefault();
        this.heldKey = null;
        this.gesture.end();
    }

    /** Ends a key hold only: a pointer hold ends on the pointer's own events. */
    onBlur(): void {
        if (this.heldKey === null) return;
        this.heldKey = null;
        this.gesture.end();
    }

    // ── Default actions ────────────────────────────────────────────────

    /**
     * A listener on the element itself, not window/document/body, is not
     * passive by default, so this preventDefault holds: the WebView drops
     * every gesture of the touch sequence, pointer events still fire.
     */
    onTouchStart(ev: TouchEvent): void {
        ev.preventDefault();
    }

    /** No text of the wrapper starts a selection. */
    onSelectStart(ev: Event): void {
        ev.preventDefault();
    }

    /** A 1 s touch is a long-press for the WebView: no system menu over the button. */
    onContextMenu(ev: Event): void {
        ev.preventDefault();
    }

    /** Only the held timer confirms: a click, a tap's or a hold's, goes nowhere. */
    onClick(ev: Event): void {
        ev.preventDefault();
        ev.stopPropagation();
    }

    // ── Hold ───────────────────────────────────────────────────────────

    private begin(): void {
        this.hideHint();
        this.state.holding = true;
        this.watchSelection();
        this.gesture.start();
    }

    private confirmed(): void {
        this.unwatchSelection();
        this.state.holding = false;
        this.heldKey = null;
        this.props.onConfirm();
    }

    private aborted(): void {
        this.unwatchSelection();
        this.state.holding = false;
        this.heldKey = null;
        this.pointerId = null;
        this.showHint();
    }

    /** Drops the running hold without the hint (the button turned disabled). */
    private drop(): void {
        this.gesture.dispose();
        this.unwatchSelection();
        this.state.holding = false;
        this.heldKey = null;
        this.pointerId = null;
    }

    // ── Selection during a hold ────────────────────────────────────────

    /** Clears a selection made while the hold runs; the hold goes on. */
    private readonly onSelectionChange = (): void => {
        const sel = document.getSelection();
        if (sel && !sel.isCollapsed) sel.removeAllRanges();
    };

    private watchSelection(): void {
        if (this.watchingSelection) return;
        this.watchingSelection = true;
        document.addEventListener("selectionchange", this.onSelectionChange);
    }

    private unwatchSelection(): void {
        if (!this.watchingSelection) return;
        this.watchingSelection = false;
        document.removeEventListener("selectionchange", this.onSelectionChange);
    }

    private showHint(): void {
        this.clearHintTimer();
        this.state.hintShown = true;
        this.hintTimer = setTimeout(() => {
            this.hintTimer = null;
            this.state.hintShown = false;
        }, HOLD_HINT_MS);
    }

    private hideHint(): void {
        this.clearHintTimer();
        this.state.hintShown = false;
    }

    private clearHintTimer(): void {
        if (this.hintTimer === null) return;
        clearTimeout(this.hintTimer);
        this.hintTimer = null;
    }
}
