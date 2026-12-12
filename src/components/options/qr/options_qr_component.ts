import { onWillDestroy, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import type { Medium } from "../../../services/card/content";
import { putHandoff, takeHandoff } from "../../../services/card/handoff";
import type { CardHandoff } from "../../../services/card/handoff";
import { utf8Length } from "../../../services/card/qrCapacity";
import { renderQr } from "../../../services/card/qrImage";
import type { WriterReach } from "../../../services/card/writer";
import { getWriter } from "../../../services/card/writerRegistry";
import type { WireRecord } from "../../../services/nfc/ndef";
import { getNfcSettings } from "../../../services/nfc/nfcSettings";
import type { NfcSettings } from "../../../services/nfc/nfcSettings";
import { NfcStore } from "../../../services/nfc/nfcStore";
import { HeadingComponent } from "../../heading/heading_component";
import { NfcHistoryComponent } from "../nfc/nfc_history_component";
import { NfcWriteComponent } from "../nfc/nfc_write_component";
import type { WriteSummary } from "../nfc/nfc_write_component";
import { QrOutputComponent } from "./qr_output_component";
import { QrReadPanelComponent } from "./qr_read_panel_component";

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

export type QrPanel = "read" | "generate" | "history";

/** The QR code made, as the output shows it. */
export interface QrOutput {
	dataUrl: string;
	summary: WriteSummary;
	reach: WriterReach | null;
	/** The records of the QR text, as the history and a template keep them. */
	records: WireRecord[];
}

interface OptionsQrState {
	panel: QrPanel;
	/** The NFC switches, shared with QR codes: `history` keeps QR reads too. */
	settings: NfcSettings;
	/** Bumped after a read is stored, so a history shown reloads. */
	historyRevision: number;
	/** Bumped after the history saves a template, so the wizard reloads them. */
	templatesRevision: number;
	/** Contents handed to the wizard (a history row), until it applies them. */
	handoff: CardHandoff | null;
	/** The Générer tab was opened once: its wizard is mounted from then on. */
	generateOpened: boolean;
	/** The image of the last "Show the QR code" is being drawn. */
	rendering: boolean;
	output: QrOutput | null;
	/** The contents of the last QR code made, as copies, for another medium. */
	items: { writerId: string; draft: unknown }[];
	message: string | null;
}

/**
 * QR code screen: tabs in the style of the NFC tool (`nfc-write__segment`),
 * without its NFC adapter checks. A panel stays mounted, hidden, while
 * another tab shows, so the last QR read and the wizard's contents survive
 * a switch; the Générer panel is mounted the first time it opens.
 *
 * Générer is the shared write wizard in QR (`medium` "qr"). Its "Show the
 * QR code" draws the PNG (renderQr) and shows it in QrOutputComponent while
 * the wizard stays mounted behind it, hidden, so « Modifier » finds the
 * same contents. With the history switch on, each QR code drawn adds one
 * history row of origin "made"; what the output does with it afterwards
 * (full screen, share, print) adds none.
 *
 * Historique, with the history switch on, is the history both screens
 * share (NfcHistoryComponent). A row re-emitted to QR, from it or handed by
 * the NFC screen (takeHandoff at setup), opens Générer: one that carries a
 * text to show (`show`) draws it into the output as it is, without a new
 * history row, its items left in the wizard behind for « Modifier »; any
 * other goes to the wizard. A row re-emitted to NFC goes to the NFC screen
 * through putHandoff.
 *
 * « Sur une carte NFC » on the output hands a copy of `items`, the QR
 * code's one content, to the NFC screen (putHandoff "nfc"), which opens on
 * its write panel; off a native platform, where the NFC screen never takes
 * it, nothing is handed (a pending Wi-Fi password would stay in memory).
 */
export class OptionsQrComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-qr-component">
      <HeadingComponent title="t('heading.qr')" breadcrumbs="breadcrumbs" />

      <div class="nfc-write__segments nfc__panels" role="tablist">
        <button type="button" role="tab" class="nfc-write__segment"
                t-att-class="{ 'nfc-write__segment--on': state.panel === 'read' }"
                t-att-aria-selected="state.panel === 'read' ? 'true' : 'false'"
                t-on-click="() => this.state.panel = 'read'" t-esc="t('qr.tab.read')" />
        <button type="button" role="tab" class="nfc-write__segment"
                t-att-class="{ 'nfc-write__segment--on': state.panel === 'generate' }"
                t-att-aria-selected="state.panel === 'generate' ? 'true' : 'false'"
                t-on-click="openGenerate" t-esc="t('qr.tab.generate')" />
        <button type="button" role="tab" class="nfc-write__segment" t-if="state.settings.history"
                t-att-class="{ 'nfc-write__segment--on': state.panel === 'history' }"
                t-att-aria-selected="state.panel === 'history' ? 'true' : 'false'"
                t-on-click="() => this.state.panel = 'history'" t-esc="t('qr.tab.history')" />
      </div>

      <div t-att-class="{ 'nfc__hidden': state.panel !== 'read' }">
        <QrReadPanelComponent settings="state.settings" onStored.bind="onStored" onReemit.bind="onReemit" />
      </div>

      <div t-if="state.generateOpened" t-att-class="{ 'nfc__hidden': state.panel !== 'generate' }">
        <div t-att-class="{ 'nfc__hidden': !!state.output }">
          <NfcWriteComponent medium="'qr'" lastTag="null" settings="state.settings"
                             busy="state.rendering" onWrite.bind="onGenerate"
                             templatesRevision="state.templatesRevision"
                             handoff="state.handoff" onHandoffTaken.bind="onHandoffTaken" />
        </div>
        <p class="nfc__message" role="alert" t-if="state.message" t-esc="state.message" />
        <QrOutputComponent t-if="state.output" dataUrl="state.output.dataUrl"
                           summary="state.output.summary" reach="state.output.reach"
                           records="state.output.records" settings="state.settings"
                           onEdit.bind="onEdit" onToNfc.bind="onToNfc" />
      </div>

      <NfcHistoryComponent t-if="state.panel === 'history'" settings="state.settings" busy="false"
                           revision="state.historyRevision" screen="'qr'" onReemit.bind="onReemit"
                           onTemplateSaved.bind="onTemplateSaved" />
    </div>
  `;

	static components = { HeadingComponent, NfcHistoryComponent, NfcWriteComponent, QrOutputComponent, QrReadPanelComponent };

	get breadcrumbs() {
		return BREADCRUMBS;
	}

	/** The screen is being destroyed: a drawing that ends later is ignored. */
	private destroyed = false;

	setup() {
		onWillDestroy(() => {
			this.destroyed = true;
		});
		this.state = useState<OptionsQrState>({
			panel: "read",
			settings: getNfcSettings(),
			historyRevision: 0,
			templatesRevision: 0,
			handoff: null,
			generateOpened: false,
			rendering: false,
			output: null,
			items: [],
			message: null,
		});
		const handoff = takeHandoff("qr");
		if (handoff) void this.onReemit(handoff, "qr");
	}

	/**
	 * A history row re-emitted. To QR: Générer opens; a handoff with a text
	 * to show and not masked is drawn (showHandoff), any other is handed to
	 * the wizard. To NFC: kept for the NFC screen, which opens.
	 */
	async onReemit(h: CardHandoff, target: Medium): Promise<void> {
		if (target !== "qr") {
			putHandoff(target, h);
			this.navigate("/options/nfc");
			return;
		}
		this.openGenerate();
		this.state.message = null;
		if (h.show && !h.masked) {
			await this.showHandoff(h, h.show);
			return;
		}
		this.state.output = null;
		this.state.handoff = h;
	}

	/**
	 * Draws `show.text` as it is and shows it in the output, its summary
	 * holding the text and the handoff's items, its template button saving
	 * `show.records`; no history row is added. The items, when there are
	 * any, go to the wizard behind it for « Modifier ». An image that cannot
	 * be drawn leaves the wizard with a message. Nothing starts while an
	 * image is being drawn, and a drawing that ends after the screen is
	 * destroyed changes nothing.
	 */
	private async showHandoff(h: CardHandoff, show: NonNullable<CardHandoff["show"]>): Promise<void> {
		if (this.state.rendering) return;
		if (h.items.length > 0) this.state.handoff = { items: h.items, masked: false };
		this.state.output = null;
		this.state.rendering = true;
		try {
			const result = await renderQr(show.text);
			if (this.destroyed) return;
			if (!result.ok) {
				this.state.message = this.t("qr.error.too_dense");
				return;
			}
			const first = h.items[0];
			const writer = first ? getWriter(first.writerId) : undefined;
			this.state.items = h.items;
			this.state.output = {
				dataUrl: result.dataUrl,
				summary: { label: show.label, size: utf8Length(show.text), text: show.text, items: h.items },
				reach: writer && first ? writer.reach(first.draft, "qr") : null,
				records: show.records,
			};
		} catch (error) {
			if (this.destroyed) return;
			console.warn("[qr] renderQr failed:", error);
			this.state.message = this.t("qr.error.render_failed");
		} finally {
			if (!this.destroyed) this.state.rendering = false;
		}
	}

	/** The wizard applied the handoff: it is not handed over again. */
	onHandoffTaken(): void {
		this.state.handoff = null;
	}

	onTemplateSaved(): void {
		this.state.templatesRevision++;
	}

	onStored(): void {
		this.state.historyRevision++;
	}

	openGenerate(): void {
		this.state.generateOpened = true;
		this.state.panel = "generate";
	}

	/**
	 * "Show the QR code": draws the PNG of `summary.text` and shows it, the
	 * reach being the first content's in QR; keeps `summary.items`, then
	 * stores the history row (storeMade). A text too dense, or an image that
	 * cannot be drawn, leaves the wizard with a message and stores nothing.
	 * The wizard's `busy` holds its button while the image is drawn.
	 */
	async onGenerate(records: WireRecord[], summary: WriteSummary): Promise<void> {
		if (this.state.rendering) return;
		this.state.rendering = true;
		this.state.message = null;
		try {
			const result = await renderQr(summary.text ?? "");
			if (!result.ok) {
				this.state.message = this.t("qr.error.too_dense");
				return;
			}
			const items = summary.items ?? [];
			const first = items[0];
			const writer = first ? getWriter(first.writerId) : undefined;
			this.state.items = items;
			this.state.output = {
				dataUrl: result.dataUrl,
				summary,
				reach: writer && first ? writer.reach(first.draft, "qr") : null,
				records,
			};
			await this.storeMade(records);
		} catch (error) {
			console.warn("[qr] renderQr failed:", error);
			this.state.message = this.t("qr.error.render_failed");
		} finally {
			this.state.rendering = false;
		}
	}

	/**
	 * With the history switch on, one row of the QR code made, its secrets
	 * masked by NfcStore.addRead; a row that cannot be stored leaves the QR
	 * code shown, with a message.
	 */
	private async storeMade(records: WireRecord[]): Promise<void> {
		if (!this.state.settings.history) return;
		try {
			await new NfcStore(this.databaseService).addRead({ uid: "", chip: "qr", records, medium: "qr", origin: "made" });
			this.state.historyRevision++;
		} catch (error) {
			console.warn("[qr] made QR code not stored:", error);
			this.state.message = this.t("qr.output.history_failed");
		}
	}

	/** « Sur une carte NFC » was taken: the screen is leaving for NFC, a second call does nothing. */
	private leavingToNfc = false;

	/** « Sur une carte NFC »: a JSON copy of the items of the QR code shown to the NFC wizard, which opens, once. */
	onToNfc(): void {
		if (this.leavingToNfc || !Capacitor.isNativePlatform()) return;
		this.leavingToNfc = true;
		putHandoff("nfc", { items: JSON.parse(JSON.stringify(this.state.items)), masked: false });
		this.navigate("/options/nfc");
	}

	/** « Modifier »: back to the wizard, whose contents never left. */
	onEdit(): void {
		this.state.output = null;
		this.state.message = null;
	}
}
