import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import { LocalNotifications } from "@capacitor/local-notifications";

import { blockBack } from "../../js/backGuard";
import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { getCurrentLocale, t } from "../../i18n";
import { HeadingComponent } from "../heading/heading_component";
import { HoldButtonComponent } from "../hold_button/hold_button_component";
import { MapLockComponent } from "./lock/map_lock_component";
import { MapViewComponent, MapViewLine, MapViewPosition } from "./map_view/map_view_component";
import { MapTiles } from "../../plugins/mapTilesPlugin";
import {
    TrackPointEvent,
    TrackRecorder,
    TrackRecorderApi,
    TrackRecorderState,
    TrackRecorderStateEvent,
} from "../../plugins/trackRecorderPlugin";
import { Note, NoteEntry, NoteEntryTrackParams } from "../../models/note";
import { getMapLockSettings, MapLockSettings, setMapLockSetting } from "../../services/map/mapLockSettings";
import { DEFAULT_SOURCE_ID, MapSource } from "../../services/map/mapSources";
import { rasterStyle, resolveVectorStyle } from "../../services/map/mapStyle";
import { STYLE_ASSET_PATH } from "../../services/map/zoneFiles";
import { ownTrack } from "../../services/map/trackReconcile";
import { drainJournal, TrackSession } from "../../services/map/trackSession";
import { formatDuration, formatKm } from "../../services/map/trackFormat";
import { toMultiLineString, TrackPoint } from "../../services/map/trackStats";
import { summarize } from "../../services/map/trackStore";
import type { MapStore } from "../../services/map/mapStore";

/** The entry summary is written each time this many new points are stored. */
export const SUMMARY_EVERY = 10;

/** Location or notification permission refused: recording cannot start. */
export class TrackPermissionError extends Error {
    constructor() {
        super("track_permission_denied");
        this.name = "TrackPermissionError";
    }
}

export interface StartRecordingDeps {
    geolocation: { requestPermissions(): Promise<{ location: string }> };
    notifications: { requestPermissions(): Promise<{ display: string }> };
    recorder: Pick<TrackRecorderApi, "start">;
    noteService: {
        getNewId(): string;
        getNewNote(noteId?: string): Note;
        entry: { getNewTrackEntry(name: string): NoteEntry };
        crud: { add(note: Note): Promise<boolean>; delete(noteId: string): Promise<boolean> };
    };
    /** Date shown in the note title; the current time when absent. */
    now?: Date;
}

/**
 * Asks for location and notification permissions; rejects with
 * TrackPermissionError when either is refused.
 */
export async function requestTrackPermissions(
    deps: Pick<StartRecordingDeps, "geolocation" | "notifications">,
): Promise<void> {
    const { location } = await deps.geolocation.requestPermissions();
    const { display } = await deps.notifications.requestPermissions();
    if (location !== "granted" || display !== "granted") throw new TrackPermissionError();
}

/** `track.default_title` for a recording started at `now`. */
export function trackTitle(now: Date): string {
    const date = now.toLocaleString(getCurrentLocale(), { dateStyle: "medium", timeStyle: "short" });
    return t("track.default_title", { date });
}

/**
 * Asks for location and notification permissions, creates a note titled
 * `track.default_title` holding one track entry, then starts the native
 * recorder on that entry. Rejects with TrackPermissionError when either
 * permission is refused, before anything is created; when the recorder
 * refuses to start, the note is deleted and the recorder's error rethrown.
 * The entry is owned (`ownTrack`) from before the note is saved until the
 * start settles, so no reconciliation closes it in between. Resolves to the
 * id of the track entry.
 */
export async function startRecording(deps: StartRecordingDeps): Promise<string> {
    await requestTrackPermissions(deps);

    const now = deps.now ?? new Date();
    const title = trackTitle(now);
    const ns = deps.noteService;
    const note = ns.getNewNote(ns.getNewId());
    const entry = ns.entry.getNewTrackEntry(title);
    note.title = title;
    note.date = now.toISOString();
    note.entries = [entry];
    // Owned until the recorder runs it: see `ownTrack`.
    const release = ownTrack(entry.id);
    try {
        await ns.crud.add(note);
        try {
            await deps.recorder.start({ entryId: entry.id });
        } catch (e) {
            await ns.crud.delete(note.id).catch(() => undefined);
            throw e;
        }
    } finally {
        release();
    }
    return entry.id;
}

