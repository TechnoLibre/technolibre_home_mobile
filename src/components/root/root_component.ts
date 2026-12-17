import { onWillDestroy, useState, xml } from "@odoo/owl";

import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";

import { androidBack } from "../../js/backGuard";
import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { StorageConstants } from "../../constants/storage";
import { networkService } from "../../services/networkService";
import { PULLED_RUN_MS } from "../../services/note/pullChanges";
import { StorageGetResult, StorageUtils } from "../../utils/storageUtils";

import { ContentComponent } from "../content/content_component";
import { NavbarComponent } from "../navbar/navbar_component";
import { NfcReceivedNoticeComponent } from "../options/nfc/nfc_received_notice_component";
import { PairingPromptComponent } from "../pairing/prompt/pairing_prompt_component";
import { VideoCameraComponent } from "../video_camera/video_camera_component";

export class RootComponent extends EnhancedComponent {
	static template = xml`
		<t t-if="state.isLoadingApps or state.isSaving">
			<div class="app-status-overlay" role="status" aria-live="polite" aria-atomic="true">
				<div class="app-status-spinner" aria-hidden="true"></div>
				<t t-if="state.isLoadingApps"><t t-esc="t('label.loading')"/></t>
				<t t-elif="state.isSaving"><t t-esc="t('message.saving')"/></t>
			</div>
		</t>
		<main
			id="main"
			t-att-class="{
				'hidden': state.isCameraOpen
			}"
		>
			<ContentComponent />
			<NavbarComponent />
		</main>
		<t t-if="state.isLoadingApps or state.isSaving">
			<div class="app-status-overlay" role="status" aria-live="polite" aria-atomic="true">
				<div class="app-status-spinner" aria-hidden="true"></div>
				<t t-if="state.isLoadingApps"><t t-esc="t('label.loading')"/></t>
				<t t-elif="state.isSaving"><t t-esc="t('message.saving')"/></t>
			</div>
		</t>
		<div t-if="state.syncBanner" class="sync-banner" role="alert" aria-live="assertive">
			<span>☁ <t t-esc="state.syncBannerCount"/><t t-esc="t('message.odoo_changes_available')"/></span>
			<button class="sync-banner__btn" t-on-click="onSyncBannerSync"><t t-esc="t('button.synchronise')"/></button>
			<button class="sync-banner__close" t-on-click="onSyncBannerDismiss" t-att-aria-label="t('aria.close_notification')">✕</button>
		</div>
		<div class="pulled-run-region" role="status" aria-live="polite">
			<div t-if="state.pulledRun > 0" class="pulled-run">
				<span class="pulled-run__text" t-esc="pulledRunText()"/>
				<button type="button" class="pulled-run__btn" t-on-click="seePulledRun" t-esc="t('note_pulled.see')"/>
				<button type="button" class="pulled-run__close" t-on-click="closePulledRun" t-att-aria-label="t('aria.close_notification')">✕</button>
			</div>
		</div>
		<NfcReceivedNoticeComponent />
		<VideoCameraComponent
			t-if="state.isCameraOpen"
			entryId="state.videoEntryId"
		/>
		<div id="video-player__wrapper"></div>
		<PairingPromptComponent />
	`;

	static components = { ContentComponent, NavbarComponent, NfcReceivedNoticeComponent, PairingPromptComponent, VideoCameraComponent };

	setup() {
		this.state = useState({
			title: "This is my title",
			isCameraOpen: false,
			videoEntryId: undefined,
			syncBanner: false,
			syncBannerCount: 0,
			syncBannerCreds: null as any,
			/** The notes the last sync run changed, shown in the run message while above 0. */
			pulledRun: 0,
		});
		this.enableEdgeToEdge();
		this.setupAndroidBackButton();
		this.setDefaultBiometryStorageValue();
		this.listenForEvents();
		onWillDestroy(() => this.stopPulledRunTimer());
	}

	/** Hides the run message PULLED_RUN_MS after it was shown last. */
	private _pulledRunTimer: ReturnType<typeof setTimeout> | null = null;

