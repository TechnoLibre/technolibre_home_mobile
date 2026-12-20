import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { EventBus } from "@odoo/owl";

import { Events } from "../constants/events";
import { SyncService, SyncCredentials } from "./syncService";
import { syncConfigIdFor } from "../models/syncConfig";
import { AppService } from "./appService";
import { NtfyService, NtfySubscription } from "./ntfyService";
import { Application } from "../models/application";
import { NetworkService, networkService } from "./networkService";
import { RETRY_MAX_MS } from "./outboxService";
import { publishPending } from "./pendingSyncNotice";
import { onHttpPolicyChange } from "./odoo/httpPolicy";

/** Margin past a row's retry time before the timer fires, so it is due. */
const RETRY_TIMER_SLACK_MS = 1000;
/**
 * Shortest delay of the retry timer: a row that stays failed with a time
 * already past (one the flush cannot start) re-arms it at this pace, not
 * once a second.
 */
const RETRY_TIMER_MIN_MS = 5000;

/**
 * Polls Odoo periodically for changes while the app is in the foreground.
 * Reads sync configuration directly from the Application list — each app
 * with autoSync=true and a configured database gets its own polling timer.
 *
 * Emits SYNC_CHANGES_DETECTED via the event bus when modified task IDs
 * are found. Pauses automatically when the app goes to background.
 *
 * Also:
 * - Syncs every server when network connectivity is restored (retry
 *   delays ignored), and the servers with due work at startup and each
 *   time the app returns to the foreground (retry delays respected).
 * - Listens to the NTFY topic (SSE) of every app with automatic sync on,
 *   for real-time push from Odoo; each message polls the app it is for.
 * - Announces, after a flush or a reconnect sync, how many notes its
 *   pulls changed (NOTES_PULLED_RUN), once per run.
 * - Publishes, going to the background, what still waits for the sync to
 *   the native NoteSyncJob, which notifies it while the app is closed
 *   (see pendingSyncNotice); coming back clears that notice.
 */
export class NotificationService {
  private syncService: SyncService;
  private appService: AppService;
  private eventBus: EventBus;
  private ntfyService: NtfyService;
  private timers: ReturnType<typeof setInterval>[] = [];
  private lastPoll: Date = new Date(0);
  private network: NetworkService;
  /** Timer of the next automatic retry of a failed outbox row, if armed. */
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by each scheduleRetry and each clear: only the latest call arms. */
  private retryGeneration = 0;
  /** Whether the app is in the foreground; no retry timer is armed otherwise. */
  private active = true;

  constructor(
    syncService: SyncService,
    appService: AppService,
    eventBus: EventBus,
    network: NetworkService = networkService
  ) {
    this.syncService = syncService;
    this.appService = appService;
    this.eventBus = eventBus;
    this.ntfyService = new NtfyService();
    this.network = network;
  }

