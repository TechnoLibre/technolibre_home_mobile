import { onWillUpdateProps, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../../js/enhancedComponent";
import type { NfcWireTag } from "../../../../plugins/nfcPlugin";
import type { WireRecord } from "../../../../services/nfc/ndef";
import type { WriterContext } from "../../../../services/card/writer";
import { sourceOf } from "../../../../services/card/writers/copy";
import type { CopyDraft } from "../../../../services/card/writers/copy";
import { NfcRecordsViewComponent } from "../nfc_records_view_component";

/**
 * Editor of the "Copy a card" writer: the records of the card to copy, or
 * the invitation to touch one. While the draft has no records, the next
 * card read with records (a new `ctx.lastTag`) fills it; a card read after
 * that changes nothing until "Read another card" empties the draft. The
 * card shown when the draft is emptied is skipped, so only a card read
 * afterwards refills it. It mutates `props.draft` in place.
 */
export class CopyWriterEditor extends EnhancedComponent {
	static template = xml`
    <div class="nfc-card nfc-copy-editor">
      <t t-if="source">
        <NfcRecordsViewComponent records="source" />
        <div class="nfc__actions">
          <button type="button" class="nfc__btn" t-on-click="readAnother"
                  t-esc="t('nfc.copy.read_another')" />
        </div>
      </t>
      <p class="nfc__hint" role="status" t-else="" t-esc="t('nfc.copy.touch_source')" />
    </div>
  `;

	// A getter: the records view imports the built-in writers, which import this editor, so the
	// view may not be defined yet when this class is.
	static get components() {
		return { NfcRecordsViewComponent };
	}

	static props = {
		draft: Object,
		ctx: Object,
	};

	/** The last card read when the draft was emptied; never taken again. */
	private skipped: NfcWireTag | null = null;

	setup() {
		onWillUpdateProps((next) => this.onNextProps(next));
	}

	private get draft(): CopyDraft {
		return this.props.draft;
	}

	/** The records being copied, or null while no card is chosen. */
	get source(): WireRecord[] | null {
		return this.draft.records;
	}

	/** Fills an empty draft from the card the new props carry, if it has records. */
	onNextProps(next: { draft: CopyDraft; ctx: WriterContext }): void {
		if (next.draft.records !== null || next.ctx.lastTag === this.skipped) return;
		const source = sourceOf(next.ctx);
		if (!source) return;
		next.draft.records = source.records;
		next.draft.uid = source.uid;
	}

	/** Empties the draft, so the next card read becomes the source. */
	readAnother(): void {
		this.skipped = (this.props.ctx as WriterContext).lastTag;
		this.draft.records = null;
		this.draft.uid = null;
	}
}
