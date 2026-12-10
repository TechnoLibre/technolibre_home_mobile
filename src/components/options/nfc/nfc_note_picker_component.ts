import { onMounted, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import type { Note } from "../../../models/note";

export interface NfcNotePickerState {
	notes: Note[];
	query: string;
	/** True when the last read of the notes failed. */
	failed: boolean;
}

/** At most this many notes are listed; the search narrows the rest. */
const MAX_SHOWN = 50;

/** Lower case without diacritics, so "Réunion" matches "reunion". */
function fold(text: string): string {
	return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/**
 * List of the local notes with a title search. It reads the notes once
 * mounted (`load`), and again when the failure message is tapped. A tap on
 * a note calls `onPick` with it; "Cancel" calls `onCancel`. `filter`, when
 * given, keeps only the notes it accepts.
 */
export class NfcNotePickerComponent extends EnhancedComponent {
	static template = xml`
    <section class="nfc-card nfc-note-picker" t-att-aria-label="t('nfc.note.pick')">
      <h2 class="nfc-note-picker__title" t-esc="t('nfc.note.pick')" />
      <input type="search" t-att-value="state.query"
             t-att-placeholder="t('nfc.note.search')" t-att-aria-label="t('nfc.note.search')"
             t-on-input="(ev) => this.setQuery(ev.target.value)" />
      <p class="nfc__note" role="alert" t-if="state.failed">
        <button type="button" class="nfc-wizard__link" t-on-click="() => this.load()"
                t-esc="t('nfc.note.load_failed')" />
      </p>
      <ul class="nfc-note-picker__list" t-elif="shown.length">
        <t t-foreach="shown" t-as="note" t-key="note.id">
          <li>
            <button type="button" class="nfc-note-picker__note" t-on-click="() => this.props.onPick(note)">
              <span class="nfc-note-picker__name" t-esc="titleOf(note)" />
              <span class="nfc-note-picker__detail" t-esc="detailOf(note)" />
            </button>
          </li>
        </t>
      </ul>
      <p class="nfc__note" t-else="" t-esc="t('nfc.note.none')" />
      <button type="button" class="nfc__btn" t-on-click="() => this.props.onCancel()"
              t-esc="t('nfc.write.cancel')" />
    </section>
  `;

	static props = {
		filter: { type: Function, optional: true },
		onPick: { type: Function },
		onCancel: { type: Function },
	};

	setup() {
		this.state = useState<NfcNotePickerState>({ notes: [], query: "", failed: false });
		onMounted(() => void this.load());
	}

	/** Reads every note; a failure empties the list and sets `failed`. */
	async load(): Promise<void> {
		try {
			this.state.notes = await this.noteService.getNotes();
			this.state.failed = false;
		} catch (error) {
			console.warn("[nfc] getNotes failed:", error);
			this.state.notes = [];
			this.state.failed = true;
		}
	}

	setQuery(value: string): void {
		this.state.query = value;
	}

	/**
	 * The notes `filter` accepts whose title contains the query (case and
	 * accents ignored), newest `date` first then by title, at most 50. A
	 * note without a date sorts after every dated note.
	 */
	get shown(): Note[] {
		const query = fold(this.state.query.trim());
		const filter: ((n: Note) => boolean) | undefined = this.props.filter;
		return (this.state.notes as Note[])
			.filter((n) => !filter || filter(n))
			.filter((n) => fold(n.title ?? "").includes(query))
			.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || (a.title ?? "").localeCompare(b.title ?? ""))
			.slice(0, MAX_SHOWN);
	}

	titleOf(note: Note): string {
		return note.title?.trim() ? note.title : this.t("nfc.note.untitled");
	}

	/** "<n> item(s) · YYYY-MM-DD", the date left out when the note has none. */
	detailOf(note: Note): string {
		const items = this.t("nfc.fill.items", { count: note.entries.length });
		return note.date ? `${items} · ${note.date.slice(0, 10)}` : items;
	}
}
