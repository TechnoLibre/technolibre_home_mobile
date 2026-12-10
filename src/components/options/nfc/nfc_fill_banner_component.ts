import { xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";

/**
 * Status banner shown once a draft is filled from an external source:
 * "Filled from <source>", then "<name> · <detail>", and a "Change" button
 * that calls `onChange`. `source` and `detail` arrive translated (for
 * instance `nfc.fill.source.odoo` and `nfc.fill.fields`).
 */
export class NfcFillBannerComponent extends EnhancedComponent {
	static template = xml`
    <div class="nfc-fill" role="status">
      <span class="nfc-fill__mark" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <path d="M5 12l5 5 9-10" />
        </svg>
      </span>
      <span class="nfc-fill__text">
        <span class="nfc-fill__title" t-esc="t('nfc.fill.title', { source: props.source })" />
        <span class="nfc-fill__line" t-esc="line" />
      </span>
      <button type="button" class="nfc-fill__change" t-on-click="change"
              t-esc="t('nfc.fill.change')" />
    </div>
  `;

	static props = {
		source: { type: String },
		name: { type: String },
		detail: { type: String },
		onChange: { type: Function },
	};

	/** `name · detail`, or whichever of the two is not empty. */
	get line(): string {
		return [this.props.name, this.props.detail].filter((s: string) => !!s).join(" · ");
	}

	change(): void {
		this.props.onChange();
	}
}
