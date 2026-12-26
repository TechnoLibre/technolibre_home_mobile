import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { getCurrentLocale } from "../../../i18n";
import { KeepAwakePlugin } from "../../../plugins/keepAwakePlugin";
import { NoteFile } from "../../../plugins/noteFilePlugin";
import {
	NfcTransferPlugin,
	failureOf,
	nfcTransferAvailable,
	type TransferEvent,
	type TransferFamily,
	type TransferLink,
	type TransferOffer,
	type TransferRoleState,
	type WifiReason,
	wifiReasonOf,
} from "../../../plugins/nfcTransferPlugin";
import { ScreenHold } from "../../../services/card/screenHold";
import type { MediaLibraryService } from "../../../services/media/mediaLibraryService";
import type { MediaLibraryStore } from "../../../services/media/mediaLibraryStore";
import type { MediaPlayerService } from "../../../services/media/mediaPlayerService";
import { failureText } from "../../../services/nfcTransfer/failureText";
import { openReceived, type OpenReceivedDeps } from "../../../services/nfcTransfer/openReceived";
import { transferJournal } from "../../../services/nfcTransfer/transferJournal";
import {
	etaSeconds,
	formatEta,
	percent,
	pushSample,
	rate,
	type RateSample,
} from "../../../services/nfcTransfer/progress";
import { ensureReceivedRoot } from "../../../services/nfcTransfer/receivedRoot";
import { getTransferSettings, type TransferSettings } from "../../../services/nfcTransfer/transferSettings";
import { wifiReasonText } from "../../../services/nfcTransfer/wifiReasonText";
import { formatBytes } from "../../../utils/formatBytes";

/**
 * What the screen shows; the root's data-state. unavailable: not Android.
 * sender_gone: a phone that sends nothing touched during a live session.
 */
export type ReceiveView =
	| "unavailable" | "waiting" | "not_sending" | "connected" | "offer" | "receiving" | "link_lost"
	| "other_sender" | "sender_gone" | "done" | "failed" | "cancelled";

/** Views after which no session of this screen is live. */
const ENDED: ReadonlySet<ReceiveView> = new Set(["unavailable", "waiting", "not_sending", "done", "failed", "cancelled"]);

/**
 * Views of a session that needs the phones together, where a contact the
 * app's pause ended is said to be resumed by touching again.
 */
const REJOIN: ReadonlySet<ReceiveView> = new Set(["connected", "receiving", "link_lost"]);

/** Why the phones are no longer talking while an offer waits for its answer. */
type OfferNote = "link_lost" | "not_sending";

interface ReceiveState {
	view: ReceiveView;
	/** The session the screen shows; its id goes back with every decision. */
	sessionId: string | null;
	peerName: string;
	code: string;
	offer: TransferOffer | null;
	/** The user ticked « the code is the same » for this offer. */
	codeSame: boolean;
	/** The offer was accepted: a resumed contact goes back to the progress. */
	accepted: boolean;
	/** Set while an unanswered offer stays on screen with the phones apart. */
	offerNote: OfferNote | null;
	/** The other phone holds the data until its own user confirms the code. */
	peerCode: boolean;
	/** A pause of the app ended this session's contact: the next touch resumes it, until an event but waiting comes. */
	rejoin: boolean;
	done: number;
	total: number;
	link: TransferLink;
	rateText: string | null;
	etaText: string | null;
	/** A line that does not end the session (Wi-Fi Direct given up for NFC, or refused). */
	notice: string | null;
	/** The other phone forms its Wi-Fi Direct group: « Connexion Wi-Fi Direct… » until data or a link event. */
	wifiStarting: boolean;
	/** Why this file above the threshold goes over NFC, from the plugin's link event; null otherwise. */
	wifiReason: WifiReason | null;
	failure: string;
	/** startReceive was refused: only its failure shows, and no event is taken. */
	blocked: boolean;
	doneName: string;
	doneFamily: TransferFamily;
	/** The saved file's MediaStore content URI and type, for « Ouvrir »; null when the save gave none. */
	doneUri: string | null;
	doneMime: string;
	byPeer: boolean;
}

