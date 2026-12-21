import { onMounted, onWillStart, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { getCurrentLocale } from "../../i18n";
import type { Note } from "../../models/note";
import { BackEntry } from "../chat/chatBackEntry";
import { SheetFocus } from "../chat/chatSheetFocus";
import { moveCandidates } from "./trackMoveModel";

/** Gives each picker ids of its own, for aria-labelledby. */
let nextPickerId = 0;

/**
 * The note picker of « Déplacer vers une autre note… »: a bottom sheet
 * drawn like ActionSheetComponent (same shade, panel and rows), with a
 * search field, « Nouvelle note » first, then the notes moveCandidates
 * keeps for the query (not archived, not the track's note, most recent
 * first, at most MAX_CANDIDATES).
 *
 * The notes are read once, before the first render; a failed read leaves
 * the list empty, « Nouvelle note » still offered. A choice travels
 * inside the tap: the first row tapped calls onPick with its note id
 * (null for « Nouvelle note »), a second tap picks nothing more. The sheet
 * then closes over its own history entry (BackEntry "trackMovePicker"):
 * Android's back, Escape, « Annuler » and a tap on the shade (when the
 * press started there) all end in onClose, called once from the popstate,
 * where the caller removes the picker and runs the choice.
 */
export class TrackMovePickerComponent extends EnhancedComponent {
    static props = {
        fromNoteId: String,
        /** (noteId: string | null) => void; null is « Nouvelle note ». */
        onPick: Function,
        onClose: Function,
    };

    static template = xml`
    <div class="chat-sheet chat-sheet--fixed track-move-picker" t-on-pointerdown.self="onShadeDown" t-on-click.self="onShade">
      <div class="chat-sheet__panel action-sheet__panel" role="dialog" aria-modal="true" tabindex="-1" t-ref="panel"
           t-att-aria-labelledby="ids.title">
        <h2 t-att-id="ids.title" class="action-sheet__title" t-esc="t('track.move.title')"/>
        <input type="search" class="track-move-picker__search" t-att-value="state.query"
               t-att-placeholder="t('track.move.search')" t-att-aria-label="t('track.move.search')"
               t-on-input="onInput"/>
        <div class="action-sheet__menu track-move-picker__list" role="menu" t-att-aria-labelledby="ids.title">
          <button type="button" role="menuitem" class="action-sheet__item" data-note-id="" t-on-click="() => this.pick(null)">
            <span class="action-sheet__icon" aria-hidden="true">＋</span>
            <span class="action-sheet__body"><span class="action-sheet__label" t-esc="t('track.move.new_note')"/></span>
          </button>
          <button t-foreach="shown" t-as="note" t-key="note.id" type="button" role="menuitem" class="action-sheet__item"
                  t-att-data-note-id="note.id" t-on-click="() => this.pick(note.id)">
            <span class="action-sheet__icon" aria-hidden="true">📒</span>
            <span class="action-sheet__body">
              <span class="action-sheet__label" t-esc="titleOf(note)"/>
              <span t-if="note.date" class="action-sheet__hint" t-esc="dateOf(note)"/>
            </span>
          </button>
        </div>
        <p t-if="!shown.length" class="track-move-picker__none" t-esc="t('track.move.none')"/>
        <button type="button" class="action-sheet__cancel" t-on-click="() => this.close()" t-esc="t('button.cancel')"/>
      </div>
    </div>`;

    declare state: { query: string };
    private notes: Note[] = [];
    private panel = useRef("panel");
    private entry!: BackEntry;
    private focus = new SheetFocus();
    readonly ids = { title: "" };
    /** The press on the shade started there (not a tap that began on the panel). */
    shadeDown = false;
    /** A note was picked: the sheet is closing. */
    private picked = false;
    private onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") this.close();
    };

    setup() {
        this.state = useState({ query: "" });
        this.ids.title = `track-move-picker-${++nextPickerId}-title`;
        this.entry = new BackEntry("trackMovePicker", () => this.props.onClose());
        onWillStart(async () => {
            try {
                this.notes = await this.noteService.getNotes();
            } catch (e) {
                console.warn("[track] notes not read for the move:", e);
                this.notes = [];
            }
        });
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

    /** The notes listed for the current query. */
    get shown(): Note[] {
        return moveCandidates(this.notes, this.props.fromNoteId, this.state.query);
    }

    titleOf(note: Note): string {
        return note.title?.trim() || this.t("label.untitled");
    }

    /** The note's date, medium style, in the app's locale. */
    dateOf(note: Note): string {
        const ms = Date.parse(note.date ?? "");
        return Number.isNaN(ms) ? "" : new Date(ms).toLocaleDateString(getCurrentLocale(), { dateStyle: "medium" });
    }

    onInput(ev: Event): void {
        this.state.query = (ev.target as HTMLInputElement).value;
    }

    /** The first pick only: onPick runs inside the tap, then the sheet goes back over its entry. */
    pick(noteId: string | null): void {
        if (this.picked) return;
        this.picked = true;
        this.props.onPick(noteId);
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
