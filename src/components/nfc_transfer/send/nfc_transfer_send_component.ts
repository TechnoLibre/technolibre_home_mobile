import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { getCurrentLocale } from "../../../i18n";
import { KeepAwakePlugin } from "../../../plugins/keepAwakePlugin";
import {
	NfcTransferPlugin,
	failureOf,
	nfcTransferAvailable,
	type PreparedFile,
	type SendOrigin,
	type TransferEvent,
	type TransferLink,
	type TransferRoleState,
	type TransferStatus,
	type WifiReason,
	wifiReasonOf,
} from "../../../plugins/nfcTransferPlugin";
import { ScreenHold } from "../../../services/card/screenHold";
import { failureText } from "../../../services/nfcTransfer/failureText";
import {
	etaSeconds,
	formatEta,
	percent,
	pushSample,
	rate,
	type RateSample,
} from "../../../services/nfcTransfer/progress";
import { takeSendRequest, watchSendRequests, type SendRequest } from "../../../services/nfcTransfer/sendRequest";
import { transferJournal } from "../../../services/nfcTransfer/transferJournal";
import { getTransferSettings, type TransferSettings } from "../../../services/nfcTransfer/transferSettings";
import { wifiReasonText } from "../../../services/nfcTransfer/wifiReasonText";
import { formatBytes } from "../../../utils/formatBytes";

/**
 * What the screen shows; the root's data-state. unavailable: not Android;
 * removed: a -PnoNfcTransfer build; no_hce: a phone that cannot emulate a
 * card, so it cannot send. reduce: a photo just prepared that may be
 * shrunk, the question asked. arm_expired also stands for
 * too_many_attempts (state.pause tells which).
 */
export type SendView =
	| "unavailable" | "removed" | "no_hce" | "empty" | "preparing" | "reduce" | "ready" | "armed" | "arm_expired"
	| "other_receiver" | "connected" | "peer_deciding" | "sending" | "link_lost" | "done" | "refused" | "failed"
	| "cancelled";

/** Views during which a session of this screen is under way. */
const LIVE: ReadonlySet<SendView> = new Set(["other_receiver", "connected", "peer_deciding", "sending", "link_lost"]);

/** Views that keep the screen on: armed, and every view of a live session. */
const AWAKE: ReadonlySet<SendView> = new Set(["armed", ...LIVE]);

/** Views in which a send request waits for the user's answer instead of replacing the file: armed, or live. */
const ASK_FIRST: ReadonlySet<SendView> = AWAKE;

/** Why new sessions stopped while the file stays prepared. */
type PauseReason = "arm_expired" | "too_many_attempts";

interface SendState {
	view: SendView;
	/** The prepared copy; null once the plugin deleted it (a cancel) or before one is prepared. */
	file: PreparedFile | null;
	/** The session the screen shows; its id goes back with the code's answer. */
	sessionId: string | null;
	peerName: string;
	code: string;
	/** The user answered the code of this session (« Code identique »). */
	codeAnswered: boolean;
	/** The receiver accepted: a resumed contact goes back to the progress. */
	accepted: boolean;
	done: number;
	total: number;
	link: TransferLink;
	rateText: string | null;
	etaText: string | null;
	/** A line that does not end the session (Wi-Fi Direct given up for NFC, or refused). */
	notice: string | null;
	/** This phone forms its Wi-Fi Direct group: « Connexion Wi-Fi Direct… » until data or a link event. */
	wifiStarting: boolean;
	/** Why the receiver takes this file over NFC, from the plugin's link event; null otherwise. */
	wifiReason: WifiReason | null;
	/** Set once the plugin stopped new sessions, until the next arming. */
	pause: PauseReason | null;
	/** A request that came while the file was armed or live: replaced only once the user says so. */
	shareAsk: SendRequest | null;
	failure: string;
	byPeer: boolean;
}

