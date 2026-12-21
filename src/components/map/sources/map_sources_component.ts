import { onMounted, useState, xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { v4 as uuidv4 } from "uuid";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { t } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { forgetSourceStyle } from "../map_component";
import { MapTiles } from "../../../plugins/mapTilesPlugin";
import {
    DEFAULT_CUSTOM_LIMITS,
    DEFAULT_SOURCE_ID,
    MapSource,
    sourceDataChanged,
    SourceError,
    validateSource,
} from "../../../services/map/mapSources";

/** The source form; numbers stay text until saved. */
interface SourceForm {
    /** Null for a new source. */
    id: string | null;
    name: string;
    kind: "vector" | "raster";
    url: string;
    attribution: string;
    maxZoom: string;
    allowDownload: boolean;
    maxTiles: string;
    maxMb: string;
    maxParallel: string;
}

interface SourcesState {
    sources: MapSource[];
    activeId: string;
    form: SourceForm | null;
    error: string;
    message: string;
}

const BYTES_PER_MB = 1_000_000;

function emptyForm(): SourceForm {
    return {
        id: null,
        name: "",
        kind: "vector",
        url: "",
        attribution: "",
        maxZoom: "14",
        allowDownload: true,
        maxTiles: String(DEFAULT_CUSTOM_LIMITS.maxTiles),
        maxMb: String(DEFAULT_CUSTOM_LIMITS.maxBytes / BYTES_PER_MB),
        maxParallel: String(DEFAULT_CUSTOM_LIMITS.maxParallel),
    };
}

function formOf(s: MapSource): SourceForm {
    const limits = s.download ?? DEFAULT_CUSTOM_LIMITS;
    return {
        id: s.id,
        name: s.name,
        kind: s.kind,
        url: s.url,
        attribution: s.attribution,
        maxZoom: String(s.maxZoom),
        allowDownload: s.download !== null,
        maxTiles: String(limits.maxTiles),
        maxMb: String(limits.maxBytes / BYTES_PER_MB),
        maxParallel: String(limits.maxParallel),
    };
}

/** The user source a form describes; numbers that do not parse become NaN and fail validation. */
function sourceOf(f: SourceForm, id: string): MapSource {
    return {
        id,
        name: f.name.trim(),
        kind: f.kind,
        url: f.url.trim(),
        attribution: f.attribution.trim(),
        maxZoom: Number(f.maxZoom),
        download: f.allowDownload
            ? {
                maxTiles: Number(f.maxTiles),
                maxBytes: Math.round(Number(f.maxMb) * BYTES_PER_MB),
                maxParallel: Number(f.maxParallel),
            }
            : null,
        preset: false,
    };
}

function errorText(error: SourceError): string {
    switch (error) {
        case "name": return t("map.source.error_name");
        case "url_https": return t("map.source.error_url_https");
        case "url_template": return t("map.source.error_url_template");
        case "max_zoom": return t("map.source.error_max_zoom");
        case "limits": return t("map.source.error_limits");
    }
}

/**
 * Map sources screen (`/map/sources`): the presets, read-only, and the
 * user's sources, which are added and edited through `validateSource`.
 * Tapping Use makes a source the active one. Deleting a user source also
 * deletes its zones and its directory under the tile root; when it was
 * active, the default source takes over. A saved or deleted source's
 * cached style is dropped, so the Maps screen resolves it again.
 */
export class MapSourcesComponent extends EnhancedComponent {
    static components = { HeadingComponent };

    static template = xml`
      <div class="map-sources-component">
        <HeadingComponent title="t('map.sources')" breadcrumbs="breadcrumbs"/>

        <p t-if="state.message" class="map-sources-component__message" role="alert" t-esc="state.message"/>

        <ul class="map-sources-component__list">
          <li t-foreach="state.sources" t-as="source" t-key="source.id" class="map-sources-component__item"
              t-att-class="{'map-sources-component__item--active': source.id === state.activeId}">
            <div class="map-sources-component__head">
              <strong t-esc="source.name"/>
              <span t-if="source.preset" class="map-sources-component__badge" t-esc="t('map.source.preset')"/>
              <span t-if="source.id === state.activeId" class="map-sources-component__badge map-sources-component__badge--active"
                    t-esc="t('map.source.active')"/>
            </div>
            <p class="map-sources-component__meta"
               t-esc="(source.kind === 'vector' ? t('map.source.kind_vector') : t('map.source.kind_raster')) + ' · ' + t('map.source.max_zoom_value', { zoom: source.maxZoom })"/>
            <p class="map-sources-component__url" t-esc="source.url"/>
            <p class="map-sources-component__meta" t-esc="limitsText(source)"/>
            <div class="map-sources-component__actions">
              <button t-if="source.id !== state.activeId" type="button" class="map-sources-component__btn"
                      t-on-click="() => this.onActivate(source.id)" t-esc="t('map.source.activate')"/>
              <t t-if="!source.preset">
                <button type="button" class="map-sources-component__btn"
                        t-on-click="() => this.onEdit(source.id)" t-esc="t('map.source.edit')"/>
                <button type="button" class="map-sources-component__btn map-sources-component__btn--danger"
                        t-on-click="() => this.onDelete(source.id)" t-esc="t('map.source.delete')"/>
              </t>
            </div>
          </li>
        </ul>

        <button t-if="!state.form" type="button" class="map-sources-component__btn map-sources-component__btn--primary"
                t-on-click="onAdd" t-esc="t('map.source.add')"/>

        <form t-if="state.form" class="map-sources-component__form" t-on-submit.prevent="onSave">
          <h2 class="map-sources-component__title"
              t-esc="state.form.id ? t('map.source.edit') : t('map.source.add')"/>
          <label class="map-sources-component__field">
            <span t-esc="t('map.source.name')"/>
            <input type="text" t-att-value="state.form.name" t-on-input="(ev) => this.onField('name', ev)"/>
          </label>
          <label class="map-sources-component__field">
            <span t-esc="t('map.source.kind')"/>
            <select t-on-change="(ev) => this.onField('kind', ev)">
              <option value="vector" t-att-selected="state.form.kind === 'vector'" t-esc="t('map.source.kind_vector')"/>
              <option value="raster" t-att-selected="state.form.kind === 'raster'" t-esc="t('map.source.kind_raster')"/>
            </select>
          </label>
          <label class="map-sources-component__field">
            <span t-esc="state.form.kind === 'vector' ? t('map.source.url_vector') : t('map.source.url_raster')"/>
            <input type="url" inputmode="url" autocapitalize="off" autocomplete="off"
                   placeholder="https://maps.example.org/"
                   t-att-value="state.form.url" t-on-input="(ev) => this.onField('url', ev)"/>
          </label>
          <label class="map-sources-component__field">
            <span t-esc="t('map.source.attribution')"/>
            <input type="text" t-att-value="state.form.attribution" t-on-input="(ev) => this.onField('attribution', ev)"/>
          </label>
          <label class="map-sources-component__field">
            <span t-esc="t('map.source.max_zoom')"/>
            <input type="number" min="0" max="22" t-att-value="state.form.maxZoom"
                   t-on-input="(ev) => this.onField('maxZoom', ev)"/>
          </label>
          <label class="map-sources-component__check">
            <input type="checkbox" t-att-checked="state.form.allowDownload" t-on-change="onAllowDownload"/>
            <span t-esc="t('map.source.allow_download')"/>
          </label>
          <t t-if="state.form.allowDownload">
            <label class="map-sources-component__field">
              <span t-esc="t('map.source.max_tiles')"/>
              <input type="number" min="1" t-att-value="state.form.maxTiles"
                     t-on-input="(ev) => this.onField('maxTiles', ev)"/>
            </label>
            <label class="map-sources-component__field">
              <span t-esc="t('map.source.max_mb')"/>
              <input type="number" min="1" t-att-value="state.form.maxMb"
                     t-on-input="(ev) => this.onField('maxMb', ev)"/>
            </label>
            <label class="map-sources-component__field">
              <span t-esc="t('map.source.max_parallel')"/>
              <input type="number" min="1" max="16" t-att-value="state.form.maxParallel"
                     t-on-input="(ev) => this.onField('maxParallel', ev)"/>
            </label>
          </t>
          <p t-if="state.error" class="map-sources-component__message" role="alert" t-esc="state.error"/>
          <div class="map-sources-component__actions">
            <button type="submit" class="map-sources-component__btn map-sources-component__btn--primary"
                    t-esc="t('map.source.save')"/>
            <button type="button" class="map-sources-component__btn" t-on-click="onCancel"
                    t-esc="t('map.source.cancel')"/>
          </div>
        </form>
      </div>
    `;

    declare state: SourcesState;
    breadcrumbs = [
        { label: t("nav.home"), url: "/" },
        { label: t("map.title"), url: "/map" },
    ];

    setup() {
        this.state = useState<SourcesState>({
            sources: [],
            activeId: DEFAULT_SOURCE_ID,
            form: null,
            error: "",
            message: "",
        });
        onMounted(() => void this.load());
    }

    private async load(): Promise<void> {
        const [sources, activeId] = await Promise.all([
            this.mapStore.listSources(),
            this.mapStore.getActiveSourceId(),
        ]);
        this.state.sources = sources;
        this.state.activeId = activeId;
    }

    limitsText(s: MapSource): string {
        if (!s.download) return t("map.source.download_none");
        return t("map.source.download_limits", {
            tiles: s.download.maxTiles,
            mb: Math.round(s.download.maxBytes / BYTES_PER_MB),
            parallel: s.download.maxParallel,
        });
    }

    async onActivate(id: string): Promise<void> {
        await this.mapStore.setActiveSourceId(id);
        this.state.activeId = id;
    }

    onAdd(): void {
        this.state.error = "";
        this.state.form = emptyForm();
    }

    onEdit(id: string): void {
        const source = this.state.sources.find((s) => s.id === id);
        if (!source || source.preset) return;
        this.state.error = "";
        this.state.form = formOf(source);
    }

    onCancel(): void {
        this.state.form = null;
        this.state.error = "";
    }

    onField(key: Exclude<keyof SourceForm, "id" | "allowDownload">, ev: Event): void {
        if (!this.state.form) return;
        (this.state.form as any)[key] = (ev.target as HTMLInputElement | HTMLSelectElement).value;
    }

    onAllowDownload(ev: Event): void {
        if (this.state.form) this.state.form.allowDownload = (ev.target as HTMLInputElement).checked;
    }

    async onSave(): Promise<void> {
        const form = this.state.form;
        if (!form) return;
        const source = sourceOf(form, form.id ?? uuidv4());
        const check = validateSource(source);
        if (!check.ok) {
            this.state.error = errorText(check.error);
            return;
        }
        // The offline protocol serves stored files before the network: a
        // new url or kind first drops the files and zones of the old data.
        const before = form.id ? this.state.sources.find((s) => s.id === form.id) : undefined;
        const reset = !!before && sourceDataChanged(before, source);
        if (reset) {
            const { value } = await Dialog.confirm({
                title: t("map.source.edit"),
                message: t("map.source.data_change_confirm", { name: before!.name }),
            });
            if (!value) return;
        }
        try {
            if (reset) await this.dropSourceData(source.id);
            await this.mapStore.saveSource(source);
            forgetSourceStyle(source.id);
            this.state.form = null;
            this.state.error = "";
            await this.load();
        } catch (e) {
            this.state.error = e instanceof Error ? e.message : String(e);
        }
    }

    async onDelete(id: string): Promise<void> {
        const source = this.state.sources.find((s) => s.id === id);
        if (!source || source.preset) return;
        const { value } = await Dialog.confirm({
            title: t("map.source.delete"),
            message: t("map.source.delete_confirm", { name: source.name }),
        });
        if (!value) return;
        this.state.message = "";
        try {
            // Files first: a failure leaves the source listed, so the deletion can be retried.
            await this.dropSourceData(id);
            await this.mapStore.deleteSource(id);
            if (this.state.activeId === id) await this.mapStore.setActiveSourceId(DEFAULT_SOURCE_ID);
            if (this.state.form?.id === id) this.state.form = null;
            await this.load();
        } catch (e) {
            this.state.message = t("map.source.delete_error", { error: e instanceof Error ? e.message : String(e) });
        }
    }

    /**
     * Deletes what is stored for source `id`: its directory under the tile
     * root (tiles, style, sprite, glyphs), its zones, and its cached style.
     * The source entry itself stays.
     */
    private async dropSourceData(id: string): Promise<void> {
        await MapTiles.deleteDir({ dir: id });
        for (const zone of await this.mapStore.listZones(id)) await this.mapStore.deleteZone(zone.id);
        forgetSourceStyle(id);
    }
}
