import { onMounted, onWillUnmount, useRef, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { BackEntry } from "../chat/chatBackEntry";
import { SheetFocus } from "../chat/chatSheetFocus";

/** One row of the sheet: `id` is what onChoose receives. */
export interface SheetAction {
    id: string;
    label: string;
    /** An emoji or a glyph, hidden from screen readers: the label names the action. */
    icon: string;
    /** A second, smaller line under the label. */
    hint?: string;
    /** Drawn in the error colour: an action that removes or loses something. */
    danger?: boolean;
    /** Shown, announced as unavailable, and ignored on tap. */
    disabled?: boolean;
    /** Draws a trailing ›, hidden from screen readers: the row opens a page or a sheet. */
    chevron?: boolean;
}

/**
 * A block of rows. A null title draws a separator line in place of the
 * heading. `status` is a line above the rows, not focusable: a dot coloured
 * by `tone` (ok, pending, error; any other tone draws a grey dot), `text`,
 * then `detail` when not null.
 */
export interface SheetGroup {
    title: string | null;
    status?: { tone: string; text: string; detail: string | null };
    actions: SheetAction[];
}

/** Gives each sheet ids of its own, for aria-labelledby and aria-describedby. */
let nextSheetId = 0;

/**
 * A sheet of actions at the bottom of the window (.chat-sheet, fixed): a
 * title (h2), an optional subtitle and text, then its groups of menu
 * items, then « Annuler ». A choice travels inside the tap: the first
 * enabled row tapped calls onChoose with its id at once, so a caller can
 * still use the tap's user activation (clipboard, share, file picker), and
 * a second tap before the sheet is gone chooses nothing more. The sheet
 * then closes over its own history entry (BackEntry "actionSheet"), and a
 * close travels with the popstate: onClose is called from it, once, so
 * Android's back, Escape, « Annuler » and a tap on the shade (when the
 * press started there) all end the same way, and the caller removes the
 * sheet in onClose. The focus moves to the panel and comes back on close.
 */
export class ActionSheetComponent extends EnhancedComponent {
    static props = {
        title: String,
        subtitle: { type: String, optional: true },
        text: { type: String, optional: true },
        groups: Array,
        onChoose: Function,
        onClose: Function,
    };

    static template = xml`
    <div class="chat-sheet chat-sheet--fixed action-sheet" t-on-pointerdown.self="onShadeDown" t-on-click.self="onShade">
      <div class="chat-sheet__panel action-sheet__panel" role="dialog" aria-modal="true" tabindex="-1" t-ref="panel"
           t-att-aria-labelledby="ids.title">
        <h2 t-att-id="ids.title" class="action-sheet__title" t-esc="props.title"/>
        <p t-if="props.subtitle" class="action-sheet__subtitle" t-esc="props.subtitle"/>
        <p t-if="props.text" class="action-sheet__text" t-esc="props.text"/>
        <div class="action-sheet__menu" role="menu" t-att-aria-labelledby="ids.title">
          <t t-foreach="props.groups" t-as="group" t-key="group_index">
            <div t-if="group.title === null" class="action-sheet__separator" role="separator"/>
            <div class="action-sheet__group" role="group" t-att-aria-label="group.title or undefined"
                 t-att-aria-describedby="group.status ? statusId(group_index) : undefined">
              <h3 t-if="group.title" class="action-sheet__group-title" role="presentation" t-esc="group.title"/>
              <p t-if="group.status" t-att-id="statusId(group_index)" class="action-sheet__status">
                <span t-att-class="'action-sheet__dot action-sheet__dot--' + group.status.tone" aria-hidden="true"/>
                <span class="action-sheet__status-text" t-esc="group.status.text"/>
                <span t-if="group.status.detail" class="action-sheet__status-detail" t-esc="group.status.detail"/>
              </p>
              <button t-foreach="group.actions" t-as="action" t-key="action.id" type="button" role="menuitem"
                      class="action-sheet__item"
                      t-att-class="{ 'action-sheet__item--danger': action.danger, 'action-sheet__item--disabled': action.disabled }"
                      t-att-data-id="action.id"
                      t-att-aria-disabled="action.disabled ? 'true' : undefined"
                      t-on-click="() => this.choose(action)">
                <span class="action-sheet__icon" aria-hidden="true" t-esc="action.icon"/>
                <span class="action-sheet__body">
                  <span class="action-sheet__label" t-esc="action.label"/>
                  <span t-if="action.hint" class="action-sheet__hint" t-esc="action.hint"/>
                </span>
                <span t-if="action.chevron" class="action-sheet__chevron" aria-hidden="true">›</span>
              </button>
            </div>
          </t>
        </div>
        <button type="button" class="action-sheet__cancel" t-on-click="() => this.close()" t-esc="t('button.cancel')"/>
      </div>
    </div>`;

    private panel = useRef("panel");
    private entry!: BackEntry;
    private focus = new SheetFocus();
    readonly ids = { title: "", prefix: "" };
    /** The press on the shade started there (not a tap that began on the panel). */
    shadeDown = false;
    /** An action was chosen: the sheet is closing. */
    private chosen = false;
    private onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") this.close();
    };

    setup() {
        const n = ++nextSheetId;
        this.ids.prefix = `action-sheet-${n}`;
        this.ids.title = `${this.ids.prefix}-title`;
        this.entry = new BackEntry("actionSheet", () => this.props.onClose());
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

    statusId(groupIndex: number): string {
        return `${this.ids.prefix}-status-${groupIndex}`;
    }

    /** The first enabled choice only: onChoose runs inside the tap, then the sheet goes back over its entry. */
    choose(action: SheetAction): void {
        if (this.chosen || action.disabled) return;
        this.chosen = true;
        this.props.onChoose(action.id);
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