/**
 * « Envoi NFC » (/nfc_transfer/send): this phone answers as a card to the
 * phone that reads it, and gives it the prepared picture or song once the
 * other phone's user accepts.
 *
 * On mount it takes the request another screen left
 * (services/nfcTransfer/sendRequest) and reads getStatus: a
 * -PnoNfcTransfer build, or a phone without card emulation, is said so,
 * with no picker and nothing prepared. Otherwise it listens to the
 * plugin's "transfer" events (send role only) and prepares the request,
 * or offers the picker. A photo above the NFC threshold and larger than
 * 2048 px (prepareSend's `reducible`, measured against the sender's
 * threshold) brings a question first: « Réduire » shrinks it natively and
 * shows the new copy ready, with a note when it is still above the
 * threshold; « Envoyer telle quelle » arms the original at once; a
 * failure of the shrinking keeps the original ready with its reason.
 * « Envoyer » arms the prepared file with the
 * transfer settings (device check, announced name); the screen stays on
 * from then until the session ends (keep-awake read first, given back as
 * it was, released while the app is paused).
 *
 * The plugin stops new sessions when the app is paused and lets them in
 * again on resume, within the deadline and attempt count of the user's
 * arming: a resume never arms. An app resume reads getState; when the
 * sender is gone or its arming ran out while this screen is armed, it
 * shows « Envoyer » again. After arm_expired or too_many_attempts, only
 * « Envoyer » arms again; a live session goes on and keeps its display. A
 * session that ends (done, refused, cancelled, failed) takes no other
 * phone: « Envoyer à un autre téléphone » arms again.
 *
 * The code is always shown once connected; with the device check on, its
 * answer goes to confirmCode with the sessionId of the connected event
 * that carried it, and « Différent » cancels that session. A session
 * cancelled without the user's action is one a new receiver took over:
 * the screen waits for that receiver's connected event. On unmount, and
 * before another file is prepared, cancelSend, which tells a live
 * session's receiver and deletes the copy.
 *
 * Wi-Fi Direct: before arming a file above this phone's NFC threshold, on a
 * phone whose getStatus says it can use Wi-Fi Direct, the screen asks its
 * permission unless granted, and arms with wifiDirect as answered (refused:
 * NFC only, with a line saying so). A link event shows the link that
 * carries the segments, and a fallback to NFC asks to hold the phones
 * together. When the receiver takes a file above its threshold over NFC,
 * the link event its acceptance brings names why (the reason its ACCEPT
 * carries), and the progress shows it.
 *
 * The transfer history is written by transferJournal, from the plugin's
 * events, whether this screen is shown or not: each arming tells it the
 * file, which no send event names. A session cancelled by leaving the
 * screen ends there too.
 *
 * While shown, it watches the send requests: a file shared from another
 * app (Android's share menu) replaces the one shown as a pick does while
 * nothing is armed. While the file is armed or a session is live, the
 * request waits for the user, since any app may start a share: « Garder
 * l'envoi » drops it, « Remplacer » cancels the live session as this
 * user's own and prepares the shared file. A newer request takes the
 * place of one still asked, and another file chosen drops it.
 */
