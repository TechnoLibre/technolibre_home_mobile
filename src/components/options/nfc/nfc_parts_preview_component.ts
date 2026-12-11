import { xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import type { WriterPart } from "../../../services/card/writer";

/**
 * Step-2 card preview: one row per writer part, in the order given. A row
 * is a `<label>`, so a tap anywhere on it ticks the part's checkbox. A
 * `fixed` part has no checkbox; a part with `disabledReason` has a disabled
 * one and shows the reason as its detail; an `editable` part shows its
 * `value` in an inline input. A part that is off carries `nfc-part--off`
 * (value struck through, dashed border). The component holds no state: a
 * tick goes to `onToggle`, an edit to `onValue`, and the parent passes
 * the new parts back.
 */
export class NfcPartsPreviewComponent extends EnhancedComponent {
	static template = xml`
    <section class="nfc-card nfc-preview" t-att-aria-label="t('nfc.preview.title')">
      <div class="nfc-preview__heading" t-if="props.heading">
        <span class="nfc-preview__initials" aria-hidden="true" t-esc="props.heading.initials" />
        <span class="nfc-preview__names">
          <span class="nfc-preview__name" t-esc="props.heading.name" />
          <span class="nfc-preview__hint" t-esc="props.heading.hint" />
        </span>
      </div>
      <div class="nfc-preview__parts">
        <t t-foreach="props.parts" t-as="part" t-key="part.key">
          <label t-att-class="{ 'nfc-part': true, 'nfc-part--off': !part.on }">
            <input t-if="!part.fixed" type="checkbox" class="nfc-part__check"
                   t-att-checked="part.on" t-att-disabled="!!part.disabledReason"
                   t-on-change="(ev) => this.toggle(part.key, ev.target.checked)" />
            <span class="nfc-part__body">
              <span class="nfc-part__label" t-esc="part.label" />
              <input t-if="part.editable and !part.disabledReason" type="text"
                     class="nfc-part__input" t-att-value="part.value or ''"
                     t-att-aria-label="part.label"
                     t-on-input="(ev) => this.edit(part.key, ev.target.value)" />
              <span t-else="" class="nfc-part__value"
                    t-esc="part.disabledReason or part.detail or part.value or ''" />
            </span>
            <span class="nfc-part__size" t-if="sizeText(part.key)" t-esc="sizeText(part.key)" />
          </label>
        </t>
      </div>
    </section>
  `;

	static props = {
		parts: { type: Array },
		sizes: { type: Object },
		heading: { type: Object, optional: true },
		onToggle: { type: Function },
		onValue: { type: Function, optional: true },
	};

	toggle(key: string, on: boolean): void {
		this.props.onToggle(key, on);
	}

	edit(key: string, value: string): void {
		this.props.onValue?.(key, value);
	}

	/** The short byte size of a part whose size is known and not negative
	 *  (`nfc.size_short`), `""` otherwise: a part that shortens the content,
	 *  such as a flag whose "on" value is the shorter word, shows no size. */
	sizeText(key: string): string {
		const size: number | null | undefined = this.props.sizes[key];
		return typeof size === "number" && size >= 0 ? this.t("nfc.size_short", { size }) : "";
	}
}
