import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { EventBus } from "@odoo/owl";

import { Events } from "../constants/events";
import { SyncService, SyncCredentials, SyncResult } from "./syncService";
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

/** What wakes a server (see NotificationService.wake): a notice, a tick, or a return to the foreground. */
export type WakeSource = "ntfy" | "bus" | "poll" | "resume";

/**
 * Window a ntfy or bus notice waits before its pull: the other notices of
 * the same write (ntfy and bus both, a burst replayed on reconnect) land
 * in it and add nothing.
 */
export const WAKE_WINDOW_MS = 1500;
/**
 * Shortest time between the start of a server's last pull and a pull a
 * notice wakes: a notice sooner waits for it, so the echo of a write
 * cannot pull in a loop.
 */
export const WAKE_MIN_GAP_MS = 10_000;
/**
 * Shortest time between the start of a server's last pull, whatever ran
 * it, and the sync a return to the foreground runs: coming back from the
 * camera, the file picker or a share is a return too, and that sync costs
 * no request when a pull began this recently. The due-work flush before it
 * (flushDue) is not held by this gap: a note with unsent edits is pushed
 * at each return.
 */
export const RESUME_MIN_GAP_MS = 60_000;

/** Per server, the wake state: a notice waiting for its window, a run in progress, a notice during it. */
interface WakeState {
  timer: ReturnType<typeof setTimeout> | null;
  /**
   * When the latest notice not yet served came (Date.now()): a pull begun
   * at or after it read every write the notices told.
   */
  noticeAt: number | null;
  running: boolean;
  again: boolean;
}