  /**
   * Registers app lifecycle listeners and starts polling if configured.
   * Listens to network reconnection to flush the offline queue, flushes
   * when a track is finished (Events.TRACK_FINISHED) or rows are queued
   * outside a sync (Events.OUTBOX_QUEUED), and flushes what is
   * due now. The launch (an APK update ends with one) and
   * each return to the foreground flush with the chat's retry delays
   * skipped (flushDue). Call once at app startup.
   */
  start(): void {
    if (Capacitor.isNativePlatform()) {
      App.addListener("appStateChange", ({ isActive }) => {
        this.active = isActive;
        // App closed, the native NoteSyncJob tells what still waits; open, it stays quiet
        void publishPending(this.syncService.db, isActive);
        if (isActive) {
          this.startPolling();
          this.startNtfy();
          void this.flushDue(true);
        } else {
          this.stopPolling();
          this.ntfyService.disconnect();
          this.clearRetryTimer();
        }
      });
      void publishPending(this.syncService.db, true);
    }

    void this.network.onReconnect(() => this.onNetworkRestore());
    // The http option decides which NTFY streams may open: they all reopen under the new value
    onHttpPolicyChange(() => {
      this.ntfyService.disconnect();
      void this.startNtfy();
    });
    // Onto Wi-Fi, files held back for it can go: only the servers with due work
    void this.network.onWifi(() => { void this.flushDue(); });
    // A finished track goes out without waiting for the next resume or reconnect
    this.eventBus.addEventListener(Events.TRACK_FINISHED, () => { void this.flushDue(); });
    // Rows queued outside a sync (a note deleted everywhere) go the same way
    this.eventBus.addEventListener(Events.OUTBOX_QUEUED, () => { void this.flushDue(); });
    // A row that fails on a tap, or anywhere else, moves the next retry
    this.syncService.onRetryScheduled = () => { void this.scheduleRetry(); };
    // A sync ending in the background (one begun in front) changes what the closed app's notice says;
    // any sync that ends changes the sync state an open Options page shows
    this.syncService.onAfterSync = () => {
      if (!this.active) void publishPending(this.syncService.db, false);
      this.eventBus.trigger(Events.OPTIONS_STATUS_CHANGED, {});
    };

    // Start immediately (app is active at boot)
    this.startPolling();
    this.startNtfy();
    void this.flushDue(true);
  }

  /**
   * Syncs, when online, each server that has due work (see
   * SyncService.hasDueWork), the notes « Synchroniser toutes les notes »
   * sends (SyncService.planSyncAll) and the GPS track uploads
   * (SyncService.planTrackUploads) planned first, then arms the timer of the next automatic
   * retry. Covers the queue left by a session that ended offline, which
   * no reconnect event would ever flush. A pull that changes a note queues
   * its other servers, those synced earlier in the pass included: a server
   * is synced again when it has pending notes it did not have right after
   * its own sync, at most one pass more than there are servers; one still
   * pending for its own reason (a file held for Wi-Fi) is not.
   *
   * chatForce makes the chat's failed rows due at once, their retry delay
   * skipped (ChatService.flushAll force): a send left failing while the
   * app was closed or in the background goes out as soon as the user is
   * back, not at its doubled delay. The quiet window of a send that may
   * have reached the server still holds (params.notBefore, and the post's
   * own check), so this never posts a message twice.
   */
  private flushDue(chatForce = false): Promise<void> {
    // One flush at a time: calls during one run once more after it, not beside it, forced if any was
    if (this._flushing) {
      this._flushAgain = true;
      this._againForce ||= chatForce;
      return this._flushing;
    }
    this._flushing = (async () => {
      let force = chatForce;
      do {
        this._flushAgain = false;
        this._againForce = false;
        await this.flushDueNow(force);
        force = this._againForce;
      } while (this._flushAgain);
    })().finally(() => { this._flushing = null; });
    return this._flushing;
  }

  /** The flush in progress (see flushDue), whether a call came during it, and whether one of those was forced. */
  private _flushing: Promise<void> | null = null;
  private _flushAgain = false;
  private _againForce = false;

