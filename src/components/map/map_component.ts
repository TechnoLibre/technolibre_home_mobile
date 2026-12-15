import { onMounted, onWillStart, onWillUnmount, useRef, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import type { Position } from "@capacitor/geolocation";
import { LocalNotifications } from "@capacitor/local-notifications";

import { blockBack } from "../../js/backGuard";
import { BackEntry } from "../chat/chatBackEntry";
import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { getCurrentLocale, t } from "../../i18n";
import { HeadingComponent } from "../heading/heading_component";
import { HoldButtonComponent } from "../hold_button/hold_button_component";
import { GesturesGuideComponent } from "./gestures_guide/gestures_guide_component";
import { DataWhereDialogComponent, DataWhereTarget } from "../options/sync_data/data_where_dialog_component";
import { MapDashboardComponent } from "./dashboard/map_dashboard_component";
import { MapLockComponent } from "./lock/map_lock_component";
import { MeasuresBannerComponent } from "./measures/measures_banner_component";
import {
    MapViewCamera,
    MapViewComponent,
    MapViewFrame,
    MapViewGesture,
    MapViewLine,
    MapViewPosition,
} from "./map_view/map_view_component";
import { ICON_SVG } from "./map_view/positionIcons";
import { Compass, CompassAccuracy, CompassHeadingEvent } from "../../plugins/compassPlugin";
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
import { fallbackStyle, rasterStyle, resolveVectorStyle } from "../../services/map/mapStyle";
import { STYLE_ASSET_PATH } from "../../services/map/zoneFiles";
import { ownTrack } from "../../services/map/trackReconcile";
import { drainJournal, TrackSession } from "../../services/map/trackSession";
import { formatDuration, formatKm } from "../../services/map/trackFormat";
import { shareTrackGpx } from "../../services/map/trackExport";
import { haversineM, toMultiLineString, TrackPoint } from "../../services/map/trackStats";
import {
    COMPASS_TAU_MS,
    displayDeg,
    GPS_TAU_MS,
    HeadingSmoother,
    HeadingSource,
    North,
    selectHeading,
} from "../../services/map/heading";
import {
    compassWarning,
    dashboardMeasureIds,
    MeasureCell,
    measureCells,
    MeasureInput,
    maxSpeedMps,
    shownSpeedMps,
} from "../../services/map/measures";
import type { BuiltinProfileId, IconId, MapProfile } from "../../services/map/mapProfiles";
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

/** Each style or TileJSON request is aborted past this delay, in milliseconds. */
export const STYLE_FETCH_TIMEOUT_MS = 5000;

/**
 * GETs `url` as JSON, aborted after `timeoutMs` through an AbortController,
 * so a network that accepts the request and never answers rejects in
 * bounded time. Rejects on a non-2xx status.
 */
async function fetchJson(url: string, timeoutMs = STYLE_FETCH_TIMEOUT_MS): Promise<any> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
        return await res.json();
    } finally {
        clearTimeout(timer);
    }
}

/** Drops the style kept for a source, so an edited source is resolved again. */
export function forgetSourceStyle(sourceId: string): void {
    STYLES.delete(sourceId);
}

/**
 * Style of a source. A vector style is resolved from the network first,
 * then read from `<tile root>/<sourceId>/style/style.json`, where an
 * offline zone download stores it; rejects when neither answers. Each
 * request is aborted past `STYLE_FETCH_TIMEOUT_MS`, so a stalled network
 * reaches the stored style in bounded time.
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
 * is gone) and its style. When `sourceStyle` rejects, the style is
 * `fallbackStyle()` and `fallback` is true; the fallback is never kept in
 * `STYLES`, so the next call tries the network and the zone again. Rejects
 * only when the store does.
 */
export async function activeMap(
    mapStore: Pick<MapStore, "getActiveSourceId" | "listSources">,
): Promise<{ source: MapSource; style: object; fallback: boolean }> {
    const [activeId, sources] = await Promise.all([mapStore.getActiveSourceId(), mapStore.listSources()]);
    const source = sources.find((s) => s.id === activeId)
        ?? sources.find((s) => s.id === DEFAULT_SOURCE_ID)!;
    try {
        return { source, style: await sourceStyle(source), fallback: false };
    } catch (e) {
        console.warn("[map] style unavailable, plain background shown:", e);
        return { source, style: fallbackStyle(), fallback: true };
    }
}

/** The position watch asks a fix this often, in milliseconds. */
export const FIX_INTERVAL_MS = 1000;
/** A fix older than this, in milliseconds, gives no speed or course to the heading. */
export const FIX_STALE_MS = 3 * FIX_INTERVAL_MS;
/** `state.position` takes a new heading at most this often, in milliseconds. */
export const HEADING_WRITE_MS = 100;
/** A heading closer than this to the shown one, in degrees, is not written. */
export const HEADING_MIN_STEP_DEG = 1;
/** How long a gesture's toast stays over the map, in milliseconds. */
export const TOAST_MS = 1000;
/**
 * The first render waits this long, in milliseconds, for the guide's
 * « seen » preference; a later answer still opens the guide.
 */
export const GUIDE_PREF_WAIT_MS = 500;
/** The declination is asked again once the position is this far, in metres, from the last request. */
export const DECLINATION_REFRESH_M = 10_000;

