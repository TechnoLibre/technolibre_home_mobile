import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { Encoding, Filesystem } from "@capacitor/filesystem";
import { v4 as uuidv4 } from "uuid";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale, t } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { MapViewComponent, MapViewFrame } from "../map_view/map_view_component";
import { activeMap, sourceStyle } from "../map_component";
import { MapTiles, MapTilesDownloadEvent } from "../../../plugins/mapTilesPlugin";
import type { MapSource } from "../../../services/map/mapSources";
import type { MapZone, MapZonePart } from "../../../services/map/mapStore";
import { enumerateTiles } from "../../../services/map/tiles";
import type { Bbox } from "../../../services/map/trackStats";
import {
    assetsPending,
    deletionPlan,
    inlineText,
    MAX_ZONE_PARTS,
    TileLayer,
    tileLayers,
    vectorAssets,
    zonePlan,
} from "../../../services/map/zoneFiles";

/** Joins a zone id and a part index into a MapTiles `downloadId`. */
const downloadId = (zoneId: string, index: number): string => `${zoneId}|${index}`;

function parseDownloadId(id: string): { zoneId: string; index: number } | null {
    const bar = id.lastIndexOf("|");
    if (bar < 0) return null;
    const index = Number(id.slice(bar + 1));
    return Number.isInteger(index) ? { zoneId: id.slice(0, bar), index } : null;
}

const toMb = (bytes: number): string => (bytes / 1_000_000).toFixed(1);

interface ZonesState {
    /** Bumped when the non-reactive source and style change; see `hasView`. */
    viewVersion: number;
    styleError: boolean;
    frame: MapViewFrame | null;
    minZ: number;
    maxZ: number;
    /** The user picked the min zoom: map moves no longer reset it. */
    minTouched: boolean;
    /** Estimate of the framed zone, null before a frame; `parts` is null past `MAX_ZONE_PARTS`. */
    plan: { tiles: number; mb: string; parts: number | null } | null;
    name: string;
    zones: MapZone[];
    sourceNames: Record<string, string>;
    /** Counters of the parts downloading now, by downloadId. */
    running: Record<string, { done: number; failed: number }>;
    /** Zones whose style files are downloading now, by zone id. */
    assetsRunning: Record<string, true>;
    message: string;
}

/**
 * Offline zones screen (`/map/zones`). The zone being prepared is the area
 * the map shows, for the active source; the zoom pickers bound its range
 * and the estimate covers every tiled layer of the source's style. A
 * source whose `download` is null cannot get a zone.
 *
 * Created zones are listed with their parts, cut by the source's limits;
 * the user starts each part. A part is one MapTiles download whose
 * `downloadId` is `<zoneId>|<index>`, so progress and `finished` events
 * find their part again even after the screen was left and reopened. A
 * zone of a vector source also needs the style, its sprite and its glyphs:
 * the first part started stores them before its tiles, and the zone lists
 * them with their own action while some are missing (`assetsPending`).
 * Deleting a zone removes only the tiles no other zone of the same
 * source covers. Zone writes run one after the other on `chain`.
 */
export class MapZonesComponent extends EnhancedComponent {
    static components = { HeadingComponent, MapViewComponent };