/**
 * Clears a position watch and resolves whatever the plugin answers: a
 * watch whose position request was dismissed never started natively, and
 * the plugin rejects its id with "WatchId not found".
 */
export function clearPositionWatch(id: string): Promise<void> {
    return Geolocation.clearWatch({ id }).catch(() => undefined);
}

/** Styles resolved since startup, by source id: a style is fetched once per session. */
const STYLES = new Map<string, object>();

async function fetchJson(url: string): Promise<any> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
}

/** Drops the style kept for a source, so an edited source is resolved again. */
export function forgetSourceStyle(sourceId: string): void {
    STYLES.delete(sourceId);
}

/**
 * Style of a source. A vector style is resolved from the network first,
 * then read from `<tile root>/<sourceId>/style/style.json`, where an
 * offline zone download stores it; rejects when neither answers.
 */
export async function sourceStyle(source: MapSource): Promise<object> {
    const cached = STYLES.get(source.id);
    if (cached) return cached;
    let style: object;
    if (source.kind === "raster") {
        style = rasterStyle(source);
    } else {
        try {
            style = await resolveVectorStyle(source.url, fetchJson);
        } catch (networkError) {
            const { path } = await MapTiles.getRoot();
            style = await fetchJson(Capacitor.convertFileSrc(`${path}/${source.id}/${STYLE_ASSET_PATH}`))
                .catch(() => {
                    throw networkError;
                });
        }
    }
    STYLES.set(source.id, style);
    return style;
}

/**
 * The active source of `mapStore` (the default source when the active one
 * is gone) and its style.
 */
export async function activeMap(
    mapStore: Pick<MapStore, "getActiveSourceId" | "listSources">,
): Promise<{ source: MapSource; style: object }> {
    const [activeId, sources] = await Promise.all([mapStore.getActiveSourceId(), mapStore.listSources()]);
    const source = sources.find((s) => s.id === activeId)
        ?? sources.find((s) => s.id === DEFAULT_SOURCE_ID)!;
    return { source, style: await sourceStyle(source) };
}

/** A Feature holding one line per segment of the points. */
export function trackFeature(points: TrackPoint[]): object {
    return { type: "Feature", properties: {}, geometry: toMultiLineString(points) };
}

interface TrackItem {
    noteId: string;
    entryId: string;
    name: string;
    startedAt: number;
    distanceM: number;
    state: NoteEntryTrackParams["state"];
}

interface MapState {
    /** Bumped whenever the source, the style or a line changes; see `viewLines`. */
    viewVersion: number;
    styleError: boolean;
    position: MapViewPosition | null;
    follow: boolean;
    recorder: TrackRecorderState;
    liveStats: string;
    tracks: TrackItem[];
    selectedId: string | null;
    busy: boolean;
    message: string;
    /** The lock layer covers the screen and Android back is blocked. */
    locked: boolean;
    /** The two switches of the lock, read from localStorage at setup. */
    lockSettings: MapLockSettings;
}

/**
 * Maps screen (`/map`, `/map/track/:entryId`): the active source's map, the
 * position while the screen is visible, the recording bar and the list of
 * recorded tracks.
 *
 * The recorder's state comes from `TrackRecorder.status()` and its
 * `stateChanged` events. While it records an entry, that entry is the live
 * session: each `point` event drains the native journal into the session
 * and `track_points`, so a point missed live or delivered twice is stored
 * once. The session owns its entry (`ownTrack`) until it finishes or the
 * screen unmounts, so the reconciliation on resume leaves that journal to
 * it. Writes run one after the other on `chain`. The source, the style
 * and the lines stay outside the reactive state, because MapLibre posts
 * them to its worker and a reactive proxy cannot be cloned there.
 *
 * While a track records or pauses, the lock button lays MapLockComponent
 * over the whole viewport and blocks Android back (`blockBack`). The lock
 * drops on a full slide of its handle, when the recorder goes idle (the
 * notification's Stop included) and when the screen unmounts; it drops
 * when the screen goes to sleep (`visibilitychange` to hidden, or the App
 * `pause` event) unless `map.lock.releaseOnSleep` is off. With
 * `map.lock.enabled` off there is no lock button.
 */
