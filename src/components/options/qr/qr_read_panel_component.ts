import { useState, xml } from "@odoo/owl";
import { Camera, MediaTypeSelection } from "@capacitor/camera";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { t } from "../../../i18n";
import {
	QrScanPermissionError,
	decodeQrImage,
	openQrScanSettings,
	qrReadAvailable,
	scanQrCode,
} from "../../../plugins/qrScanPlugin";
import { mediaPlayerAvailable } from "../../../plugins/mediaPlayerPlugin";
import { qrContent, qrRecords } from "../../../services/card/qrDecode";
import type { PlayOutcome } from "../../../services/media/mediaPlayerService";
import type { WireRecord } from "../../../services/nfc/ndef";
import { NfcStore } from "../../../services/nfc/nfcStore";
import { NfcRecordsViewComponent, tagOutcomeText } from "../nfc/nfc_records_view_component";

/**
 * The code Camera.chooseFromGallery rejects with when the picker is closed
 * without a choice (CHOOSE_MULTIMEDIA_CANCELLED_ERROR of the plugin's
 * Android flow); every other code is a failure.
 */
export const GALLERY_CANCELLED = "OS-PLUG-CAMR-0020";

/** The message key of a scan that failed. */
export type ScanErrorKey = "qr.scan.camera_denied" | "qr.scan.camera_blocked" | "qr.scan.unavailable";

/**
 * The message of a scan error: a camera permission refused once
 * ("camera_denied") or refused for good, which only the app's settings
 * grant again ("camera_blocked"); anything else reads as a scanner that
 * cannot run ("unavailable").
 */
export function scanErrorKey(e: unknown): ScanErrorKey {
	if (e instanceof QrScanPermissionError) return e.blocked ? "qr.scan.camera_blocked" : "qr.scan.camera_denied";
	return "qr.scan.unavailable";
}

/** The text of each ScanErrorKey. */
const SCAN_ERROR_TEXT: Record<ScanErrorKey, () => string> = {
	"qr.scan.camera_denied": () => t("qr.scan.camera_denied"),
	"qr.scan.camera_blocked": () => t("qr.scan.camera_blocked"),
	"qr.scan.unavailable": () => t("qr.scan.unavailable"),
};

interface QrReadState {
	/** True while a scan or an image runs; further taps are ignored. */
	busy: boolean;
	/** The outcome line under the buttons, or null. */
	message: string | null;
	/** True after a scan refused for good: the app settings button shows. */
	blocked: boolean;
	/** The record of the last QR code read (qrRecords), or null. */
	last: WireRecord[] | null;
	/** What the media tag of the last QR code read did (tagOutcomeText), or null. */
	media: { text: string; ok: boolean } | null;
}

/**
 * The « Read » panel of the QR screen: a live scan (scanQrCode) or a QR
 * code from an image of the gallery (decodeQrImage), both native, so on
 * web the panel only says that reading needs the Android app. The text
 * read becomes one record (qrRecords) shown in the shared records view,
 * with the actions of a card read. When the history switch is on, the read
 * is stored as a QR read (NfcStore.addRead masks its secrets), then
 * onStored is called. A cancelled scan or a closed picker says nothing.
 *
 * A QR code that holds a media tag (qrContent gives "media"), scanned or
 * read from an image, runs its action at once where the player exists
 * (mediaPlayerAvailable), through MediaPlayerService.tagAction, the
 * native path a tag touched outside the app takes: the scan or the image
 * picked is the person's gesture, as touching a tag is. The outcome shows
 * in #qr-media-result; the records view under it keeps its own « Run »,
 * which runs the action again.
 */
export class QrReadPanelComponent extends EnhancedComponent {
	static template = xml`
    <div class="qr-read">
      <t t-if="available">
        <div class="nfc__actions qr-read__actions">
          <button type="button" class="nfc__btn nfc__btn--primary" t-att-disabled="state.busy"
                  t-on-click="onScan">📷 <t t-esc="t('qr.scan.action')" /></button>
          <button type="button" class="nfc__btn" t-att-disabled="state.busy"
                  t-on-click="onImage">🖼 <t t-esc="t('qr.image.action')" /></button>
        </div>
        <p class="nfc__message" role="status" t-if="state.message" t-esc="state.message" />
        <div class="nfc__actions" t-if="state.blocked">
          <button type="button" class="nfc__btn" t-on-click="onOpenSettings" t-esc="t('qr.scan.open_settings')" />
        </div>
      </t>
      <p class="nfc__note" t-else="" t-esc="t('qr.web.generate_only')" />

      <section class="nfc__card" t-if="state.last" t-att-aria-label="t('qr.read.last')">
        <h2 class="nfc__card-title" t-esc="t('qr.read.last')" />
        <p id="qr-media-result" role="status" t-if="state.media"
           t-att-class="state.media.ok ? 'nfc__message' : 'nfc-records__error'" t-esc="state.media.text" />
        <NfcRecordsViewComponent records="state.last" medium="'qr'" onReemit="props.onReemit" />
      </section>
    </div>
  `;