	/**
	 * The banner's « Synchroniser »: probes the server's optional modules
	 * again, as any sync tapped by hand (SyncService.recheckOptionalModels;
	 * offline, the cache stays), then pulls every note of its server,
	 * reloads the notes and, when the pull changed some, says how many
	 * (NOTES_PULLED_RUN), as a background sync does. A failure only warns,
	 * and a failed recheck does not stop the pull.
	 */
	async onSyncBannerSync() {
		this.state.syncBanner = false;
		if (!this.state.syncBannerCreds) return;
		try {
			const online = await networkService.isOnline();
			await this.syncService.recheckOptionalModels(this.state.syncBannerCreds, { online });
		} catch (e) {
			console.warn("[sync banner] recheck failed:", e instanceof Error ? e.name : typeof e);
		}
		try {
			const { noteIds } = await this.syncService.pullNotesReport(this.state.syncBannerCreds, new Date(0));
			this.eventBus.trigger(Events.RELOAD_NOTES);
			if (noteIds.length > 0) this.eventBus.trigger(Events.NOTES_PULLED_RUN, { count: noteIds.length });
		} catch (e) {
			console.warn("[sync banner] pull failed:", e);
		}
	}

	/** Shows « N notes mises à jour depuis Odoo » for PULLED_RUN_MS; a count of 0 or none shows nothing. */
	showPulledRun(event: any) {
		const count = Number(event?.detail?.count) || 0;
		if (count <= 0) return;
		this.stopPulledRunTimer();
		this.state.pulledRun = count;
		this._pulledRunTimer = setTimeout(() => this.closePulledRun(), PULLED_RUN_MS);
	}

	pulledRunText(): string {
		const count = this.state.pulledRun;
		return count === 1 ? this.t("note_pulled.run_one") : this.t("note_pulled.run_other", { count });
	}

	/** « Voir »: closes the message and opens the list filtered on the badged notes. */
	seePulledRun() {
		this.closePulledRun();
		this.navigate("/notes/updated");
	}

	closePulledRun() {
		this.stopPulledRunTimer();
		this.state.pulledRun = 0;
	}

	private stopPulledRunTimer() {
		if (this._pulledRunTimer) clearTimeout(this._pulledRunTimer);
		this._pulledRunTimer = null;
	}

	onSyncBannerDismiss() {
		this.state.syncBanner = false;
	}

	private async enableEdgeToEdge() {
		if (Capacitor.getPlatform() === "android") {
			StatusBar.setStyle({ style: Style.Dark });
		}
	}

	private setupAndroidBackButton() {
		if (!Capacitor.isNativePlatform()) return;
		// Back goes back, or leaves the app at the first screen; nothing while a screen blocks it (backGuard).
		App.addListener("backButton", data => {
			androidBack(data, { back: () => window.history.back(), exit: () => void App.exitApp() });
		});
	}

	private async setDefaultBiometryStorageValue() {
		if (!Capacitor.isNativePlatform()) return;
		const getResult: StorageGetResult = await StorageUtils.getValueByKey(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY);

		if (!getResult.keyExists) {
			await StorageUtils.setKeyValuePair(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY, false);
		}
	}

	private listenForEvents() {
		const onOpenCamera = this.showCamera.bind(this);
		const onCloseCamera = this.hideCamera.bind(this);
		const onSyncChanges = this.showSyncBanner.bind(this);
		const onPulledRun = this.showPulledRun.bind(this);
		this.eventBus.addEventListener(Events.OPEN_CAMERA, onOpenCamera);
		this.eventBus.addEventListener(Events.CLOSE_CAMERA, onCloseCamera);
		this.eventBus.addEventListener(Events.SYNC_CHANGES_DETECTED, onSyncChanges);
		this.eventBus.addEventListener(Events.NOTES_PULLED_RUN, onPulledRun);
		onWillDestroy(() => {
			this.eventBus.removeEventListener(Events.OPEN_CAMERA, onOpenCamera);
			this.eventBus.removeEventListener(Events.CLOSE_CAMERA, onCloseCamera);
			this.eventBus.removeEventListener(Events.SYNC_CHANGES_DETECTED, onSyncChanges);
			this.eventBus.removeEventListener(Events.NOTES_PULLED_RUN, onPulledRun);
		});
	}

	private showSyncBanner(event: any) {
		const { count, creds } = event?.detail ?? {};
		this.state.syncBannerCount = count ?? 0;
		this.state.syncBannerCreds = creds ?? null;
		this.state.syncBanner = true;
		// Auto-dismiss after 8 seconds
		setTimeout(() => { this.state.syncBanner = false; }, 8000);
	}

	private showCamera(event: any) {
		this.state.isCameraOpen = true;
		this.state.videoEntryId = event?.detail?.entryId;
	}

	private hideCamera(_event: any) {
		this.state.isCameraOpen = false;
		this.state.videoEntryId = undefined;
	}
}