export class MapComponent extends EnhancedComponent {
    static components = { HeadingComponent, HoldButtonComponent, MapLockComponent, MapViewComponent };

    static template = xml`
      <div class="map-component">
        <HeadingComponent title="t('map.title')" breadcrumbs="breadcrumbs"/>

        <div class="map-component__map">
          <MapViewComponent t-if="hasView()"
                            source="source"
                            style="style"
                            lines="viewLines()"
                            position="state.position"
                            follow="state.follow"
                            onUserPan.bind="onUserPan"/>
          <p t-elif="state.styleError" class="map-component__notice" t-esc="t('map.style_error')"/>
          <p t-else="" class="map-component__notice" t-esc="t('map.loading')"/>
          <div class="map-component__float">
            <button type="button" class="map-component__round"
                    t-att-class="{'map-component__round--on': state.follow}"
                    t-att-aria-pressed="state.follow ? 'true' : 'false'"
                    t-att-aria-label="t('map.follow')" t-att-title="t('map.follow')"
                    t-on-click="onFollowToggle">◎</button>
            <button t-if="!state.follow and state.position" type="button" class="map-component__round"
                    t-att-aria-label="t('map.recenter')" t-att-title="t('map.recenter')"
                    t-on-click="onRecenter">⌖</button>
          </div>
        </div>

        <p t-if="state.message" class="map-component__message" role="alert" t-esc="state.message"/>

        <div class="map-component__bar">
          <t t-if="state.recorder === 'idle'">
            <button type="button" class="map-component__btn map-component__btn--record"
                    t-att-disabled="state.busy" t-on-click="onRecord">
              <span aria-hidden="true">⏺</span>
              <span t-esc="t('map.record')"/>
            </button>
          </t>
          <t t-else="">
            <span class="map-component__live" t-esc="state.liveStats"/>
            <button t-if="state.recorder === 'recording'" type="button" class="map-component__btn"
                    t-att-disabled="state.busy" t-on-click="onPause">
              <span aria-hidden="true">⏸</span>
              <span t-esc="t('map.pause')"/>
            </button>
            <button t-else="" type="button" class="map-component__btn"
                    t-att-disabled="state.busy" t-on-click="onResume">
              <span aria-hidden="true">▶</span>
              <span t-esc="t('map.resume')"/>
            </button>
            <HoldButtonComponent label="t('map.stop')" icon="'⏹'" hint="t('map.stop_hold')"
                                 disabled="state.busy"
                                 btnClass="'map-component__btn map-component__btn--stop'"
                                 onConfirm.bind="onStop"/>
            <button t-if="state.lockSettings.enabled and !state.locked" type="button"
                    class="map-component__btn map-component__btn--lock"
                    t-att-aria-label="t('map.lock')" t-att-title="t('map.lock')"
                    t-on-click="onLock">
              <span aria-hidden="true">🔒</span>
            </button>
          </t>
        </div>

        <div class="map-component__links">
          <button type="button" class="map-component__link" t-on-click="onZonesClick" t-esc="t('map.zones')"/>
          <button type="button" class="map-component__link" t-on-click="onSourcesClick" t-esc="t('map.sources')"/>
        </div>

        <div class="map-component__settings">
          <label class="map-component__setting">
            <input type="checkbox" t-att-checked="state.lockSettings.enabled"
                   t-on-change="(ev) => this.onLockSettingChange('enabled', ev.target.checked)"/>
            <span t-esc="t('map.lock_enabled')"/>
          </label>
          <label class="map-component__setting">
            <input type="checkbox" t-att-checked="state.lockSettings.releaseOnSleep"
                   t-att-disabled="!state.lockSettings.enabled"
                   t-on-change="(ev) => this.onLockSettingChange('releaseOnSleep', ev.target.checked)"/>
            <span t-esc="t('map.lock_release_on_sleep')"/>
          </label>
        </div>

        <section class="map-component__tracks">
          <h2 class="map-component__tracks-title" t-esc="t('map.tracks')"/>
          <p t-if="!state.tracks.length" class="map-component__empty" t-esc="t('map.no_tracks')"/>
          <ul t-else="" class="map-component__track-list">
            <li t-foreach="state.tracks" t-as="track" t-key="track.entryId">
              <button type="button" class="map-component__track"
                      t-att-class="{'map-component__track--selected': state.selectedId === track.entryId}"
                      t-att-aria-pressed="state.selectedId === track.entryId ? 'true' : 'false'"
                      t-on-click="() => this.onTrackClick(track.entryId)">
                <span class="map-component__track-name" t-esc="track.name"/>
                <span class="map-component__track-meta">
                  <t t-esc="formatDate(track.startedAt)"/> · <t t-esc="formatKm(track.distanceM)"/> km
                  <t t-if="track.state !== 'done'"> · <t t-esc="t('map.track_live')"/></t>
                </span>
              </button>
            </li>
          </ul>
        </section>

        <MapLockComponent t-if="state.locked" onUnlock.bind="onUnlock"/>
      </div>
    `;