/**
 * « Réception NFC » (/nfc_transfer/receive): this phone reads the other
 * in reader mode while the screen is shown, and the user accepts or
 * refuses what it offers.
 *
 * On mount it listens to the plugin's "transfer" events (receive role
 * only), calls startReceive with the transfer settings, keeps the screen
 * on (keep-awake read first, given back as it was on leave, released while
 * the app is paused), then reads getState so a live session left earlier
 * shows again; an ended session of an earlier visit is not shown. A
 * refused startReceive (NFC off, storage refused on Android 7 to 9) shows
 * its failure and nothing else. Every app resume reads getState again. A
 * pause turns reader mode off and so ends the contact: a session picked up
 * by a resume or a mount, connected or receiving over NFC or with the
 * phones parted, asks to hold the phones together again (« rejoin ») with
 * the amount received so far and no rate, until an event other than
 * waiting comes. On
 * unmount: stopReceive (a live session stays native for its next contact),
 * listeners removed, screen given back.
 *
 * The end of a receive offers « Ouvrir » when the save gave the file's
 * content URI: openReceived shows a picture in Android's viewer and plays
 * a song in ERPLibre's player.
 *
 * The transfer history is written by transferJournal, from the plugin's
 * events, whether this screen is shown or not; a refusal here, which the
 * plugin does not report, is told to it.
 *
 * Every decision passes the sessionId of the offer shown, so an answer
 * never applies to another session. With the device check on, « Accepter »
 * waits until « the code is the same » is ticked for that offer, and the
 * tick goes with the decision, which the plugin refuses without it; an
 * offer above the maximum offers « Refuser » only. An offer not answered
 * yet stays on screen when the phones part (the answer goes out at the
 * next contact), with a line saying so. Rate and time left come from the
 * progress events over services/nfcTransfer/progress's window.
 *
 * Wi-Fi Direct: « Accepter » of an offer whose suggested link is Wi-Fi asks
 * the permission first unless granted (the screen shows « connected » for
 * the dialog's time, which pauses the app and ends the NFC contact; the
 * decision goes out at the next contact); refused, the offer is accepted
 * over NFC. A link event shows the link that carries the segments, and a
 * fallback to NFC asks to hold the phones together. For a file above the
 * threshold that goes over NFC, the offer's link line gives the offer's
 * wifiReason, and the progress gives the reason of the link event that
 * the acceptance brings (the permission refused included), with no
 * question and no wait: the transfer goes on over NFC. One polite
 * live region repeats the main line of each view, so a screen reader tells
 * an offer, the end or a failure while the phones are held together.
 */