/**
 * Brings Odoo's changes into the open app without a tap: a NTFY message
 * and the interval timer of each app with automatic sync on wake that
 * app's server (wake), which pulls only (SyncService.pullDue), then
 * reloads the notes and says what came (NOTES_PULLED_RUN). The launch and
 * each return to the foreground sync every such server in full
 * (SyncService.syncAll), unless it was pulled within RESUME_MIN_GAP_MS:
 * what changed in Odoo while the app was closed arrives there. Timers and
 * streams stop in the background.
 *
 * An app with automatic sync off is synced by hand only: no notice, tick,
 * return to the foreground, due-work flush, retry timer or network
 * restore syncs it (autoSyncApps), and its pending notes wait for a tap:
 * the note's own sync, or syncNow for the whole server. The chat's outbox
 * is not a note sync and still drains.
 *
 * Also:
 * - Syncs every server when network connectivity is restored (retry
 *   delays ignored), and the servers with due work at startup and each
 *   time the app returns to the foreground (retry delays respected).
 * - Listens to the NTFY topic (SSE) of every app with automatic sync on,
 *   for real-time push from Odoo; each message wakes the app it is for.
 * - Announces, after a flush, a reconnect sync or a woken pull, the notes
 *   its pulls changed and those they put in conflict (NOTES_PULLED_RUN),
 *   once per run.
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
  /** Bumped by each stopPolling: a startPolling begun before arms nothing. */
  private pollGeneration = 0;
  /** See WakeState; an entry per server woken since the start. */
  private wakes = new Map<string, WakeState>();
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
   * skipped (flushDue), then sync every server (syncOnForeground). Call
   * once at app startup.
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
          void this.syncOnForeground();
        } else {
          this.stopPolling();
          this.ntfyService.disconnect();
          this.clearRetryTimer();
          this.clearWakeTimers();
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
    void this.syncOnForeground();
  }

  /**
   * What the launch and each return to the foreground run: the due work
   * first (flushDue, the chat's retry delays skipped), then, once that
   * flush has ended, a sync of every app with a database and automatic
   * sync on (runResume), one server after the other. A server the flush
   * just synced is skipped by the gap of RESUME_MIN_GAP_MS. Stops when the
   * app goes back to the background meanwhile.
   */
  private async syncOnForeground(): Promise<void> {
    await this.flushDue(true);
    try {
      if (!this.active) return;
      for (const app of await this.autoSyncApps()) {
        if (!this.active) return;
        await this.runResume(app);
      }
    } catch (e) {
      console.warn("[NotificationService] foreground sync failed:", e);
    }
  }

  /**
   * Syncs, when online, each server with automatic sync on that has due
   * work (see SyncService.hasDueWork), the notes « Synchroniser toutes les notes »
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
      const apps = await this.autoSyncApps();
      let synced = false;
      const pulled = new Set<string>();
      const conflicts = new Set<string>();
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
          for (const id of result?.conflictNoteIds ?? []) conflicts.add(id);
          pendingAfter.set(configId, new Set(await this.syncService.pendingNoteIds(configId)));
          synced = any = true;
        }
        if (!any) break;
      }
      if (synced) this.eventBus.trigger(Events.RELOAD_NOTES);
      this.announcePulled(pulled, conflicts);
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
   * any server with automatic sync on, which runs flushDue. Without it a failed creation would
   * wait, app open and network up, for the next resume or reconnect.
   * Re-armed each time a row fails (SyncService.onRetryScheduled); the
   * delay is capped at RETRY_MAX_MS, beyond which setTimeout would
   * overflow, and is never under RETRY_TIMER_MIN_MS. Never armed in the
   * background, and cleared on going there.
   */
  private async scheduleRetry(): Promise<void> {
    const generation = ++this.retryGeneration;
    const apps = await this.autoSyncApps();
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
   * Reads all apps and starts one timer per app with autoSync enabled, a
   * database and an interval, each tick waking that app's server (wake
   * "poll"), which reads the app again. Arms nothing when stopPolling ran
   * while the apps were read: a later startPolling, or the background,
   * won meanwhile, so two calls that overlap never leave two timers.
   */
  private async startPolling(): Promise<void> {
    this.stopPolling();
    const generation = this.pollGeneration;
    const apps = await this.appService.getApps();
    if (generation !== this.pollGeneration || !this.active) return;
    for (const app of apps) {
      if (!app.autoSync || !app.database || app.pollIntervalMinutes <= 0) continue;
      const intervalMs = app.pollIntervalMinutes * 60 * 1000;
      const configId = syncConfigIdFor(app.url, app.username, app.database);
      this.timers.push(setInterval(() => this.wake(configId, "poll"), intervalMs));
    }
  }

  private stopPolling(): void {
    this.pollGeneration++;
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
    this.ntfyService.setSubscriptions(subs, (configId) => this.wake(configId, "ntfy"));
  }

  /**
   * Wakes configId's server: a notice (ntfy, bus) or a tick (poll) that
   * Odoo may hold changes for it, or a return to the foreground (resume).
   * Nothing is armed in the background. A resume syncs that server at
   * once (runResume), its app read again, beside the notice state below:
   * the server's queue (SyncService.syncAll) keeps the two apart.
   *
   * A notice arms a timer, at WAKE_WINDOW_MS, or at WAKE_MIN_GAP_MS after
   * the start of the server's last pull when that is later; the notices
   * while it is armed only move its noticeAt to theirs, and the ticks add
   * nothing to it. A tick with no
   * timer armed and no run in progress runs at once; during a run it adds
   * nothing. The notices during a run ask one run more once it ends, armed
   * like a notice, however many came: none is lost, and no run of a server
   * goes beside another.
   */
  wake(configId: string, source: WakeSource): void {
    if (!this.active) return;
    if (source === "resume") {
      void this.findApp(configId)
        .then((app) => app && this.runResume(app))
        .catch((e) => console.warn("[NotificationService] foreground sync failed:", e));
      return;
    }
    const state = this.wakeState(configId);
    if (state.timer || state.running) {
      if (source === "poll") return;
      // The latest notice: a write it tells may have come after a pull begun since an earlier one
      state.noticeAt = Date.now();
      if (state.running) state.again = true;
      return;
    }
    if (source === "poll") {
      void this.runWake(configId, "poll");
      return;
    }
    state.noticeAt = Date.now();
    this.armWake(configId, state);
  }

  private wakeState(configId: string): WakeState {
    let state = this.wakes.get(configId);
    if (!state) {
      state = { timer: null, noticeAt: null, running: false, again: false };
      this.wakes.set(configId, state);
    }
    return state;
  }

  /** Arms state's timer for a notice (see wake). */
  private armWake(configId: string, state: WakeState): void {
    const last = this.syncService.lastPullAt(configId);
    const now = Date.now();
    const delay = Math.max(WAKE_WINDOW_MS, last === null ? 0 : last + WAKE_MIN_GAP_MS - now);
    state.timer = setTimeout(() => {
      state.timer = null;
      void this.runWake(configId, "notice");
    }, delay);
  }

  /**
   * Drops the notices waiting for their window, and the runs asked after a
   * run in progress. Their noticeAt stays: ntfy's since has already moved
   * past them, so the stream does not replay them on the return, and the
   * sync of that return (runResume) pulls for them whatever the gap.
   */
  private clearWakeTimers(): void {
    for (const state of this.wakes.values()) {
      if (state.timer) clearTimeout(state.timer);
      state.timer = null;
      state.again = false;
    }
  }

  /**
   * One woken run of configId's server: reads its app again, and pulls
   * only (SyncService.pullDue) when it still exists with a database and
   * automatic sync on, the app in the foreground and the device online;
   * then RELOAD_NOTES when the pull changed or put in conflict a note, and
   * announcePulled. pullDue skips, when its turn in the server's queue
   * comes, a pull that would add nothing: for a notice, when a pull began
   * at or after the latest notice of the round (skipIfPulledSince, an
   * absolute time, so the runs queued ahead count however long they
   * took); for a tick, when one began within half the app's interval. A
   * failure only warns. A notice whose run pulled nothing (the app gone to
   * the background, offline, a failure) keeps its noticeAt for the next
   * run or the return (runResume). Ends by arming the run a notice during
   * it asked.
   */
  private async runWake(configId: string, kind: "notice" | "poll"): Promise<void> {
    const state = this.wakeState(configId);
    // A tick leaves the notices alone: one during its run still asks a run of its own
    const noticeAt = kind === "notice" ? state.noticeAt : null;
    if (kind === "notice") state.noticeAt = null;
    state.running = true;
    let served = false;
    try {
      const app = await this.findApp(configId);
      if (!app?.autoSync || !this.active || !(await this.network.isOnline())) return;
      const guard = kind === "poll"
        ? { skipIfPulledWithinMs: (app.pollIntervalMinutes * 60 * 1000) / 2 }
        : { skipIfPulledSince: noticeAt ?? undefined };
      const result = await this.syncService.pullDue(this.appToCreds(app), guard);
      served = true;
      const pulled = new Set(result?.pulledNoteIds ?? []);
      const conflicts = new Set(result?.conflictNoteIds ?? []);
      if (pulled.size > 0 || conflicts.size > 0) this.eventBus.trigger(Events.RELOAD_NOTES);
      this.announcePulled(pulled, conflicts);
    } catch (e) {
      console.warn("[NotificationService] woken pull failed:", e);
    } finally {
      state.running = false;
      // A later notice, kept instead, covers this one too
      if (!served && noticeAt !== null) state.noticeAt ??= noticeAt;
      if (state.again && this.active && !state.timer) {
        state.again = false;
        this.armWake(configId, state);
      }
    }
  }

  /**
   * The sync a return to the foreground runs on app's server: syncAll,
   * retry delays respected, skipped when its turn in the server's queue
   * comes if a pull began within RESUME_MIN_GAP_MS. A notice of that server
   * not served before the background (see clearWakeTimers) replaces the
   * gap: skipped only when a pull began at or after it, and the notice is
   * served once this sync ends. Nothing when app has automatic sync off,
   * the app is in the background or the device offline. Then RELOAD_NOTES
   * when it pushed, pulled or put in conflict a note, and announcePulled.
   * A failure only warns.
   */
  private async runResume(app: Application): Promise<void> {
    const state = this.wakes.get(syncConfigIdFor(app.url, app.username, app.database));
    const missed = state?.noticeAt ?? null;
    try {
      if (!app.autoSync || !this.active || !(await this.network.isOnline())) return;
      const result = await this.syncService.syncAll(this.appToCreds(app), undefined, missed !== null
        ? { force: false, skipIfPulledSince: missed }
        : { force: false, skipIfPulledWithinMs: RESUME_MIN_GAP_MS });
      // Served, unless a later notice took its place or waits for a run of its own
      if (state && state.noticeAt === missed && !state.timer && !state.again) state.noticeAt = null;
      const pulled = new Set(result?.pulledNoteIds ?? []);
      const conflicts = new Set(result?.conflictNoteIds ?? []);
      if ((result?.pushed ?? 0) > 0 || pulled.size > 0 || conflicts.size > 0) {
        this.eventBus.trigger(Events.RELOAD_NOTES);
      }
      this.announcePulled(pulled, conflicts);
    } catch (e) {
      console.warn("[NotificationService] foreground sync failed:", e);
    }
  }

  /**
   * The sync the user asks for one server (« Synchroniser maintenant » of
   * an application's form), automatic sync on or off: for an app synced
   * by hand it is the only sync of the whole server, its pending notes,
   * outbox rows and Odoo's changes included. syncAll with the retry delays
   * ignored, as for a tap, then RELOAD_NOTES and announcePulled. Returns
   * its result (unreachable and errors say what did not go); throws when
   * no app with a database has that sync config id, or what syncAll throws.
   */
  async syncNow(configId: string): Promise<SyncResult> {
    const app = await this.findApp(configId);
    if (!app) throw new Error(`No application for ${configId}`);
    const result = await this.syncService.syncAll(this.appToCreds(app), undefined, { force: true });
    this.eventBus.trigger(Events.RELOAD_NOTES);
    this.announcePulled(new Set(result?.pulledNoteIds ?? []), new Set(result?.conflictNoteIds ?? []));
    return result;
  }

  /**
   * The apps with a database and automatic sync on, read again: the only
   * ones a sync not asked by the user may run on.
   */
  private async autoSyncApps(): Promise<Application[]> {
    return (await this.appService.getApps()).filter((a) => a.database && a.autoSync);
  }

  /** The app with a database whose sync config id is configId, read again; undefined when none. */
  private async findApp(configId: string): Promise<Application | undefined> {
    return (await this.appService.getApps()).find(
      (a) => a.database && syncConfigIdFor(a.url, a.username, a.database) === configId
    );
  }

  /**
   * Syncs every application with automatic sync on, retry delays ignored
   * since the failures likely came from the missing network, then once
   * more each one a later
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
    const apps = await this.autoSyncApps();
    const pulled = new Set<string>();
    const conflicts = new Set<string>();
    const syncApp = async (app: Application, force = true) => {
      try {
        const result = await this.syncService.syncAll(this.appToCreds(app), undefined, { force });
        for (const id of result?.pulledNoteIds ?? []) pulled.add(id);
        for (const id of result?.conflictNoteIds ?? []) conflicts.add(id);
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
    this.announcePulled(pulled, conflicts);
    await chatFlush;
    await this.scheduleRetry().catch((e) => console.warn("[NotificationService] retry timer:", e));
  }

  /**
   * Fires NOTES_PULLED_RUN once for a run, with the notes its pulls
   * changed on every server (noteIds) and those they put in a new conflict
   * (conflictNoteIds, see SyncResult.conflictNoteIds), each note once
   * however many servers or passes named it; a note can be in both, the
   * message counting it as a conflict. A run that named none says nothing.
   */
  private announcePulled(pulled: Set<string>, conflicts: Set<string>): void {
    if (pulled.size === 0 && conflicts.size === 0) return;
    this.eventBus.trigger(Events.NOTES_PULLED_RUN, { noteIds: [...pulled], conflictNoteIds: [...conflicts] });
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