    static template = xml`
      <div class="map-zones-component">
        <HeadingComponent title="t('map.zones')" breadcrumbs="breadcrumbs"/>

        <div class="map-zones-component__map">
          <MapViewComponent t-if="hasView()"
                            source="source"
                            style="style"
                            lines="[]"
                            position="null"
                            follow="false"
                            onMove.bind="onMove"/>
          <p t-elif="state.styleError" class="map-zones-component__notice" t-esc="t('map.style_error')"/>
          <p t-else="" class="map-zones-component__notice" t-esc="t('map.loading')"/>
        </div>

        <p class="map-zones-component__hint" t-esc="t('map.zone.frame_hint')"/>
        <p t-if="state.message" class="map-zones-component__message" role="alert" t-esc="state.message"/>

        <section t-if="source" class="map-zones-component__new">
          <p class="map-zones-component__source" t-esc="t('map.zone.source', { name: source.name })"/>
          <p t-if="!source.download" class="map-zones-component__warning" t-esc="t('map.zone.not_allowed')"/>
          <t t-else="">
            <div class="map-zones-component__zooms">
              <label class="map-zones-component__field">
                <span t-esc="t('map.zone.min_zoom')"/>
                <select t-on-change="onMinZoom">
                  <option t-foreach="zoomOptions()" t-as="z" t-key="z" t-att-value="z"
                          t-att-selected="z === state.minZ" t-esc="z"/>
                </select>
              </label>
              <label class="map-zones-component__field">
                <span t-esc="t('map.zone.max_zoom')"/>
                <select t-on-change="onMaxZoom">
                  <option t-foreach="zoomOptions()" t-as="z" t-key="z" t-att-value="z"
                          t-att-disabled="z &lt; state.minZ"
                          t-att-selected="z === state.maxZ" t-esc="z"/>
                </select>
              </label>
            </div>
            <t t-if="state.plan">
              <p class="map-zones-component__estimate"
                 t-esc="t('map.zone.estimate', { tiles: state.plan.tiles, mb: state.plan.mb })"/>
              <t t-if="state.plan.parts !== null">
                <p class="map-zones-component__estimate"
                   t-esc="t('map.zone.parts_count', { count: state.plan.parts })"/>
                <label class="map-zones-component__field">
                  <span t-esc="t('map.zone.name')"/>
                  <input type="text" t-att-value="state.name" t-on-input="onName"/>
                </label>
                <button type="button" class="map-zones-component__btn map-zones-component__btn--primary"
                        t-on-click="onCreate" t-esc="t('map.zone.create')"/>
              </t>
              <p t-else="" class="map-zones-component__warning"
                 t-esc="t('map.zone.too_many_parts', { max: maxParts })"/>
            </t>
            <p t-else="" class="map-zones-component__notice" t-esc="t('map.zone.no_frame')"/>
          </t>
        </section>

        <section class="map-zones-component__list">
          <h2 class="map-zones-component__title" t-esc="t('map.zone.saved')"/>
          <p t-if="!state.zones.length" class="map-zones-component__empty" t-esc="t('map.zone.none')"/>
          <article t-foreach="state.zones" t-as="zone" t-key="zone.id" class="map-zones-component__zone">
            <div class="map-zones-component__zone-head">
              <strong t-esc="zone.name"/>
              <button type="button" class="map-zones-component__btn map-zones-component__btn--danger"
                      t-on-click="() => this.onDelete(zone.id)" t-esc="t('map.zone.delete')"/>
            </div>
            <p class="map-zones-component__meta"
               t-esc="t('map.zone.meta', { source: sourceName(zone.sourceId), min: zone.minZ, max: zone.maxZ, tiles: zoneTiles(zone), mb: zoneMb(zone) })"/>
            <div t-if="hasAssetsLine(zone)" class="map-zones-component__part">
              <span class="map-zones-component__part-text" t-esc="t('map.zone.assets')"/>
              <span class="map-zones-component__part-state" t-esc="assetsStatus(zone)"/>
              <button t-if="!state.assetsRunning[zone.id]" type="button" class="map-zones-component__btn"
                      t-on-click="() => this.onSaveAssets(zone.id)"
                      t-esc="zone.assets ? t('map.zone.retry') : t('map.zone.start')"/>
            </div>
            <ul class="map-zones-component__parts">
              <li t-foreach="zone.parts" t-as="part" t-key="part_index" class="map-zones-component__part">
                <span class="map-zones-component__part-text"
                      t-esc="t('map.zone.part', { n: part_index + 1, layer: part.layer, min: part.minZ, max: part.maxZ, tiles: part.tiles, mb: toMb(part.bytes) })"/>
                <span class="map-zones-component__part-state" t-esc="partStatus(zone, part_index)"/>
                <button t-if="isRunning(zone.id, part_index)" type="button" class="map-zones-component__btn"
                        t-on-click="() => this.onCancelPart(zone.id, part_index)" t-esc="t('map.zone.cancel')"/>
                <button t-elif="part.state !== 'done'" type="button" class="map-zones-component__btn"
                        t-on-click="() => this.onStartPart(zone.id, part_index)"
                        t-esc="part.state === 'partial' ? t('map.zone.resume') : t('map.zone.start')"/>
              </li>
            </ul>
          </article>
        </section>
      </div>
    `;

    declare state: ZonesState;
    breadcrumbs = [
        { label: t("nav.home"), url: "/" },
        { label: t("map.title"), url: "/map" },
    ];
    readonly toMb = toMb;
    readonly maxParts = MAX_ZONE_PARTS;

    source: MapSource | null = null;
    style: object | null = null;
    private layers: TileLayer[] = [];
    private sources: MapSource[] = [];
    /** Source, bbox and zooms `planParts` was computed for; see `refreshPlan`. */
    private planKey = "";
    private planBbox: Bbox | null = null;
    private planParts: MapZonePart[] | null = null;
    private userAgent: string | null = null;
    private listeners: PluginListenerHandle[] = [];
    private chain: Promise<void> = Promise.resolve();
    private destroyed = false;

