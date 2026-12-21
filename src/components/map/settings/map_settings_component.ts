import { onMounted, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { t } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import {
    BUILTIN_PROFILES,
    BuiltinProfileId,
    ICON_IDS,
    IconId,
    MapProfile,
    North,
    ProfilePatch,
} from "../../../services/map/mapProfiles";
import { DEFAULT_SIMPLIFY_M, SIMPLIFY_CHOICES_M } from "../../../services/map/trackSimplify";
import { shareAllTracksZip } from "../../../services/map/trackExport";

/** The profile form; numbers stay text until saved. */
interface ProfileForm {
    id: string;
    icon: IconId;
    pitch: string;
    align: "north" | "heading";
    /** Empty means the camera keeps the current zoom. */
    followZoom: string;
}

interface SettingsState {
    profiles: MapProfile[];
    activeId: string;
    north: North;
    form: ProfileForm | null;
    error: string;
    /** Whether a live sync config exists; the Odoo section shows only then. */
    hasServer: boolean;
    /** MapStore.getTrackUploadEnabled, as stored. */
    trackUpload: boolean;
    /** MapStore.getTrackSimplifyM, one of SIMPLIFY_CHOICES_M. */
    simplifyM: number;
    /** An export of every track is running: its button is disabled. */
    exporting: boolean;
    /** What the last export of every track came to; empty after a share. */
    exportMessage: string;
}

function formOf(p: MapProfile): ProfileForm {
    return {
        id: p.id,
        icon: p.icon,
        pitch: String(p.pitch),
        align: p.align,
        followZoom: p.followZoom === null ? "" : String(p.followZoom),
    };
}

/**
 * The patch holding the fields of `form` that differ from `shown`, or an
 * error key when a field is out of range. Numbers that do not parse are NaN
 * and fail their range test.
 */
export function patchOf(
    form: ProfileForm,
    shown: MapProfile,
): { patch: ProfilePatch } | { error: "pitch" | "zoom" } {
    const pitch = form.pitch.trim() === "" ? NaN : Number(form.pitch);
    if (!(pitch >= 0 && pitch <= 60)) return { error: "pitch" };
    let followZoom: number | null = null;
    if (form.followZoom.trim() !== "") {
        followZoom = Number(form.followZoom);
        if (!Number.isInteger(followZoom) || followZoom < 2 || followZoom > 20) {
            return { error: "zoom" };
        }
    }
    const patch: ProfilePatch = {};
    if (form.icon !== shown.icon) patch.icon = form.icon;
    if (pitch !== shown.pitch) patch.pitch = pitch;
    if (form.align !== shown.align) patch.align = form.align;
    if (followZoom !== shown.followZoom) patch.followZoom = followZoom;
    return { patch };
}

/**
 * Map settings screen (`/map/settings`): which north the displayed degrees
 * refer to (saved on change) with, beside it, the way to the compass
 * calibration screen (`/map/compass`), and the built-in profiles, each
 * with its override edited through `patchOf`. Only the changed fields are
 * stored; Reset clears the override and shows only for a profile that has
 * one.
 * With at least one live sync config, an « Odoo » section holds the switch
 * that sends finished tracks to Odoo on their own and the tolerance they
 * are simplified with, both saved on change. The tolerance stays editable
 * with the switch off: it also applies to the tracks of linked notes.
 * The « Export » section, shown with or without a server, shares every
 * finished track as a .zip of GPX files (shareAllTracksZip).
 */
export class MapSettingsComponent extends EnhancedComponent {
    static components = { HeadingComponent };

    static template = xml`
      <div class="map-settings-component">
        <HeadingComponent title="t('map.settings')" breadcrumbs="breadcrumbs"/>

        <section class="map-settings-component__section">
          <h2 class="map-settings-component__title" t-esc="t('map.settings.north')"/>
          <label class="map-settings-component__check">
            <input type="radio" name="north" value="true" t-att-checked="state.north === 'true'"
                   t-on-change="() => this.onNorth('true')"/>
            <span t-esc="t('map.settings.north_true')"/>
          </label>
          <label class="map-settings-component__check">
            <input type="radio" name="north" value="magnetic" t-att-checked="state.north === 'magnetic'"
                   t-on-change="() => this.onNorth('magnetic')"/>
            <span t-esc="t('map.settings.north_magnetic')"/>
          </label>
          <div class="map-settings-component__actions">
            <button type="button" class="map-settings-component__btn map-settings-component__calibrate"
                    t-on-click="onCalibrate" t-esc="t('map.settings.calibrate')"/>
          </div>
        </section>

        <section t-if="state.hasServer" class="map-settings-component__section map-settings-component__odoo">
          <h2 class="map-settings-component__title" t-esc="t('map.settings.odoo')"/>
          <label class="map-settings-component__check">
            <input type="checkbox" t-att-checked="state.trackUpload"
                   t-on-change="(ev) => this.onTrackUpload(ev.target.checked)"/>
            <span t-esc="t('map.track_upload')"/>
          </label>
          <p class="map-settings-component__meta" t-esc="t('map.track_upload_help')"/>
          <label class="map-settings-component__field">
            <span t-esc="t('map.simplify_label')"/>
            <select class="map-settings-component__simplify"
                    t-on-change="(ev) => this.onSimplify(+ev.target.value)">
              <option t-foreach="simplifyChoices" t-as="m" t-key="m" t-att-value="m"
                      t-att-selected="state.simplifyM === m"
                      t-esc="m === 0 ? t('map.simplify_none') : t('map.simplify_m', { m: m })"/>
            </select>
          </label>
        </section>

        <ul class="map-settings-component__list">
          <li t-foreach="state.profiles" t-as="profile" t-key="profile.id" class="map-settings-component__item"
              t-att-class="{'map-settings-component__item--active': profile.id === state.activeId}">
            <div class="map-settings-component__head">
              <strong t-esc="t(profile.nameKey)"/>
              <span t-if="profile.id === state.activeId" class="map-settings-component__badge"
                    t-esc="t('map.profile.active')"/>
            </div>
            <div class="map-settings-component__actions">
              <button t-if="profile.id !== state.activeId" type="button" class="map-settings-component__btn"
                      t-on-click="() => this.onActivate(profile.id)" t-esc="t('map.profile.use')"/>
              <button type="button" class="map-settings-component__btn"
                      t-on-click="() => this.onEdit(profile.id)" t-esc="t('map.profile.edit')"/>
              <button t-if="isOverridden(profile)" type="button" class="map-settings-component__btn"
                      t-on-click="() => this.onReset(profile.id)" t-esc="t('map.profile.reset')"/>
            </div>
          </li>
        </ul>

        <form t-if="state.form" class="map-settings-component__form" t-on-submit.prevent="onSave">
          <h2 class="map-settings-component__title" t-esc="t('map.profile.edit')"/>
          <label class="map-settings-component__field">
            <span t-esc="t('map.profile.icon')"/>
            <select t-on-change="(ev) => this.onField('icon', ev)">
              <option t-foreach="icons" t-as="icon" t-key="icon" t-att-value="icon"
                      t-att-selected="state.form.icon === icon" t-esc="t('map.icon.' + icon)"/>
            </select>
          </label>
          <label class="map-settings-component__field">
            <span t-esc="t('map.profile.pitch')"/>
            <input type="number" min="0" max="60" t-att-value="state.form.pitch"
                   t-on-input="(ev) => this.onField('pitch', ev)"/>
          </label>
          <label class="map-settings-component__field">
            <span t-esc="t('map.profile.align')"/>
            <select t-on-change="(ev) => this.onField('align', ev)">
              <option value="north" t-att-selected="state.form.align === 'north'" t-esc="t('map.profile.align_north')"/>
              <option value="heading" t-att-selected="state.form.align === 'heading'" t-esc="t('map.profile.align_heading')"/>
            </select>
          </label>
          <label class="map-settings-component__field">
            <span t-esc="t('map.profile.follow_zoom')"/>
            <input type="number" min="2" max="20" t-att-value="state.form.followZoom"
                   t-on-input="(ev) => this.onField('followZoom', ev)"/>
          </label>
          <p t-if="state.error" class="map-settings-component__message" role="alert" t-esc="state.error"/>
          <div class="map-settings-component__actions">
            <button type="submit" class="map-settings-component__btn map-settings-component__btn--primary"
                    t-esc="t('map.source.save')"/>
            <button type="button" class="map-settings-component__btn" t-on-click="onCancel"
                    t-esc="t('map.source.cancel')"/>
          </div>
        </form>

        <section class="map-settings-component__section map-settings-component__export">
          <h2 class="map-settings-component__title" t-esc="t('map.settings.export')"/>
          <div class="map-settings-component__actions">
            <button type="button" class="map-settings-component__btn map-settings-component__export-all"
                    t-att-disabled="state.exporting" t-on-click="onExportAll" t-esc="t('map.export_all')"/>
          </div>
          <p class="map-settings-component__meta" t-esc="t('map.export_all_help')"/>
          <p t-if="state.exportMessage" class="map-settings-component__message" role="alert"
             t-esc="state.exportMessage"/>
        </section>
      </div>
    `;

    declare state: SettingsState;
    icons = ICON_IDS;
    simplifyChoices = SIMPLIFY_CHOICES_M;
    breadcrumbs = [
        { label: t("nav.home"), url: "/" },
        { label: t("map.title"), url: "/map" },
    ];

    setup() {
        this.state = useState<SettingsState>({
            profiles: [],
            activeId: "walk",
            north: "true",
            form: null,
            error: "",
            hasServer: false,
            trackUpload: true,
            simplifyM: DEFAULT_SIMPLIFY_M,
            exporting: false,
            exportMessage: "",
        });
        onMounted(() => void this.load());
    }

    /**
     * Reads the profiles, the north and the two Odoo preferences in one
     * pass, so the page renders them together. Servers that cannot be read
     * count as none: the Odoo section stays hidden.
     */
    async load(): Promise<void> {
        const [profiles, activeId, north, servers, trackUpload, simplifyM] = await Promise.all([
            this.mapStore.listProfiles(),
            this.mapStore.getActiveProfileId(),
            this.mapStore.getNorth(),
            this.databaseService.getLiveSyncConfigIds().catch(() => new Set<string>()),
            this.mapStore.getTrackUploadEnabled(),
            this.mapStore.getTrackSimplifyM(),
        ]);
        this.state.profiles = profiles;
        this.state.activeId = activeId;
        this.state.north = north;
        this.state.hasServer = servers.size > 0;
        this.state.trackUpload = trackUpload;
        this.state.simplifyM = simplifyM;
    }

    /** True when the profile differs from its built-in, so Reset has something to clear. */
    isOverridden(p: MapProfile): boolean {
        const base = BUILTIN_PROFILES.find((b) => b.id === p.id);
        if (!base) return false;
        return p.icon !== base.icon || p.pitch !== base.pitch || p.align !== base.align
            || p.followZoom !== base.followZoom || p.switchSpeedKmh !== base.switchSpeedKmh
            || p.measures.join() !== base.measures.join();
    }

    /** Opens the compass calibration screen; this screen holds no layer with its own history entry. */
    onCalibrate(): void {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/map/compass" });
    }

    async onNorth(n: North): Promise<void> {
        await this.mapStore.setNorth(n);
        this.state.north = n;
    }

    async onTrackUpload(on: boolean): Promise<void> {
        await this.mapStore.setTrackUploadEnabled(on);
        this.state.trackUpload = on;
    }

    /** Stores the tolerance `m`, one of SIMPLIFY_CHOICES_M (MapStore throws for any other). */
    async onSimplify(m: number): Promise<void> {
        await this.mapStore.setTrackSimplifyM(m);
        this.state.simplifyM = m;
    }

    /**
     * Shares every finished track of every note as one .zip; none to
     * share, or a failure, is said under the button. A second tap while
     * one runs does nothing.
     */
    async onExportAll(): Promise<void> {
        if (this.state.exporting) return;
        this.state.exporting = true;
        this.state.exportMessage = "";
        try {
            const count = await shareAllTracksZip(await this.noteService.getNotes(), this.trackStore);
            if (count === 0) this.state.exportMessage = t("map.export_none");
        } catch (e) {
            this.state.exportMessage = t("track.export_error", { error: e instanceof Error ? e.message : String(e) });
        } finally {
            this.state.exporting = false;
        }
    }

    async onActivate(id: string): Promise<void> {
        await this.mapStore.setActiveProfileId(id);
        this.state.activeId = id;
    }

    onEdit(id: string): void {
        const profile = this.state.profiles.find((p) => p.id === id);
        if (!profile) return;
        this.state.error = "";
        this.state.form = formOf(profile);
    }

    onCancel(): void {
        this.state.form = null;
        this.state.error = "";
    }

    onField(key: Exclude<keyof ProfileForm, "id">, ev: Event | { target: { value: string } }): void {
        if (!this.state.form) return;
        (this.state.form as any)[key] = (ev.target as HTMLInputElement | HTMLSelectElement).value;
    }

    async onSave(): Promise<void> {
        const form = this.state.form;
        if (!form) return;
        const shown = this.state.profiles.find((p) => p.id === form.id);
        if (!shown) return;
        const result = patchOf(form, shown);
        if ("error" in result) {
            this.state.error = result.error === "pitch"
                ? t("map.profile.error_pitch")
                : t("map.profile.error_zoom");
            return;
        }
        try {
            if (Object.keys(result.patch).length > 0) {
                await this.mapStore.saveProfileOverride(form.id as BuiltinProfileId, result.patch);
            }
            this.state.form = null;
            this.state.error = "";
            await this.load();
        } catch (e) {
            this.state.error = e instanceof Error ? e.message : String(e);
        }
    }

    async onReset(id: string): Promise<void> {
        await this.mapStore.resetProfile(id as BuiltinProfileId);
        if (this.state.form?.id === id) this.state.form = null;
        await this.load();
    }
}
