import { Dialog } from "@capacitor/dialog";
import { Share } from "@capacitor/share";
import { Capacitor } from "@capacitor/core";
import { onWillUpdateProps, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import { NoteShare } from "../../../plugins/noteSharePlugin";
import { qrReachText } from "../../../services/card/medium";
import { qrTextOf } from "../../../services/card/qrDecode";
import { hasWifiPasswordIn, maskWifiLines, parseWifi } from "../../../services/card/wifi";
import type { WriterReach } from "../../../services/card/writer";
import { getWriter } from "../../../services/card/writerRegistry";
import { WIFI_PASSWORD_MARKER, recordSecrets, secretNames } from "../../../services/nfc/composer";
import type { WireRecord } from "../../../services/nfc/ndef";
import { NfcStore } from "../../../services/nfc/nfcStore";
import { stageShareData } from "../../../services/share/noteShareFiles";
import { isShareCancelled } from "../../../services/share/shareCancel";
import { composeQrPrintHtml } from "../../../services/share/noteSharePrint";
import type { WriteSummary } from "../nfc/nfc_write_component";
import { QrFullscreenComponent } from "./qr_fullscreen_component";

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
 * - « Partager »: opens a sheet asking « En image QR », « En texte » or
 *   « Annuler » (nothing is shared until one is chosen, and the sheet
 *   closes when `records` or `dataUrl` change). The image is the PNG
 *   written to the share cache (stageShareData), then Android's chooser.
 *   The text is the QR's text (qrTextOf), unavailable when there is none:
 *   a Wi-Fi password in it asks whether to include it (« Leave out »
 *   or a dismissed question empties it, maskWifiLines), any other secret
 *   asks the QR warning; then the chooser. A closed chooser says nothing;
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
 * content title, which a text's first characters can make a secret. The
 * text share is the exception: a Wi-Fi password in its text asks the
 * include / leave out question instead, the QR warning names only the other
 * secrets, and the whole text goes out. One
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
        <button type="button" class="nfc__btn" t-att-disabled="state.busy" t-on-click="() => this.openSheet()"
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
      <div class="card-link" t-if="state.sheet" role="dialog" aria-modal="true" aria-labelledby="qr-share-title">
        <div class="card-link__sheet">
          <h3 class="card-link__title" id="qr-share-title" t-esc="t('card.share.title')" />
          <div class="nfc__actions">
            <button type="button" class="nfc__btn" t-on-click="() => this.closeSheet()" t-esc="t('card.share.cancel')" />
            <button type="button" class="nfc__btn" t-on-click="() => this.shareImage()" t-esc="t('card.share.image')" />
            <button type="button" class="nfc__btn nfc__btn--primary" t-att-disabled="shareText === null"
                    t-on-click="() => this.shareAsText()" t-esc="t('card.share.text')" />
          </div>
        </div>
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
		this.state = useState({ fullscreen: false, busy: false, sheet: false, message: null as string | null });
		onWillUpdateProps((next) => {
			if (next.records !== this.props.records || next.dataUrl !== this.props.dataUrl) this.state.sheet = false;
		});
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

	/** The text the QR code carries, or null when it carries none or `records` cannot be decoded. */
	get shareText(): string | null {
		try {
			return qrTextOf(this.props.records as WireRecord[]);
		} catch {
			return null;
		}
	}

	/** « Partager »: shows the sheet, unless an output is running. */
	openSheet(): void {
		if (!this.state.busy) this.state.sheet = true;
	}

	closeSheet(): void {
		this.state.sheet = false;
	}

	/** « En image QR »: the sheet closes, then the PNG goes to Android's chooser. */
	async shareImage(): Promise<void> {
		this.closeSheet();
		await this.output(this.t("qr.output.share_failed"), async () => {
			const { label } = this.outward;
			const base64 = this.props.dataUrl.slice(this.props.dataUrl.indexOf(",") + 1);
			const uri = await stageShareData(qrShareName(label), base64);
			try {
				await Share.share({ files: [uri], title: label });
			} catch (error) {
				if (isShareCancelled(error)) return;
				throw error;
			}
		});
	}

	/**
	 * « En texte »: the sheet closes, then the QR's text goes to Android's
	 * chooser. A Wi-Fi password in the text asks whether to include it, and
	 * only that question: the QR warning then names the other secrets alone,
	 * and is not asked when there are none. A password held where the text
	 * cannot mask it (inside JSON) stays with the QR warning.
	 */
	async shareAsText(): Promise<void> {
		const original = this.shareText;
		if (original === null) return;
		this.closeSheet();
		let masked = false;
		await this.output(
			this.t("qr.output.share_failed"),
			async () => {
				try {
					await Share.share({
						text: masked ? maskWifiLines(original) : original,
						dialogTitle: this.t("card.share.title"),
					});
				} catch (error) {
					if (isShareCancelled(error)) return;
					throw error;
				}
			},
			async () => {
				let secrets = recordSecrets(this.props.records as WireRecord[]);
				if (hasWifiPasswordIn(original)) {
					secrets = secrets.filter((secret) => secret !== WIFI_PASSWORD_MARKER);
					const { value } = await Dialog.confirm({
						title: this.t("card.wifi.include_title"),
						message: this.wifiQuestion(original),
						okButtonTitle: this.t("card.wifi.include_yes"),
						cancelButtonTitle: this.t("card.wifi.include_no"),
					});
					masked = value !== true;
				}
				return this.confirmNamed(secrets);
			},
		);
	}

	/** The include question: it names the network when the whole text is one Wi-Fi network. */
	private wifiQuestion(text: string): string {
		const ssid = parseWifi(text)?.config.ssid;
		return ssid && /^\s*WIFI:/i.test(text) && text.trim().split("\n").length === 1
			? this.t("card.wifi.include_message", { ssid })
			: this.t("card.wifi.include_message_text");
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
		return this.confirmNamed(recordSecrets(this.props.records as WireRecord[]));
	}

	/** True when `secrets` is empty, or the user accepts the QR warning naming them. */
	private async confirmNamed(secrets: string[]): Promise<boolean> {
		if (secrets.length === 0) return true;
		const { value } = await Dialog.confirm({
			title: this.t("qr.secret_title"),
			message: this.t("qr.secret_warning", { keys: secretNames(secrets, this.t("card.wifi.secret")) }),
		});
		return value;
	}

	/**
	 * Runs one output at a time, busy from its question on, once `confirm`
	 * (the QR warning by default) accepts; a failure is logged and shown as
	 * `failed`.
	 */
	private async output(
		failed: string,
		run: () => Promise<void>,
		confirm: () => Promise<boolean> = () => this.confirmSecrets(),
	): Promise<void> {
		if (this.state.busy) return;
		this.state.busy = true;
		this.state.message = null;
		try {
			if (!(await confirm())) return;
			await run();
		} catch (error) {
			console.warn("[qr] output failed:", error);
			this.state.message = failed;
		} finally {
			this.state.busy = false;
		}
	}
}