    state!: MapState;
    breadcrumbs = [{ label: t("nav.home"), url: "/" }];
    readonly formatKm = formatKm;

    source: MapSource | null = null;
    style: object | null = null;
    private liveLine: MapViewLine | null = null;
    private selectedLine: MapViewLine | null = null;
    private session: TrackSession | null = null;
    /** Ends the live session's ownership of its entry. */
    private releaseOwner: (() => void) | null = null;
    /** New points stored since the entry summary was last written. */
    private unsaved = 0;
    private chain: Promise<void> = Promise.resolve();
    private listeners: PluginListenerHandle[] = [];
    private watchId: string | null = null;
    private watchStarting = false;
    private destroyed = false;
    /** Unblocks Android back; set while the lock is on. */
    private releaseBack: (() => void) | null = null;
    private readonly onVisibility = () => this.visibilityChanged();

    setup() {
        const entryId = this.routeEntryId();
        this.state = useState<MapState>({
            viewVersion: 0,
            styleError: false,
            position: null,
            follow: !entryId,
            recorder: "idle",
            liveStats: "",
            tracks: [],
            selectedId: null,
            busy: false,
            message: "",
            locked: false,
            lockSettings: getMapLockSettings(),
        });
        onMounted(() => void this.init(entryId));
        onWillUnmount(() => this.teardown());
    }

    // ── View props ──────────────────────────────────────────────────────

    /**
     * `hasView` and `viewLines` read `viewVersion` during the render, which
     * subscribes the render to it: bumping it re-renders the view with the
     * current non-reactive source, style and lines.
     */
    hasView(): boolean {
        return this.state.viewVersion >= 0 && !!this.source && !!this.style;
    }

    viewLines(): MapViewLine[] {
        if (this.state.viewVersion < 0) return [];
        return [this.selectedLine, this.liveLine].filter((l): l is MapViewLine => !!l);
    }

    formatDate(ms: number): string {
        return new Date(ms).toLocaleDateString(getCurrentLocale(), { day: "numeric", month: "short", year: "numeric" });
    }

    // ── Lifecycle ───────────────────────────────────────────────────────

    private routeEntryId(): string | null {
        return this.router.getRouteParams(window.location.pathname).get("entryId") || null;
    }

