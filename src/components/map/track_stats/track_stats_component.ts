import { onMounted, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale, t } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import type { Note, NoteEntryTrackParams } from "../../../models/note";
import { formatSpeed, profilePath, trackDetail } from "../../../services/map/trackDetail";
import type { TrackDetail } from "../../../services/map/trackDetail";
import { formatDuration, formatKm } from "../../../services/map/trackFormat";

/** Size of the profile's SVG box (its viewBox); the CSS scales it to the page's width. */
export const PROFILE_WIDTH = 334;
export const PROFILE_HEIGHT = 150;

/** A speed with its unit, or « – » alone when unknown. */
function speedValue(mps: number | null): string {
    return mps === null ? formatSpeed(null) : `${formatSpeed(mps)} km/h`;
}

/**
 * The figures of the grid, in this order: distance, total time, moving
 * time, average speed, max speed, elevation gain / loss, altitude min / max,
 * points. The two altitude cells are left out when the track has no
 * elevation or no altitude range, so a track without altitude never reads 0.
 */
export function detailCells(d: TrackDetail): Array<{ label: string; value: string }> {
    const cells = [
        { label: t("track.detail.distance"), value: `${formatKm(d.distanceM)} km` },
        { label: t("track.detail.elapsed"), value: formatDuration(d.elapsedS) },
        { label: t("track.detail.moving"), value: formatDuration(d.movingS) },
        { label: t("track.detail.avg_speed"), value: speedValue(d.avgSpeedMps) },
        { label: t("track.detail.max_speed"), value: speedValue(d.maxSpeedMps) },
    ];
    if (d.gainM !== null && d.lossM !== null) {
        cells.push({ label: t("track.detail.elevation"), value: `+${d.gainM} m / −${d.lossM} m` });
    }
    if (d.minAltM !== null && d.maxAltM !== null) {
        cells.push({
            label: t("track.detail.altitude"),
            value: `${Math.round(d.minAltM)} / ${Math.round(d.maxAltM)} m`,
        });
    }
    cells.push({ label: t("track.detail.points"), value: String(d.pointCount) });
    return cells;
}

interface TrackStatsState {
    /** The entry or its note is not found among the notes. */
    missing: boolean;
    /** Track name, else the note's title, else « Trace »; empty until loaded. */
    title: string;
    /** Start → end of the recording, in the app's locale. */
    subtitle: string;
    noteTitle: string;
    detail: TrackDetail | null;
}