export class NfcTransferReceiveComponent extends EnhancedComponent {
	static template = xml`
    <div id="nfc-transfer-receive-component" t-att-data-state="state.view">
      <HeadingComponent title="t('heading.nfc_transfer_receive')" breadcrumbs="breadcrumbs" />
      <section class="nfc-transfer-receive">
        <p class="sr-only" role="status" aria-live="polite" aria-atomic="true" t-esc="statusText" />
        <p class="nfc-transfer-receive__notice" t-if="state.notice" t-esc="state.notice" />

        <t t-if="state.view === 'unavailable'">
          <p class="nfc-transfer-receive__message" t-esc="t('nfc_transfer.android_only')" />
        </t>

        <t t-elif="state.view === 'waiting'">
          <div class="nfc-transfer-receive__waves" aria-hidden="true">
            <span /><span /><span />
          </div>
          <p class="nfc-transfer-receive__message" t-esc="t('nfc_transfer.receive.approach')" />
        </t>

        <t t-elif="state.view === 'not_sending'">
          <p class="nfc-transfer-receive__message" t-esc="t('nfc_transfer.receive.not_sending')" />
        </t>

        <t t-elif="state.view === 'connected'">
          <p class="nfc-transfer-receive__peer" t-esc="t('nfc_transfer.receive.connected', { name: peerLabel })" />
          <p class="nfc-transfer-receive__code" t-if="state.code">
            <span aria-hidden="true" t-esc="t('nfc_transfer.code', { code: state.code })" />
            <span class="sr-only" t-esc="codeLabel(state.code)" />
          </p>
          <p id="nfc-transfer-rejoin" class="nfc-transfer-receive__message" t-if="state.rejoin"
             t-esc="t('nfc_transfer.receive.rejoin')" />
        </t>

        <t t-elif="state.view === 'offer' and state.offer">
          <div id="nfc-transfer-offer" class="nfc-transfer-receive__card" t-key="state.offer.sessionId">
            <p class="nfc-transfer-receive__name" t-esc="state.offer.name" />
            <p class="nfc-transfer-receive__meta">
              <span t-esc="familyLabel" /> · <span t-esc="size(state.offer.size)" />
            </p>
            <p class="nfc-transfer-receive__from" t-esc="t('nfc_transfer.from', { name: peerLabel })" />
            <p id="nfc-transfer-code" class="nfc-transfer-receive__code">
              <span aria-hidden="true" t-esc="t('nfc_transfer.code', { code: state.offer.code })" />
              <span class="sr-only" t-esc="codeLabel(state.offer.code)" />
            </p>
            <p class="nfc-transfer-receive__message" t-if="state.offerNote === 'link_lost'"
               t-esc="t('nfc_transfer.receive.link_lost')" />
            <p class="nfc-transfer-receive__message" t-if="state.offerNote === 'not_sending'"
               t-esc="t('nfc_transfer.receive.sender_gone')" />
            <t t-if="state.offer.tooLarge">
              <p class="nfc-transfer-receive__warning"
                 t-esc="t('nfc_transfer.receive.too_large', { max: size(settings.maxReceive) })" />
              <div class="nfc-transfer-receive__actions">
                <button type="button" id="nfc-transfer-refuse" class="nfc__btn"
                        t-on-click="refuse" t-esc="t('nfc_transfer.refuse')" />
              </div>
            </t>
            <t t-else="">
              <p class="nfc-transfer-receive__link" t-if="state.offer.suggestedLink === 'wifi'"
                 t-esc="t('nfc_transfer.link.wifi')" />
              <p id="nfc-transfer-wifi-reason" class="nfc-transfer-receive__link" t-elif="state.offer.wifiReason"
                 t-esc="reasonLine(state.offer.wifiReason)" />
              <p class="nfc-transfer-receive__link" t-else="" t-esc="t('nfc_transfer.link.nfc')" />
              <label class="options-check" t-if="settings.verifyDevice">
                <input type="checkbox" id="nfc-transfer-code-same" t-att-checked="state.codeSame"
                       t-on-change="onCodeSame" />
                <span t-esc="t('nfc_transfer.code_same')" />
              </label>
              <div class="nfc-transfer-receive__actions">
                <button type="button" id="nfc-transfer-abandon" class="nfc__btn" t-if="state.offerNote === 'not_sending'"
                        t-on-click="abandon" t-esc="t('nfc_transfer.receive.abandon')" />
                <button type="button" id="nfc-transfer-refuse" class="nfc__btn"
                        t-on-click="refuse" t-esc="t('nfc_transfer.refuse')" />
                <button type="button" id="nfc-transfer-accept" class="nfc__btn nfc__btn--primary"
                        t-att-disabled="!canAccept" t-on-click="accept" t-esc="t('nfc_transfer.accept')" />
              </div>
            </t>
          </div>
        </t>

        <t t-elif="state.view === 'receiving'">
          <p class="nfc-transfer-receive__name" t-if="state.offer" t-esc="state.offer.name" />
          <div class="nfc-transfer-receive__bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"
               t-att-aria-valuenow="pct" t-att-aria-label="t('nfc_transfer.progress')">
            <div class="nfc-transfer-receive__fill" t-att-style="'width: ' + pct + '%'" />
          </div>
          <p class="nfc-transfer-receive__amount" t-esc="amountText" />
          <p class="nfc-transfer-receive__rate" t-if="state.rateText">
            <span t-esc="state.rateText" />
            <t t-if="state.etaText"> · <span t-esc="state.etaText" /></t>
          </p>
          <p id="nfc-transfer-wifi-reason" class="nfc-transfer-receive__message"
             t-if="state.wifiReason and state.link === 'nfc'" t-esc="reasonLine(state.wifiReason)" />
          <p class="nfc-transfer-receive__message" t-if="state.peerCode" t-esc="t('nfc_transfer.receive.peer_code')" />
          <p id="nfc-transfer-rejoin" class="nfc-transfer-receive__message" t-if="state.rejoin"
             t-esc="t('nfc_transfer.receive.rejoin')" />
          <p class="nfc-transfer-receive__message" t-elif="state.wifiStarting" t-esc="t('nfc_transfer.wifi.starting')" />
          <p class="nfc-transfer-receive__message" t-elif="state.link === 'wifi'" t-esc="t('nfc_transfer.link.wifi')" />
          <p class="nfc-transfer-receive__message" t-else="" t-esc="t('nfc_transfer.keep_together')" />
          <div class="nfc-transfer-receive__actions">
            <button type="button" id="nfc-transfer-cancel" class="nfc__btn"
                    t-on-click="cancel" t-esc="t('nfc_transfer.cancel')" />
          </div>
        </t>

        <t t-elif="state.view === 'link_lost'">
          <p id="nfc-transfer-rejoin" class="nfc-transfer-receive__message" t-if="state.rejoin"
             t-esc="t('nfc_transfer.receive.rejoin')" />
          <p class="nfc-transfer-receive__message" t-else="" t-esc="t('nfc_transfer.receive.link_lost')" />
          <p class="nfc-transfer-receive__amount" t-if="state.total" t-esc="amountText" />
          <div class="nfc-transfer-receive__actions">
            <button type="button" id="nfc-transfer-cancel" class="nfc__btn"
                    t-on-click="cancel" t-esc="t('nfc_transfer.cancel')" />
          </div>
        </t>

        <t t-elif="state.view === 'other_sender'">
          <p class="nfc-transfer-receive__message" t-esc="t('nfc_transfer.receive.other_sender')" />
          <div class="nfc-transfer-receive__actions">
            <button type="button" id="nfc-transfer-keep" class="nfc__btn"
                    t-on-click="keepSession" t-esc="t('nfc_transfer.receive.keep')" />
            <button type="button" id="nfc-transfer-replace" class="nfc__btn nfc__btn--primary"
                    t-on-click="replace" t-esc="t('nfc_transfer.receive.replace')" />
          </div>
        </t>

        <t t-elif="state.view === 'sender_gone'">
          <p class="nfc-transfer-receive__message" t-esc="t('nfc_transfer.receive.sender_gone')" />
          <div class="nfc-transfer-receive__actions">
            <button type="button" id="nfc-transfer-abandon" class="nfc__btn"
                    t-on-click="abandon" t-esc="t('nfc_transfer.receive.abandon')" />
          </div>
        </t>

        <t t-elif="state.view === 'done'">
          <p class="nfc-transfer-receive__peer" t-esc="t('nfc_transfer.receive.done', { name: state.doneName })" />
          <p class="nfc-transfer-receive__message" t-if="state.doneFamily === 'image'"
             t-esc="t('nfc_transfer.saved_pictures')" />
          <p class="nfc-transfer-receive__message" t-else="" t-esc="t('nfc_transfer.saved_music')" />
          <div class="nfc-transfer-receive__actions">
            <button type="button" id="nfc-transfer-open" class="nfc__btn" t-if="state.doneUri"
                    t-on-click="openDone" t-esc="t('nfc_transfer.open')" />
            <button type="button" id="nfc-transfer-again" class="nfc__btn nfc__btn--primary"
                    t-on-click="again" t-esc="t('nfc_transfer.receive.again')" />
          </div>
        </t>

        <t t-elif="state.view === 'failed'">
          <p class="nfc-transfer-receive__warning" t-esc="state.failure" />
          <div class="nfc-transfer-receive__actions" t-if="!state.blocked">
            <button type="button" id="nfc-transfer-again" class="nfc__btn nfc__btn--primary"
                    t-on-click="again" t-esc="t('nfc_transfer.receive.again')" />
          </div>
        </t>

        <t t-elif="state.view === 'cancelled'">
          <p class="nfc-transfer-receive__message" t-if="state.byPeer" t-esc="t('nfc_transfer.cancelled.peer')" />
          <p class="nfc-transfer-receive__message" t-else="" t-esc="t('nfc_transfer.cancelled.self')" />
          <div class="nfc-transfer-receive__actions">
            <button type="button" id="nfc-transfer-again" class="nfc__btn nfc__btn--primary"
                    t-on-click="again" t-esc="t('nfc_transfer.receive.again')" />
          </div>
        </t>
      </section>
    </div>
  `;