  private async flushDueNow(chatForce: boolean): Promise<void> {
    try {
      if (!(await this.network.isOnline())) return;
      // The notes and track rows they queue are due work: hasDueWork sees them below
      await this.syncService.planSyncAll();
      await this.syncService.planTrackUploads();
      const apps = (await this.appService.getApps()).filter((a) => a.database);
      let synced = false;
      const pulled = new Set<string>();
      const pendingAfter = new Map<string, Set<string>>();
      for (let pass = 0; pass <= apps.length; pass++) {
        let any = false;
        for (const app of apps) {
          const configId = syncConfigIdFor(app.url, app.username, app.database);
          const due = pass === 0
            ? await this.syncService.hasDueWork(configId)
            : (await this.syncService.pendingNoteIds(configId)).some((id) => !pendingAfter.get(configId)?.has(id));
          if (!due) {
            // Not due at first: what it already waits for is no news for the next passes
            if (pass === 0) pendingAfter.set(configId, new Set(await this.syncService.pendingNoteIds(configId)));
            continue;
          }
          const result = await this.syncService.syncAll(this.appToCreds(app), undefined, { force: false });
          for (const id of result?.pulledNoteIds ?? []) pulled.add(id);
          pendingAfter.set(configId, new Set(await this.syncService.pendingNoteIds(configId)));
          synced = any = true;
        }
        if (!any) break;
      }
      if (synced) this.eventBus.trigger(Events.RELOAD_NOTES);
      this.announcePulled(pulled);
      // Chat rows have their own drain; SyncService.hasDueWork leaves them out
      await this.syncService.chat.flushAll({ force: chatForce })
        .catch((e) => console.warn("[NotificationService] chat flush failed:", e));
      await this.scheduleRetry();
    } catch (e) {
      console.warn("[NotificationService] flush of due work failed:", e);
    }
  }