/** Date and time of `ms`; time only when `sameDayAs` falls on the same day. */
function formatWhen(ms: number, sameDayAs?: number): string {
    const locale = getCurrentLocale();
    if (sameDayAs !== undefined && new Date(ms).toDateString() === new Date(sameDayAs).toDateString()) {
        return new Date(ms).toLocaleTimeString(locale, { timeStyle: "short" });
    }
    return new Date(ms).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * Detailed statistics of one track (`/map/track/:entryId/stats`,
 * `/note/:id/track/:entryId/stats`): the figures of `trackDetail` in a
 * two-column grid, then the altitude profile drawn by `profilePath` and
 * the note on the elevation's noise threshold. The note route crumbs back
 * to its note, the map route to the maps.
 *
 * The entry is looked up in every note by its id, then its points are read
 * from the track store once, on mount; nothing refreshes while the page
 * shows. An entry no longer found says so and reads no point.
 */
export class TrackStatsComponent extends EnhancedComponent {
    static components = { HeadingComponent };

    static template = xml`
      <div class="track-stats-component">
        <HeadingComponent title="state.title or t('track.detail.title')" breadcrumbs="breadcrumbs()"/>
        <p t-if="state.missing" class="track-stats-component__missing" t-esc="t('track.detail.missing')"/>
        <t t-elif="state.detail">
          <p t-if="state.subtitle" class="track-stats-component__when" t-esc="state.subtitle"/>
          <dl class="track-stats-component__grid">
            <div t-foreach="cells()" t-as="cell" t-key="cell.label" class="track-stats-component__cell">
              <dt class="track-stats-component__label" t-esc="cell.label"/>
              <dd class="track-stats-component__value" t-esc="cell.value"/>
            </div>
          </dl>
          <section class="track-stats-component__profile">
            <h2 class="track-stats-component__heading" t-esc="t('track.detail.profile')"/>
            <p t-if="state.detail.altitudeCount &lt; 2" class="track-stats-component__no-altitude"
               t-esc="t('track.detail.no_altitude')"/>
            <div t-else="" class="track-stats-component__chart">
              <span class="track-stats-component__axis" aria-hidden="true" t-esc="altLabel(state.detail.maxAltM)"/>
              <svg class="track-stats-component__svg" role="img" t-att-aria-label="chartLabel()"
                   viewBox="0 0 334 150">
                <path class="track-stats-component__area" t-att-d="chart().area"/>
                <path class="track-stats-component__line" t-att-d="chart().line"/>
              </svg>
              <div class="track-stats-component__axis track-stats-component__axis--bottom" aria-hidden="true">
                <span t-esc="altLabel(state.detail.minAltM)"/>
                <span t-esc="kmLabel()"/>
              </div>
            </div>
            <p class="track-stats-component__note" t-esc="t('track.detail.noise_note')"/>
          </section>
        </t>
      </div>
    `;

    declare state: TrackStatsState;

    setup() {
        this.state = useState<TrackStatsState>({
            missing: false,
            title: "",
            subtitle: "",
            noteTitle: "",
            detail: null,
        });
        onMounted(() => {
            this.load().catch((e) => console.warn("[track-stats] load failed:", e));
        });
    }

    private params(): Map<string, string> {
        return this.router.getRouteParams(window.location.pathname);
    }

    /** The note's id on the note route; null on the map route. */
    private noteId(): string | null {
        return this.params().get("id") || null;
    }

    /** Finds the entry in the notes, then reads its points and computes the figures. */
    async load(): Promise<void> {
        const entryId = this.params().get("entryId") || "";
        const notes: Note[] = await this.noteService.getNotes();
        let note: Note | undefined;
        let params: NoteEntryTrackParams | undefined;
        for (const n of notes) {
            const e = n.entries.find((x) => x.id === entryId && x.type === "track");
            if (e) {
                note = n;
                params = e.params as NoteEntryTrackParams;
                break;
            }
        }
        if (!note || !params) {
            this.state.missing = true;
            return;
        }
        const detail = trackDetail(await this.trackStore.listPoints(entryId));
        const start = params.startedAt ?? detail.startedAt;
        const end = params.endedAt ?? detail.endedAt;
        this.state.noteTitle = note.title;
        this.state.title = params.name.trim() || note.title || t("track.label");
        this.state.subtitle = start === null
            ? ""
            : end === null ? formatWhen(start) : `${formatWhen(start)} → ${formatWhen(end, start)}`;
        this.state.detail = detail;
    }

    /** Accueil › Notes › <note> on the note route, Accueil › Cartes on the map route. */
    breadcrumbs(): Array<{ label: string; url: string }> {
        const home = { label: t("nav.home"), url: "/" };
        const id = this.noteId();
        if (id === null) return [home, { label: t("map.title"), url: "/map" }];
        return [
            home,
            { label: t("nav.notes"), url: "/notes" },
            { label: this.state.noteTitle || t("label.untitled"), url: `/note/${encodeURIComponent(id)}` },
        ];
    }

    cells(): Array<{ label: string; value: string }> {
        return this.state.detail ? detailCells(this.state.detail) : [];
    }

    /** The profile's paths in the SVG box; null under two altitudes. */
    chart(): { line: string; area: string } | null {
        return this.state.detail ? profilePath(this.state.detail.profile, PROFILE_WIDTH, PROFILE_HEIGHT) : null;
    }

    altLabel(alt: number | null): string {
        return alt === null ? "" : `${Math.round(alt)} m`;
    }

    kmLabel(): string {
        return this.state.detail ? `${formatKm(this.state.detail.distanceM)} km` : "";
    }

    /** What the profile shows, read by a screen reader in place of the drawing. */
    chartLabel(): string {
        const d = this.state.detail;
        if (!d || d.minAltM === null || d.maxAltM === null) return t("track.detail.profile");
        return t("track.detail.profile_label", {
            min: Math.round(d.minAltM),
            max: Math.round(d.maxAltM),
            km: formatKm(d.distanceM),
        });
    }
}