	static components = { HeadingComponent };

	declare state: ReceiveState;
	/** Read once on mount: the values startReceive was given. */
	readonly settings: TransferSettings = getTransferSettings();

	private samples: RateSample[] = [];
	private screen = new ScreenHold(KeepAwakePlugin, { bright: false });
	private handles: Promise<PluginListenerHandle>[] = [];
	private native = nfcTransferAvailable();
	private gone = false;
	/** Sessions refused or replaced here: a snapshot of one is never shown again. */
	private dropped = new Set<string>();
	/** The Wi-Fi Direct permission is being asked: the contact its dialog ends is no parting. */
	private askingWifi = false;
	/** Bumped at each such ask: a getState read from before it is not shown. */
	private askEpoch = 0;

	get breadcrumbs() {
		return [
			{ label: "Options", url: "/options" },
			{ label: this.t("heading.nfc_transfer"), url: "/nfc_transfer" },
		];
	}

	setup() {
		this.state = useState<ReceiveState>({
			view: this.native ? "waiting" : "unavailable",
			sessionId: null,
			peerName: "",
			code: "",
			offer: null,
			codeSame: false,
			accepted: false,
			offerNote: null,
			peerCode: false,
			rejoin: false,
			done: 0,
			total: 0,
			link: "nfc",
			rateText: null,
			etaText: null,
			notice: null,
			wifiStarting: false,
			wifiReason: null,
			failure: "",
			blocked: false,
			doneName: "",
			doneFamily: "image",
			doneUri: null,
			doneMime: "",
			byPeer: false,
		});
		onMounted(() => void this.start());
		onWillUnmount(() => this.stop());
	}