    setup() {
        this.state = useState<ZonesState>({
            viewVersion: 0,
            styleError: false,
            frame: null,
            minZ: 0,
            maxZ: 0,
            minTouched: false,
            plan: null,
            name: "",
            zones: [],
            sourceNames: {},
            running: {},
            assetsRunning: {},
            message: "",
        });
        onMounted(() => void this.init());
        onWillUnmount(() => {
            this.destroyed = true;
            for (const l of this.listeners) void l.remove();
            this.listeners = [];
        });
    }

    private async init(): Promise<void> {
        try {
            this.listeners.push(
                await MapTiles.addListener("progress", (e) => this.onProgress(e)),
                await MapTiles.addListener("finished", (e) => this.onFinished(e)),
            );
        } catch (e) {
            console.warn("[map] tile downloader unavailable:", e);
        }
        await this.loadZones();
        try {
            const { source, style, fallback } = await activeMap(this.mapStore);
            if (this.destroyed) return;
            // A zone is planned on the tile layers of the source's own style,
            // which the plain fallback does not have.
            if (fallback) {
                this.state.styleError = true;
                return;
            }
            this.source = source;
            this.style = style;
            this.layers = tileLayers(style, source);
            this.state.maxZ = source.maxZoom;
            this.state.viewVersion++;
            this.refreshPlan();
        } catch (e) {
            console.warn("[map] style unavailable:", e);
            this.state.styleError = true;
        }
    }

    private async loadZones(): Promise<void> {
        const [sources, zones] = await Promise.all([this.mapStore.listSources(), this.mapStore.listZones()]);
        if (this.destroyed) return;
        this.sources = sources;
        this.state.sourceNames = Object.fromEntries(sources.map((s) => [s.id, s.name]));
        this.state.zones = zones;
    }

    // ── View helpers ────────────────────────────────────────────────────

    /** Reads `viewVersion`, so a bump re-renders the view with the current source and style. */
    hasView(): boolean {
        return this.state.viewVersion > 0 && !!this.source && !!this.style;
    }

    zoomOptions(): number[] {
        return this.source ? Array.from({ length: this.source.maxZoom + 1 }, (_, z) => z) : [];
    }

    sourceName(id: string): string {
        return this.state.sourceNames[id] ?? t("map.zone.unknown_source");
    }

    zoneTiles(zone: MapZone): number {
        return zone.parts.reduce((n, p) => n + p.tiles, 0);
    }

    zoneMb(zone: MapZone): string {
        return toMb(zone.parts.reduce((n, p) => n + p.bytes, 0));
    }

    isRunning(zoneId: string, index: number): boolean {
        return downloadId(zoneId, index) in this.state.running;
    }

    partStatus(zone: MapZone, index: number): string {
        const part = zone.parts[index];
        const live = this.state.running[downloadId(zone.id, index)];
        if (live) return t("map.zone.progress", { done: live.done, tiles: part.tiles, failed: live.failed });
        if (part.state === "done") return t("map.zone.state_done");
        if (part.state === "partial") {
            return t("map.zone.progress", { done: part.done, tiles: part.tiles, failed: part.failed });
        }
        return t("map.zone.state_pending");
    }

    /** A zone of a vector source with style files missing, or being downloaded. */
    hasAssetsLine(zone: MapZone): boolean {
        if (zone.id in this.state.assetsRunning) return true;
        return assetsPending(zone, this.sources.find((s) => s.id === zone.sourceId));
    }

    assetsStatus(zone: MapZone): string {
        if (zone.id in this.state.assetsRunning) return t("map.zone.assets_running");
        if (zone.assets) return t("map.zone.assets_missing", { count: zone.assets.failed });
        return t("map.zone.state_pending");
    }

    // ── New zone ────────────────────────────────────────────────────────

    onMove(frame: MapViewFrame): void {
        this.state.frame = frame;
        if (!this.state.minTouched && this.source) {
            const min = Math.min(Math.max(0, Math.floor(frame.zoom) - 2), this.source.maxZoom);
            this.state.minZ = min;
            if (this.state.maxZ < min) this.state.maxZ = min;
        }
        this.refreshPlan();
    }

    onMinZoom(ev: Event): void {
        const z = Number((ev.target as HTMLSelectElement).value);
        this.state.minTouched = true;
        this.state.minZ = z;
        if (this.state.maxZ < z) this.state.maxZ = z;
        this.refreshPlan();
    }

