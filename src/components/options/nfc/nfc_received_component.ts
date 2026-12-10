import { onWillDestroy, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { NfcRecordsViewComponent } from "./nfc_records_view_component";
import type { WireRecord } from "../../../services/nfc/ndef";
import { getNfcSettings } from "../../../services/nfc/nfcSettings";
import { NfcStore } from "../../../services/nfc/nfcStore";
import { takePendingReceived, watchReceived } from "../../../services/nfc/received";

const BREADCRUMBS = [
	{ label: "Options", url: "/options" },
	{ label: "NFC", url: "/options/nfc" },
];

interface NfcReceivedState {
	records: WireRecord[] | null;
	/** History setting, read when the screen opens. */
	history: boolean;
	/** The records shown are saved, or being saved. */
	saved: boolean;
	message: string | null;
}

/**
 * "Card received" screen (route /nfc/received): the records of the card
 * that opened the app, taken once from received.ts at setup, or
 * nfc.received.none when none is pending. While the screen exists, a card
 * touched again replaces the records shown.
 *
 * The records come from outside the app, and a crafted intent from another
 * app can bring them here as well as a card: a banner above them says so
 * (nfc.received.unverified), and they only reach
 * NfcRecordsViewComponent, which renders text (a URI record shows as text
 * and opens nothing; a geographic point opens the map app only on a tap of
 * its button). They leave the screen only on a tap: "Save to history", a
 * record's note or copy action in that view,
 * which puts a text in a note as a plain text entry, or "Add to the
 * phone's Contacts", which opens the Contacts app's editor prefilled and
 * saves nothing there until the user does, or "Create the contact in
 * Odoo", which lists the values it sends and waits for a confirmation,
 * then searches the Odoo application picked for the contact and creates
 * it as a res.partner, online only. "Save to history"
 * shows while the history setting is on, saves the records shown once (uid
 * "", chip "unknown": the launch carries records only), and is offered
 * again when a new card replaces them.
 */
export class NfcReceivedComponent extends EnhancedComponent {
	static template = xml`
    <div id="nfc-received-component">
      <HeadingComponent title="t('heading.nfc_received')" breadcrumbs="breadcrumbs" />
      <t t-if="state.records">
        <p class="nfc-received__unverified" role="note" t-esc="t('nfc.received.unverified')" />
        <section class="nfc__section">
          <NfcRecordsViewComponent records="state.records" />
        </section>
        <div class="nfc__actions" t-if="canOfferSave">
          <button type="button" class="nfc__btn" t-att-disabled="state.saved"
                  t-on-click="saveToHistory" t-esc="t('nfc.received.save')" />
        </div>
        <p class="nfc__message" t-if="state.message" t-esc="state.message" />
      </t>
      <p class="nfc__note" t-else="" t-esc="t('nfc.received.none')" />
    </div>
  `;

	static components = { HeadingComponent, NfcRecordsViewComponent };

	/** Ends the watch on later cards; called when the screen is destroyed. */
	stopWatching: () => void = () => {};

	get breadcrumbs() {
		return BREADCRUMBS;
	}

	/** The Save button shows: history setting on and records to save. */
	get canOfferSave(): boolean {
		const records: WireRecord[] | null = this.state.records;
		return this.state.history && !!records && records.length > 0;
	}

	setup() {
		const records: WireRecord[] | null = takePendingReceived();
		this.state = useState<NfcReceivedState>({
			records,
			history: getNfcSettings().history,
			saved: false,
			message: null,
		});
		this.stopWatching = watchReceived((next) => {
			this.state.records = next;
			this.state.saved = false;
			this.state.message = null;
		});
		onWillDestroy(() => this.stopWatching());
	}

	/**
	 * Adds the records shown to the history, once: the button is disabled
	 * from the tap on, and enabled again only if the write fails. A card
	 * that replaces the records during the write keeps its own state.
	 */
	async saveToHistory(): Promise<void> {
		if (!this.canOfferSave || this.state.saved) return;
		const records: WireRecord[] = this.state.records;
		this.state.saved = true;
		this.state.message = null;
		try {
			await new NfcStore(this.databaseService).addRead({ uid: "", chip: "unknown", records });
		} catch {
			if (this.state.records !== records) return;
			this.state.saved = false;
			this.state.message = this.t("nfc.history.failed");
			return;
		}
		if (this.state.records === records) this.state.message = this.t("nfc.received.saved");
	}
}