	// ------------------------------------------------------------------
	// Template helpers

	/** The peer's announced name, or « Appareil sans nom ». */
	get peerLabel(): string {
		const name = this.state.offer?.peerName ?? this.state.peerName;
		return name ? name : this.t("nfc_transfer.no_name");
	}

	get familyLabel(): string {
		return this.state.offer?.family === "image" ? this.t("nfc_transfer.family.image") : this.t("nfc_transfer.family.audio");
	}

	/** Why the file goes over NFC, more slowly, as this phone says it. */
	reasonLine(reason: WifiReason): string {
		return wifiReasonText(this.t, "receive", reason);
	}

	get canAccept(): boolean {
		const offer = this.state.offer;
		return !!offer && !offer.tooLarge && (!this.settings.verifyDevice || this.state.codeSame);
	}

	/** The code for a screen reader, digit by digit (« 0 4 2 7 »), not as a number. */
	codeLabel(code: string): string {
		return this.t("nfc_transfer.code", { code: code.split("").join(" ") });
	}

	/** The main line of the view, repeated in the live region. */
	get statusText(): string {
		const s = this.state;
		switch (s.view) {
			case "unavailable":
				return this.t("nfc_transfer.android_only");
			case "waiting":
				return this.t("nfc_transfer.receive.approach");
			case "not_sending":
				return this.t("nfc_transfer.receive.not_sending");
			case "connected": {
				const connected = this.t("nfc_transfer.receive.connected", { name: this.peerLabel });
				return s.rejoin ? connected + " · " + this.t("nfc_transfer.receive.rejoin") : connected;
			}
			case "offer": {
				if (!s.offer) return "";
				const parts = [
					s.offer.name, this.familyLabel, this.size(s.offer.size), this.t("nfc_transfer.from", { name: this.peerLabel }),
				];
				if (s.offerNote === "link_lost") parts.push(this.t("nfc_transfer.receive.link_lost"));
				if (s.offerNote === "not_sending") parts.push(this.t("nfc_transfer.receive.sender_gone"));
				return parts.join(" · ");
			}
			case "receiving":
				if (s.rejoin) return this.t("nfc_transfer.receive.rejoin");
				if (s.peerCode) return this.t("nfc_transfer.receive.peer_code");
				if (s.wifiStarting) return this.t("nfc_transfer.wifi.starting");
				if (s.link !== "nfc") return this.t("nfc_transfer.link.wifi");
				return s.wifiReason
					? this.reasonLine(s.wifiReason) + " · " + this.t("nfc_transfer.keep_together")
					: this.t("nfc_transfer.keep_together");
			case "link_lost":
				return s.rejoin ? this.t("nfc_transfer.receive.rejoin") : this.t("nfc_transfer.receive.link_lost");
			case "other_sender":
				return this.t("nfc_transfer.receive.other_sender");
			case "sender_gone":
				return this.t("nfc_transfer.receive.sender_gone");
			case "done":
				return this.t("nfc_transfer.receive.done", { name: s.doneName }) + " "
					+ (s.doneFamily === "image" ? this.t("nfc_transfer.saved_pictures") : this.t("nfc_transfer.saved_music"));
			case "failed":
				return s.failure;
			case "cancelled":
				return s.byPeer ? this.t("nfc_transfer.cancelled.peer") : this.t("nfc_transfer.cancelled.self");
			default:
				return "";
		}
	}

	get pct(): number {
		return percent(this.state.done, this.state.total);
	}

	get amountText(): string {
		return this.size(this.state.done) + " / " + this.size(this.state.total);
	}

	size(bytes: number): string {
		return formatBytes(bytes, getCurrentLocale());
	}

	/** A session of this screen is under way (shown, not ended). */
	private get live(): boolean {
		return this.state.sessionId !== null && !ENDED.has(this.state.view);
	}

	// ------------------------------------------------------------------
	// Lifecycle

	private async start(): Promise<void> {
		if (!this.native) return;
		this.track(NfcTransferPlugin.addListener("transfer", (ev) => this.onEvent(ev)));
		this.track(App.addListener("pause", () => {
			if (!this.gone) void this.screen.release();
		}));
		this.track(App.addListener("resume", () => {
			if (this.gone || this.state.blocked) return;
			void this.screen.hold();
			void this.pickUp();
		}));
		const s = this.settings;
		try {
			await NfcTransferPlugin.startReceive({
				maxBytes: s.maxReceive, thresholdBytes: s.threshold, deviceName: s.deviceName, verifyDevice: s.verifyDevice,
			});
		} catch (e) {
			if (this.gone) return;
			this.state.blocked = true;
			this.state.failure = failureText(this.t, failureOf(e));
			this.state.view = "failed";
			return;
		}
		if (this.gone) return;
		void this.screen.hold();
		await this.pickUp();
	}