    onMaxZoom(ev: Event): void {
        this.state.maxZ = Math.max(this.state.minZ, Number((ev.target as HTMLSelectElement).value));
        this.refreshPlan();
    }

    /**
     * Recomputes the plan of the framed zone when the source, the bbox or
     * the zooms changed since the last call, and only then: renders (each
     * progress event) never rebuild it. `zonePlan` stops at the part cap,
     * so a world view at high zoom costs a tile count, not its parts.
     */
    private refreshPlan(): void {
        const frame = this.state.frame;
        const source = this.source;
        if (!frame || !source?.download) {
            this.planKey = "";
            this.planBbox = null;
            this.planParts = null;
            this.state.plan = null;
            return;
        }
        const { minZ, maxZ } = this.state;
        const bbox = [...frame.bbox] as Bbox;
        const key = `${source.id}|${bbox.join(",")}|${minZ}|${maxZ}`;
        if (key === this.planKey) return;
        const plan = zonePlan(bbox, minZ, maxZ, this.layers, source.download);
        this.planKey = key;
        this.planBbox = bbox;
        this.planParts = plan.parts;
        this.state.plan = { tiles: plan.tiles, mb: toMb(plan.bytes), parts: plan.parts?.length ?? null };
    }

    onName(ev: Event): void {
        this.state.name = (ev.target as HTMLInputElement).value;
    }

    async onCreate(): Promise<void> {
        const source = this.source;
        this.refreshPlan();
        const bbox = this.planBbox;
        const parts = this.planParts;
        if (!source?.download || !bbox || !parts) return;
        const { minZ, maxZ } = this.state;
        const now = new Date();
        const zone: MapZone = {
            id: uuidv4(),
            sourceId: source.id,
            name: this.state.name.trim()
                || t("map.zone.default_name", { date: now.toLocaleString(getCurrentLocale(), { dateStyle: "medium", timeStyle: "short" }) }),
            bbox: [...bbox] as MapZone["bbox"],
            minZ,
            maxZ,
            parts: parts.map((p) => ({ ...p, bbox: [...p.bbox] as MapZonePart["bbox"] })),
            createdAt: now.toISOString(),
        };
        this.state.message = "";
        await this.write(async () => {
            await this.mapStore.saveZone(zone);
            this.state.name = "";
        });
    }

    // ── Downloads ───────────────────────────────────────────────────────

    /** Runs a zone write after the previous ones, then reloads the list. */
    private write(task: () => Promise<void>): Promise<void> {
        this.chain = this.chain
            .then(task)
            .then(() => this.loadZones())
            .catch((e) => {
                console.warn("[map] zone write failed:", e);
                this.state.message = t("map.zone.error", { error: e instanceof Error ? e.message : String(e) });
            });
        return this.chain;
    }

    /** `ERPLibre-mobile/<app version>`, read once. */
    private async downloadUserAgent(): Promise<string> {
        if (!this.userAgent) this.userAgent = `ERPLibre-mobile/${(await App.getInfo()).version}`;
        return this.userAgent;
    }

    async onStartPart(zoneId: string, index: number): Promise<void> {
        const zone = this.state.zones.find((z) => z.id === zoneId);
        const part = zone?.parts[index];
        const source = this.sources.find((s) => s.id === zone?.sourceId);
        if (!zone || !part) return;
        const id = downloadId(zoneId, index);
        if (id in this.state.running) return;
        this.state.message = "";
        if (!source?.download) {
            this.state.message = t("map.zone.not_allowed");
            return;
        }
        this.state.running[id] = { done: 0, failed: 0 };
        try {
            const userAgent = await this.downloadUserAgent();
            const style = await sourceStyle(source);
            const layer = tileLayers(style, source).find((l) => l.name === part.layer);
            if (!layer) throw new Error(t("map.zone.layer_missing", { layer: part.layer }));
            if (assetsPending(zone, source)) await this.storeAssets(zone.id, style, source.id, userAgent);
            await MapTiles.download({
                downloadId: id,
                dir: `${source.id}/tiles/${layer.name}`,
                urlTemplate: layer.urlTemplate,
                tiles: enumerateTiles(part.bbox, part.minZ, part.maxZ),
                userAgent,
                maxParallel: source.download.maxParallel,
            });
        } catch (e) {
            const error = e instanceof Error ? e.message : String(e);
            // Started before the screen was reopened: its events still come.
            if (error === "already_running") return;
            delete this.state.running[id];
            this.state.message = t("map.zone.error", { error });
        }
    }

