import { xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../../js/enhancedComponent";
import type { TextDraft } from "../../../../services/card/writers/text";

/**
 * Editor of the Texte writer: the text and its language code. It mutates
 * `props.draft` in place and holds no state of its own.
 */
export class TextWriterEditor extends EnhancedComponent {
	static template = xml`
    <div class="nfc-card nfc-text-editor">
      <label class="nfc-write__label">
        <span t-esc="t('nfc.part.text')" />
        <textarea rows="4" t-att-value="props.draft.text"
                  t-on-input="(ev) => this.setText(ev.target.value)" />
      </label>
      <label class="nfc-write__label nfc-write__label--short">
        <span t-esc="t('nfc.write.lang')" />
        <input type="text" maxlength="8" t-att-value="props.draft.lang"
               t-on-input="(ev) => this.setLang(ev.target.value)" />
      </label>
    </div>
  `;

	static props = {
		draft: Object,
		ctx: Object,
	};

	private get draft(): TextDraft {
		return this.props.draft;
	}

	setText(value: string): void {
		this.draft.text = value;
	}

	/** Stores the language code without surrounding spaces. */
	setLang(value: string): void {
		this.draft.lang = value.trim();
	}
}