	private stop(): void {
		this.gone = true;
		for (const handle of this.handles) {
			void handle.then((h) => h.remove()).catch(() => undefined);
		}
		this.handles = [];
		void this.screen.release();
		if (this.native) {
			NfcTransferPlugin.stopReceive().catch((error) => console.warn("[nfc-transfer] stopReceive failed:", error));
		}
	}

	/** Keeps a listener's handle for unmount; a listener that fails is logged. */
	private track(handle: Promise<PluginListenerHandle>): void {
		handle.catch((error) => console.warn("[nfc-transfer] listener failed:", error));
		this.handles.push(handle);
	}

	/**
	 * Shows the native receive session as getState reads it, when it is
	 * live: an offer waiting for an answer, a transfer under way, parted
	 * phones, another sender, a sender gone. An ended one, or none (getState
	 * answers null for both), leaves the screen as it is. Whether the offer
	 * was accepted is the plugin's word, not inferred from the view.
	 */
	private async pickUp(): Promise<void> {
		if (this.askingWifi) return;
		const epoch = this.askEpoch;
		let r: TransferRoleState | null;
		try {
			r = (await NfcTransferPlugin.getState()).receive;
		} catch (error) {
			console.warn("[nfc-transfer] getState failed:", error);
			return;
		}
		if (this.askingWifi || epoch !== this.askEpoch) return;
		if (this.gone || this.state.blocked || !r || !r.sessionId || this.dropped.has(r.sessionId)) return;
		const accepted = r.accepted === true;
		const view = viewOf(r, accepted);
		if (view === null) return;
		if (r.sessionId !== this.state.sessionId) this.newSession(r.sessionId);
		if (r.offer) this.state.offer = offerOf(r.offer);
		if (r.peerName !== null) this.state.peerName = r.peerName;
		if (r.code !== null) this.state.code = r.code;
		this.state.done = r.done;
		this.state.total = r.total;
		this.state.accepted = accepted;
		this.state.offerNote = view === "offer" ? noteOf(r.state === "waiting" ? r.reason : null) : null;
		this.state.peerCode = r.state === "waiting" && r.reason === "peer_code";
		this.state.wifiReason = wifiReasonOf(r.wifiReason);
		this.state.view = view;
		// The pause, or the screen left, turned reader mode off: no contact runs, unless Wi-Fi Direct carries the data.
		if (REJOIN.has(view) && this.state.link !== "wifi") {
			this.state.rejoin = true;
			this.samples = [];
			this.state.rateText = null;
			this.state.etaText = null;
		}
	}

	// ------------------------------------------------------------------
	// Events

	onEvent(ev: TransferEvent): void {
		if (this.gone || this.state.blocked || ev.type === "shared" || ev.role !== "receive") return;
		// The phones talk again, or the session ended: only a waiting event leaves them apart.
		if (ev.type !== "waiting") this.state.rejoin = false;
		switch (ev.type) {
			case "connected": {
				if (ev.sessionId !== this.state.sessionId) this.newSession(ev.sessionId);
				this.state.peerName = ev.peerName;
				this.state.code = ev.code;
				this.state.offerNote = null;
				this.state.peerCode = false;
				if (ev.resumed && this.state.offer) this.state.view = this.state.accepted ? "receiving" : "offer";
				else this.state.view = "connected";
				break;
			}
			case "offer": {
				if (ev.sessionId !== this.state.sessionId) this.newSession(ev.sessionId);
				this.state.offer = offerOf(ev);
				this.state.codeSame = false;
				this.state.offerNote = null;
				this.state.total = ev.size;
				this.state.view = "offer";
				break;
			}
			case "waiting": {
				// The permission dialog paused the app and ended the contact: the phones are still together.
				if (this.askingWifi && (ev.reason === "link_lost" || ev.reason === "not_sending")) break;
				if (ev.reason === "wifi_starting") {
					this.state.wifiStarting = true;
					break;
				}
				const note = noteOf(ev.reason);
				if (note && this.state.view === "offer" && !this.state.accepted) {
					// The offer stays: its answer is kept and goes out at the next contact.
					this.state.offerNote = note;
					break;
				}
				if (ev.reason === "peer_code") {
					this.state.peerCode = true;
					break;
				}
				const live = this.live;
				if (ev.reason === "link_lost") this.state.view = live ? "link_lost" : "waiting";
				else if (ev.reason === "not_sending") this.state.view = live ? "sender_gone" : "not_sending";
				else if (ev.reason === "other_sender") this.state.view = "other_sender";
				break;
			}
			case "progress":
				this.state.done = ev.done;
				this.state.total = ev.total;
				this.state.link = ev.link;
				this.measure(ev.done, ev.total);
				this.state.accepted = true;
				if (ev.done > 0) {
					this.state.peerCode = false;
					this.state.wifiStarting = false;
				}
				this.state.view = "receiving";
				break;
			case "link":
				this.state.link = ev.link;
				this.state.wifiStarting = false;
				if (ev.fallback) this.state.notice = this.t("nfc_transfer.link.fallback");
				if (ev.reason !== undefined) this.state.wifiReason = wifiReasonOf(ev.reason);
				break;
			case "done":
				this.state.doneName = ev.name;
				this.state.doneFamily = ev.mime.startsWith("image/") ? "image" : "audio";
				this.state.doneUri = ev.uri;
				this.state.doneMime = ev.mime;
				this.state.view = "done";
				if (this.state.doneFamily === "audio") this.addReceivedSong(ev.name);
				break;
			case "failed":
				if (ev.reason === "wifi_failed") {
					this.state.notice = failureText(this.t, "wifi_failed");
					break;
				}
				this.state.failure = failureText(this.t, failureOf({ code: ev.reason }));
				this.state.view = "failed";
				break;
			case "cancelled":
				this.state.byPeer = ev.byPeer;
				this.state.view = "cancelled";
				break;
			default:
				break;
		}
	}