export class NfcTransferSendComponent extends EnhancedComponent {
	static template = xml`
    <div id="nfc-transfer-send-component" t-att-data-state="state.view">
      <HeadingComponent title="t('heading.nfc_transfer_send')" breadcrumbs="breadcrumbs" />
      <section class="nfc-transfer-send">
        <p class="sr-only" role="status" aria-live="polite" aria-atomic="true" t-esc="statusText" />
        <p class="nfc-transfer-send__notice" t-if="state.notice" t-esc="state.notice" />
        <div id="nfc-transfer-share-ask" class="nfc-transfer-send__question" t-if="state.shareAsk"
             role="group" aria-labelledby="nfc-transfer-share-ask-text">
          <p id="nfc-transfer-share-ask-text" class="nfc-transfer-send__message" role="alert" t-esc="shareAskText" />
          <div class="nfc-transfer-send__actions">
            <button type="button" id="nfc-transfer-share-keep" class="nfc__btn"
                    t-on-click="shareKeep" t-esc="t('nfc_transfer.send.share_keep')" />
            <button type="button" id="nfc-transfer-share-replace" class="nfc__btn nfc__btn--primary"
                    t-on-click="shareReplace" t-esc="t('nfc_transfer.send.share_replace')" />
          </div>
        </div>

        <t t-if="state.view === 'unavailable'">
          <p class="nfc-transfer-send__message" t-esc="t('nfc_transfer.android_only')" />
        </t>

        <t t-elif="state.view === 'removed'">
          <p class="nfc-transfer-send__message" t-esc="t('nfc_transfer.removed')" />
        </t>

        <t t-elif="state.view === 'no_hce'">
          <p class="nfc-transfer-send__message" t-esc="t('nfc_transfer.no_hce')" />
        </t>

        <t t-elif="state.view === 'empty'">
          <div class="nfc-transfer-send__actions">
            <button type="button" id="nfc-transfer-pick" class="nfc__btn nfc__btn--primary"
                    t-on-click="pick" t-esc="t('nfc_transfer.send.pick')" />
          </div>
        </t>

        <t t-elif="state.view === 'preparing'">
          <p class="nfc-transfer-send__message" t-esc="t('nfc_transfer.send.preparing')" />
        </t>

        <t t-elif="state.view === 'reduce' and state.file">
          <div id="nfc-transfer-file" class="nfc-transfer-send__card">
            <p class="nfc-transfer-send__name" t-esc="state.file.name" />
            <p class="nfc-transfer-send__meta">
              <span t-esc="familyLabel" /> · <span t-esc="size(state.file.size)" />
            </p>
          </div>
          <div class="nfc-transfer-send__question" role="group" aria-labelledby="nfc-transfer-reduce-ask">
            <p id="nfc-transfer-reduce-ask" class="nfc-transfer-send__message" t-esc="reduceAsk" />
            <div class="nfc-transfer-send__actions">
              <button type="button" id="nfc-transfer-reduce-no" class="nfc__btn"
                      t-on-click="sendAsIs" t-esc="t('nfc_transfer.reduce.no')" />
              <button type="button" id="nfc-transfer-reduce-yes" class="nfc__btn nfc__btn--primary"
                      t-on-click="reduce" t-esc="t('nfc_transfer.reduce.yes')" />
            </div>
          </div>
        </t>

        <t t-elif="state.view === 'ready' and state.file">
          <div id="nfc-transfer-file" class="nfc-transfer-send__card">
            <p class="nfc-transfer-send__name" t-esc="state.file.name" />
            <p class="nfc-transfer-send__meta">
              <span t-esc="familyLabel" /> · <span t-esc="size(state.file.size)" />
            </p>
          </div>
          <div class="nfc-transfer-send__actions">
            <button type="button" id="nfc-transfer-pick" class="nfc__btn"
                    t-on-click="pick" t-esc="t('nfc_transfer.send.pick')" />
            <button type="button" id="nfc-transfer-arm" class="nfc__btn nfc__btn--primary"
                    t-on-click="arm" t-esc="t('nfc_transfer.send.arm')" />
          </div>
        </t>

        <t t-elif="state.view === 'armed'">
          <div class="nfc-transfer-send__waves" aria-hidden="true">
            <span /><span /><span />
          </div>
          <p class="nfc-transfer-send__name" t-if="state.file" t-esc="state.file.name" />
          <p class="nfc-transfer-send__message" t-esc="t('nfc_transfer.send.approach')" />
          <div class="nfc-transfer-send__actions">
            <button type="button" id="nfc-transfer-cancel" class="nfc__btn"
                    t-on-click="cancel" t-esc="t('nfc_transfer.cancel')" />
          </div>
        </t>

        <t t-elif="state.view === 'arm_expired'">
          <p class="nfc-transfer-send__message" t-if="state.pause === 'too_many_attempts'"
             t-esc="t('nfc_transfer.send.too_many_attempts')" />
          <p class="nfc-transfer-send__message" t-else="" t-esc="t('nfc_transfer.send.arm_expired')" />
          <div class="nfc-transfer-send__actions">
            <button type="button" id="nfc-transfer-arm" class="nfc__btn nfc__btn--primary"
                    t-on-click="arm" t-esc="t('nfc_transfer.send.arm')" />
          </div>
        </t>

        <t t-elif="state.view === 'other_receiver'">
          <p class="nfc-transfer-send__message" t-esc="t('nfc_transfer.send.other_receiver')" />
          <div class="nfc-transfer-send__actions">
            <button type="button" id="nfc-transfer-cancel" class="nfc__btn"
                    t-on-click="cancel" t-esc="t('nfc_transfer.cancel')" />
            <button type="button" id="nfc-transfer-restart" class="nfc__btn nfc__btn--primary"
                    t-on-click="restart" t-esc="t('nfc_transfer.send.restart')" />
          </div>
        </t>

        <t t-elif="state.view === 'connected' or state.view === 'peer_deciding'">
          <p class="nfc-transfer-send__peer" t-esc="t('nfc_transfer.send.connected_to', { name: peerLabel })" />
          <p id="nfc-transfer-code" class="nfc-transfer-send__code" t-if="state.code">
            <span aria-hidden="true" t-esc="t('nfc_transfer.code', { code: state.code })" />
            <span class="sr-only" t-esc="codeLabel(state.code)" />
          </p>
          <p class="nfc-transfer-send__message" t-if="state.view === 'peer_deciding'"
             t-esc="t('nfc_transfer.send.peer_deciding', { name: peerLabel })" />
          <p class="nfc-transfer-send__message" t-if="state.wifiStarting" t-esc="t('nfc_transfer.wifi.starting')" />
          <div class="nfc-transfer-send__actions">
            <button type="button" id="nfc-transfer-cancel" class="nfc__btn"
                    t-on-click="cancel" t-esc="t('nfc_transfer.cancel')" />
            <t t-if="codeAsked">
              <button type="button" id="nfc-transfer-code-ko" class="nfc__btn"
                      t-on-click="codeDifferent" t-esc="t('nfc_transfer.send.code_ko')" />
              <button type="button" id="nfc-transfer-code-ok" class="nfc__btn nfc__btn--primary"
                      t-on-click="codeSame" t-esc="t('nfc_transfer.send.code_ok')" />
            </t>
          </div>
        </t>

        <t t-elif="state.view === 'sending'">
          <p class="nfc-transfer-send__name" t-if="state.file" t-esc="state.file.name" />
          <p class="nfc-transfer-send__meta" t-esc="t('nfc_transfer.send.connected_to', { name: peerLabel })" />
          <div class="nfc-transfer-send__bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"
               t-att-aria-valuenow="pct" t-att-aria-label="t('nfc_transfer.progress')">
            <div class="nfc-transfer-send__fill" t-att-style="'width: ' + pct + '%'" />
          </div>
          <p class="nfc-transfer-send__amount" t-esc="amountText" />
          <p class="nfc-transfer-send__rate" t-if="state.rateText">
            <span t-esc="state.rateText" />
            <t t-if="state.etaText"> · <span t-esc="state.etaText" /></t>
          </p>
          <p id="nfc-transfer-wifi-reason" class="nfc-transfer-send__message"
             t-if="state.wifiReason and state.link === 'nfc'" t-esc="reasonLine(state.wifiReason)" />
          <p class="nfc-transfer-send__message" t-if="state.wifiStarting" t-esc="t('nfc_transfer.wifi.starting')" />
          <p class="nfc-transfer-send__message" t-elif="state.link === 'wifi'" t-esc="t('nfc_transfer.link.wifi')" />
          <p class="nfc-transfer-send__message" t-else="" t-esc="t('nfc_transfer.keep_together')" />
          <div class="nfc-transfer-send__actions">
            <button type="button" id="nfc-transfer-cancel" class="nfc__btn"
                    t-on-click="cancel" t-esc="t('nfc_transfer.cancel')" />
          </div>
        </t>

        <t t-elif="state.view === 'link_lost'">
          <p class="nfc-transfer-send__message" t-esc="t('nfc_transfer.send.link_lost')" />
          <p class="nfc-transfer-send__amount" t-if="state.total" t-esc="amountText" />
          <div class="nfc-transfer-send__actions">
            <button type="button" id="nfc-transfer-cancel" class="nfc__btn"
                    t-on-click="cancel" t-esc="t('nfc_transfer.cancel')" />
          </div>
        </t>

        <t t-else="">
          <p class="nfc-transfer-send__peer" t-if="state.view === 'done'"
             t-esc="t('nfc_transfer.send.done', { name: peerLabel })" />
          <p class="nfc-transfer-send__message" t-if="state.view === 'refused'"
             t-esc="t('nfc_transfer.send.refused', { name: peerLabel })" />
          <p class="nfc-transfer-send__warning" t-if="state.view === 'failed'" t-esc="state.failure" />
          <t t-if="state.view === 'cancelled'">
            <p class="nfc-transfer-send__message" t-if="state.byPeer" t-esc="t('nfc_transfer.cancelled.peer')" />
            <p class="nfc-transfer-send__message" t-else="" t-esc="t('nfc_transfer.cancelled.self')" />
          </t>
          <div class="nfc-transfer-send__actions">
            <button type="button" id="nfc-transfer-pick" class="nfc__btn"
                    t-on-click="pick" t-esc="t('nfc_transfer.send.pick')" />
            <button type="button" id="nfc-transfer-again" class="nfc__btn nfc__btn--primary" t-if="state.file"
                    t-on-click="arm" t-esc="t('nfc_transfer.send.again')" />
          </div>
        </t>
      </section>
    </div>
  `;

