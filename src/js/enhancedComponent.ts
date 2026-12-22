import { Component, EventBus } from "@odoo/owl";
import { t } from "../i18n";
import { SimpleRouter } from "./router";
import { AppService } from "../services/appService";
import { NoteService } from "../services/note/noteService";
import { IntentService } from "../services/intentService";
import { DatabaseService } from "../services/databaseService";
import { SyncService } from "../services/syncService";
import type { ChatService } from "../services/chat/chatService";
import { NotificationService } from "../services/notificationService";
import { ServerService } from "../services/serverService";
import { DeploymentService } from "../services/deploymentService";
import { TranscriptionService } from "../services/transcriptionService";
import { TranslationService } from "../services/translationService";
import { MarianService } from "../services/marianService";
import { ProcessService } from "../services/processService";
import { TagService } from "../services/tagService";
import { PromptService } from "../services/pairing/promptService";
import { PairingClient } from "../services/pairing/pairingClient";
import { KeyRenewalService } from "../services/pairing/keyRenewalService";
import { PairingService } from "../services/pairing/pairingService";
import { TrackStore } from "../services/map/trackStore";
import { MapStore } from "../services/map/mapStore";
import type { SecurityLogService } from "../services/security/securityLogService";
import type { ScanJournal } from "../services/security/scanJournal";
import type { AppEventLog } from "../services/security/appEvents";
import { MediaLibraryService } from "../services/media/mediaLibraryService";
import { MediaLibraryStore } from "../services/media/mediaLibraryStore";
import { MediaPlayerService } from "../services/media/mediaPlayerService";
import { Events } from "../constants/events";

export abstract class EnhancedComponent extends Component {
	public state: any = undefined;

	public get router(): SimpleRouter {
		return this.env.router;
	}

	public get eventBus(): EventBus {
		return this.env.eventBus;
	}

	public get appService(): AppService {
		return this.env.appService;
	}

	public get intentService(): IntentService {
		return this.env.intentService;
	}

	public get noteService(): NoteService {
		return this.env.noteService;
	}

	public get databaseService(): DatabaseService {
		return this.env.databaseService;
	}

	public get syncService(): SyncService {
		return this.env.syncService;
	}

	public get chatService(): ChatService {
		return this.env.syncService.chat;
	}

	public get notificationService(): NotificationService {
		return this.env.notificationService;
	}

	public get serverService(): ServerService {
		return this.env.serverService;
	}

	public get deploymentService(): DeploymentService {
		return this.env.deploymentService;
	}

	public get transcriptionService(): TranscriptionService {
		return this.env.transcriptionService;
	}

	public get translationService(): TranslationService {
		return this.env.translationService;
	}

	public get marianService(): MarianService {
		return this.env.marianService;
	}

	public get processService(): ProcessService {
		return this.env.processService;
	}

	public get tagService(): TagService {
		return this.env.tagService;
	}

	public get promptService(): PromptService {
		return this.env.promptService;
	}

	public get pairingClient(): PairingClient {
		return this.env.pairingClient;
	}

	public get keyRenewalService(): KeyRenewalService {
		return this.env.keyRenewalService;
	}

	public get pairingService(): PairingService {
		return this.env.pairingService;
	}

	public get trackStore(): TrackStore {
		return this.env.trackStore;
	}

	public get mapStore(): MapStore {
		return this.env.mapStore;
	}

	/** The security log; undefined off a native platform, where the app has no database. */
	public get securityLog(): SecurityLogService | undefined {
		return this.env.securityLog;
	}

	/** The writer of the scans and audits into the security log; undefined off a native platform. */
	public get scanJournal(): ScanJournal | undefined {
		return this.env.scanJournal;
	}

	/** The writer of the app's own events into the security log; undefined off a native platform. */
	public get securityEvents(): AppEventLog | undefined {
		return this.env.securityEvents;
	}

	public get mediaLibrary(): MediaLibraryService {
		return this.env.mediaLibrary;
	}

	public get mediaLibraryStore(): MediaLibraryStore {
		return this.env.mediaLibraryStore;
	}

	public get mediaPlayer(): MediaPlayerService {
		return this.env.mediaPlayer;
	}

	/** Translation function — call as `t("key")` in templates and code. */
	public readonly t = t;

	public navigate(url: string): void {
		this.eventBus.dispatchEvent(
			new CustomEvent(Events.ROUTER_NAVIGATION, { detail: { url } })
		);
	}
}