    /** Downloads the style files of a zone again, from its action. */
    async onSaveAssets(zoneId: string): Promise<void> {
        const zone = this.state.zones.find((z) => z.id === zoneId);
        const source = this.sources.find((s) => s.id === zone?.sourceId);
        if (!zone) return;
        this.state.message = "";
        if (!source?.download) {
            this.state.message = t("map.zone.not_allowed");
            return;
        }
        try {
            const userAgent = await this.downloadUserAgent();
            await this.storeAssets(zoneId, await sourceStyle(source), source.id, userAgent);
        } catch (e) {
            this.state.message = t("map.zone.error", { error: e instanceof Error ? e.message : String(e) });
        }
    }

    /**
     * Runs `saveAssets` for a zone unless it already runs for it, then
     * records the number of files that failed on the zone, so a zone with
     * files missing keeps its action across restarts.
     */
    private async storeAssets(zoneId: string, style: object, sourceId: string, userAgent: string): Promise<void> {
        if (zoneId in this.state.assetsRunning) return;
        this.state.assetsRunning[zoneId] = true;
        try {
            const failed = await this.saveAssets(style, sourceId, userAgent);
            await this.write(async () => {
                const zone = (await this.mapStore.listZones()).find((z) => z.id === zoneId);
                if (!zone) return;
                zone.assets = { failed };
                await this.mapStore.saveZone(zone);
            });
        } finally {
            delete this.state.assetsRunning[zoneId];
        }
    }

    /**
     * Stores the style, sprite and glyphs of a vector source one file at a
     * time. A file that fails is reported, not fatal: the map still falls
     * back to the network for it. Resolves to the number of files that
     * failed.
     */
    private async saveAssets(style: object, sourceId: string, userAgent: string): Promise<number> {
        const { path: root } = await MapTiles.getRoot();
        let failed = 0;
        for (const asset of vectorAssets(style)) {
            const path = `${sourceId}/${asset.path}`;
            try {
                const text = inlineText(asset.url);
                if (text !== null) {
                    await Filesystem.writeFile({
                        path: `file://${root}/${path}`,
                        data: text,
                        encoding: Encoding.UTF8,
                        recursive: true,
                    });
                } else {
                    const { status } = await MapTiles.downloadFile({ url: asset.url, path, userAgent });
                    if (status < 200 || status >= 300) failed++;
                }
            } catch (e) {
                console.warn("[map] style asset failed:", asset.path, e);
                failed++;
            }
        }
        if (failed) this.state.message = t("map.zone.assets_failed", { count: failed });
        return failed;
    }

    async onCancelPart(zoneId: string, index: number): Promise<void> {
        await MapTiles.cancel({ downloadId: downloadId(zoneId, index) });
    }

    private onProgress(e: MapTilesDownloadEvent): void {
        if (!parseDownloadId(e.downloadId)) return;
        this.state.running[e.downloadId] = { done: e.done, failed: e.failed };
    }

    /** Stores the part's outcome: `done` once every tile is on disk, `partial` otherwise. */
    private onFinished(e: MapTilesDownloadEvent): void {
        const parsed = parseDownloadId(e.downloadId);
        if (!parsed) return;
        delete this.state.running[e.downloadId];
        void this.write(async () => {
            const zones = await this.mapStore.listZones();
            const zone = zones.find((z) => z.id === parsed.zoneId);
            const part: MapZonePart | undefined = zone?.parts[parsed.index];
            if (!zone || !part) return;
            zone.parts[parsed.index] = {
                ...part,
                state: e.done >= part.tiles ? "done" : "partial",
                done: e.done,
                failed: e.failed,
            };
            await this.mapStore.saveZone(zone);
        });
    }

    // ── Deletion ────────────────────────────────────────────────────────

    async onDelete(zoneId: string): Promise<void> {
        const zone = this.state.zones.find((z) => z.id === zoneId);
        if (!zone) return;
        const { value } = await Dialog.confirm({
            title: t("map.zone.delete"),
            message: t("map.zone.delete_confirm", { name: zone.name }),
        });
        if (!value) return;
        this.state.message = "";
        await this.write(async () => {
            for (let i = 0; i < zone.parts.length; i++) {
                if (this.isRunning(zoneId, i)) await MapTiles.cancel({ downloadId: downloadId(zoneId, i) });
            }
            const stored = await this.mapStore.listZones(zone.sourceId);
            const own = stored.find((z) => z.id === zoneId);
            if (own) {
                for (const { dir, tiles } of deletionPlan(own, stored)) {
                    if (tiles.length) await MapTiles.deleteTiles({ dir, tiles });
                }
            }
            await this.mapStore.deleteZone(zoneId);
        });
    }
}
