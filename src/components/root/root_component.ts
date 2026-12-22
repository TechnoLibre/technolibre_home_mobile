import { onWillDestroy, useState, xml } from "@odoo/owl";

import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";

import { androidBack } from "../../js/backGuard";
import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { StorageConstants } from "../../constants/storage";
import { resolveRoute } from "../../services/note/noteConflict";
import { PULLED_RUN_MS } from "../../services/note/pullChanges";
import { StorageGetResult, StorageUtils } from "../../utils/storageUtils";

import { ContentComponent } from "../content/content_component";
import { MediaMiniPlayerComponent } from "../media/mini_player/media_mini_player_component";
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
			<MediaMiniPlayerComponent />
			<NavbarComponent />
		</main>
		<t t-if="state.isLoadingApps or state.isSaving">
			<div class="app-status-overlay" role="status" aria-live="polite" aria-atomic="true">
				<div class="app-status-spinner" aria-hidden="true"></div>
				<t t-if="state.isLoadingApps"><t t-esc="t('label.loading')"/></t>
				<t t-elif="state.isSaving"><t t-esc="t('message.saving')"/></t>
			</div>
		</t>
		<div class="pulled-run-region" role="status" aria-live="polite">
			<div t-if="pulledRunShown()" class="pulled-run">
				<span class="pulled-run__text" t-esc="pulledRunText()"/>
				<button type="button" class="pulled-run__btn" t-on-click="seePulledRun" t-esc="pulledRunAction()"/>
				<button type="button" class="pulled-run__close" t-on-click="closePulledRun" t-att-aria-label="t('aria.close_notification')">✕</button>
			</div>
		</div>
		<NfcReceivedNoticeComponent />
		<VideoCameraComponent
			t-if="state.isCameraOpen"
			entryId="state.videoEntryId"
		/>
		<PairingPromptComponent />
	`;

	static components = { ContentComponent, MediaMiniPlayerComponent, NavbarComponent, NfcReceivedNoticeComponent, PairingPromptComponent, VideoCameraComponent };

	setup() {
		this.state = useState({
			title: "This is my title",
			isCameraOpen: false,
			videoEntryId: undefined,
			/**
			 * The notes the sync runs shown in the run message changed, and those they put in conflict; the
			 * message shows while either list has one.
			 */
			pulledRun: { noteIds: [] as string[], conflictNoteIds: [] as string[] },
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
	 * Shows the run message for PULLED_RUN_MS, from a NOTES_PULLED_RUN's
	 * { noteIds, conflictNoteIds }. While it shows, a later run's notes join
	 * those shown, each counted once, and the PULLED_RUN_MS start again: two
	 * servers pulled a moment apart give one message. A run naming no note
	 * shows nothing. The conflicts shown before it are read again
	 * (dropSettledConflicts): one settled since counts no more.
	 */
	showPulledRun(event: any) {
		const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((id) => typeof id === "string") : []);
		const noteIds = ids(event?.detail?.noteIds);
		const conflictNoteIds = ids(event?.detail?.conflictNoteIds);
		if (noteIds.length === 0 && conflictNoteIds.length === 0) return;
		const shown = this.state.pulledRun;
		this.stopPulledRunTimer();
		this.state.pulledRun = {
			noteIds: [...new Set([...shown.noteIds, ...noteIds])],
			conflictNoteIds: [...new Set([...shown.conflictNoteIds, ...conflictNoteIds])],
		};
		this._pulledRunTimer = setTimeout(() => this.closePulledRun(), PULLED_RUN_MS);
		if (shown.conflictNoteIds.length > 0) void this.dropSettledConflicts(shown.conflictNoteIds);
	}

	/**
	 * Takes out of the message the notes of ids no longer in conflict on a
	 * live server (DatabaseService.getConflictNoteIds): a conflict resolved
	 * while the message showed is not counted again when a later run joins
	 * it. A note the later run changed then counts as updated. A failed
	 * read leaves the message as it is.
	 */
	private async dropSettledConflicts(ids: string[]): Promise<void> {
		const open = await this.env.databaseService?.getConflictNoteIds().catch(() => null);
		if (!open) return;
		const settled = new Set(ids.filter((id) => !open.has(id)));
		if (settled.size === 0) return;
		const run = this.state.pulledRun;
		this.state.pulledRun = {
			noteIds: run.noteIds,
			conflictNoteIds: run.conflictNoteIds.filter((id: string) => !settled.has(id)),
		};
	}

	pulledRunShown(): boolean {
		return this.state.pulledRun.noteIds.length > 0 || this.state.pulledRun.conflictNoteIds.length > 0;
	}

	/** The run's counts: a note both changed and in conflict counts as a conflict only. */
	private pulledRunCounts(): { updated: number; conflicts: number } {
		const conflicts = new Set(this.state.pulledRun.conflictNoteIds);
		return {
			updated: this.state.pulledRun.noteIds.filter((id: string) => !conflicts.has(id)).length,
			conflicts: conflicts.size,
		};
	}

	/**
	 * « N notes mises à jour depuis Odoo », « N notes mises à jour, M en
	 * conflit », or with conflicts only « N note(s) en conflit avec Odoo »;
	 * each count from its _one or _other key.
	 */
	pulledRunText(): string {
		const { updated, conflicts: count } = this.pulledRunCounts();
		if (count === 0) {
			return updated === 1 ? this.t("note_pulled.run_one") : this.t("note_pulled.run_other", { count: updated });
		}
		if (updated === 0) {
			return count === 1 ? this.t("note_pulled.conflicts_only_one") : this.t("note_pulled.conflicts_only_other", { count });
		}
		return this.t("note_pulled.run_mixed", {
			updated: updated === 1 ? this.t("note_pulled.updated_one") : this.t("note_pulled.updated_other", { count: updated }),
			conflicts: count === 1 ? this.t("note_pulled.in_conflict_one") : this.t("note_pulled.in_conflict_other", { count }),
		});
	}

	/** The message's button: « Résoudre » for one conflict alone, « Voir » otherwise. */
	pulledRunAction(): string {
		return this.resolvesOne() ? this.t("note_pulled.resolve") : this.t("note_pulled.see");
	}

	/** The note in conflict when the run names it and no other note; null otherwise. */
	private resolvesOne(): string | null {
		const { updated, conflicts } = this.pulledRunCounts();
		return updated === 0 && conflicts === 1 ? this.state.pulledRun.conflictNoteIds[0] : null;
	}

	/**
	 * The message's button: closes it, then opens the note on its conflict
	 * sheet (« Résoudre », resolveRoute), or the list of the badged notes and
	 * those in conflict (« Voir », /notes/updated).
	 */
	seePulledRun() {
		const noteId = this.resolvesOne();
		this.closePulledRun();
		this.navigate(noteId ? resolveRoute(noteId) : "/notes/updated");
	}

	closePulledRun() {
		this.stopPulledRunTimer();
		this.state.pulledRun = { noteIds: [], conflictNoteIds: [] };
	}

	private stopPulledRunTimer() {
		if (this._pulledRunTimer) clearTimeout(this._pulledRunTimer);
		this._pulledRunTimer = null;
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
		const onPulledRun = this.showPulledRun.bind(this);
		this.eventBus.addEventListener(Events.OPEN_CAMERA, onOpenCamera);
		this.eventBus.addEventListener(Events.CLOSE_CAMERA, onCloseCamera);
		this.eventBus.addEventListener(Events.NOTES_PULLED_RUN, onPulledRun);
		onWillDestroy(() => {
			this.eventBus.removeEventListener(Events.OPEN_CAMERA, onOpenCamera);
			this.eventBus.removeEventListener(Events.CLOSE_CAMERA, onCloseCamera);
			this.eventBus.removeEventListener(Events.NOTES_PULLED_RUN, onPulledRun);
		});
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