    private async init(entryId: string | null): Promise<void> {
        document.addEventListener("visibilitychange", this.onVisibility);
        void this.startWatch();
        void this.loadSource();
        void this.listenAppPause();
        try {
            this.listeners.push(
                await TrackRecorder.addListener("point", (e) => this.onPoint(e)),
                await TrackRecorder.addListener("stateChanged", (e) => this.onRecorderState(e)),
            );
            if (this.destroyed) return this.removeListeners();
            this.onRecorderState(await TrackRecorder.status());
        } catch (e) {
            console.warn("[map] track recorder unavailable:", e);
        }
        await this.loadTracks();
        if (entryId && !this.destroyed) await this.selectTrack(entryId);
    }

    private teardown(): void {
        this.destroyed = true;
        this.unlock();
        this.releaseSession();
        document.removeEventListener("visibilitychange", this.onVisibility);
        this.stopWatch();
        this.removeListeners();
    }

    private removeListeners(): void {
        for (const l of this.listeners) void l.remove();
        this.listeners = [];
    }

    private bumpView(): void {
        this.state.viewVersion++;
    }

    private async loadSource(): Promise<void> {
        try {
            const { source, style } = await activeMap(this.mapStore);
            if (this.destroyed) return;
            this.source = source;
            this.style = style;
            this.bumpView();
        } catch (e) {
            console.warn("[map] style unavailable:", e);
            this.state.styleError = true;
        }
    }

    // ── Position ────────────────────────────────────────────────────────

    private async startWatch(): Promise<void> {
        if (this.watchId !== null || this.watchStarting || this.destroyed) return;
        this.watchStarting = true;
        try {
            const id = await Geolocation.watchPosition({ enableHighAccuracy: true }, (pos) => {
                if (!pos) return;
                this.state.position = {
                    lat: pos.coords.latitude,
                    lon: pos.coords.longitude,
                    acc: pos.coords.accuracy,
                };
            });
            if (this.destroyed || document.hidden) void clearPositionWatch(id);
            else this.watchId = id;
        } catch (e) {
            console.warn("[map] position unavailable:", e);
        } finally {
            this.watchStarting = false;
        }
    }

    private stopWatch(): void {
        if (this.watchId === null) return;
        void clearPositionWatch(this.watchId);
        this.watchId = null;
    }

    /**
     * Hidden: the watch stops and the screen sleeps. Visible again: the
     * watch restarts, the journal is drained and the recorder's status is
     * read again, since a stateChanged sent while hidden can be missed.
     */
    private visibilityChanged(): void {
        if (document.hidden) {
            this.stopWatch();
            this.sleeping();
            return;
        }
        void this.startWatch();
        if (this.session) this.enqueue(() => this.drain([]));
        void this.refreshRecorder();
    }

    /** Applies the recorder's current status; a failed read changes nothing. */
    private async refreshRecorder(): Promise<void> {
        try {
            const status = await TrackRecorder.status();
            if (!this.destroyed) this.onRecorderState(status);
        } catch (e) {
            console.warn("[map] recorder status unavailable:", e);
        }
    }

    // ── Recording ───────────────────────────────────────────────────────

    private enqueue(task: () => Promise<void>): void {
        this.chain = this.chain.then(task).catch((e) => console.warn("[map] track write failed:", e));
    }

    private onPoint(e: TrackPointEvent): void {
        if (!this.session || e.entryId !== this.session.entryId) return;
        const { entryId: _entryId, ...point } = e;
        this.enqueue(() => this.drain([point]));
    }

    private onRecorderState(e: TrackRecorderStateEvent): void {
        this.state.recorder = e.state;
        if (e.state === "idle") this.unlock();
        if (e.state !== "idle" && e.journalError) this.state.message = t("map.journal_error");
        if (e.state !== "idle" && e.entryId) {
            if (this.session?.entryId !== e.entryId) this.openSession(e.entryId);
            const entryId = e.entryId;
            const state = e.state;
            this.enqueue(() => this.updateEntry(entryId, (p) => (p.state === state ? p : { ...p, state })));
        } else if (e.state === "idle" && this.session) {
            this.finish(this.session);
        }
    }