	static components = { NfcRecordsViewComponent };

	static props = {
		settings: { type: Object },
		onStored: { type: Function },
		onReemit: { type: Function, optional: true },
	};

	/** Whether this platform reads QR codes (qrReadAvailable), fixed at setup. */
	available = false;

	setup() {
		this.available = qrReadAvailable();
		this.state = useState<QrReadState>({ busy: false, message: null, blocked: false, last: null, media: null });
	}

	/** Scans one QR code; a cancel says nothing, an error says why. */
	async onScan(): Promise<void> {
		if (this.state.busy) return;
		this.start();
		try {
			const text = await scanQrCode();
			if (text !== null) await this.show(text);
		} catch (e) {
			const key = scanErrorKey(e);
			this.state.message = SCAN_ERROR_TEXT[key]();
			this.state.blocked = key === "qr.scan.camera_blocked";
		} finally {
			this.state.busy = false;
		}
	}

	/**
	 * Reads the QR code of one image picked in the gallery. A picker closed
	 * without a choice (GALLERY_CANCELLED), or one that gives no file, says
	 * nothing; an image without a QR code says so; a picker that fails or an
	 * image that cannot be decoded says the image could not be read. Every
	 * rejection goes to the console.
	 */
	async onImage(): Promise<void> {
		if (this.state.busy) return;
		this.start();
		try {
			let uri: string | undefined;
			try {
				const { results } = await Camera.chooseFromGallery({ mediaType: MediaTypeSelection.Photo, limit: 1 });
				uri = results[0]?.uri;
			} catch (e) {
				console.warn("[qr] gallery:", e);
				if ((e as { code?: unknown } | null)?.code !== GALLERY_CANCELLED) {
					this.state.message = this.t("qr.image.failed");
				}
				return;
			}
			if (!uri) return;
			let text: string | null;
			try {
				text = await decodeQrImage(uri);
			} catch (e) {
				console.warn("[qr] image not decoded:", e);
				this.state.message = this.t("qr.image.failed");
				return;
			}
			if (text === null) this.state.message = this.t("qr.image.none");
			else await this.show(text);
		} finally {
			this.state.busy = false;
		}
	}

	/** Opens this app's page of the system settings, where the camera is allowed again. */
	async onOpenSettings(): Promise<void> {
		try {
			await openQrScanSettings();
		} catch (e) {
			console.warn("[qr] app settings not opened:", e);
		}
	}

	/** Marks a scan or an image as running and clears the last outcome. */
	private start(): void {
		this.state.busy = true;
		this.state.message = null;
		this.state.blocked = false;
	}

	/**
	 * Shows the QR text read as its record and runs a media tag's action
	 * (runMediaTag); meanwhile, when the history is on, stores the read as a
	 * QR read and calls onStored; a refused write says so. Resolves once
	 * both are done, so the panel stays busy while the player answers.
	 */
	private async show(text: string): Promise<void> {
		const records = qrRecords(text);
		this.state.last = records;
		this.state.media = null;
		const run = this.runMediaTag(text);
		if (this.props.settings.history) {
			try {
				await new NfcStore(this.databaseService).addRead({ uid: "", chip: "qr", records, medium: "qr", origin: "read" });
				this.props.onStored();
			} catch (e) {
				console.warn("[qr] read not stored:", e);
				this.state.message = this.t("nfc.history_failed");
			}
		}
		await run;
	}

	/**
	 * Hands a media tag's text to the player and keeps what it did in
	 * state.media; any other text, or a platform without the player, runs
	 * nothing.
	 */
	private async runMediaTag(text: string): Promise<void> {
		if (qrContent(text).kind !== "media" || !mediaPlayerAvailable()) return;
		let outcome: PlayOutcome;
		try {
			outcome = await this.mediaPlayer.tagAction(text);
		} catch (e) {
			console.warn("[qr] media tag not run:", e instanceof Error ? e.name : typeof e);
			outcome = { kind: "failed", code: "failed" };
		}
		this.state.media = { text: tagOutcomeText(outcome), ok: outcome.kind === "playing" };
	}
}