	/**
	 * Makes the song saved as fileName show in the media library: stores
	 * the « Reçus » source and rescans it in the background. A screen whose
	 * env holds no media library adds nothing.
	 */
	private addReceivedSong(fileName: string): void {
		const library = this.env.mediaLibrary as MediaLibraryService | undefined;
		if (library) void ensureReceivedRoot(library, this.t("media.received_root"), fileName);
	}

	/** Starts the figures over for another session. */
	private newSession(sessionId: string | null): void {
		this.state.sessionId = sessionId;
		this.state.offer = null;
		this.state.codeSame = false;
		this.state.accepted = false;
		this.state.offerNote = null;
		this.state.peerCode = false;
		this.state.rejoin = false;
		this.state.peerName = "";
		this.state.code = "";
		this.state.done = 0;
		this.state.total = 0;
		this.state.link = "nfc";
		this.state.notice = null;
		this.state.wifiStarting = false;
		this.state.wifiReason = null;
		this.state.rateText = null;
		this.state.etaText = null;
		this.samples = [];
	}

	/** Rate and time left from the samples of the last window. */
	private measure(done: number, total: number): void {
		const now = Date.now();
		this.samples = pushSample(this.samples, { at: now, done });
		const r = rate(this.samples, now);
		this.state.rateText = r === null ? null : this.t("nfc_transfer.rate", { rate: this.size(r) });
		const eta = etaSeconds(done, total, r);
		this.state.etaText = eta === null ? null : this.t("nfc_transfer.eta", { eta: formatEta(eta, this.t) });
	}

	// ------------------------------------------------------------------
	// User actions

	onCodeSame(ev: Event): void {
		this.state.codeSame = (ev.target as HTMLInputElement).checked;
	}

	async accept(): Promise<void> {
		const offer = this.state.offer;
		if (!offer || !this.canAccept || this.askingWifi) return;
		const codeSame = this.state.codeSame;
		let link = offer.suggestedLink;
		if (link === "wifi") {
			// The dialog pauses the app: « connected » stays shown, whatever the contact does meanwhile.
			this.askingWifi = true;
			this.askEpoch++;
			this.state.view = "connected";
			const granted = await this.wifiGranted();
			this.askingWifi = false;
			if (this.gone || this.state.offer?.sessionId !== offer.sessionId) return;
			// Refused: over NFC, and the plugin's link event names the permission.
			if (!granted) link = "nfc";
		}
		const note = this.state.offerNote;
		this.state.accepted = true;
		this.state.offerNote = null;
		// Apart, the acceptance waits for the next contact: the screen says the phones parted.
		this.state.view = note === "link_lost" ? "link_lost" : note === "not_sending" ? "sender_gone" : "receiving";
		this.state.done = 0;
		this.state.total = offer.size;
		this.state.link = link;
		this.samples = [];
		await this.call(() => NfcTransferPlugin.decide({ sessionId: offer.sessionId, accept: true, link, codeSame }));
	}

	/** The Wi-Fi Direct permission, asked when not granted; a call that fails counts as refused. */
	private async wifiGranted(): Promise<boolean> {
		try {
			if ((await NfcTransferPlugin.wifiPermission()).state === "granted") return true;
			return (await NfcTransferPlugin.requestWifiPermission()).state === "granted";
		} catch (error) {
			console.warn("[nfc-transfer] Wi-Fi Direct permission failed:", error);
			return false;
		}
	}