    /** Makes `entryId` the live session: its stored points, then its journal. */
    private openSession(entryId: string): void {
        this.releaseSession();
        const session = new TrackSession(entryId, []);
        this.session = session;
        this.releaseOwner = ownTrack(entryId);
        this.unsaved = 0;
        if (this.state.selectedId === entryId) this.selectedLine = null;
        this.enqueue(async () => {
            session.ingest(await this.trackStore.listPoints(entryId));
            this.showLive(session);
        });
        this.enqueue(() => this.drain([]));
    }

    /**
     * Drains the journal of the live session. A failed write leaves the
     * session and the journal unchanged, so its points are stored at the
     * next drain.
     */
    private async drain(extra: TrackPoint[]): Promise<void> {
        const session = this.session;
        if (!session) return;
        try {
            const fresh = await drainJournal(session, extra, { recorder: TrackRecorder, store: this.trackStore });
            if (!fresh.length) return;
            this.showLive(session);
            this.unsaved += fresh.length;
            if (this.unsaved >= SUMMARY_EVERY) await this.saveSummary(session);
        } catch (e) {
            console.warn("[map] journal drain failed:", e);
        }
    }

    private showLive(session: TrackSession): void {
        if (this.session !== session) return;
        const stats = session.stats;
        this.liveLine = { id: `live-${session.entryId}`, geojson: trackFeature(session.points), live: true };
        this.state.liveStats = t("map.live_stats", {
            distance: formatKm(stats.distanceM),
            duration: formatDuration(stats.elapsedS),
        });
        this.bumpView();
    }

    private async saveSummary(session: TrackSession, extra: Partial<NoteEntryTrackParams> = {}): Promise<void> {
        this.unsaved = 0;
        await this.updateEntry(session.entryId, (p) => ({
            ...summarize(p, session.stats, session.points.length),
            ...extra,
        }));
    }

    /**
     * Rewrites the params of the track entry `entryId` in its note; nothing
     * is written when `change` returns the params it was given.
     */
    private async updateEntry(
        entryId: string,
        change: (p: NoteEntryTrackParams) => NoteEntryTrackParams,
    ): Promise<void> {
        const notes = await this.noteService.getNotes();
        const note = notes.find((n) => n.entries.some((e) => e.id === entryId));
        if (!note) return;
        let changed = false;
        const entries = note.entries.map((e) => {
            if (e.id !== entryId) return e;
            const params = change(e.params as NoteEntryTrackParams);
            if (params === e.params) return e;
            changed = true;
            return { ...e, params };
        });
        if (changed) await this.noteService.crud.edit(note.id, { ...note, entries });
    }

    /**
     * Gives up the ownership of the live entry once the writes queued so far
     * on `chain` are done, so no reconciliation reads its journal meanwhile.
     */
    private releaseSession(): void {
        const release = this.releaseOwner;
        this.releaseOwner = null;
        if (release) void this.chain.then(release);
    }

    /** The recorder went idle: last drain, final summary, entry `done`, line kept selected. */
    private finish(session: TrackSession): void {
        this.session = null;
        this.state.liveStats = "";
        this.enqueue(async () => {
            await drainJournal(session, [], { recorder: TrackRecorder, store: this.trackStore })
                .catch((e) => console.warn("[map] final drain failed:", e));
            await this.saveSummary(session, { state: "done", endedAt: Date.now() });
            this.liveLine = null;
            if (this.destroyed) return;
            await this.loadTracks();
            this.state.selectedId = null;
            await this.selectTrack(session.entryId);
        });
        this.releaseSession();
    }

    async onRecord(): Promise<void> {
        this.state.busy = true;
        this.state.message = "";
        try {
            const entryId = await startRecording({
                geolocation: Geolocation,
                notifications: LocalNotifications,
                recorder: TrackRecorder,
                noteService: this.noteService,
            });
            this.state.follow = true;
            this.state.selectedId = null;
            this.selectedLine = null;
            this.onRecorderState({ state: "recording", entryId });
            await this.loadTracks();
        } catch (e) {
            this.state.message = e instanceof TrackPermissionError
                ? t("map.permission_denied")
                : t("map.recorder_error", { error: e instanceof Error ? e.message : String(e) });
        } finally {
            this.state.busy = false;
        }
    }

