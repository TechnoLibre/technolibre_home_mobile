import { useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../../js/enhancedComponent";
import type { Note } from "../../../../models/note";
import { fillNoteDraft, noteWriter } from "../../../../services/card/writers/note";
import type { NoteDraft, NoteFormat } from "../../../../services/card/writers/note";
import { NfcFillBannerComponent } from "../nfc_fill_banner_component";
import { NfcNotePickerComponent } from "../nfc_note_picker_component";

export interface NoteEditorState {
	/** The picker is shown; true while the draft holds no note. */
	picking: boolean;
	/** The sync state of the last picked note could not be read. */
	syncFailed: boolean;
}

/** One choice of the format radio group. */
export interface NoteFormatChoice {
	id: NoteFormat;
	label: string;
	hint: string;
	disabled: boolean;
}

const FORMATS: NoteFormat[] = ["erplibre", "text", "odoo_link"];

/** Numbers the editors, so two note contents keep separate radio groups. */
let editorCount = 0;

/**
 * Editor of the Note writer. Without a note it shows the note picker; once
 * a note is picked, the fill banner (its "Change" reopens the picker) and
 * the three formats the card can take. The Odoo link format stays disabled
 * while the draft has no synced task. The heading that follows introduces
 * the parts preview the write screen renders below the editor. The editor
 * mutates `props.draft` in place and owns only the state above.
 */
export class NoteWriterEditor extends EnhancedComponent {
	static template = xml`
    <div class="nfc-note-editor">
      <NfcNotePickerComponent t-if="state.picking"
                              onPick.bind="pick" onCancel.bind="cancelPick" />
      <t t-else="">
        <NfcFillBannerComponent source="bannerSource" name="bannerName" detail="bannerDetail"
                                onChange.bind="changeNote" />
        <section class="nfc-wizard__section">
          <h2 class="nfc-wizard__question" t-esc="t('nfc.note.format_title')" />
          <div class="nfc-formats" role="radiogroup" t-att-aria-label="t('nfc.note.format_title')">
            <t t-foreach="formats" t-as="format" t-key="format.id">
              <label t-att-class="{ 'nfc-format': true, 'nfc-format--on': props.draft.format === format.id,
                                    'nfc-format--disabled': format.disabled }">
                <input type="radio" t-att-name="radioName" t-att-value="format.id"
                       t-att-checked="props.draft.format === format.id" t-att-disabled="format.disabled"
                       t-on-change="() => this.setFormat(format.id)" />
                <span class="nfc-format__text">
                  <span class="nfc-format__label" t-esc="format.label" />
                  <span class="nfc-format__hint" t-esc="format.hint" />
                </span>
              </label>
            </t>
          </div>
        </section>
        <h2 class="nfc-wizard__question" t-if="hasParts" t-esc="t('nfc.note.parts_title')" />
      </t>
    </div>
  `;

	static components = { NfcFillBannerComponent, NfcNotePickerComponent };

	static props = {
		draft: Object,
		ctx: Object,
	};

	/** `name` of this editor's radio buttons, unique per editor instance. */
	radioName = "";

	setup() {
		this.radioName = `nfc-note-format-${++editorCount}`;
		this.state = useState<NoteEditorState>({ picking: !this.props.draft.card, syncFailed: false });
	}

	private get draft(): NoteDraft {
		return this.props.draft;
	}

	/** The three formats; the Odoo link is disabled, with the reason as its hint, without a synced task. */
	get formats(): NoteFormatChoice[] {
		return FORMATS.map((id) => {
			const disabled = id === "odoo_link" && !this.draft.odoo;
			return {
				id,
				label: this.t(`nfc.note.format.${id}`),
				hint: disabled ? this.t("nfc.note.not_synced") : this.t(`nfc.note.format.${id}_hint`),
				disabled,
			};
		});
	}

	/** True when the write screen shows a parts preview below the editor. */
	get hasParts(): boolean {
		return noteWriter.parts(this.draft, this.t).length > 0;
	}

	get bannerSource(): string {
		return this.t("nfc.fill.source.note");
	}

	/** The note's title, or the untitled label. */
	get bannerName(): string {
		return noteWriter.title(this.draft, this.t);
	}

	/** "<n> item(s)": the card entries plus the media the note holds. */
	get bannerDetail(): string {
		const entries = this.draft.card?.entries.length ?? 0;
		const media = Object.values(this.draft.media).reduce((sum, n) => sum + n, 0);
		return this.t("nfc.fill.items", { count: entries + media });
	}

	/**
	 * Binds the draft to `note` and closes the picker. A sync state that
	 * cannot be read is logged and treated as not synced, so only the Odoo
	 * link format is lost.
	 */
	async pick(note: Note): Promise<void> {
		let sync: { odooId: number | null; odooUrl: string | null } = { odooId: null, odooUrl: null };
		this.state.syncFailed = false;
		try {
			const info = await this.databaseService.getNoteSyncInfo(note.id);
			sync = { odooId: info.odooId, odooUrl: info.odooUrl };
		} catch (error) {
			console.warn("[nfc] getNoteSyncInfo failed:", error);
			this.state.syncFailed = true;
		}
		fillNoteDraft(this.draft, note, sync);
		this.state.picking = false;
	}

	/** Sets the format; the Odoo link is refused while the draft has no synced task. */
	setFormat(format: NoteFormat): void {
		if (format === "odoo_link" && !this.draft.odoo) return;
		this.draft.format = format;
	}

	/** "Change" of the banner: the picker again, the current note kept until another is picked. */
	changeNote(): void {
		this.state.picking = true;
	}

	/** "Cancel" of the picker: back to the current note; without one the picker stays. */
	cancelPick(): void {
		this.state.picking = !this.draft.card;
	}
}