  /**
   * Arms one timer for the earliest retry time of a failed outbox row on
   * any server, which runs flushDue. Without it a failed creation would
   * wait, app open and network up, for the next resume or reconnect.
   * Re-armed each time a row fails (SyncService.onRetryScheduled); the
   * delay is capped at RETRY_MAX_MS, beyond which setTimeout would
   * overflow, and is never under RETRY_TIMER_MIN_MS. Never armed in the
   * background, and cleared on going there.
   */
  private async scheduleRetry(): Promise<void> {
    const generation = ++this.retryGeneration;
    const apps = (await this.appService.getApps()).filter((a) => a.database);
    let earliest: string | null = null;
    for (const app of apps) {
      const at = await this.syncService.nextRetryAt(syncConfigIdFor(app.url, app.username, app.database));
      if (at && (!earliest || at < earliest)) earliest = at;
    }
    // A later call, or the app going to the background, won meanwhile
    if (generation !== this.retryGeneration || !this.active) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (!earliest) return;
    const delay = Math.max(
      RETRY_TIMER_MIN_MS,
      Math.min(Math.max(0, new Date(earliest).getTime() - Date.now()), RETRY_MAX_MS) + RETRY_TIMER_SLACK_MS
    );
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flushDue();
    }, delay);
  }

  private clearRetryTimer(): void {
    this.retryGeneration++;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /**
   * Reads all apps and starts one timer per app with autoSync enabled.
   */
  private async startPolling(): Promise<void> {
    this.stopPolling();
    const apps = await this.appService.getApps();
    for (const app of apps) {
      if (!app.autoSync || !app.database || app.pollIntervalMinutes <= 0) continue;
      const intervalMs = app.pollIntervalMinutes * 60 * 1000;
      this.timers.push(setInterval(() => this.pollApp(app), intervalMs));
    }
  }

  private stopPolling(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  /**
   * Makes the NTFY streams match the apps (NtfyService.setSubscriptions):
   * one subscription per app with ntfyUrl, ntfyTopic, a database and
   * automatic sync on. An app with automatic sync off is synced by hand
   * only, so no stream is opened for it. Opens nothing when the app went
   * to the background while the apps were read.
   */
  private async startNtfy(): Promise<void> {
    const apps = await this.appService.getApps();
    if (!this.active) return;
    const subs: NtfySubscription[] = apps
      .filter((a) => a.ntfyUrl && a.ntfyTopic && a.database && a.autoSync)
      .map((a) => ({
        configId: syncConfigIdFor(a.url, a.username, a.database),
        url: a.ntfyUrl,
        topic: a.ntfyTopic,
        token: a.ntfyToken || undefined,
      }));
    this.ntfyService.setSubscriptions(subs, (configId) => { void this.onNtfyMessage(configId); });
  }

  /** Polls the app a NTFY message is for, read again: one removed or switched to manual sync since is left alone. */
  private async onNtfyMessage(configId: string): Promise<void> {
    const app = (await this.appService.getApps()).find(
      (a) => syncConfigIdFor(a.url, a.username, a.database) === configId
    );
    if (!app?.database || !app.autoSync) return;
    const creds = this.appToCreds(app);
    try {
      const since = this.lastPoll;
      this.lastPoll = new Date();
      const changedIds = await this.syncService.pollForChanges(creds, since);
      if (changedIds.length > 0) {
        this.eventBus.trigger(Events.SYNC_CHANGES_DETECTED, {
          count: changedIds.length,
          odooIds: changedIds,
          creds,
        });
      }
    } catch (e) {
      console.warn("[NotificationService] NTFY-triggered poll failed:", e);
    }
  }

  /**
   * Syncs every application, retry delays ignored since the failures
   * likely came from the missing network, then once more each one a later
   * pull queued notes for: a pull that changes a note queues its other
   * servers, and those may already have been synced in the first pass.
   * The second pass respects the delays, so a creation that failed again
   * in the first pass is not retried at once. The chat goes first and
   * beside the notes: its buses reconnect at once and its outbox drains,
   * retry delays ignored, while the notes sync. The notes the pulls of
   * both passes changed are announced once (announcePulled). The NTFY
   * streams waiting to reconnect try again at once, beside the chat's
   * buses; open ones stay.
   */
  private async onNetworkRestore(): Promise<void> {
    this.syncService.chat.reconnectNow();
    this.ntfyService.resetBackoff();
    const chatFlush = this.syncService.chat.flushAll({ force: true })
      .catch((e) => console.warn("[NotificationService] chat flush:", e));
    const apps = (await this.appService.getApps()).filter((a) => a.database);
    const pulled = new Set<string>();
    const syncApp = async (app: Application, force = true) => {
      try {
        const result = await this.syncService.syncAll(this.appToCreds(app), undefined, { force });
        for (const id of result?.pulledNoteIds ?? []) pulled.add(id);
      } catch (e) {
        console.warn("[NotificationService] reconnect sync failed:", e);
      }
    };
    for (const app of apps) await syncApp(app);
    for (const app of apps) {
      const configId = syncConfigIdFor(app.url, app.username, app.database);
      if ((await this.syncService.pendingNoteIds(configId)).length > 0) await syncApp(app, false);
    }
    this.eventBus.trigger(Events.RELOAD_NOTES);
    this.announcePulled(pulled);
    await chatFlush;
    await this.scheduleRetry().catch((e) => console.warn("[NotificationService] retry timer:", e));
  }

  /**
   * Fires NOTES_PULLED_RUN once for a run, with the number of notes its
   * pulls changed on every server, each note counted once however many
   * servers or passes changed it. A run that changed none says nothing.
   */
  private announcePulled(pulled: Set<string>): void {
    if (pulled.size > 0) this.eventBus.trigger(Events.NOTES_PULLED_RUN, { count: pulled.size });
  }

  private async pollApp(app: Application): Promise<void> {
    if (!app.database) return;
    const creds = this.appToCreds(app);
    try {
      const since = this.lastPoll;
      this.lastPoll = new Date();
      const changedIds = await this.syncService.pollForChanges(creds, since);
      if (changedIds.length > 0) {
        this.eventBus.trigger(Events.SYNC_CHANGES_DETECTED, {
          count: changedIds.length,
          odooIds: changedIds,
          creds,
        });
      }
    } catch (e) {
      console.warn("[NotificationService] poll failed:", e);
    }
  }

  /**
   * Reloads config and restarts polling and NTFY with updated settings.
   * Call after the user saves new sync settings.
   */
  async reload(): Promise<void> {
    await this.startPolling();
    await this.startNtfy();
  }

  private appToCreds(app: Application): SyncCredentials {
    return SyncService.credentialsFrom(app, app.database);
  }
}