	static components = { HeadingComponent };

	declare state: SendState;
	/** Read once on mount: the values every arming of this screen is given. */
	readonly settings: TransferSettings = getTransferSettings();

	private samples: RateSample[] = [];
	private screen = new ScreenHold(KeepAwakePlugin, { bright: false });
	/** The screen is held on (between a hold and its release). */
	private holding = false;
	/** The app is in the background: nothing holds the screen until it comes back. */
	private paused = false;
	private handles: Promise<PluginListenerHandle>[] = [];
	/** Stops watching the send requests; set once the screen can prepare a file. */
	private unwatch: (() => void) | null = null;
	private native = nfcTransferAvailable();
	private gone = false;
	/** Counts the prepareSend calls: only the answer to the last one is shown. */
	private prepareSeq = 0;
	/** The user tapped Cancel: every cancelled event from then on is theirs. */
	private userCancel = false;
	/** The session the user answered « Différent » for: its cancelled event is theirs, a takeover's is not. */
	private codeCancelFor: string | null = null;
	/** What getStatus answered on mount, or null when it could not be read. */
	private status: TransferStatus | null = null;
	/** The Wi-Fi Direct permission is being asked before an arming. */
	private askingWifi = false;

	get breadcrumbs() {
		return [
			{ label: "Options", url: "/options" },
			{ label: this.t("heading.nfc_transfer"), url: "/nfc_transfer" },
		];
	}