/** One GPS fix, every unknown or non-finite value as null. */
export interface GpsFix {
    lat: number;
    lon: number;
    /** Accuracy radius in metres. */
    acc: number;
    speedMps: number | null;
    /** Course over ground, degrees clockwise from true north. */
    courseDeg: number | null;
    altitudeM: number | null;
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * The fix of a plugin position. `coords.heading` is never read: it may be
 * the compass rather than the course. Android sends a speed of 0 with no
 * course when the speed is unknown, so that pair gives a null speed; an
 * altitude without `altitudeAccuracy` is an unknown one; a negative speed or
 * course is iOS's invalid value.
 */
export function fixOf(pos: Position): GpsFix {
    const c = pos.coords;
    const course = finite(c.course);
    const courseDeg = course !== null && course >= 0 ? course : null;
    let speedMps = finite(c.speed);
    if (speedMps !== null && (speedMps < 0 || (speedMps === 0 && courseDeg === null))) speedMps = null;
    const altitudeM = c.altitudeAccuracy == null ? null : finite(c.altitude);
    return { lat: c.latitude, lon: c.longitude, acc: c.accuracy, speedMps, courseDeg, altitudeM };
}

/** Data URL of each profile icon, built once. */
const ICON_SRC = new Map<IconId, string>();

/** Signed difference `to - from` brought into [-180, 180), in degrees. */
function turnDeg(from: number, to: number): number {
    return ((((to - from) % 360) + 540) % 360) - 180;
}

/** Smallest angle between two headings, in degrees from 0 to 180. */
function angleBetween(a: number, b: number): number {
    const d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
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
    /** The view shows `fallbackStyle()`: the banner says the basemap is missing. */
    basemapMissing: boolean;
    position: MapViewPosition | null;
    follow: boolean;
    recorder: TrackRecorderState;
    liveStats: string;
    tracks: TrackItem[];
    selectedId: string | null;
    busy: boolean;
    /** A GPX share of the list runs: its button is disabled and another tap does nothing. */
    gpxBusy: boolean;
    message: string;
    /** The lock layer covers the screen and Android back is blocked. */
    locked: boolean;
    /** The two switches of the lock, read from localStorage at setup. */
    lockSettings: MapLockSettings;
    /** Every profile, empty until loaded. */
    profiles: MapProfile[];
    profileId: string;
    /** The list of profiles is open under the profile button. */
    profilesOpen: boolean;
    /** Incremented to have the map turn north; see `MapViewComponent`. */
    northRequest: number;
    /** Tilt of the active profile during a 3-finger drag, rounded; null otherwise. */
    tilt: number | null;
    /** Text of the gesture toast; empty when none shows. */
    toast: string;
    /** The gestures guide is open over the screen. */
    guideOpen: boolean;
    /** The track the inspector of where the data lives is open on; null while it is closed. */
    whereTarget: DataWhereTarget | null;
    /** Reference of the degrees the measures show, read from `map.north`. */
    north: North;
    /** Accuracy of the last compass reading; null before the first one. */
    compassAccuracy: CompassAccuracy | null;
    /** No fix came for `FIX_STALE_MS`: the measures ignore the last one. */
    fixStale: boolean;
    /** The measures banner is folded to its « ▲ » button. */
    measuresCollapsed: boolean;
    /** The full-screen dashboard covers the screen. */
    dashboardOpen: boolean;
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
 *
 * The position's heading is the GPS course while moving, else the compass
 * turned to true north by the declination (see `selectHeading`), smoothed,
 * then written into `state.position` at most every `HEADING_WRITE_MS` and
 * only when it moved `HEADING_MIN_STEP_DEG` or more: each new position
 * re-renders the whole screen. A fix older than `FIX_STALE_MS` gives no
 * course. The watch and the compass run only while the page is visible and
 * the App is not paused; without a compass, the heading comes from the GPS
 * alone. The active profile gives the map its camera; the north button
 * turns the map north, and its glyph follows the map's bearing outside
 * the reactive state, since the bearing changes at every frame.
 *
 * Multi-finger gestures on the map (see `onGesture`) tilt the active
 * profile or recenter, each named for `TOAST_MS` by a toast over the map.
 *
 * The measures banner (MeasuresBannerComponent) at the bottom of the map
 * shows the active profile's measures in its order (`measures`): the
 * speed reads « — » until a fix gave one, then 0 when a fix gives none
 * (Android sends no speed at a standstill); speed and altitude read « — »
 * once no fix came for `FIX_STALE_MS`; the heading follows `map.north`;
 * the trip measures show only while a track records. Folding it is
 * stored in `map.measures_collapsed`.
 *
 * A touch on the banner opens MapDashboardComponent over the whole
 * screen, under the lock layer: the heading on its large rose
 * (`dashboardHeading`, present whatever the profile lists) and the fixed
 * set of `dashboardCells` (altitude and every trip figure, the profile's
 * measures first), which the profile's banner list does not limit.
 * The dashboard's « Calibrer la boussole » button, and the banner's « ⚠ »
 * shown while the compass is weak, open the calibration screen
 * (`onCalibrate`).
 *
 * Each track of the list has « GPX » once finished, and « ℹ », which opens
 * the inspector of where it lives (DataWhereDialogComponent).
 *
 * The « ? » button opens the gestures guide (GesturesGuideComponent). The
 * guide also opens by itself in the screen's first render until it has
 * been closed, or left open by leaving the screen, once;
 * `map.gestures_guide_seen` records it. Closing it puts the focus back on
 * « ? ».
 */
export class MapComponent extends EnhancedComponent {
    static components = {
        DataWhereDialogComponent,
        GesturesGuideComponent,
        HeadingComponent,
        HoldButtonComponent,
        MapDashboardComponent,
        MapLockComponent,
        MapViewComponent,
        MeasuresBannerComponent,
    };

    static template = xml`
      <div class="map-component">
        <HeadingComponent title="t('map.title')" breadcrumbs="breadcrumbs"/>

        <div class="map-component__map">
          <MapViewComponent t-if="hasView()"
                            source="source"
                            style="style"
                            lines="viewLines()"
                            position="viewPosition()"
                            follow="state.follow"
                            camera="camera()"
                            northRequest="state.northRequest"
                            onMove.bind="onMove"
                            onUserPan.bind="onUserPan"
                            onGesture.bind="onGesture"/>
          <p t-elif="state.styleError" class="map-component__notice" t-esc="t('map.style_error')"/>
          <p t-else="" class="map-component__notice" t-esc="t('map.loading')"/>
          <p t-if="state.basemapMissing" class="map-component__banner" role="status" t-esc="t('map.basemap_offline')"/>
          <p class="map-component__toast" role="status" t-esc="state.toast"/>
          <t t-set="cells" t-value="measures()"/>
          <MeasuresBannerComponent t-if="cells.length"
                                   cells="cells"
                                   collapsed="state.measuresCollapsed"
                                   compassWeak="compassWeak()"
                                   onToggle.bind="onMeasuresToggle"
                                   onOpen.bind="onDashboardOpen"
                                   onCalibrate.bind="onCalibrate"/>
          <div class="map-component__float">
            <div t-if="activeProfile()" class="map-component__profile">
              <button type="button" class="map-component__round"
                      t-att-aria-expanded="state.profilesOpen ? 'true' : 'false'"
                      t-att-aria-label="t('map.profile.choose')" t-att-title="t('map.profile.choose')"
                      t-on-click="onProfilesToggle">
                <img class="map-component__icon" t-att-src="iconSrc(activeProfile().icon)" alt=""/>
              </button>
              <ul t-if="state.profilesOpen" class="map-component__profiles">
                <li t-foreach="state.profiles" t-as="profile" t-key="profile.id">
                  <button type="button" class="map-component__profile-item"
                          t-att-class="{'map-component__profile-item--on': profile.id === state.profileId}"
                          t-att-aria-pressed="profile.id === state.profileId ? 'true' : 'false'"
                          t-on-click="() => this.onProfileChoose(profile.id)">
                    <img class="map-component__icon" t-att-src="iconSrc(profile.icon)" alt=""/>
                    <span t-esc="t(profile.nameKey)"/>
                  </button>
                </li>
              </ul>
            </div>
            <button type="button" class="map-component__round"
                    t-att-aria-label="t('map.north')" t-att-title="t('map.north')"
                    t-on-click="onNorth">
              <span class="map-component__needle" aria-hidden="true" t-ref="needle">
                <span class="map-component__needle-tip">▲</span>N
              </span>
            </button>
            <button type="button" class="map-component__round"
                    t-att-class="{'map-component__round--on': state.follow}"
                    t-att-aria-pressed="state.follow ? 'true' : 'false'"
                    t-att-aria-label="t('map.follow')" t-att-title="t('map.follow')"
                    t-on-click="onFollowToggle">◎</button>
            <button type="button" class="map-component__round map-component__round--help" t-ref="gesturesHelp"
                    t-att-aria-label="t('map.gestures.help')" t-att-title="t('map.gestures.help')"
                    t-on-click="onGuideOpen">?</button>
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
          <button type="button" class="map-component__link" t-on-click="onSettingsClick" t-esc="t('map.settings')"/>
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
            <li t-foreach="state.tracks" t-as="track" t-key="track.entryId" class="map-component__track-item">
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
              <button t-if="track.state === 'done'" type="button" class="map-component__track-gpx"
                      t-att-aria-label="t('track.export_gpx_named', { name: track.name })"
                      t-att-disabled="state.gpxBusy"
                      t-on-click="() => this.onTrackGpx(track)">GPX</button>
              <button type="button" class="map-component__track-where"
                      t-att-aria-label="t('data_map.where.open_named', { title: track.name })"
                      t-on-click="() => this.onTrackWhere(track.entryId)">
                <span aria-hidden="true">ℹ</span>
              </button>
            </li>
          </ul>
        </section>

        <GesturesGuideComponent t-if="state.guideOpen" onClose.bind="onGuideClose"/>
        <DataWhereDialogComponent t-if="state.whereTarget" target="state.whereTarget" onClose.bind="closeWhere"/>
        <MapDashboardComponent t-if="state.dashboardOpen and activeProfile()"
                               title="t(activeProfile().nameKey)"
                               heading="dashboardHeading()"
                               cells="dashboardCells()"
                               compassWeak="compassWeak()"
                               onClose.bind="onDashboardClose"
                               onCalibrate.bind="onCalibrate"/>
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
    /** Last GPS fix; outside the state, as are the raw heading inputs below. */
    private fix: GpsFix | null = null;
    /** `Date.now()` when `fix` arrived. */
    private fixAtMs = 0;
    /** Last compass reading, magnetic; null while the compass is stopped. */
    private compassDeg: number | null = null;
    private declinationDeg: number | null = null;
    /** Where the declination was last asked; null before the first fix. */
    private declinationFrom: { lat: number; lon: number } | null = null;
    /** Smoothed true-north heading; null until a source gives one. */
    private heading: number | null = null;
    private smoother: { source: HeadingSource; smoother: HeadingSmoother } | null = null;
    /** Time of the last push into `smoother`. */
    private smoothedAt = 0;
    /** Time `state.position` last took the heading. */
    private headingWrittenAt = 0;
    private headingTimer: ReturnType<typeof setTimeout> | null = null;
    /** Listener of the running compass; null while it is stopped. */
    private compassHandle: PluginListenerHandle | null = null;
    private compassStarting = false;
    /** The sensor answered available; asked once per screen. */
    private compassAvailable = false;
    /** No compass on this screen: the heading comes from the GPS alone. */
    private compassMissing = false;
    private compassWarned = false;
    private destroyed = false;
    /** Between the App `pause` and `resume` events: nothing starts the watch or the compass. */
    private appPaused = false;
    /** The north glyph, turned by `onMove`. */
    private needleRef: { el: HTMLElement | null } | null = null;
    /**
     * Rotation of the north glyph, in degrees, unwrapped: it moves by the
     * shortest turn, so its CSS transition never spins the long way.
     */
    private needleDeg = 0;
    private toastTimer: ReturnType<typeof setTimeout> | null = null;
    /** A fix gave a speed on this screen: an unknown speed then reads 0. */
    private speedSeen = false;
    /** Top speed of the live session, in m/s; null without one or before 3 usable points. */
    private maxSpeed: number | null = null;
    /** Sets `fixStale` once `FIX_STALE_MS` pass without a fix; restarted by each fix. */
    private staleTimer: ReturnType<typeof setTimeout> | null = null;
    /** The « ? » button, which takes the focus back when the guide closes. */
    private helpRef: { el: HTMLElement | null } | null = null;
    /** The guide is recorded as seen; true until the preference says otherwise, so a failed read opens nothing. */
    private guideSeen = true;
    /** Unblocks Android back; set while the lock is on. */
    private releaseBack: (() => void) | null = null;
    private readonly onVisibility = () => this.visibilityChanged();

    setup() {
        const entryId = this.routeEntryId();
        this.state = useState<MapState>({
            viewVersion: 0,
            styleError: false,
            basemapMissing: false,
            position: null,
            follow: !entryId,
            recorder: "idle",
            liveStats: "",
            tracks: [],
            selectedId: null,
            busy: false,
            gpxBusy: false,
            message: "",
            locked: false,
            lockSettings: getMapLockSettings(),
            profiles: [],
            profileId: "",
            profilesOpen: false,
            northRequest: 0,
            tilt: null,
            toast: "",
            guideOpen: false,
            whereTarget: null,
            north: "true",
            compassAccuracy: null,
            fixStale: false,
            measuresCollapsed: false,
            dashboardOpen: false,
        });
        this.needleRef = useRef("needle");
        this.helpRef = useRef("gesturesHelp");
        onWillStart(() => this.waitGuideSeen());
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

    /**
     * The position the map view draws and follows: null while the
     * dashboard covers the screen. Given null, the view drops its dot
     * once, then neither eases nor redraws it, so the hidden map stops
     * rendering at each fix and each heading write of a heading-aligned
     * profile, while the GPS and the compass keep feeding the dashboard;
     * only a recording's live line still updates, once per fix. The view
     * forgets the last position it followed meanwhile, so the first render
     * after closing eases once to the current position.
     */
    viewPosition(): MapViewPosition | null {
        return this.state.dashboardOpen ? null : this.state.position;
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
        void this.startCompass();
        void this.loadSource();
        void this.loadProfiles();
        void this.loadMeasurePrefs();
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
        this.stopCompass();
        if (this.headingTimer !== null) clearTimeout(this.headingTimer);
        this.headingTimer = null;
        if (this.toastTimer !== null) clearTimeout(this.toastTimer);
        this.toastTimer = null;
        if (this.staleTimer !== null) clearTimeout(this.staleTimer);
        this.staleTimer = null;
        this.removeListeners();
        if (this.state.guideOpen) this.markGuideSeen();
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
            const { source, style, fallback } = await activeMap(this.mapStore);
            if (this.destroyed) return;
            this.source = source;
            this.style = style;
            this.state.basemapMissing = fallback;
            this.bumpView();
        } catch (e) {
            console.warn("[map] style unavailable:", e);
            this.state.styleError = true;
        }
    }

    // ── Position ────────────────────────────────────────────────────────

    /** The page is hidden or the App paused: the watch and the compass stay stopped. */
    private asleep(): boolean {
        return document.hidden || this.appPaused;
    }

    private async startWatch(): Promise<void> {
        if (this.watchId !== null || this.watchStarting || this.destroyed || this.appPaused) return;
        this.watchStarting = true;
        try {
            const options = {
                enableHighAccuracy: true,
                interval: FIX_INTERVAL_MS,
                minimumUpdateInterval: FIX_INTERVAL_MS,
            };
            const id = await Geolocation.watchPosition(options, (pos) => {
                if (pos) this.onFix(fixOf(pos));
            });
            if (this.destroyed || this.asleep()) void clearPositionWatch(id);
            else this.watchId = id;
        } catch (e) {
            console.warn("[map] position unavailable:", e);
        } finally {
            this.watchStarting = false;
        }
    }

    /** Clears the watch and forgets the last fix, whose course would go stale. */
    private stopWatch(): void {
        this.fix = null;
        if (this.watchId === null) return;
        void clearPositionWatch(this.watchId);
        this.watchId = null;
    }

    /**
     * Takes a fix as the position, with the heading as it stands after it.
     * It also notes a known speed (`speedSeen`), clears `fixStale` and
     * restarts the delay after which the fix counts as stale.
     */
    private onFix(fix: GpsFix): void {
        this.fix = fix;
        this.fixAtMs = Date.now();
        if (fix.speedMps !== null) this.speedSeen = true;
        if (this.state.fixStale) this.state.fixStale = false;
        if (this.staleTimer !== null) clearTimeout(this.staleTimer);
        this.staleTimer = setTimeout(() => {
            this.staleTimer = null;
            this.state.fixStale = true;
        }, FIX_STALE_MS);
        this.askDeclination(fix);
        this.updateHeading();
        this.state.position = { lat: fix.lat, lon: fix.lon, acc: fix.acc, heading: this.heading };
        this.headingWrittenAt = Date.now();
    }

    /**
     * Starts the compass and listens to it, unless it is running, starting,
     * missing, or the page is hidden, paused or gone; the page is checked
     * again after each await, so a page hidden meanwhile never starts it. A
     * sensor that is absent or refuses to start marks the compass missing.
     */
    private async startCompass(): Promise<void> {
        if (this.compassHandle || this.compassStarting || this.compassMissing || this.destroyed) return;
        if (this.asleep()) return;
        this.compassStarting = true;
        let handle: PluginListenerHandle | null = null;
        try {
            if (!this.compassAvailable) {
                const { available } = await Compass.isAvailable();
                if (!available) {
                    this.noCompass("no rotation-vector sensor");
                    return;
                }
                this.compassAvailable = true;
                if (this.destroyed || this.asleep()) return;
            }
            handle = await Compass.addListener("heading", (e) => this.onCompass(e));
            if (this.destroyed || this.asleep()) {
                void handle.remove();
                return;
            }
            await Compass.start();
            if (this.destroyed || this.asleep()) {
                void handle.remove();
                void Compass.stop().catch(() => undefined);
                return;
            }
            this.compassHandle = handle;
        } catch (e) {
            if (handle) void handle.remove();
            this.noCompass(e);
        } finally {
            this.compassStarting = false;
        }
    }

    /** Removes the compass listener and stops the sensor; nothing when it is not running. */
    private stopCompass(): void {
        this.compassDeg = null;
        if (!this.compassHandle) return;
        void this.compassHandle.remove();
        this.compassHandle = null;
        void Compass.stop().catch(() => undefined);
    }

    private noCompass(reason: unknown): void {
        this.compassMissing = true;
        this.warnCompass("compass unavailable, heading from the GPS only:", reason);
    }

    /** A compass failure is logged once per screen. */
    private warnCompass(message: string, reason: unknown): void {
        if (this.compassWarned) return;
        this.compassWarned = true;
        console.warn(`[map] ${message}`, reason);
    }

    /** Each write of `compassAccuracy` renders the screen: it is written only when it changes. */
    private onCompass(e: CompassHeadingEvent): void {
        if (this.state.compassAccuracy !== e.accuracy) this.state.compassAccuracy = e.accuracy;
        this.compassDeg = finite(e.magneticDeg);
        if (this.updateHeading()) this.writeHeadingSoon();
    }

    /**
     * Asks the declination at the first fix, then again once the fix is more
     * than `DECLINATION_REFRESH_M` from where it was last asked; a
     * non-finite or failed answer leaves it unknown.
     */
    private askDeclination(fix: GpsFix): void {
        if (this.compassMissing) return;
        if (this.declinationFrom && haversineM(this.declinationFrom, fix) <= DECLINATION_REFRESH_M) return;
        this.declinationFrom = { lat: fix.lat, lon: fix.lon };
        Compass.declination({ lat: fix.lat, lon: fix.lon, alt: fix.altitudeM ?? 0, timeMs: Date.now() })
            .then(({ declinationDeg }) => {
                if (!this.destroyed) this.declinationDeg = finite(declinationDeg);
            })
            .catch((e) => this.warnCompass("declination unavailable:", e));
    }

    /**
     * Selects the heading from the last fix and compass reading, and pushes
     * it into the smoother of its source; true when `heading` changed. A fix
     * older than `FIX_STALE_MS` counts as no speed and no course. A
     * change of source starts a smoother seeded with the current heading,
     * so the heading glides to the new source instead of jumping.
     */
    private updateHeading(): boolean {
        const fix = this.fix && Date.now() - this.fixAtMs <= FIX_STALE_MS ? this.fix : null;
        const { trueDeg, source } = selectHeading(
            {
                speedMps: fix?.speedMps ?? null,
                courseDeg: fix?.courseDeg ?? null,
                compassMagneticDeg: this.compassDeg,
                declinationDeg: this.declinationDeg,
            },
            this.heading,
        );
        if (trueDeg === null || (source !== "gps" && source !== "compass")) return false;
        const now = Date.now();
        if (this.smoother?.source !== source) {
            const smoother = new HeadingSmoother(source === "gps" ? GPS_TAU_MS : COMPASS_TAU_MS);
            if (this.heading !== null) smoother.push(this.heading, this.smoothedAt);
            this.smoother = { source, smoother };
        }
        this.smoothedAt = now;
        const next = this.smoother.smoother.push(trueDeg, now);
        const changed = next !== this.heading;
        this.heading = next;
        return changed;
    }

    /**
     * Writes the heading into `state.position` now, or at the end of the
     * current `HEADING_WRITE_MS` interval; a write already pending takes
     * the heading as it stands then.
     */
    private writeHeadingSoon(): void {
        if (this.headingTimer !== null || !this.headingMoved()) return;
        const wait = this.headingWrittenAt + HEADING_WRITE_MS - Date.now();
        if (wait <= 0) {
            this.writeHeading();
            return;
        }
        this.headingTimer = setTimeout(() => {
            this.headingTimer = null;
            this.writeHeading();
        }, wait);
    }

    /** True when the heading is `HEADING_MIN_STEP_DEG` or more from the one shown. */
    private headingMoved(): boolean {
        const p = this.state.position;
        if (!p || this.heading === null) return false;
        return typeof p.heading !== "number" || angleBetween(p.heading, this.heading) >= HEADING_MIN_STEP_DEG;
    }

    private writeHeading(): void {
        if (this.destroyed || !this.headingMoved()) return;
        this.state.position = { ...this.state.position!, heading: this.heading };
        this.headingWrittenAt = Date.now();
    }

    /**
     * Hidden: the watch and the compass stop and the screen sleeps. Visible
     * again: the watch and the compass restart, the journal is drained and
     * the recorder's status is read again, since a stateChanged sent while
     * hidden can be missed.
     */
    private visibilityChanged(): void {
        if (document.hidden) {
            this.stopWatch();
            this.stopCompass();
            this.sleeping();
            return;
        }
        void this.startWatch();
        void this.startCompass();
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
        this.maxSpeed = maxSpeedMps(session.points);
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

    /**
     * The recorder went idle: last drain, final summary, entry `done`
     * announced (Events.TRACK_FINISHED), line kept selected.
     */
    private finish(session: TrackSession): void {
        this.session = null;
        this.maxSpeed = null;
        this.state.liveStats = "";
        this.enqueue(async () => {
            await drainJournal(session, [], { recorder: TrackRecorder, store: this.trackStore })
                .catch((e) => console.warn("[map] final drain failed:", e));
            await this.saveSummary(session, { state: "done", endedAt: Date.now() });
            // Starts a flush that nothing here waits for: Stop never waits on the network
            this.eventBus.trigger(Events.TRACK_FINISHED, { entryId: session.entryId });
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
     * The App `pause` event also marks the screen going to sleep, since
     * `visibilitychange` may not fire when the screen turns off: the watch
     * and the compass stop and stay stopped until the App `resume`, which
     * restarts them when the page is visible. A platform without the App
     * plugin keeps `visibilitychange` alone.
     */
    private async listenAppPause(): Promise<void> {
        const keep = (handle: PluginListenerHandle): void => {
            if (this.destroyed) void handle.remove();
            else this.listeners.push(handle);
        };
        try {
            keep(await App.addListener("pause", () => this.appPause()));
            keep(await App.addListener("resume", () => this.appResume()));
        } catch (e) {
            console.warn("[map] app pause unavailable:", e);
        }
    }

    /** Stops the watch and the compass until `appResume`; the lock drops as on sleep. */
    private appPause(): void {
        this.appPaused = true;
        this.stopWatch();
        this.stopCompass();
        this.sleeping();
    }

    /** Restarts the watch and the compass, unless the page is hidden or gone. */
    private appResume(): void {
        this.appPaused = false;
        if (this.destroyed || document.hidden) return;
        void this.startWatch();
        void this.startCompass();
    }

    onLockSettingChange(key: keyof MapLockSettings, on: boolean): void {
        setMapLockSetting(key, on);
        this.state.lockSettings = { ...this.state.lockSettings, [key]: on };
    }

    // ── Profiles and north ──────────────────────────────────────────────

    private async loadProfiles(): Promise<void> {
        try {
            const [profiles, id] = await Promise.all([
                this.mapStore.listProfiles(),
                this.mapStore.getActiveProfileId(),
            ]);
            if (this.destroyed) return;
            this.state.profiles = profiles;
            this.state.profileId = id;
        } catch (e) {
            console.warn("[map] profiles unavailable:", e);
        }
    }

    /** The active profile; null until the profiles are loaded. */
    activeProfile(): MapProfile | null {
        return this.state.profiles.find((p) => p.id === this.state.profileId) ?? null;
    }

    /**
     * Camera of the active profile, with the live tilt of a 3-finger drag
     * when one runs; undefined, the view's default, before it is known.
     */
    camera(): MapViewCamera | undefined {
        const p = this.activeProfile();
        if (!p) return undefined;
        return { icon: p.icon, pitch: this.state.tilt ?? p.pitch, align: p.align, followZoom: p.followZoom };
    }

    iconSrc(icon: IconId): string {
        let src = ICON_SRC.get(icon);
        if (src === undefined) {
            src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(ICON_SVG[icon]);
            ICON_SRC.set(icon, src);
        }
        return src;
    }

    onProfilesToggle(): void {
        this.state.profilesOpen = !this.state.profilesOpen;
    }

    /** Makes `id` the active profile and closes the list; follow stays as it is. */
    async onProfileChoose(id: string): Promise<void> {
        this.state.tilt = null;
        this.state.profileId = id;
        this.state.profilesOpen = false;
        try {
            await this.mapStore.setActiveProfileId(id);
        } catch (e) {
            console.warn("[map] active profile not saved:", e);
        }
    }

    onNorth(): void {
        this.state.northRequest++;
    }

    // ── Measures ────────────────────────────────────────────────────────

    /**
     * Reads `map.north` and `map.measures_collapsed`. Apart from
     * `loadProfiles`, so a failed read leaves the profiles loaded; it
     * leaves the defaults (true north, banner open) in place.
     */
    private async loadMeasurePrefs(): Promise<void> {
        try {
            const [north, collapsed] = await Promise.all([
                this.mapStore.getNorth(),
                this.mapStore.getMeasuresCollapsed(),
            ]);
            if (this.destroyed) return;
            this.state.north = north;
            this.state.measuresCollapsed = collapsed;
        } catch (e) {
            console.warn("[map] measures preferences unavailable:", e);
        }
    }

    /**
     * What the measures read: the last fix, unless it is stale; the shown
     * heading turned to the chosen north; the live session's stats.
     */
    measureInput(): MeasureInput {
        const fix = this.state.fixStale ? null : this.fix;
        const heading = this.state.position?.heading;
        return {
            speedMps: fix ? shownSpeedMps(fix.speedMps, this.speedSeen) : null,
            headingDeg: typeof heading === "number"
                ? displayDeg(heading, this.declinationDeg, this.state.north)
                : null,
            altitudeM: fix?.altitudeM ?? null,
            trip: this.session ? { stats: this.session.stats, maxSpeedMps: this.maxSpeed } : null,
        };
    }

    /** The banner's cells, in the active profile's order; none before the profiles load. */
    measures(): MeasureCell[] {
        const p = this.activeProfile();
        return p ? measureCells(p.measures, this.measureInput()) : [];
    }

    /** The compass gives the heading at a low or unreliable accuracy. */
    compassWeak(): boolean {
        return compassWarning(this.state.compassAccuracy, this.smoother?.source ?? null);
    }

    /** Folds or opens the banner and stores it; a refused write is only logged. */
    onMeasuresToggle(): void {
        const collapsed = !this.state.measuresCollapsed;
        this.state.measuresCollapsed = collapsed;
        this.mapStore.setMeasuresCollapsed(collapsed)
            .catch((e) => console.warn("[map] measures banner state not saved:", e));
    }

    /** The heading drawn on the dashboard's rose, whatever the profile lists. */
    dashboardHeading(): MeasureCell {
        return measureCells(["heading"], this.measureInput())[0];
    }

    /**
     * The dashboard's figures: `DASHBOARD_MEASURES` with the active
     * profile's first, never the heading, the trip ones only while a
     * track records; none before the profiles load.
     */
    dashboardCells(): MeasureCell[] {
        const p = this.activeProfile();
        return p ? measureCells(dashboardMeasureIds(p.measures), this.measureInput()) : [];
    }

    /** A touch on the banner's cells (`onOpen`): the dashboard covers the screen, the profile list closes. */
    onDashboardOpen(): void {
        this.state.profilesOpen = false;
        this.state.dashboardOpen = true;
    }

    /** The dashboard went (✕, Escape or Android's back). */
    onDashboardClose(): void {
        this.state.dashboardOpen = false;
    }

    /**
     * Opens the compass calibration screen, from the banner or the
     * dashboard. The dashboard's history entry is gone back over first
     * (BackEntry.leaveAll), so one Android back from the calibration
     * screen lands on the map.
     */
    onCalibrate(): void {
        BackEntry.leaveAll(() => this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/map/compass" }));
    }

    // ── Gestures ────────────────────────────────────────────────────────

    /**
     * Applies a 3-finger gesture of the map view: a tilt keeps follow as it
     * is, a recenter turns it on.
     */
    async onGesture(g: MapViewGesture): Promise<void> {
        switch (g.kind) {
            case "tilt":
                return this.tiltGesture(g.pitch, g.phase);
            case "recenter":
                this.state.follow = true;
                this.showToast(t("map.gesture.recenter"));
        }
    }

    /**
     * During the drag, the rounded pitch becomes the camera's tilt (`tilt`),
     * written only when it changes since each write renders the screen. At
     * the end it becomes the active profile's pitch, stored in its override
     * for a built-in profile, and `tilt` is cleared.
     */
    private async tiltGesture(pitch: number, phase: "move" | "end"): Promise<void> {
        const deg = Math.round(pitch);
        if (phase === "move") {
            if (this.state.tilt === deg) return;
            this.state.tilt = deg;
            this.showToast(t("map.gesture.tilt", { deg }));
            return;
        }
        this.state.tilt = null;
        this.showToast(t("map.gesture.tilt", { deg }));
        const p = this.activeProfile();
        if (!p) return;
        this.replaceProfile({ ...p, pitch: deg });
        if (p.builtin) await this.saveOverride(p.id, { pitch: deg });
    }

    /** Puts `profile` in place of the profile with its id. */
    private replaceProfile(profile: MapProfile): void {
        this.state.profiles = this.state.profiles.map((p) => (p.id === profile.id ? profile : p));
    }

    private async saveOverride(id: string, patch: { pitch: number }): Promise<void> {
        try {
            await this.mapStore.saveProfileOverride(id as BuiltinProfileId, patch);
        } catch (e) {
            console.warn("[map] profile not saved:", e);
        }
    }

    /** Shows `text` in the toast for `TOAST_MS`; a newer text restarts the delay. */
    private showToast(text: string): void {
        this.state.toast = text;
        if (this.toastTimer !== null) clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => {
            this.toastTimer = null;
            if (!this.destroyed) this.state.toast = "";
        }, TOAST_MS);
    }

    /**
     * Turns the north glyph by minus the map's bearing, rounded to the
     * degree, so it points to north on screen. It sets the element's
     * transform directly: written into the state, the bearing would render
     * the whole screen at every frame of a heading-up follow.
     */
    onMove(frame: MapViewFrame): void {
        const el = this.needleRef?.el;
        if (!el) return;
        const turn = turnDeg(this.needleDeg, -Math.round(frame.bearing));
        if (turn === 0) return;
        this.needleDeg += turn;
        el.style.transform = `rotate(${this.needleDeg}deg)`;
    }

    // ── Gestures guide ──────────────────────────────────────────────────

    /**
     * Reads the guide's preference for at most `GUIDE_PREF_WAIT_MS`, so the
     * guide shows in the first render; a slower read opens it once it
     * answers.
     */
    waitGuideSeen(): Promise<void> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, GUIDE_PREF_WAIT_MS);
        });
        return Promise.race([this.loadGuideSeen(), late]).finally(() => clearTimeout(timer));
    }

    /** Opens the guide when it was never closed; a failed read leaves it closed. */
    async loadGuideSeen(): Promise<void> {
        try {
            this.guideSeen = await this.mapStore.getGesturesGuideSeen();
        } catch (e) {
            console.warn("[map] gestures guide preference unavailable:", e);
            return;
        }
        if (!this.guideSeen && !this.destroyed) this.state.guideOpen = true;
    }

    /** « ? » opens the guide; the preference stays as it is. */
    onGuideOpen(): void {
        this.state.profilesOpen = false;
        this.state.guideOpen = true;
    }

    /** Closes the guide, records it as seen, and focuses « ? ». */
    onGuideClose(): void {
        this.state.guideOpen = false;
        this.helpRef?.el?.focus();
        this.markGuideSeen();
    }

    /**
     * Stores `map.gestures_guide_seen` the first time the guide closes or
     * the screen unmounts with it open (Android back, a navigation), so it
     * never opens by itself again. Nothing when it is already seen or its
     * read failed (`guideSeen` true). A refused write is only logged: the
     * caller's teardown never depends on it.
     */
    private markGuideSeen(): void {
        if (this.guideSeen) return;
        this.guideSeen = true;
        this.mapStore.setGesturesGuideSeen().catch((e) => console.warn("[map] gestures guide not marked seen:", e));
    }

    // ── Camera and tracks ───────────────────────────────────────────────

    onUserPan(): void {
        this.state.follow = false;
    }

    onFollowToggle(): void {
        this.state.follow = !this.state.follow;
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

    /**
     * Shares a finished track of the list as a .gpx; a track without a
     * point, or a failure, is said in the screen's message. A closed
     * chooser says nothing. One share at a time (state.gpxBusy): a second
     * one would clear cache/share while the open chooser reads it.
     */
    async onTrackGpx(track: TrackItem): Promise<void> {
        if (this.state.gpxBusy) return;
        this.state.gpxBusy = true;
        this.state.message = "";
        try {
            const outcome = await shareTrackGpx(track.entryId, track.name, this.trackStore);
            if (outcome === "empty" && !this.destroyed) this.state.message = t("track.no_points");
        } catch (e) {
            if (!this.destroyed) {
                this.state.message = t("track.export_error", { error: e instanceof Error ? e.message : String(e) });
            }
        } finally {
            if (!this.destroyed) this.state.gpxBusy = false;
        }
    }

    /** Opens the inspector of where a track of the list lives, on this phone and on each server. */
    onTrackWhere(entryId: string): void {
        this.state.whereTarget = { kind: "track", entryId };
    }

    closeWhere(): void {
        this.state.whereTarget = null;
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

    onSettingsClick(): void {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/map/settings" });
    }
}
