import { onMounted, onWillUnmount, onWillUpdateProps, useState, xml } from "@odoo/owl";
import type { PluginListenerHandle } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { t } from "../../../i18n";
import { NoteEntryTrackParams } from "../../../models/note";
import { TrackPointEvent, TrackRecorder, TrackRecorderStateEvent } from "../../../plugins/trackRecorderPlugin";
import type { MapSource } from "../../../services/map/mapSources";
import { isTrackOwned, reconcileTracks } from "../../../services/map/trackReconcile";
import { formatDuration, formatKm } from "../../../services/map/trackFormat";
import { shareTrackGpx } from "../../../services/map/trackExport";
import { HoldButtonComponent } from "../../hold_button/hold_button_component";
import { activeMap, SUMMARY_EVERY, trackFeature } from "../../map/map_component";
import { MapViewComponent, MapViewLine } from "../../map/map_view/map_view_component";

/** Moving seconds per kilometre as m:ss, or "–" under one metre. */
export function formatPace(movingS: number, distanceM: number): string {
    if (distanceM < 1) return "–";
    const s = Math.round(movingS / (distanceM / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * The preview line's id. It changes with the number of points, and the map
 * view fits its camera whenever the set of line ids changes.
 */
export function previewLineId(entryId: string, pointCount: number): string {
    return `entry-${entryId}-${pointCount}`;
}

/** The stats line of a track entry: distance, elapsed, moving time, pace. */
export function trackStatsLine(p: NoteEntryTrackParams): string {
    return t("track.stats", {
        distance: formatKm(p.distanceM),
        elapsed: formatDuration(p.elapsedS),
        moving: formatDuration(p.movingS),
        pace: formatPace(p.movingS, p.distanceM),
    });
}

/**
 * A track inside a note: a static preview of its line on the active map
 * source, its stats, and Pause / Resume / Stop while it is not `done`.
 * Tapping the preview opens the Maps screen on the track.
 *
 * The preview reloads the stored points when `pointCount` changes; its line
 * id carries the point count, so the map view fits the camera to the grown
 * line. A state change is sent to the note as SET_TRACK_PARAMS. Stop, and
 * any control pressed while the recorder no longer records this entry,
 * reconciles the entry, which stores its journal and closes it.
 *
 * A `done` entry offers « Export as GPX », which shares its points as a
 * .gpx file through Android's share sheet (shareTrackGpx). Every entry
 * offers « Où est cette trace ? », which asks its note screen for the
 * inspector of where the track lives (Events.OPEN_DATA_WHERE).
 *
 * While the entry is not `done`, the view follows the recorder's events: it
 * reconciles the entry on its first point, then every SUMMARY_EVERY points,
 * and when the recorder goes idle. The new params reach the note as
 * SET_TRACK_PARAMS, which refreshes the stats and the preview.
 */
export class NoteEntryTrackComponent extends EnhancedComponent {
    static components = { HoldButtonComponent, MapViewComponent };

    static template = xml`
        <div class="note-entry-track">
            <div class="note-entry-track__preview"
                 role="button"
                 tabindex="0"
                 t-att-aria-label="t('track.open_map')"
                 t-on-click.stop.prevent="openMap"
                 t-on-keydown="onPreviewKey">
                <MapViewComponent t-if="hasPreview()"
                                  source="source"
                                  style="style"
                                  lines="previewLines()"
                                  position="null"
                                  follow="false"
                                  interactive="false"/>
                <span t-else="" class="note-entry-track__empty" t-esc="previewText()"/>
            </div>
            <p class="note-entry-track__name" t-esc="props.params.name"/>
            <p class="note-entry-track__stats" t-esc="statsLine()"/>
            <button t-if="props.params.state === 'done'" type="button" class="note-entry-track__btn note-entry-track__gpx"
                    t-att-disabled="state.busy" t-on-click.stop.prevent="onExportGpx"
                    t-esc="t('track.export_gpx')"/>
            <button type="button" class="note-entry-track__btn note-entry-track__where"
                    t-att-aria-label="t('data_map.where.open_track')"
                    t-on-click.stop.prevent="openWhere">
                <span aria-hidden="true">ℹ</span>
                <span t-esc="t('data_map.where.open_track')"/>
            </button>
            <div t-if="props.params.state !== 'done'" class="note-entry-track__controls">
                <button t-if="props.params.state === 'recording'" type="button" class="note-entry-track__btn"
                        t-att-disabled="state.busy" t-on-click.stop.prevent="onPause">
                    <span aria-hidden="true">⏸</span>
                    <span t-esc="t('map.pause')"/>
                </button>
                <button t-else="" type="button" class="note-entry-track__btn"
                        t-att-disabled="state.busy" t-on-click.stop.prevent="onResume">
                    <span aria-hidden="true">▶</span>
                    <span t-esc="t('map.resume')"/>
                </button>
                <HoldButtonComponent label="t('map.stop')" icon="'⏹'" hint="t('map.stop_hold')"
                                     disabled="state.busy"
                                     btnClass="'note-entry-track__btn note-entry-track__btn--stop'"
                                     onConfirm.bind="onStop"/>
            </div>
            <p t-if="state.message" class="note-entry-track__message" role="alert" t-esc="state.message"/>
        </div>
    `;

    state!: { viewVersion: number; loading: boolean; busy: boolean; message: string };
    /** Kept out of the reactive state: MapLibre posts them to its worker. */
    source: MapSource | null = null;
    style: object | null = null;
    private line: MapViewLine | null = null;
    private destroyed = false;
    private listeners: PluginListenerHandle[] = [];
    /** Points of this entry received live since its last reconciliation. */
    private pending = 0;
    private refreshing = false;
    /** An event arrived during a reconciliation: one more runs after it. */
    private refreshAgain = false;

    setup() {
        this.state = useState({ viewVersion: 0, loading: true, busy: false, message: "" });
        onMounted(() => {
            void this.load();
            void this.listen();
        });
        onWillUpdateProps((next) => {
            if (next.params.pointCount !== this.props.params.pointCount) void this.loadLine();
        });
        onWillUnmount(() => {
            this.destroyed = true;
            this.removeListeners();
        });
    }

    private async listen(): Promise<void> {
        try {
            this.listeners.push(
                await TrackRecorder.addListener("point", (e) => this.onPoint(e)),
                await TrackRecorder.addListener("stateChanged", (e) => this.onRecorderState(e)),
            );
        } catch (e) {
            console.warn("[track] recorder events unavailable:", e);
        }
        if (this.destroyed) this.removeListeners();
    }

    private removeListeners(): void {
        for (const l of this.listeners) void l.remove();
        this.listeners = [];
    }

    /**
     * Counts a point of this entry towards the next refresh. A point the
     * journal refused is stored at once, unless a live session owns the
     * entry and stores it itself: no later reconciliation can find it.
     */
    private onPoint(e: TrackPointEvent): void {
        if (e.entryId !== this.props.id || this.props.params.state === "done") return;
        if (e.journaled === false && !isTrackOwned(e.entryId)) {
            const { entryId, journaled: _journaled, ...point } = e;
            this.trackStore.appendPoints(entryId, [point])
                .then(() => this.refresh())
                .catch((err) => console.warn("[track] unjournaled point not stored:", err));
            return;
        }
        this.pending++;
        if (this.pending >= SUMMARY_EVERY || this.props.params.pointCount === 0) void this.refresh();
    }

    private onRecorderState(e: TrackRecorderStateEvent): void {
        if (e.state !== "idle" && e.entryId === this.props.id && e.journalError) {
            this.state.message = t("map.journal_error");
        }
        if (e.state === "idle" && this.props.params.state !== "done") void this.refresh();
    }

    /**
     * Reconciles this entry: its journal is stored and acknowledged, its
     * summary rewritten, and it is closed when the recorder no longer
     * records it. Calls made during a run collapse into one more run.
     */
    private async refresh(): Promise<void> {
        if (this.refreshing) {
            this.refreshAgain = true;
            return;
        }
        this.refreshing = true;
        this.pending = 0;
        try {
            const changes = await reconcileTracks(
                { recorder: TrackRecorder, store: this.trackStore, notes: this.noteService },
                { entryId: this.props.id },
            );
            for (const c of changes) this.eventBus.trigger(Events.SET_TRACK_PARAMS, c);
        } catch (e) {
            console.warn("[track] entry refresh failed:", e);
        } finally {
            this.refreshing = false;
        }
        if (this.refreshAgain && !this.destroyed) {
            this.refreshAgain = false;
            await this.refresh();
        }
    }

    hasPreview(): boolean {
        return this.state.viewVersion >= 0 && !!this.source && !!this.style && !!this.line;
    }

    previewLines(): MapViewLine[] {
        return this.line ? [this.line] : [];
    }

    previewText(): string {
        return this.state.loading ? t("map.loading") : t("track.no_points");
    }

    statsLine(): string {
        return trackStatsLine(this.props.params);
    }

    private async load(): Promise<void> {
        try {
            const { source, style } = await activeMap(this.mapStore);
            if (this.destroyed) return;
            this.source = source;
            this.style = style;
        } catch (e) {
            console.warn("[track] preview style unavailable:", e);
        }
        await this.loadLine();
    }

    private async loadLine(): Promise<void> {
        try {
            const points = await this.trackStore.listPoints(this.props.id);
            if (this.destroyed) return;
            this.line = points.length ? { id: previewLineId(this.props.id, points.length), geojson: trackFeature(points) } : null;
        } catch (e) {
            console.warn("[track] preview points unavailable:", e);
        }
        this.state.loading = false;
        this.state.viewVersion++;
    }

    openMap(): void {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: `/map/track/${encodeURIComponent(this.props.id)}` });
    }

    /** Asks the note screen holding this entry to open the inspector on this track. */
    openWhere(): void {
        this.eventBus.trigger(Events.OPEN_DATA_WHERE, { kind: "track", entryId: this.props.id });
    }

    onPreviewKey(ev: KeyboardEvent): void {
        if (ev.key !== "Enter" && ev.key !== " ") return;
        ev.preventDefault();
        this.openMap();
    }

    onPause(): Promise<void> {
        return this.control("pause");
    }

    onResume(): Promise<void> {
        return this.control("resume");
    }

    onStop(): Promise<void> {
        return this.control("stop");
    }

    /**
     * Shares this track as a .gpx; a track without a point, or a failure,
     * is said in the entry's message. A closed chooser says nothing.
     */
    async onExportGpx(): Promise<void> {
        this.state.busy = true;
        this.state.message = "";
        try {
            const outcome = await shareTrackGpx(this.props.id, this.props.params.name, this.trackStore);
            if (outcome === "empty" && !this.destroyed) this.state.message = t("track.no_points");
        } catch (e) {
            if (!this.destroyed) {
                this.state.message = t("track.export_error", { error: e instanceof Error ? e.message : String(e) });
            }
        } finally {
            if (!this.destroyed) this.state.busy = false;
        }
    }

    /**
     * Pause and resume reach the recorder only while it records this entry,
     * then set the entry's state. Stop, or a recorder busy elsewhere or idle,
     * ends in a reconciliation of this entry; a Stop then announces the
     * finished track (Events.TRACK_FINISHED).
     */
    private async control(action: "pause" | "resume" | "stop"): Promise<void> {
        const entryId: string = this.props.id;
        this.state.busy = true;
        this.state.message = "";
        try {
            const status = await TrackRecorder.status();
            if (status.state !== "idle" && status.entryId === entryId) {
                await TrackRecorder[action]();
                if (action !== "stop") {
                    const state = action === "pause" ? "paused" : "recording";
                    this.eventBus.trigger(Events.SET_TRACK_PARAMS, {
                        entryId,
                        params: { ...this.props.params, state },
                    });
                    return;
                }
            }
            const changes = await reconcileTracks(
                { recorder: TrackRecorder, store: this.trackStore, notes: this.noteService },
                { entryId },
            );
            for (const c of changes) this.eventBus.trigger(Events.SET_TRACK_PARAMS, c);
            if (action === "stop") this.eventBus.trigger(Events.TRACK_FINISHED, { entryId });
        } catch (e) {
            this.state.message = t("map.recorder_error", { error: e instanceof Error ? e.message : String(e) });
        } finally {
            if (!this.destroyed) this.state.busy = false;
        }
    }
}
