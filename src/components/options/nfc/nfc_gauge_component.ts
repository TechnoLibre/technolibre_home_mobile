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
      <span t-att-class="{ 'nfc-gauge__line': true, 'nfc-gauge__line--over': !props.gauge.fits }"
            t-esc="fitLine" />
      <span class="nfc-gauge__line" t-if="largestLine" t-esc="largestLine" />
    </section>
  `;

	static props = {
		gauge: { type: Object },
		largest: { type: String, optional: true },
	};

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
	 * The known card too small → the "too large for this card" warning.
	 * Otherwise from the reference chips: all hold it, none does, or the
	 * smallest that holds it and the largest that does not.
	 */
	get fitLine(): string {
		const gauge: Gauge = this.props.gauge;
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