	async refuse(): Promise<void> {
		const offer = this.state.offer;
		if (!offer) return;
		void transferJournal.refused(offer.sessionId);
		this.dropped.add(offer.sessionId);
		this.newSession(null);
		this.state.view = "waiting";
		await this.call(() => NfcTransferPlugin.decide({ sessionId: offer.sessionId, accept: false, link: "nfc" }));
	}

	/** Cancel and Give up: the cancelled event that follows changes the view. */
	async cancel(): Promise<void> {
		const sessionId = this.state.sessionId;
		if (sessionId === null) return;
		await this.call(() => NfcTransferPlugin.cancelReceive({ sessionId }));
	}

	async abandon(): Promise<void> {
		await this.cancel();
	}

	async replace(): Promise<void> {
		const sessionId = this.state.sessionId;
		if (sessionId === null) return;
		this.dropped.add(sessionId);
		this.newSession(null);
		this.state.view = "waiting";
		await this.call(() => NfcTransferPlugin.replaceReceive({ sessionId }));
	}

	/** « Garder »: the session stays, waiting for its own sender; an unanswered offer shows again. */
	keepSession(): void {
		if (this.state.offer && !this.state.accepted) {
			this.state.offerNote = "link_lost";
			this.state.view = "offer";
			return;
		}
		this.state.view = "link_lost";
	}

	again(): void {
		this.newSession(null);
		this.state.view = "waiting";
	}

	/**
	 * « Ouvrir » after a receive: the picture in Android's viewer, the song
	 * in ERPLibre's player (openReceived); a file no app opens says so.
	 */
	async openDone(): Promise<void> {
		const uri = this.state.doneUri;
		if (!uri) return;
		try {
			await openReceived({ uri, mime: this.state.doneMime, name: this.state.doneName }, this.openDeps());
		} catch (e) {
			console.warn("[nfc-transfer] open failed:", e instanceof Error ? e.name : typeof e);
			if (!this.gone) this.state.notice = this.t("nfc_transfer.open_failed");
		}
	}

	/** Android's chooser, and the media library and player of this screen's env when it holds them. */
	private openDeps(): OpenReceivedDeps {
		const store = this.env.mediaLibraryStore as MediaLibraryStore | undefined;
		const player = this.env.mediaPlayer as MediaPlayerService | undefined;
		return {
			open: (o) => NoteFile.open(o),
			store,
			play: player ? (albumId, startFile) => player.playAlbum(albumId, { startFile }) : undefined,
			showPlayer: () => this.navigate("/media/player"),
		};
	}

	/** A rejected call shows its failure; the screen stays usable. */
	private async call(fn: () => Promise<void>): Promise<void> {
		try {
			await fn();
		} catch (e) {
			if (this.gone) return;
			this.state.failure = failureText(this.t, failureOf(e));
			this.state.view = "failed";
		}
	}
}

/**
 * The view of a live snapshot, or null when it names nothing to show yet.
 * An offer not accepted stays an offer, even with the phones apart.
 */
function viewOf(r: TransferRoleState, accepted: boolean): ReceiveView | null {
	const pending = !!r.offer && !accepted;
	switch (r.state) {
		case "offer":
			if (!r.offer) return null;
			return accepted ? "receiving" : "offer";
		case "progress":
			return "receiving";
		case "connected":
			if (!r.offer) return "connected";
			return accepted ? "receiving" : "offer";
		case "waiting":
			if (r.reason === "link_lost") return pending ? "offer" : "link_lost";
			if (r.reason === "not_sending") return pending ? "offer" : "sender_gone";
			if (r.reason === "other_sender") return "other_sender";
			if (r.reason === "peer_code" || r.reason === "wifi_starting") return r.offer ? "receiving" : "connected";
			return null;
		default:
			return null;
	}
}

/** The waiting reasons an unanswered offer keeps its card for. */
function noteOf(reason: string | null): OfferNote | null {
	return reason === "link_lost" || reason === "not_sending" ? reason : null;
}

/** The offer fields of an offer event or snapshot, without its type and role. */
function offerOf(o: TransferOffer): TransferOffer {
	return {
		sessionId: o.sessionId, name: o.name, mime: o.mime, family: o.family, size: o.size, peerName: o.peerName,
		code: o.code, tooLarge: o.tooLarge, wifiOffered: o.wifiOffered, suggestedLink: o.suggestedLink,
		wifiReason: wifiReasonOf(o.wifiReason),
	};
}
