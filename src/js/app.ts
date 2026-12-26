import { defineCustomElements } from "@ionic/pwa-elements/loader";
import { RootComponent } from "../components/root/root_component";
import { EventBus, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { SplashScreen } from "@capacitor/splash-screen";
import { App } from "@capacitor/app";
import { SimpleRouter } from "./router";
import { AppService } from "../services/appService";
import { IntentService } from "../services/intentService";
import { NoteService } from "../services/note/noteService";
import { releaseUnusedGrants } from "../services/note/noteFileGrants";
import { MediaLibraryStore } from "../services/media/mediaLibraryStore";
import { MediaLibraryService } from "../services/media/mediaLibraryService";
import { MediaLibrary } from "../plugins/mediaLibraryPlugin";
import { MediaPlayer, mediaPlayerAvailable } from "../plugins/mediaPlayerPlugin";
import { MediaPlayerService } from "../services/media/mediaPlayerService";
import { NoteFile, noteFileAvailable } from "../plugins/noteFilePlugin";
import { DatabaseService } from "../services/databaseService";
import { runMigrations } from "../services/migrationService";
import { migrationBootProgress } from "./bootMigrationProgress";
import { APP_MIGRATIONS } from "../services/migrations";
import { TrackStore } from "../services/map/trackStore";
import { MapStore } from "../services/map/mapStore";
import { announceFinished, discardNoteTracks, reconcileAtBoot, reconcileTracks } from "../services/map/trackReconcile";
import { TrackRecorder } from "../plugins/trackRecorderPlugin";
import { RepoExtractorService } from "../services/repoExtractorService";
import { RepoEditService } from "../services/repoEditService";
import { CodeStyleService } from "../services/codeStyleService";
import { StreamDeckController } from "../services/streamDeckController";
import { StreamDeckCameraStreamer } from "../services/streamDeckCameraStreamer";
import { StreamDeckLcdTextRenderer } from "../services/streamDeckLcdTextRenderer";
import {
	streamDeckEventLog,
	reattachGaveUpText,
	permissionDeniedText,
} from "../services/streamDeckEventLog";
import { StreamDeckPlugin } from "../plugins/streamDeckPlugin";
import { KeepAwakePlugin } from "../plugins/keepAwakePlugin";
import { restoreDeckSleepAtBoot } from "../services/deckSleepCoupling";
import { restoreKeepAwakeAtBoot } from "../services/keepAwakePreference";
import { NfcPlugin } from "../plugins/nfcPlugin";
import { getNfcSettings } from "../services/nfc/nfcSettings";
import { receiveLaunchTag } from "../services/nfc/received";
import { syncCardAlias } from "../services/nfc/cardAlias";
import { receiveSharedContact } from "../services/nfc/sharedContact";
import { listenForTransferShares as listenForTransferSharesOf } from "../services/nfcTransfer/transferShare";
import { startTransferJournal } from "../services/nfcTransfer/transferJournal";
import { clearShareCache } from "../services/share/noteShareFiles";
import { TagService } from "../services/tagService";
import { ServerService } from "../services/serverService";
import { DeploymentService } from "../services/deploymentService";
import { persistEntryTranscription, TranscriptionService } from "../services/transcriptionService";
import { TranslationService } from "../services/translationService";
import { MarianService } from "../services/marianService";
import { ProcessService } from "../services/processService";
import { PromptService } from "../services/pairing/promptService";
import { PairingClient } from "../services/pairing/pairingClient";
import { nativePairingHttp } from "../services/pairing/pairingHttp";
import { KeyRenewalService } from "../services/pairing/keyRenewalService";
import { getDeviceFacts } from "../services/pairing/deviceFacts";
import { PairingService } from "../services/pairing/pairingService";
import { SecurityLogService } from "../services/security/securityLogService";
import { ScanJournal } from "../services/security/scanJournal";
import { AppEventLog, setBiometryFlusher } from "../services/security/appEvents";
import { alertTexts, syncDeviceChanges } from "../services/security/deviceWatch";
import { SecurityPlugin } from "../plugins/securityPlugin";
import { applyGraphicPrefs, readGraphicPrefs } from "../models/graphicPrefs";
import { loadHomePrefs } from "../models/homePrefs";
import { launchPathOf, openOnStartPage } from "./startPage";
import { SyncService } from "../services/syncService";
import { ChatLifecycle } from "../services/chat/chatLifecycle";
import { NotificationService } from "../services/notificationService";
import { ReminderService } from "../services/reminderService";
import { BiometryUtils } from "../utils/biometryUtils";
import { Events } from "../constants/events";
import { t } from "../i18n";
import { replanFromCache } from "../services/calendarReminders";
import { loadSyncConfigs } from "../models/syncConfig";
import { chatPushNative } from "../plugins/chatPushPlugin";
import { wirePushOpen } from "../services/chat/chatPushOpen";
// The call probe's boot hook in a CALL_SPIKE=1 build, a no-op otherwise (vite.config.ts)
import { bootCallProbe } from "@call-probe/boot";

// The bundle parsed and runs: index.html's boot watchdog (WebView too old) stands down
(window as { __bootWatchdog?: { started(): void } }).__bootWatchdog?.started();

const eventBus = new EventBus();

eventBus.addEventListener(Events.ROUTER_NAVIGATION, (event: any) => {
	window.history.pushState({}, "", event?.detail?.url);
});

eventBus.addEventListener(Events.OPEN_CAMERA, (_event: any) => {
	document.body.classList.add("transparent");
});

eventBus.addEventListener(Events.CLOSE_CAMERA, (_event: any) => {
	document.body.classList.remove("transparent");
});

function setBootStep(msg: string) {
	console.log(`[boot] ${msg}`);
	const el = document.getElementById("boot-step");
	if (el) el.textContent = msg;
}

/**
 * Pose un texte qui RESTE sous l'etape de demarrage.
 *
 * `setBootStep` se fait remplacer a chaque etape ; le resume des migrations
 * y disparaitrait en quelques centiemes de seconde. Ici il tient jusqu'a ce
 * que l'ecran de demarrage s'efface, ce qui laisse le temps de le lire sans
 * jamais attendre un geste.
 */
function setBootNote(msg: string) {
	const el = document.getElementById("boot-note");
	if (el) el.textContent = msg;
}

/**
 * Opens the "card received" screen for a card that launched or re-entered
 * the app, or shows the notice that offers it when another screen is in
 * use (see receiveLaunchTag), with the NFC settings read at that
 * moment. The records arrive through the launchTag event only: the plugin
 * retains the event of a cold launch until this listener exists, and
 * getLaunchTag() would hand the same records a second time, so it is not
 * called. Each card touch is therefore handled once.
 */
function listenForReceivedCards(): void {
	NfcPlugin.addListener("launchTag", (ev) => {
		receiveLaunchTag(ev.records, {
			settings: getNfcSettings(),
			navigate: (url) => eventBus.trigger(Events.ROUTER_NAVIGATION, { url }),
			// The start page the app opened on, untouched, receives a card as the home page does
			currentPath: () => launchPathOf(window.location.pathname),
			notify: () => eventBus.trigger(Events.NFC_RECEIVED_WAITING),
		}).catch((e) => console.warn("[nfc] received card not shown:", e));
	}).catch((e) => console.warn("[boot] NFC launchTag listener failed:", e));
}

/**
 * Opens the NFC write wizard on a contact shared to the app (see
 * receiveSharedContact). Added after mount, like listenForReceivedCards:
 * the plugin retains the event of a share made while the app was closed
 * or still locked until this listener exists.
 */
function listenForSharedContacts(): void {
	NfcPlugin.addListener("sharedContact", (ev) => {
		receiveSharedContact(ev, {
			navigate: (url) => eventBus.trigger(Events.ROUTER_NAVIGATION, { url }),
		});
	}).catch((e) => console.warn("[boot] NFC sharedContact listener failed:", e));
}

/**
 * Opens the NFC send screen on a picture or a song shared to « ERPLibre —
 * envoyer par NFC » (see listenForTransferShares of transferShare). Added
 * after mount, like listenForSharedContacts: the plugin retains the event
 * of a share made while the app was closed or still locked.
 */
function listenForTransferShares(): void {
	listenForTransferSharesOf((url) => eventBus.trigger(Events.ROUTER_NAVIGATION, { url }))
		.catch((e) => console.warn("[boot] NFC transfer share listener failed:", e));
}

/**
 * Writes the NFC transfer history from the plugin's events for the app's
 * whole life (see transferJournal): a transfer that ends once its screen
 * is left keeps its row.
 */
function listenForTransferHistory(db: DatabaseService): void {
	startTransferJournal(db).catch((e) => console.warn("[boot] NFC transfer history listener failed:", e));
}

function hideBootScreen() {
	const el = document.getElementById("boot-screen");
	if (el) el.remove();
}

async function startApp() {
	const isNative = Capacitor.isNativePlatform();

	if (isNative) await SplashScreen.hide();
	// The copies an earlier share left in the cache are not needed any more
	if (isNative) void clearShareCache();

	const router = new SimpleRouter();

	setBootStep(t("boot.checking_biometric"));
	const authenticated = isNative
		? await BiometryUtils.authenticateForDatabase()
		: true;
	if (!authenticated) {
		setBootStep(t("boot.biometric_failed"));
		return;
	}

	setBootStep(t("boot.reading_encryption_key"));
	const db = new DatabaseService();

	if (isNative) {

	await db.initialize(setBootStep);

	setBootStep(t("boot.checking_migrations"));
	const migrationProgress = migrationBootProgress(document, setBootStep);
	await runMigrations(db, APP_MIGRATIONS, setBootNote, migrationProgress.onProgress);
	migrationProgress.done();
	// The search index is made by several statements, which a stop can split. A migration stopped midway runs again,
	// except the two versionFirst ones, but a database migrated while every version was written before its run may hold
	// an index a stop left incomplete: whatever part is missing is made here, before any chat write
	await db.createChatSearchIndex().catch((e) =>
		console.warn("[boot] createChatSearchIndex failed:", e)
	);

	setBootStep(t("boot.loading_graphic_prefs"));
	applyGraphicPrefs(await readGraphicPrefs(db));
	// The home page reads its layout when it mounts: read before the first render, it draws once
	const homePrefs = await loadHomePrefs(db);
	// Before the services, whose launch intents (a share) navigate over it, and before the first render
	openOnStartPage(homePrefs.startPage, eventBus);

	} // end if (isNative)

	setBootStep(t("boot.initializing_services"));
	const appService = new AppService(db);
	const tagService = new TagService(db);
	const noteService = new NoteService(eventBus, db);
	const mediaLibraryStore = new MediaLibraryStore(db);
	// Gives back the link permissions no note references and no library root holds, off the boot path
	if (noteFileAvailable()) {
		releaseUnusedGrants({
			persisted: () => NoteFile.persisted(),
			notes: () => db.getAllNotes(),
			kept: () => mediaLibraryStore.safRootUris(),
			release: (o) => NoteFile.release(o),
		}).catch((e) => console.warn("[boot] releaseUnusedGrants failed:", e));
	}
	const intentService = new IntentService(eventBus);
	const syncService = new SyncService(db);
	syncService.onNotePulled = (noteId) => eventBus.trigger(Events.NOTE_PULLED, { noteId });
	if (isNative) {
		await syncService.outbox.recoverInterrupted().catch((e) =>
			console.warn("[boot] outbox recovery failed:", e));
		await syncService.chat.recover().catch((e) =>
			console.warn("[boot] chat outbox recovery failed:", e));
		// An update or a forced stop cancels the reminders' alarms: schedule them again from the cache
		void loadSyncConfigs(appService)
			.then((configs) => replanFromCache(syncService.calendar, configs.map((c) => c.id)))
			.catch((e) => console.warn("[boot] reminders not replanned:", e));
	}
	const reminderService = new ReminderService(db);
	const notificationService = new NotificationService(syncService, appService, eventBus);
	const serverService = new ServerService(db);
	const deploymentService = new DeploymentService(serverService);
	const processService = new ProcessService(db);
	if (isNative) await processService.initialize();
	const transcriptionService = new TranscriptionService(db, processService, eventBus);
	const translationService = new TranslationService(db);
	const marianService = new MarianService();
	const promptService = new PromptService();
	const pairingClient = new PairingClient(nativePairingHttp);
	// Read once: the facts do not change while the app runs.
	const deviceFacts = getDeviceFacts();
	const keyRenewalService = new KeyRenewalService(
		pairingClient,
		appService,
		promptService,
		() => deviceFacts,
	);
	syncService.setKeyGuard(keyRenewalService);
	void deviceFacts.then((facts) => {
		syncService.appVersion = facts.appVersion;
	});
	const pairingService = new PairingService(
		pairingClient,
		appService,
		promptService,
		syncService,
		() => deviceFacts,
	);
	// Polling timers hold copies of the records: a changed pairing restarts them.
	pairingService.onStored = () => {
		void notificationService.reload().catch((e) =>
			console.warn("[pairing] notification reload failed:", e instanceof Error ? e.name : typeof e),
		);
	};
	// So do sync settings Odoo changed in a ping, for a record that follows it.
	keyRenewalService.onSyncDefaultsChanged = () => {
		void notificationService.reload().catch((e) =>
			console.warn("[pairing] notification reload failed:", e instanceof Error ? e.name : typeof e),
		);
	};
	const trackStore = new TrackStore(db);
	const mapStore = new MapStore(db);
	// The security log lives in the phone's database: absent off a native platform
	const securityLog = isNative ? new SecurityLogService(db) : undefined;
	const scanJournal = securityLog ? new ScanJournal(securityLog, SecurityPlugin, t) : undefined;
	const securityEvents = securityLog ? new AppEventLog(securityLog, db) : undefined;
	if (securityEvents) {
		pairingService.events = securityEvents;
		keyRenewalService.events = securityEvents;
		// The refused unlocks kept while the database was closed, then each one as it comes
		setBiometryFlusher(() => void securityEvents.flushBiometry());
		void securityEvents.flushBiometry();
	}
	const mediaLibrary = new MediaLibraryService(mediaLibraryStore, MediaLibrary);
	// The player's snapshot: start() reads the native state and plays nothing.
	const mediaPlayer = new MediaPlayerService(MediaPlayer, mediaLibraryStore);
	if (isNative && mediaPlayerAvailable()) {
		// A removed root (or the phone source turned off) stops its album and
		// takes its native positions and last queue.
		mediaLibrary.onRootRemoved = (id) => mediaPlayer.forgetRoot(id);
		// Each run and each removal copies the library natively, for the
		// media tags read with the app closed.
		mediaLibrary.onIndexChanged = () => mediaPlayer.mirrorLibrary();
		void mediaPlayer.start().catch((e) => console.warn("[boot] media player not started:", e));
	}

	// The transcription service fires SET_ENTRY_TRANSCRIPTION when a job
	// ends; this listener lives as long as the app, so the text of an
	// audio or video entry is stored even once the note screen, or the
	// entry's component, is unmounted. A note open on a screen
	// (noteService.isOpen) is left to NoteComponent's own listener, which
	// stores the text through the copy the screen holds.
	eventBus.addEventListener(Events.SET_ENTRY_TRANSCRIPTION, (e: any) => {
		persistEntryTranscription(noteService, e?.detail).catch((err) =>
			console.warn("[boot] persist transcription failed:", err),
		);
	});
	const repoExtractorService = new RepoExtractorService();
	const repoEditService = new RepoEditService(repoExtractorService, {
		run: (sql: string, params?: unknown[]) => db.rawRun(sql, (params ?? []) as any[]),
		all: <T = Record<string, unknown>>(sql: string, params?: unknown[]) =>
			db.rawQuery(sql, params as any[] | undefined) as Promise<T[]>,
	});
	const codeStyleService = new CodeStyleService(db);
	await codeStyleService.loadAndApply();
	const streamDeckController = new StreamDeckController(eventBus, noteService);
	streamDeckController.start().catch((e) =>
		console.warn("[boot] StreamDeckController.start failed:", e),
	);
	// The window starts without FLAG_KEEP_SCREEN_ON: set it again when
	// the stored « prevent sleep » choice is on.
	restoreKeepAwakeAtBoot(KeepAwakePlugin).catch((e) =>
		console.warn("[boot] restoreKeepAwakeAtBoot failed:", e),
	);
	// After the controller exists: it follows the restored deck-lit
	// option through STREAMDECK_KEEP_AWAKE.
	restoreDeckSleepAtBoot(eventBus).catch((e) =>
		console.warn("[boot] restoreDeckSleepAtBoot failed:", e),
	);
	const streamDeckCameraStreamer = new StreamDeckCameraStreamer(streamDeckController);
	const streamDeckLcdTextRenderer = new StreamDeckLcdTextRenderer();
	streamDeckLcdTextRenderer.start().catch((e) =>
		console.warn("[boot] StreamDeckLcdTextRenderer.start failed:", e),
	);

	// Boot-time subscriptions to feed the singleton event log so the
	// diagnostic Options panel keeps history across navigation.
	StreamDeckPlugin.addListener("deckConnected", (ev) =>
		streamDeckEventLog.add(`deckConnected: ${ev.deckId}`),
	).catch(() => {});
	StreamDeckPlugin.addListener("deckDisconnected", (ev) =>
		streamDeckEventLog.add(`deckDisconnected: ${ev.deckId} (${ev.reason ?? "no reason"})`),
	).catch(() => {});
	StreamDeckPlugin.addListener("permissionDenied", (ev) =>
		streamDeckEventLog.add(permissionDeniedText(ev)),
	).catch(() => {});
	StreamDeckPlugin.addListener("keyChanged", (ev) => {
		if (!ev.pressed) return;
		streamDeckEventLog.add(`keyChanged: deck=${ev.deckId} key=${ev.key} pressed=true`);
	}).catch(() => {});
	StreamDeckPlugin.addListener("dialRotated", (ev) =>
		streamDeckEventLog.add(`dialRotated: dial=${ev.dial} delta=${ev.delta}`),
	).catch(() => {});
	StreamDeckPlugin.addListener("dialPressed", (ev) => {
		if (!ev.pressed) return;
		streamDeckEventLog.add(`dialPressed: dial=${ev.dial}`);
	}).catch(() => {});
	StreamDeckPlugin.addListener("lcdTouched", (ev) =>
		streamDeckEventLog.add(`lcdTouched: type=${ev.type} x=${ev.x} y=${ev.y}`),
	).catch(() => {});
	StreamDeckPlugin.addListener("neoTouched", (ev) => {
		if (!ev.pressed) return;
		streamDeckEventLog.add(`neoTouched: index=${ev.index}`);
	}).catch(() => {});
	StreamDeckPlugin.addListener("writeFailed", (ev) =>
		streamDeckEventLog.add(`writeFailed: deck=${ev.deckId} key=${ev.key} (${ev.reason})`),
	).catch(() => {});
	StreamDeckPlugin.addListener("reattachGaveUp", (ev) =>
		streamDeckEventLog.add(reattachGaveUpText(ev)),
	).catch(() => {});
	StreamDeckPlugin.addListener("rawInputReport", (ev) =>
		streamDeckEventLog.add(`raw[${ev.len}]: ${ev.bytes}`),
	).catch(() => {});
	notificationService.start();
	syncService.chat.onChange = (configId, channelId) =>
		eventBus.trigger(Events.CHAT_CHANGED, { configId, channelId });
	const chatLifecycle = new ChatLifecycle(syncService.chat);
	chatLifecycle.followApplications(appService);
	void chatLifecycle.start();

	// Re-schedule any reminders whose notification batch is expiring
	reminderService.rebatchExpiring().catch((e) =>
		console.warn("[boot] rebatchExpiring failed:", e)
	);

	// Messages cached before search_text existed get it in the background: a large cache never holds the boot
	db.fillChatSearchText().catch((e) =>
		console.warn("[boot] fillChatSearchText failed:", e)
	);

	// Deleting a note first settles what Odoo holds of it, on every
	// platform: « everywhere » queues the deletion of its task, opportunity
	// and track copies; « local » forgets its tracks' uploads, the copies
	// staying in Odoo. Registered before the native hook below, so it runs
	// while the points are still stored.
	noteService.crud.onBeforeDelete((note, mode) => mode === "everywhere"
		? syncService.remoteDelete.queue(note).then(() => undefined)
		: syncService.tracks.forgetNoteTracks(note));

	// Startup: a recording whose note was deleted is stopped and discarded,
	// track entries left open by a recording the system ended get their
	// journal stored and are closed, and the points of deleted entries are
	// dropped; this runs before the first screen reads any track. An entry
	// it closes is announced as finished: the boot flush notificationService
	// started above planned while that entry was still open, and the
	// announcement makes it plan again (flushDue runs once more after a
	// flush in progress). Deleting a note discards its tracks. On each
	// return to the foreground every open entry not drained by the Maps
	// screen is reconciled, the one still recording included, and an open
	// note picks up the new params; an entry it closes is announced as
	// finished the same way.
	if (isNative) {
		const trackDeps = { recorder: TrackRecorder, store: trackStore, notes: noteService };
		try {
			announceFinished(await reconcileAtBoot(trackDeps), eventBus);
		} catch (e) {
			console.warn("[boot] track reconciliation failed:", e);
		}
		noteService.crud.onBeforeDelete((note) => discardNoteTracks(note, trackDeps));
		App.addListener("resume", () => {
			// A service started by a headset or the media card while the app
			// was in the background shows in the player on return.
			if (mediaPlayerAvailable()) {
				void mediaPlayer.refresh().catch((e) => console.warn("[media] player refresh failed:", e));
			}
			reconcileTracks(trackDeps)
				.then((changes) => {
					for (const c of changes) eventBus.trigger(Events.SET_TRACK_PARAMS, c);
					announceFinished(changes, eventBus);
				})
				.catch((e) => console.warn("[track] resume reconciliation failed:", e));
		}).catch(() => {});
	}

	const env = { eventBus, router, appService, tagService, noteService, intentService, databaseService: db, syncService, notificationService, serverService, deploymentService, transcriptionService, translationService, marianService, processService, promptService, pairingClient, keyRenewalService, pairingService, repoExtractorService, repoEditService, codeStyleService, streamDeckController, streamDeckCameraStreamer, streamDeckLcdTextRenderer, trackStore, mapStore, securityLog, scanJournal, securityEvents, mediaLibrary, mediaLibraryStore, mediaPlayer };

	if (import.meta.env.MODE === "development") {
		// ERPLibre's device tests set the app up through it; absent from a production build
		const { deviceTestHook } = await import("../testing/deviceTestHook");
		(window as any).__erplibreTest = deviceTestHook(env);
	}

	setBootStep(t("boot.mounting_interface"));
	await mount(RootComponent, document.body, { env });
	bootCallProbe(syncService.rpc, syncService.chat, (url) => eventBus.trigger(Events.ROUTER_NAVIGATION, { url })).catch((e) =>
		console.warn("[boot] call probe not started:", e));
	// The tap that launched the app, and those that follow, once the routes are mounted
	wirePushOpen(chatPushNative, (url) => eventBus.trigger(Events.ROUTER_NAVIGATION, { url })).catch((e) =>
		console.warn("[boot] notification taps not followed:", e)
	);
	defineCustomElements(window);
	// After mount: the router listens for navigation from here on.
	if (isNative) {
		listenForReceivedCards();
		listenForSharedContacts();
		listenForTransferShares();
		listenForTransferHistory(db);
		void syncCardAlias(getNfcSettings().tool);
	}
	hideBootScreen();
	// The scans that end from now on, those that ended while the app was closed, and again at each return;
	// the phone changes since the last check, at start and at each return too
	if (securityLog && scanJournal) {
		SecurityPlugin.setAlertTexts(alertTexts(t)).catch((e) =>
			console.warn("[boot] security alert texts not set:", e instanceof Error ? e.name : typeof e),
		);
		void scanJournal.watch();
		void scanJournal.reconcile();
		void syncDeviceChanges(SecurityPlugin, securityLog);
		App.addListener("resume", () => {
			void scanJournal.reconcile();
			void syncDeviceChanges(SecurityPlugin, securityLog);
		}).catch((e) =>
			console.warn("[boot] security log resume not watched:", e instanceof Error ? e.name : typeof e),
		);
	}
	// After mount, so a code prompt has its modal to show in.
	void keyRenewalService.checkAll({ interactive: true }).catch((e) =>
		console.warn("[boot] key renewal check failed:", e instanceof Error ? e.name : typeof e),
	);
}

startApp().catch((error) => {
	console.error("Failed to start app:", error);
	setBootStep(t("boot.error", { message: error?.message ?? error }));
});