    onPause(): Promise<void> {
        return this.control(() => TrackRecorder.pause());
    }

    onResume(): Promise<void> {
        return this.control(() => TrackRecorder.resume());
    }

    onStop(): Promise<void> {
        return this.control(() => TrackRecorder.stop());
    }

    /** Runs a recorder transition, then applies the status it leads to. */
    private async control(action: () => Promise<void>): Promise<void> {
        this.state.busy = true;
        this.state.message = "";
        try {
            await action();
            this.onRecorderState(await TrackRecorder.status());
        } catch (e) {
            this.state.message = t("map.recorder_error", { error: e instanceof Error ? e.message : String(e) });
        } finally {
            this.state.busy = false;
        }
    }

    // ── Screen lock ─────────────────────────────────────────────────────

    /** Lays the lock over the screen and blocks back, while a track records or pauses. */
    onLock(): void {
        if (this.state.locked || !this.state.lockSettings.enabled || this.state.recorder === "idle") return;
        this.state.locked = true;
        this.releaseBack = blockBack();
    }

    onUnlock(): void {
        this.unlock();
    }

    /** Removes the lock and unblocks back; nothing when unlocked. */
    private unlock(): void {
        this.releaseBack?.();
        this.releaseBack = null;
        if (this.state.locked && !this.destroyed) this.state.locked = false;
    }

    /** The screen went to sleep: the lock drops unless `releaseOnSleep` is off. */
    private sleeping(): void {
        if (this.state.lockSettings.releaseOnSleep) this.unlock();
    }

    /**
     * The App `pause` event also marks the screen going to sleep; a
     * platform without the App plugin keeps `visibilitychange` alone.
     */
    private async listenAppPause(): Promise<void> {
        try {
            const handle = await App.addListener("pause", () => this.sleeping());
            if (this.destroyed) void handle.remove();
            else this.listeners.push(handle);
        } catch (e) {
            console.warn("[map] app pause unavailable:", e);
        }
    }

    onLockSettingChange(key: keyof MapLockSettings, on: boolean): void {
        setMapLockSetting(key, on);
        this.state.lockSettings = { ...this.state.lockSettings, [key]: on };
    }

    // ── Camera and tracks ───────────────────────────────────────────────

    onUserPan(): void {
        this.state.follow = false;
    }

    onFollowToggle(): void {
        this.state.follow = !this.state.follow;
    }

    onRecenter(): void {
        this.state.follow = true;
    }

    /** Every track entry of every note, newest first. */
    private async loadTracks(): Promise<void> {
        const notes = await this.noteService.getNotes();
        const tracks: TrackItem[] = [];
        for (const n of notes) {
            for (const e of n.entries) {
                if (e.type !== "track") continue;
                const p = e.params as NoteEntryTrackParams;
                tracks.push({
                    noteId: n.id,
                    entryId: e.id,
                    name: p.name || n.title,
                    startedAt: p.startedAt,
                    distanceM: p.distanceM,
                    state: p.state,
                });
            }
        }
        tracks.sort((a, b) => b.startedAt - a.startedAt);
        if (!this.destroyed) this.state.tracks = tracks;
    }

    async onTrackClick(entryId: string): Promise<void> {
        if (this.state.selectedId === entryId) {
            this.state.selectedId = null;
            this.selectedLine = null;
            this.bumpView();
            return;
        }
        await this.selectTrack(entryId);
    }

    /** Draws a stored track and lets the camera fit it; the live track is already drawn. */
    private async selectTrack(entryId: string): Promise<void> {
        this.state.selectedId = entryId;
        this.state.follow = false;
        if (entryId === this.session?.entryId) {
            this.selectedLine = null;
            this.bumpView();
            return;
        }
        const points = await this.trackStore.listPoints(entryId);
        if (this.state.selectedId !== entryId || this.destroyed) return;
        this.selectedLine = { id: `track-${entryId}`, geojson: trackFeature(points) };
        this.bumpView();
    }

    onZonesClick(): void {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/map/zones" });
    }

    onSourcesClick(): void {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/map/sources" });
    }
}
