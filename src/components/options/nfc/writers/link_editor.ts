import { xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../../js/enhancedComponent";
import { isPlainHttp } from "../../../../services/card/writers/link";
import type { LinkDraft } from "../../../../services/card/writers/link";

/**
 * Editor of the Lien web writer: the page address, with a warning when the
 * address is a valid but unencrypted http link. It mutates `props.draft` in
 * place and holds no state of its own.
 */
export class LinkWriterEditor extends EnhancedComponent {
	static template = xml`
    <div class="nfc-card nfc-link-editor">
      <label class="nfc-write__label">
        <span t-esc="t('nfc.link.url')" />
        <input type="url" inputmode="url" autocapitalize="off" spellcheck="false"
               placeholder="https://" t-att-value="props.draft.url"
               t-on-input="(ev) => this.setUrl(ev.target.value)" />
      </label>
      <p class="nfc__hint" role="status" t-if="plainHttp" t-esc="t('nfc.link.http_warning')" />
    </div>
  `;

	static props = {
		draft: Object,
		ctx: Object,
	};

	private get draft(): LinkDraft {
		return this.props.draft;
	}

	get plainHttp(): boolean {
		return isPlainHttp(this.draft);
	}

	/** Stores the address as typed; the writer trims it when composing. */
	setUrl(value: string): void {
		this.draft.url = value;
	}
}