	setup() {
		this.state = useState<SendState>({
			view: this.native ? "empty" : "unavailable",
			file: null,
			sessionId: null,
			peerName: "",
			code: "",
			codeAnswered: false,
			accepted: false,
			done: 0,
			total: 0,
			link: "nfc",
			rateText: null,
			etaText: null,
			notice: null,
			wifiStarting: false,
			wifiReason: null,
			pause: null,
			shareAsk: null,
			failure: "",
			byPeer: false,
		});
		onMounted(() => void this.start());
		onWillUnmount(() => this.stop());
	}

	// ------------------------------------------------------------------
	// Template helpers

	/** The receiver's announced name, or « Appareil sans nom ». */
	get peerLabel(): string {
		return this.state.peerName ? this.state.peerName : this.t("nfc_transfer.no_name");
	}

	/** The question asked for a share that came while the file shown is armed or live. */
	get shareAskText(): string {
		return this.t("nfc_transfer.send.share_ask", { name: this.state.file?.name ?? "" });
	}

	get familyLabel(): string {
		return this.state.file?.kind === "image" ? this.t("nfc_transfer.family.image") : this.t("nfc_transfer.family.audio");
	}

	/** The question of the reduce view, with the photo's size. */
	get reduceAsk(): string {
		return this.t("nfc_transfer.reduce.ask", { size: this.size(this.state.file?.size ?? 0) });
	}

	/** The device check waits for this phone's answer to the code shown. */
	get codeAsked(): boolean {
		return this.settings.verifyDevice && !!this.state.code && !this.state.codeAnswered;
	}

