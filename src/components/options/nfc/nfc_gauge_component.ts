import { xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import type { Gauge } from "../../../services/nfc/gauge";

/**
 * Step-2 size gauge: the bytes the message takes, a bar scaled on
 * `gauge.maxSize` (the card read, or the reference chip while none is
 * known), and one line saying which reference chips hold the message. A
 * known card that is too small turns the bar red and replaces that line
 * with the "too large for this card" warning. `largest`, the label of the
 * part that takes the most bytes, is named once the smallest chip no
 * longer holds the message.
 *
 * With `medium` "qr" the chips are the QR versions of `qrGaugeOf`: one row
 * per version, marked when it holds the text, and the chip line only for
 * a text too large for any of them.
 */
export class NfcGaugeComponent extends EnhancedComponent {
	static template = xml`
    <section class="nfc-card nfc-gauge" t-att-aria-label="t('nfc.gauge.title')">
      <div class="nfc-gauge__head">
        <span class="nfc-gauge__title" t-esc="t('nfc.gauge.title')" />
        <span class="nfc-gauge__size" t-esc="sizeLine" />
      </div>
      <div class="nfc-gauge__track">
        <div t-att-class="{ 'nfc-gauge__bar': true, 'nfc-gauge__bar--over': !props.gauge.fits }"
             t-att-style="'width: ' + barWidth + '%'" />
      </div>
      <ul class="nfc-gauge__tiers" t-if="tierRows.length">
        <t t-foreach="tierRows" t-as="row" t-key="row.chip">
          <li t-att-class="{ 'nfc-gauge__tier': true, 'nfc-gauge__tier--off': !row.fits }">
            <span class="nfc-gauge__tier-mark" t-esc="row.fits ? '✓' : '✕'" />
            <span class="nfc-gauge__tier-label" t-esc="row.label" />
            <span class="nfc-gauge__tier-size" t-esc="t('nfc.size_short', { size: row.capacity })" />
          </li>
        </t>
      </ul>
      <span t-if="fitLine" t-att-class="{ 'nfc-gauge__line': true, 'nfc-gauge__line--over': !props.gauge.fits }"
            t-esc="fitLine" />
      <span class="nfc-gauge__line" t-if="largestLine" t-esc="largestLine" />
    </section>
  `;

	static props = {
		gauge: { type: Object },
		largest: { type: String, optional: true },
		/** "nfc" (default) or "qr". */
		medium: { type: String, optional: true },
	};

	get isQr(): boolean {
		return this.props.medium === "qr";
	}

	/** In QR, the versions by capacity, each with its label and whether it holds the text; empty in NFC. */
	get tierRows(): { chip: string; label: string; capacity: number; fits: boolean }[] {
		if (!this.isQr) return [];
		return this.chipsBySize.map((c) => ({ chip: c.chip, label: this.tierLabel(c.chip), capacity: c.capacity, fits: c.fits }));
	}

	tierLabel(chip: string): string {
		switch (chip) {
			case "v10":
				return this.t("qr.gauge.v10");
			case "v15":
				return this.t("qr.gauge.v15");
			case "v20":
				return this.t("qr.gauge.v20");
			default:
				return this.t("qr.gauge.v25");
		}
	}

	/** Bytes against the card capacity when a card is known, bytes alone otherwise. */
	get sizeLine(): string {
		const gauge: Gauge = this.props.gauge;
		return gauge.known
			? this.t("nfc.gauge.size_of", { size: gauge.size, max: gauge.maxSize })
			: this.t("nfc.gauge.size", { size: gauge.size });
	}

	/** Bar width in percent of `maxSize`, capped at 100. */
	get barWidth(): number {
		const gauge: Gauge = this.props.gauge;
		if (gauge.maxSize <= 0) return 100;
		return Math.min(100, (gauge.size * 100) / gauge.maxSize);
	}

	/**
	 * In QR: "too large for a QR code" when no version holds the text, else
	 * no line. In NFC, the known card too small → the "too large for this
	 * card" warning. Otherwise from the reference chips: all hold it, none
	 * does, or the smallest that holds it and the largest that does not.
	 */
	get fitLine(): string {
		const gauge: Gauge = this.props.gauge;
		if (this.isQr) return gauge.fits ? "" : this.t("qr.gauge.too_big");
		if (gauge.known && !gauge.fits) return this.t("nfc.write.too_large");
		const chips = this.chipsBySize;
		const fitting = chips.filter((c) => c.fits);
		if (fitting.length === chips.length) return this.t("nfc.gauge.fits_all");
		if (fitting.length === 0) return this.t("nfc.gauge.fits_none");
		const smaller = chips.filter((c) => !c.fits);
		const tooSmall = smaller[smaller.length - 1];
		return this.t("nfc.gauge.fits_from", {
			chip: fitting[0].chip,
			smaller: tooSmall.chip,
			capacity: tooSmall.capacity,
		});
	}

	/** Names `largest` when the smallest reference chip does not hold the message; `""` otherwise. */
	get largestLine(): string {
		const largest: string | undefined = this.props.largest;
		const smallest = this.chipsBySize[0];
		if (!largest || !smallest || smallest.fits) return "";
		return this.t("nfc.gauge.largest", { part: largest });
	}

	/** The reference chips, smallest capacity first. */
	get chipsBySize(): Gauge["chips"] {
		const gauge: Gauge = this.props.gauge;
		return [...gauge.chips].sort((a, b) => a.capacity - b.capacity);
	}
}
