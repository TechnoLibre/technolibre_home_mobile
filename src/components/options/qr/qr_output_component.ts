import { xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { qrReachText } from "../../../services/card/medium";
import type { WriterReach } from "../../../services/card/writer";
import type { WriteSummary } from "../nfc/nfc_write_component";

/**
 * The QR code made: the PNG of `dataUrl` (an `<img>`, never injected
 * markup), the summary label with its size, the line naming who reads it
 * (`reach`, a writer reach), and « Modifier », which calls `onEdit`. It
 * holds no state.
 */
export class QrOutputComponent extends EnhancedComponent {
	static template = xml`
    <section class="nfc-card qr-output" t-att-aria-label="t('qr.output.ready')">
      <h2 class="nfc-wizard__question" t-esc="t('qr.output.ready')" />
      <img class="qr-output__img" t-att-src="props.dataUrl" t-att-alt="props.summary.label" />
      <p class="qr-output__summary" t-esc="summaryLine" />
      <p class="nfc__hint" t-if="reachLine" t-esc="reachLine" />
      <div class="nfc__actions">
        <button type="button" class="nfc__btn" t-on-click="() => this.props.onEdit()"
                t-esc="t('qr.output.edit')" />
      </div>
    </section>
  `;

	static props = {
		dataUrl: String,
		summary: Object,
		reach: [String, { value: null }],
		onEdit: Function,
	};

	/** "<label> · <size> bytes". */
	get summaryLine(): string {
		const summary: WriteSummary = this.props.summary;
		return `${summary.label} · ${this.t("nfc.gauge.size", { size: summary.size })}`;
	}

	get reachLine(): string | null {
		return qrReachText(this.props.reach as WriterReach | null, this.t);
	}
}
