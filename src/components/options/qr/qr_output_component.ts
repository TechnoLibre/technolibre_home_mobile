import { Dialog } from "@capacitor/dialog";
import { Share } from "@capacitor/share";
import { Capacitor } from "@capacitor/core";
import { useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import { NOTE_SHARE_CANCELLED, NoteShare } from "../../../plugins/noteSharePlugin";
import { qrReachText } from "../../../services/card/medium";
import type { WriterReach } from "../../../services/card/writer";
import { getWriter } from "../../../services/card/writerRegistry";
import { recordSecrets, secretNames } from "../../../services/nfc/composer";
import type { WireRecord } from "../../../services/nfc/ndef";
import { NfcStore } from "../../../services/nfc/nfcStore";
import { stageShareData } from "../../../services/share/noteShareFiles";
import { composeQrPrintHtml } from "../../../services/share/noteSharePrint";
import type { WriteSummary } from "../nfc/nfc_write_component";
import { QrFullscreenComponent } from "./qr_fullscreen_component";

/** The message of the rejection Share.share gives when the chooser is closed. */
const SHARE_CANCELED = "Share canceled";

/** Longest title part of a shared file name, in code points. */
const MAX_SHARE_TITLE = 40;

/**
 * Writers whose title never comes from a secret, kept on the outputs even
 * when the content holds one: the Wi-Fi title is the network name, never
 * its password.
 */
const SAFE_TITLE_WRITERS = new Set(["wifi"]);

/** The words a QR code goes out under: on its print, its file and its share. */
export interface QrOutwardLabels {
	/** The writer label: the print heading. */
	heading: string;
	/** The content title (the SSID for Wi-Fi): the print caption; "" for none. */
	caption: string;
	/** "<heading> · <caption>", or the heading alone: file name, share and print job title. */
	label: string;
}

/**
 * The file name of a shared QR code: "qr-<title>.png", where the title
 * keeps its letters and digits, each run of other characters becomes one
 * "-", and the result is cut to MAX_SHARE_TITLE code points (never half a
 * surrogate pair) and trimmed of "-". A title with nothing left gives
 * "qr-code.png".
 */
export function qrShareName(title: string): string {
	const runs = title.replace(/[^\p{L}\p{N}]+/gu, "-");
	const kept = Array.from(runs).slice(0, MAX_SHARE_TITLE).join("").replace(/^-+|-+$/g, "");
	return kept === "" ? "qr-code.png" : `qr-${kept}.png`;
}

/**
 * The QR code made: the PNG of `dataUrl` (an `<img>`, never injected
 * markup), the summary label with its size, the line naming who reads it
 * (`reach`, a writer reach), and its outputs:
 * - « Plein écran »: QrFullscreenComponent, which asks nothing;
 * - « Partager »: the PNG written to the share cache (stageShareData),
 *   then Android's chooser; a closed chooser says nothing;
 * - « Imprimer »: the document of composeQrPrintHtml, the writer label as
 *   heading and the content title as caption, through NoteShare.print;
 * - « Enregistrer comme modèle » (only with the `templates` setting on): a
 *   QR template of `records` under a name asked;
 * - « Sur une carte NFC », shown only on a native platform, where the
 *   NFC screen can write (`nfcWritable`), and on only when the summary
 *   holds exactly one content (`items`), which calls `onToNfc`;
 * - « Modifier », which calls `onEdit`.
 * Share, print and template first look for secrets in `records`
 * (recordSecrets): when there are any, they go on only once the user
 * accepts the QR warning, and the words they send out (outward) drop the
 * content title, which a text's first characters can make a secret. One
 * output runs at a time: a second tap while one asks or works does nothing.
 */
export class QrOutputComponent extends EnhancedComponent {
	static template = xml`
    <section class="nfc-card nfc-palette qr-output" t-att-aria-label="t('qr.output.ready')">
      <h2 class="nfc-wizard__question" t-esc="t('qr.output.ready')" />
      <img class="qr-output__img" t-att-src="props.dataUrl" t-att-alt="props.summary.label" />
      <p class="qr-output__summary" t-esc="summaryLine" />
      <p class="nfc__hint" t-if="reachLine" t-esc="reachLine" />
      <div class="nfc__actions">
        <button type="button" class="nfc__btn nfc__btn--primary" t-on-click="() => this.openFullscreen()"
                t-esc="t('qr.output.fullscreen')" />
        <button type="button" class="nfc__btn" t-att-disabled="state.busy" t-on-click="() => this.share()"
                t-esc="t('qr.output.share')" />
        <button type="button" class="nfc__btn" t-att-disabled="state.busy" t-on-click="() => this.print()"
                t-esc="t('qr.output.print')" />
        <button type="button" class="nfc__btn" t-if="props.settings.templates" t-att-disabled="state.busy"
                t-on-click="() => this.saveTemplate()" t-esc="t('qr.output.save_template')" />
        <button type="button" class="nfc__btn" t-if="nfcWritable" t-att-disabled="!oneContent" t-on-click="() => this.toNfc()"
                t-esc="t('qr.output.to_nfc')" />
        <button type="button" class="nfc__btn" t-on-click="() => this.props.onEdit()"
                t-esc="t('qr.output.edit')" />
      </div>
      <p class="nfc__message" role="alert" t-if="state.message" t-esc="state.message" />
      <QrFullscreenComponent t-if="state.fullscreen" dataUrl="props.dataUrl" title="props.summary.label"
                             onClose.bind="closeFullscreen" />
    </section>
  `;

	static components = { QrFullscreenComponent };

	static props = {
		dataUrl: String,
		summary: Object,
		reach: [String, { value: null }],
		records: Array,
		settings: Object,
		onEdit: Function,
		onToNfc: Function,
	};

	/** The NFC screen can write here: it takes a handoff only on a native platform. */
	nfcWritable = Capacitor.isNativePlatform();

	setup() {
		this.state = useState({ fullscreen: false, busy: false, message: null as string | null });
	}

	get summary(): WriteSummary {
		return this.props.summary;
	}

	/** The summary holds exactly one content: a card can be written from it. */
	get oneContent(): boolean {
		return this.summary.items?.length === 1;
	}

	/** « Sur une carte NFC » was tapped: the output is leaving, a second tap does nothing. */
	private leaving = false;

	/** « Sur une carte NFC »: onToNfc once, only while nfcWritable and oneContent hold. */
	toNfc(): void {
		if (this.leaving || !this.nfcWritable || !this.oneContent) return;
		this.leaving = true;
		this.props.onToNfc();
	}

	/** "<label> · <size> bytes". */
	get summaryLine(): string {
		return `${this.summary.label} · ${this.t("nfc.gauge.size", { size: this.summary.size })}`;
	}

	get reachLine(): string | null {
		return qrReachText(this.props.reach as WriterReach | null, this.t);
	}

	/**
	 * The words the QR code goes out under, from its first content's writer:
	 * the title is left out when `records` hold a secret, unless the writer's
	 * title never comes from one (SAFE_TITLE_WRITERS). Without a writer, the
	 * screen's heading.
	 */
	get outward(): QrOutwardLabels {
		const first = this.summary.items?.[0];
		const writer = first ? getWriter(first.writerId) : undefined;
		if (!writer || !first) {
			const heading = this.t("heading.qr");
			return { heading, caption: "", label: heading };
		}
		const heading = this.t(writer.labelKey);
		const secret = recordSecrets(this.props.records as WireRecord[]).length > 0;
		const caption = secret && !SAFE_TITLE_WRITERS.has(writer.id) ? "" : writer.title(first.draft, this.t).trim();
		return { heading, caption, label: caption ? `${heading} · ${caption}` : heading };
	}

	openFullscreen(): void {
		this.state.fullscreen = true;
	}

	closeFullscreen(): void {
		this.state.fullscreen = false;
	}

	/** Writes the PNG to the share cache and opens Android's chooser with it. */
	async share(): Promise<void> {
		await this.output(this.t("qr.output.share_failed"), async () => {
			const { label } = this.outward;
			const base64 = this.props.dataUrl.slice(this.props.dataUrl.indexOf(",") + 1);
			const uri = await stageShareData(qrShareName(label), base64);
			try {
				await Share.share({ files: [uri], title: label });
			} catch (error: any) {
				const message = String(error?.message ?? error);
				if (error?.code === NOTE_SHARE_CANCELLED || message === SHARE_CANCELED) return;
				throw error;
			}
		});
	}

	/** Prints the QR code at 8 cm under the writer label, the content title below. */
	async print(): Promise<void> {
		await this.output(this.t("qr.output.print_failed"), async () => {
			const { heading, caption, label } = this.outward;
			const html = composeQrPrintHtml(heading, caption, this.props.dataUrl, getCurrentLocale());
			await NoteShare.print({ html, title: label });
		});
	}

	/** A name, then a QR template holding `records`. */
	async saveTemplate(): Promise<void> {
		if (this.state.busy) return;
		this.state.busy = true;
		this.state.message = null;
		try {
			if (!(await this.confirmSecrets())) return;
			const { value, cancelled } = await Dialog.prompt({
				title: this.t("nfc.template.title"),
				message: this.t("nfc.template.name"),
				inputText: "",
			});
			const name = cancelled ? "" : (value ?? "").trim();
			if (!name) return;
			try {
				await new NfcStore(this.databaseService).saveTemplate(name, this.props.records, undefined, "qr");
			} catch (error) {
				console.warn("[qr] template not saved:", error);
				this.state.message = this.t("nfc.template.failed");
				return;
			}
			this.state.message = this.t("nfc.template.saved", { name });
		} finally {
			this.state.busy = false;
		}
	}

	/** True when `records` hold no secret, or the user accepts the QR warning. */
	private async confirmSecrets(): Promise<boolean> {
		const secrets = recordSecrets(this.props.records as WireRecord[]);
		if (secrets.length === 0) return true;
		const { value } = await Dialog.confirm({
			title: this.t("qr.secret_title"),
			message: this.t("qr.secret_warning", { keys: secretNames(secrets, this.t("card.wifi.secret")) }),
		});
		return value;
	}

	/**
	 * Runs one output at a time, busy from the secret question on, once the
	 * secrets are accepted; a failure is logged and shown as `failed`.
	 */
	private async output(failed: string, run: () => Promise<void>): Promise<void> {
		if (this.state.busy) return;
		this.state.busy = true;
		this.state.message = null;
		try {
			if (!(await this.confirmSecrets())) return;
			await run();
		} catch (error) {
			console.warn("[qr] output failed:", error);
			this.state.message = failed;
		} finally {
			this.state.busy = false;
		}
	}
}