	/** Why the receiver takes the file over NFC, more slowly, as this phone says it. */
	reasonLine(reason: WifiReason): string {
		return wifiReasonText(this.t, "send", reason);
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
			case "removed":
				return this.t("nfc_transfer.removed");
			case "no_hce":
				return this.t("nfc_transfer.no_hce");
			case "preparing":
				return this.t("nfc_transfer.send.preparing");
			case "reduce":
				return this.reduceAsk;
			case "ready":
				return s.file ? s.file.name : "";
			case "armed":
				return this.t("nfc_transfer.send.approach");
			case "arm_expired":
				return s.pause === "too_many_attempts"
					? this.t("nfc_transfer.send.too_many_attempts")
					: this.t("nfc_transfer.send.arm_expired");
			case "other_receiver":
				return this.t("nfc_transfer.send.other_receiver");
			case "connected":
				return this.t("nfc_transfer.send.connected_to", { name: this.peerLabel });
			case "peer_deciding":
				return this.t("nfc_transfer.send.peer_deciding", { name: this.peerLabel });
			case "sending":
				if (s.wifiStarting) return this.t("nfc_transfer.wifi.starting");
				if (s.link !== "nfc") return this.t("nfc_transfer.link.wifi");
				return s.wifiReason
					? this.reasonLine(s.wifiReason) + " · " + this.t("nfc_transfer.keep_together")
					: this.t("nfc_transfer.keep_together");
			case "link_lost":
				return this.t("nfc_transfer.send.link_lost");
			case "done":
				return this.t("nfc_transfer.send.done", { name: this.peerLabel });
			case "refused":
				return this.t("nfc_transfer.send.refused", { name: this.peerLabel });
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

	// ------------------------------------------------------------------
	// Lifecycle

	private async start(): Promise<void> {
		if (!this.native) return;
		const request = takeSendRequest();
		const blocked = await this.blockedView();
		if (this.gone) return;
		if (blocked) {
			this.show(blocked);
			return;
		}
		this.track(NfcTransferPlugin.addListener("transfer", (ev) => this.onEvent(ev)));
		this.track(App.addListener("pause", () => {
			if (this.gone) return;
			this.paused = true;
			this.syncScreen();
		}));
		this.track(App.addListener("resume", () => {
			if (this.gone) return;
			this.paused = false;
			this.syncScreen();
			void this.onResume();
		}));
		this.unwatch = watchSendRequests(() => void this.onRequest());
		// A request put while the status was read is the newer one.
		const latest = takeSendRequest() ?? request;
		if (latest) await this.prepare(latest.uri, latest.origin);
	}

	/**
	 * A request put while the screen is shown replaces the file shown, as a
	 * pick does, unless that file is armed or live: then it waits for the
	 * user's answer (shareAsk).
	 */
	private async onRequest(): Promise<void> {
		if (this.gone) return;
		const request = takeSendRequest();
		if (!request) return;
		if (ASK_FIRST.has(this.state.view)) {
			this.state.shareAsk = request;
			return;
		}
		await this.replaceWith(request.uri, request.origin);
	}

	/**
	 * The view that replaces the screen when this build or phone cannot
	 * send, or null. A status that cannot be read leaves the screen usable:
	 * prepareSend and armSend still answer with their own reasons.
	 */
	private async blockedView(): Promise<SendView | null> {
		try {
			const status = await NfcTransferPlugin.getStatus();
			this.status = status;
			if (status.removed) return "removed";
			if (!status.hce) return "no_hce";
		} catch (error) {
			console.warn("[nfc-transfer] getStatus failed:", error);
		}
		return null;
	}

	private stop(): void {
		this.gone = true;
		this.unwatch?.();
		this.unwatch = null;
		for (const handle of this.handles) {
			void handle.then((h) => h.remove()).catch(() => undefined);
		}
		this.handles = [];
		if (this.holding) {
			this.holding = false;
			void this.screen.release();
		}
		if (this.native) {
			NfcTransferPlugin.cancelSend().catch((error) => console.warn("[nfc-transfer] cancelSend failed:", error));
		}
	}

	/** Keeps a listener's handle for unmount; a listener that fails is logged. */
	private track(handle: Promise<PluginListenerHandle>): void {
		handle.catch((error) => console.warn("[nfc-transfer] listener failed:", error));
		this.handles.push(handle);
	}

	/** Sets the view, and holds or releases the screen to match it. */
	private show(view: SendView): void {
		this.state.view = view;
		this.syncScreen();
	}

	/** The screen on while the app is in front and the view is armed or live; given back otherwise. */
	private syncScreen(): void {
		const want = !this.gone && !this.paused && AWAKE.has(this.state.view);
		if (want === this.holding) return;
		this.holding = want;
		void (want ? this.screen.hold() : this.screen.release());
	}

	/**
	 * The plugin keeps its sender through a pause and lets it accept again
	 * on resume, unless its arming ran out meanwhile: an armed screen then
	 * offers « Envoyer », and so it does when the sender is gone. A resume
	 * never arms by itself, since a new arming would give a new deadline
	 * and a fresh count of handshakes not accepted.
	 */
	private async onResume(): Promise<void> {
		if (this.state.view !== "armed") return;
		let send: TransferRoleState | null;
		try {
			send = (await NfcTransferPlugin.getState()).send;
		} catch (error) {
			console.warn("[nfc-transfer] getState failed:", error);
			return;
		}
		if (this.gone || this.state.view !== "armed") return;
		if (send === null) {
			this.state.pause = "arm_expired";
		} else if (send.state === "waiting" && (send.reason === "arm_expired" || send.reason === "too_many_attempts")) {
			this.state.pause = send.reason;
		} else {
			return;
		}
		this.show("arm_expired");
	}

	// ------------------------------------------------------------------
	// Events

	onEvent(ev: TransferEvent): void {
		if (this.gone || ev.type === "shared" || ev.role !== "send") return;
		const live = LIVE.has(this.state.view);
		switch (ev.type) {
			case "connected":
				if (ev.sessionId !== this.state.sessionId) this.newSession(ev.sessionId);
				this.state.peerName = ev.peerName;
				this.state.code = ev.code;
				this.show(ev.resumed && this.state.accepted ? "sending" : "connected");
				break;
			case "waiting":
				switch (ev.reason) {
					case "link_lost":
						if (live) this.show("link_lost");
						break;
					case "peer_deciding":
						if (live) this.show("peer_deciding");
						break;
					case "own_code":
						if (live && this.codeAsked) this.show("connected");
						break;
					case "other_receiver":
						if (live) this.show("other_receiver");
						break;
					case "wifi_starting":
						if (live) this.state.wifiStarting = true;
						break;
					case "arm_expired":
					case "too_many_attempts":
						this.state.pause = ev.reason;
						// A live session goes on; after one that ended, its own view offers to send again.
						if (this.state.view === "armed") this.show("arm_expired");
						break;
					default:
						break;
				}
				break;
			case "progress":
				this.state.done = ev.done;
				this.state.total = ev.total;
				this.state.link = ev.link;
				this.state.accepted = true;
				if (ev.done > 0) this.state.wifiStarting = false;
				this.measure(ev.done, ev.total);
				this.show("sending");
				break;
			case "link":
				this.state.link = ev.link;
				this.state.wifiStarting = false;
				if (ev.fallback) this.state.notice = this.t("nfc_transfer.link.fallback");
				if (ev.reason !== undefined) this.state.wifiReason = wifiReasonOf(ev.reason);
				break;
			case "done":
				this.show("done");
				break;
			case "refused":
				this.show("refused");
				break;
			case "failed":
				if (ev.reason === "wifi_failed") {
					this.state.notice = failureText(this.t, "wifi_failed");
					break;
				}
				this.state.failure = failureText(this.t, failureOf({ code: ev.reason }));
				this.show("failed");
				break;
			case "cancelled":
				if (ev.byPeer || this.userCancel
					|| (this.codeCancelFor !== null && this.codeCancelFor === this.state.sessionId)) {
					this.state.byPeer = ev.byPeer;
					this.show("cancelled");
					break;
				}
				// Not this user's cancel: a new receiver took the session over, its connected follows.
				this.newSession(null);
				this.show(this.state.pause ? "arm_expired" : "armed");
				break;
			default:
				break;
		}
	}

	/** Starts the figures over for another session. */
	private newSession(sessionId: string | null): void {
		this.state.sessionId = sessionId;
		this.state.peerName = "";
		this.state.code = "";
		this.state.codeAnswered = false;
		this.state.accepted = false;
		this.state.done = 0;
		this.state.total = this.state.file?.size ?? 0;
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

	/**
	 * Copies the file of `uri` natively and shows it ready, or asks first
	 * whether to shrink it, or shows the reason it cannot be sent. `origin`
	 * goes to prepareSend, which checks a shared URI again. A newer call
	 * makes the plugin cut this copy, and its answer, whenever it comes, is
	 * ignored.
	 */
	private async prepare(uri: string, origin: SendOrigin): Promise<void> {
		const seq = ++this.prepareSeq;
		this.show("preparing");
		try {
			const file = await NfcTransferPlugin.prepareSend({ uri, threshold: this.settings.threshold, origin });
			if (this.gone || seq !== this.prepareSeq) return;
			this.state.file = file;
			this.newSession(null);
			this.state.pause = null;
			this.show(file.reducible ? "reduce" : "ready");
		} catch (e) {
			if (this.gone || seq !== this.prepareSeq) return;
			this.state.file = null;
			this.state.failure = failureText(this.t, failureOf(e));
			this.show("failed");
		}
	}

	/**
	 * The picker, then the file picked prepared. A file shown before is
	 * given up first: its sender, if any, is cancelled and its copy deleted,
	 * so no phone can still receive it while another one is on screen. A
	 * picker closed without a choice changes nothing.
	 */
	async pick(): Promise<void> {
		let picked: { uri?: string; cancelled?: boolean };
		try {
			picked = await NfcTransferPlugin.pickFile();
		} catch (e) {
			if (this.gone) return;
			this.state.failure = failureText(this.t, failureOf(e));
			this.show("failed");
			return;
		}
		if (this.gone || !picked.uri) return;
		await this.replaceWith(picked.uri, "picker");
	}

	/** « Garder l'envoi »: the shared file is dropped, the file shown goes on. */
	shareKeep(): void {
		this.state.shareAsk = null;
	}

	/** « Remplacer »: the file shown goes as after a pick, then the shared file is prepared. */
	async shareReplace(): Promise<void> {
		const request = this.state.shareAsk;
		if (!request) return;
		this.state.shareAsk = null;
		await this.replaceWith(request.uri, request.origin);
	}

	/**
	 * Prepares `uri` in place of the file shown. That file goes first: its
	 * sender stops (a live session's cancelled event is this user's, as
	 * after « Annuler ») and the plugin deletes its copy.
	 */
	private async replaceWith(uri: string, origin: SendOrigin): Promise<void> {
		this.state.shareAsk = null;
		if (this.state.file) {
			this.state.file = null;
			this.userCancel = true;
			await NfcTransferPlugin.cancelSend().catch((error) => console.warn("[nfc-transfer] cancelSend failed:", error));
			if (this.gone) return;
		}
		await this.prepare(uri, origin);
	}

	/**
	 * « Réduire »: the shrunk copy replaces the photo shown, ready to send,
	 * with a note when it is still above the threshold. A result that comes
	 * after another file replaced the photo is ignored. When shrinking
	 * fails the original stays ready with the reason as a note, unless the
	 * plugin no longer holds it (unknown_send), which is a failure.
	 */
	async reduce(): Promise<void> {
		const file = this.state.file;
		if (!file || this.state.view !== "reduce") return;
		const sendId = file.sendId;
		this.show("preparing");
		try {
			const reduced = await NfcTransferPlugin.reduceImage({ sendId });
			if (this.gone || this.state.file?.sendId !== sendId) return;
			this.state.file = reduced;
			this.newSession(null);
			if (reduced.size > this.settings.threshold) {
				this.state.notice = this.t("nfc_transfer.reduce.still_large", { size: this.size(reduced.size) });
			}
			this.show("ready");
		} catch (e) {
			if (this.gone || this.state.file?.sendId !== sendId) return;
			const reason = failureOf(e);
			if (reason === "unknown_send") {
				this.state.file = null;
				this.state.failure = failureText(this.t, reason);
				this.show("failed");
				return;
			}
			this.state.notice = failureText(this.t, reason);
			this.show("ready");
		}
	}

	/** « Envoyer telle quelle »: the original is armed as « Envoyer » would. */
	async sendAsIs(): Promise<void> {
		if (this.state.view !== "reduce") return;
		await this.arm();
	}

	/**
	 * « Envoyer » and « Envoyer à un autre téléphone ». Above the threshold,
	 * on a phone that can use Wi-Fi Direct, its permission is asked first;
	 * the arming offers Wi-Fi Direct only when it is granted.
	 */
	async arm(): Promise<void> {
		const file = this.state.file;
		if (!file || this.askingWifi) return;
		const wifi = await this.wifiFor(file);
		if (this.gone || this.state.file?.sendId !== file.sendId) return;
		this.newSession(null);
		if (wifi === "denied") this.state.notice = this.t("nfc_transfer.wifi.denied");
		this.state.pause = null;
		this.userCancel = false;
		this.codeCancelFor = null;
		transferJournal.armed(file);
		// Shown before the call: a phone may connect before it resolves.
		this.show("armed");
		const s = this.settings;
		try {
			await NfcTransferPlugin.armSend({
				sendId: file.sendId, verifyDevice: s.verifyDevice, deviceName: s.deviceName,
				wifiDirect: wifi === "granted",
			});
		} catch (e) {
			if (this.gone) return;
			const reason = failureOf(e);
			if (reason === "unknown_send") this.state.file = null;
			this.state.failure = failureText(this.t, reason);
			this.show("failed");
		}
	}

	/**
	 * The Wi-Fi Direct answer for file: "none" at or below the threshold or
	 * on a phone that cannot use it (nothing asked), else the permission,
	 * asked when not granted; a call that fails counts as refused.
	 */
	private async wifiFor(file: PreparedFile): Promise<"none" | "granted" | "denied"> {
		if (file.size <= this.settings.threshold || !this.status?.wifiDirect) return "none";
		this.askingWifi = true;
		try {
			if ((await NfcTransferPlugin.wifiPermission()).state === "granted") return "granted";
			return (await NfcTransferPlugin.requestWifiPermission()).state === "granted" ? "granted" : "denied";
		} catch (error) {
			console.warn("[nfc-transfer] Wi-Fi Direct permission failed:", error);
			return "denied";
		} finally {
			this.askingWifi = false;
		}
	}

	/**
	 * Cancel: the plugin ends the live session (its receiver is told) and
	 * deletes the copy. With no session live there is no cancelled event,
	 * so the view changes here.
	 */
	async cancel(): Promise<void> {
		this.userCancel = true;
		try {
			await NfcTransferPlugin.cancelSend();
		} catch (e) {
			if (this.gone) return;
			this.state.failure = failureText(this.t, failureOf(e));
			this.show("failed");
			return;
		}
		if (this.gone) return;
		this.state.file = null;
		if (this.state.view !== "cancelled") {
			this.state.byPeer = false;
			this.show("cancelled");
		}
	}

	async codeSame(): Promise<void> {
		const sessionId = this.state.sessionId;
		if (sessionId === null) return;
		this.state.codeAnswered = true;
		await this.call(() => NfcTransferPlugin.confirmCode({ sessionId, same: true }));
	}

	/**
	 * « Différent »: the plugin cancels that session and keeps the file,
	 * which can be sent again. Only a cancelled event while that session
	 * is shown is this user's: once a takeover's connected event shows
	 * another session, its cancelled event is a takeover's again.
	 */
	async codeDifferent(): Promise<void> {
		const sessionId = this.state.sessionId;
		if (sessionId === null) return;
		this.state.codeAnswered = true;
		this.codeCancelFor = sessionId;
		await this.call(() => NfcTransferPlugin.confirmCode({ sessionId, same: false }));
	}

	/** « Recommencer avec ce téléphone »: the live session ends unannounced and the next phone opens a new one. */
	async restart(): Promise<void> {
		this.newSession(null);
		this.state.pause = null;
		this.show("armed");
		await this.call(() => NfcTransferPlugin.restartSend());
	}

	/** A rejected call shows its failure; the screen stays usable. */
	private async call(fn: () => Promise<void>): Promise<void> {
		try {
			await fn();
		} catch (e) {
			if (this.gone) return;
			this.state.failure = failureText(this.t, failureOf(e));
			this.show("failed");
		}
	}
}
