import { onMounted, onWillDestroy, useRef, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Geolocation } from "@capacitor/geolocation";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { DeviceStatsPlugin, MAX_SENSOR_HZ } from "../../../plugins/deviceStatsPlugin";
import type {
    BatteryInfo,
    DeviceStats,
    GnssStatusEvent,
    NetworksInfo,
    SensorInfo,
    SensorReading,
    StorageInfo,
} from "../../../plugins/deviceStatsPlugin";
import { useAnchorScroll } from "../../../utils/anchorScroll";
import { LiveFeed } from "./live_feed";
import { readGpuRenderer } from "./gpu_renderer";
import { ResourceRowComponent } from "./resource_row_component";
import { HardwareSectionComponent } from "./hardware_section_component";
import { ScreenSettingsComponent } from "./screen_settings_component";
import { ScreenTestComponent } from "./screen_test_component";
import { SoundSettingsComponent } from "./sound_settings_component";
import { MicrophonesComponent } from "./microphones_component";
import { SpeakerTestComponent } from "./speaker_test_component";
import { ButtonsComponent } from "./buttons_component";
import { UsbPortComponent } from "./usb_port_component";
import { ChargerTestComponent } from "./charger_test_component";
import { hardwarePart } from "./hardware_view";
import type { HardwarePart } from "./hardware_view";
import { ResourceIconComponent } from "./resource_icons";
import type { Grant, ResourceRow } from "./resource_row_component";
import { scrollToHeading } from "../guides/guide_toc";
import {
    familyAnchor,
    FAMILIES,
    fmtBytes,
    fmtPct,
    fmtSensorValues,
    fmtSpeed,
    gnssFailure,
    isLocationServicesOff,
    loadOpenSections,
    RESOURCE_ANCHOR_FALLBACKS,
    RESOURCE_ANCHOR_IDS,
    RESOURCE_ANCHORS,
    saveOpenSections,
    SECTION_IDS,
    sectionAnchor,
    sectionHeadId,
    signalBars,
} from "./resources_view";
import type { FamilyId, GnssFailure, OpenSections, ResourceFamily, SectionId } from "./resources_view";
import { TOP_ROUTE } from "./resources_top_view";
import { REPORT_ROUTE } from "./hardware_report";

// ── Constants ─────────────────────────────────────────────────────────────────

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

const HISTORY_LEN  = 60;   // samples kept in circular buffer
const CHART_W      = 200;
const CHART_H      = 50;
const REFRESH_OPTS = [1, 5, 30] as const;

type RefreshSec = typeof REFRESH_OPTS[number];

/** Sections read at each refresh while open; sensors and GPS are live feeds instead. */
const POLLED_SECTIONS: SectionId[] = ["system", "battery", "networks", "storage"];

/** Sections with a card of rows (rowsOf): the polled ones but Système, and the two live feeds. */
const ROW_SECTIONS: SectionId[] = ["battery", "networks", "storage", "sensors", "gps"];

// ── Component ─────────────────────────────────────────────────────────────────

/**
 * Options › Ressources: collapsible sections grouped under four family
 * headings (FAMILIES): Système (RAM, CPU, GPU and network rates; Puce et
 * mémoire; Stockage), Énergie (Batterie et charge, Port USB), Matériel
 * (Écran, Son et micros, Boutons et vibreur, Caméras et lampe, Capteurs,
 * Autres composants) and Connectivité (Réseaux, Localisation). Each section's
 * open state is remembered. At the top, « Sur cette page » has one button
 * per family, which scrolls to its heading, and « Tout ouvrir » / « Tout
 * fermer » open or close every section; « Rapport matériel › » below
 * them opens the report page, which reads every section but Localisation
 * once, to share it.
 * A button at the end of Système opens the app rankings.
 *
 * The open polled sections are read at each refresh (1, 5 or 30 s).
 * Sensors and GNSS run only while their section is open. A section holding
 * HardwarePlugin cards mounts a HardwareSectionComponent for its part only
 * while open, which reads at mount and watches only while `state.active`;
 * Écran mounts a ScreenSettingsComponent the same way, above it, and a
 * ScreenTestComponent, whose full-screen layer stays open while
 * `state.active` is false and follows the app's pause itself; Son et
 * micros a SoundSettingsComponent, a SpeakerTestComponent and a
 * MicrophonesComponent, Boutons et vibreur a ButtonsComponent, and Port
 * USB a UsbPortComponent, which reads the port again at the page's
 * refresh rate while `state.active`, and a ChargerTestComponent. The
 * speaker test stops its sound when `state.active` turns false, but for
 * the microphone dialog it asked for; the charger tester ends its measure
 * as interrupted.
 * Polling, sensors, GNSS and the hardware watches all stop while the page
 * is hidden or the app paused, and when the page is left; the button test
 * alone goes on through the pause, which its power key causes. A measure
 * needing a permission shows « Permission requise » with a button; missing
 * hardware or a failed read shows « Non disponible ».
 */
export class OptionsResourcesComponent extends EnhancedComponent {
    static template = xml`
        <div id="options-resources-component" t-ref="root">
            <HeadingComponent title="t('heading.resources')" breadcrumbs="breadcrumbs" />

            <div class="devres__body">

                <!-- Not available on web -->
                <t t-if="!isNative">
                    <p class="devres__unavailable" t-esc="t('resources.native_only')"/>
                </t>

                <t t-if="isNative">

                    <!-- ── Sur cette page, Tout ouvrir / Tout fermer ── -->
                    <div class="devres__contents">
                        <nav class="devres__toc" aria-labelledby="res-toc-title">
                            <p id="res-toc-title" class="devres__toc-title" t-esc="t('resources.toc')"/>
                            <ul class="devres__toc-list">
                                <li t-foreach="families" t-as="family" t-key="family.id">
                                    <button type="button" class="devres__chip devres__toc-link"
                                            t-att-id="'res-toc-' + family.id"
                                            t-on-click="() => this.goToFamily(family.id)"
                                            t-esc="t('resources.family.' + family.id)"/>
                                </li>
                            </ul>
                        </nav>
                        <div class="devres__fold-all">
                            <button type="button" class="devres__chip devres__fold-button" id="res-open-all"
                                    t-on-click="() => this.setAllSections(true)" t-esc="t('resources.open_all')"/>
                            <button type="button" class="devres__chip devres__fold-button" id="res-close-all"
                                    t-on-click="() => this.setAllSections(false)" t-esc="t('resources.close_all')"/>
                        </div>
                        <button type="button" id="res-report" class="devres__chip devres__report-link"
                                t-on-click="openReport" t-esc="t('resources.report.open')"/>
                    </div>

                    <!-- ── Refresh rate selector ────────────────────── -->
                    <div class="devres__rate-section">
                        <div class="devres__rate-header">
                            <span class="devres__rate-title"><t t-esc="t('label.refresh_rate')"/></span>
                            <span class="devres__updated" t-if="state.updatedAt" t-esc="state.updatedAt" />
                        </div>
                        <div class="devres__rate-list">
                            <button class="devres__rate-row"
                                    t-att-class="{'devres__rate-row--active': state.refreshSec === 1}"
                                    data-sec="1"
                                    t-on-click="onRateClick">
                                <span class="devres__rate-dot"></span>
                                <span class="devres__rate-label"><t t-esc="t('label.one_second')"/></span>
                                <span class="devres__rate-check">✓</span>
                            </button>
                            <button class="devres__rate-row"
                                    t-att-class="{'devres__rate-row--active': state.refreshSec === 5}"
                                    data-sec="5"
                                    t-on-click="onRateClick">
                                <span class="devres__rate-dot"></span>
                                <span class="devres__rate-label"><t t-esc="t('label.five_seconds')"/></span>
                                <span class="devres__rate-check">✓</span>
                            </button>
                            <button class="devres__rate-row"
                                    t-att-class="{'devres__rate-row--active': state.refreshSec === 30}"
                                    data-sec="30"
                                    t-on-click="onRateClick">
                                <span class="devres__rate-dot"></span>
                                <span class="devres__rate-label"><t t-esc="t('label.thirty_seconds')"/></span>
                                <span class="devres__rate-check">✓</span>
                            </button>
                        </div>
                    </div>

                    <t t-if="state.error">
                        <div class="devres__error" t-esc="state.error" />
                    </t>

                    <!-- ── Families, then their sections ──────────── -->
                    <section t-foreach="families" t-as="family" t-key="family.id" class="devres__family"
                             t-att-aria-labelledby="familyAnchor(family.id)">
                        <h2 class="devres__family-title" t-att-id="familyAnchor(family.id)"
                            t-esc="t('resources.family.' + family.id)"/>
                        <section t-foreach="family.sections" t-as="id" t-key="id"
                                 class="devres__section devres__anchor" t-att-id="sectionAnchor(id)"
                                 t-att-class="{'devres__section--open': state.open[id]}">
                            <h3 class="devres__section-heading">
                                <button type="button" class="devres__section-head" t-att-id="sectionHeadId(id)"
                                        t-att-aria-expanded="state.open[id] ? 'true' : 'false'"
                                        t-on-click="() => this.toggleSection(id)">
                                    <span class="devres__section-icon"><ResourceIconComponent name="id"/></span>
                                    <span class="devres__section-title" t-esc="sectionTitle(id)"/>
                                    <span class="devres__section-chevron" aria-hidden="true">›</span>
                                </button>
                            </h3>
                            <div class="devres__section-body" t-if="state.open[id]">
                                <t t-if="id === 'system'">
                                    <!-- RAM -->
                                    <div class="devres__card">
                                        <div class="devres__card-header">
                                            <span class="devres__card-title">RAM</span>
                                            <span class="devres__card-pct devres__card-pct--ram"
                                                  t-esc="fmtPct(state.ramPct)" />
                                        </div>
                                        <div class="devres__bar">
                                            <div class="devres__bar-fill devres__bar-fill--ram"
                                                 t-att-style="'width:' + state.ramPct + '%'" />
                                        </div>
                                        <div class="devres__metrics">
                                            <span><span class="devres__label"><t t-esc="t('label.used_f')"/></span>
                                                  <span class="devres__val" t-esc="fmtBytes(state.ramUsed)" /></span>
                                            <span><span class="devres__label"><t t-esc="t('label.free')"/></span>
                                                  <span class="devres__val devres__val--ok" t-esc="fmtBytes(state.ramAvail)" /></span>
                                            <span><span class="devres__label"><t t-esc="t('label.total')"/></span>
                                                  <span class="devres__val" t-esc="fmtBytes(state.ramTotal)" /></span>
                                        </div>
                                        <svg class="devres__chart devres__chart--ram"
                                             viewBox="0 0 200 50" preserveAspectRatio="none">
                                            <polygon class="devres__chart-area devres__chart-area--ram"
                                                     t-att-points="chartArea(state.ramHistory, 100)" />
                                            <polyline class="devres__chart-line devres__chart-line--ram"
                                                      fill="none"
                                                      t-att-points="chartLine(state.ramHistory, 100)" />
                                        </svg>
                                    </div>

                                    <!-- CPU -->
                                    <div class="devres__card">
                                        <div class="devres__card-header">
                                            <span class="devres__card-title">CPU</span>
                                            <span class="devres__card-pct devres__card-pct--cpu"
                                                  t-esc="fmtPct(state.cpuPct)" />
                                        </div>
                                        <div class="devres__bar">
                                            <div class="devres__bar-fill devres__bar-fill--cpu"
                                                 t-att-style="'width:' + state.cpuPct + '%'" />
                                        </div>
                                        <svg class="devres__chart devres__chart--cpu"
                                             viewBox="0 0 200 50" preserveAspectRatio="none">
                                            <polygon class="devres__chart-area devres__chart-area--cpu"
                                                     t-att-points="chartArea(state.cpuHistory, 100)" />
                                            <polyline class="devres__chart-line devres__chart-line--cpu"
                                                      fill="none"
                                                      t-att-points="chartLine(state.cpuHistory, 100)" />
                                        </svg>
                                    </div>

                                    <!-- GPU -->
                                    <div class="devres__card">
                                        <div class="devres__card-header">
                                            <span class="devres__card-title">GPU</span>
                                        </div>
                                        <t t-foreach="gpuRows" t-as="row" t-key="row.key">
                                            <ResourceRowComponent row="row" onGrant.bind="grant"/>
                                        </t>
                                    </div>

                                    <!-- Network rates -->
                                    <div class="devres__card">
                                        <div class="devres__card-header">
                                            <span class="devres__card-title"><t t-esc="t('section.network')"/></span>
                                        </div>
                                        <div class="devres__net-row">
                                            <div class="devres__net-col">
                                                <span class="devres__net-dir"><t t-esc="t('label.download_short')"/></span>
                                                <span class="devres__net-val devres__net-val--rx"
                                                      t-esc="fmtSpeed(state.netRx)" />
                                            </div>
                                            <div class="devres__net-col">
                                                <span class="devres__net-dir"><t t-esc="t('label.upload')"/></span>
                                                <span class="devres__net-val devres__net-val--tx"
                                                      t-esc="fmtSpeed(state.netTx)" />
                                            </div>
                                        </div>
                                        <!-- Download chart -->
                                        <span class="devres__chart-label">↓ <t t-esc="netPeakLabel(state.netRxHistory)" /></span>
                                        <svg class="devres__chart devres__chart--rx"
                                             viewBox="0 0 200 50" preserveAspectRatio="none">
                                            <polygon class="devres__chart-area devres__chart-area--rx"
                                                     t-att-points="chartArea(state.netRxHistory, netPeak(state.netRxHistory))" />
                                            <polyline class="devres__chart-line devres__chart-line--rx"
                                                      fill="none"
                                                      t-att-points="chartLine(state.netRxHistory, netPeak(state.netRxHistory))" />
                                        </svg>
                                        <!-- Upload chart -->
                                        <span class="devres__chart-label">↑ <t t-esc="netPeakLabel(state.netTxHistory)" /></span>
                                        <svg class="devres__chart devres__chart--tx"
                                             viewBox="0 0 200 50" preserveAspectRatio="none">
                                            <polygon class="devres__chart-area devres__chart-area--tx"
                                                     t-att-points="chartArea(state.netTxHistory, netPeak(state.netTxHistory))" />
                                            <polyline class="devres__chart-line devres__chart-line--tx"
                                                      fill="none"
                                                      t-att-points="chartLine(state.netTxHistory, netPeak(state.netTxHistory))" />
                                        </svg>
                                    </div>

                                    <button type="button" class="devres__top-link" t-on-click="openTop" t-esc="t('resources.top.open')"/>
                                </t>
                                <div t-if="hasRows(id)" class="devres__card">
                                    <div t-if="id === 'battery'" class="devres__card-header">
                                        <span class="devres__card-title" t-esc="t('resources.battery.live')"/>
                                    </div>
                                    <t t-set="rows" t-value="rowsOf(id)"/>
                                    <div t-if="!rows" class="devres__reading">…</div>
                                    <t t-else="">
                                        <t t-foreach="rows" t-as="row" t-key="row.key">
                                            <ResourceRowComponent row="row" onGrant.bind="grant"/>
                                        </t>
                                    </t>
                                    <t t-foreach="notesOf(id)" t-as="note" t-key="note_index">
                                        <p class="devres__note" t-esc="note"/>
                                    </t>
                                </div>
                                <ScreenSettingsComponent t-if="id === 'display'" active="state.active"/>
                                <ScreenTestComponent t-if="id === 'display'" active="state.active"/>
                                <SoundSettingsComponent t-if="id === 'audio'" active="state.active"/>
                                <SpeakerTestComponent t-if="id === 'audio'" active="state.active"/>
                                <MicrophonesComponent t-if="id === 'audio'" active="state.active"/>
                                <ButtonsComponent t-if="id === 'buttons'" active="state.active"/>
                                <UsbPortComponent t-if="id === 'usb'" active="state.active" refreshSec="state.refreshSec"/>
                                <ChargerTestComponent t-if="id === 'usb'" active="state.active"/>
                                <HardwareSectionComponent t-if="hardwarePart(id)" part="hardwarePart(id)" active="state.active"/>
                            </div>
                        </section>
                    </section>

                </t>
            </div>
        </div>
    `;

    static components = {
        HeadingComponent,
        ResourceRowComponent,
        HardwareSectionComponent,
        ResourceIconComponent,
        ScreenSettingsComponent,
        ScreenTestComponent,
        SoundSettingsComponent,
        SpeakerTestComponent,
        MicrophonesComponent,
        ButtonsComponent,
        UsbPortComponent,
        ChargerTestComponent,
    };

    get breadcrumbs() { return BREADCRUMBS; }

    private _timer: ReturnType<typeof setInterval> | null = null;
    private flushTimer: ReturnType<typeof setInterval> | null = null;
    private destroyed = false;
    private appPaused = false;
    private appHandles: PluginListenerHandle[] = [];
    private sensorHandle: PluginListenerHandle | null = null;
    private gnssHandle: PluginListenerHandle | null = null;
    /** Latest reading per sensor type since the last flush. */
    private pendingReadings = new Map<number, SensorReading>();
    /** Kinds of read already logged as failing: one log each, not one per refresh. */
    private loggedFailures = new Set<string>();
    private sensorFeed = new LiveFeed({
        start: () => this.startSensorFeed(),
        stop: () => this.stopSensorFeed(),
    });
    private gnssFeed = new LiveFeed({
        start: () => this.startGnssFeed(),
        stop: () => this.stopGnssFeed(),
    });
    private onVisibility = (): void => {
        if (document.hidden) this.deactivate();
        else this.activate();
    };

    setup() {
        const emptyHistory = (): number[] => Array(HISTORY_LEN).fill(0);

        this.state = useState({
            refreshSec:    5 as RefreshSec,
            updatedAt:     "",
            error:         "",
            open:          loadOpenSections() as OpenSections,
            /**
             * True while polling and feeds run; the hardware sections watch
             * only then. It starts at the value activate() gives it at mount,
             * so a section stored open mounts active and reads once.
             */
            active:        this.isNative && !document.hidden,
            // Current values
            ramTotal:      0,
            ramUsed:       0,
            ramAvail:      0,
            ramPct:        0,
            cpuPct:        0,
            netRx:         0,
            netTx:         0,
            // History
            ramHistory:    emptyHistory(),
            cpuHistory:    emptyHistory(),
            netRxHistory:  emptyHistory(),
            netTxHistory:  emptyHistory(),
            // Snapshots: undefined until read, null when unavailable
            gpuBusy:       undefined as number | null | undefined,
            gpuName:       null as string | null,
            battery:       undefined as BatteryInfo | null | undefined,
            networks:      undefined as NetworksInfo | null | undefined,
            storage:       undefined as StorageInfo | null | undefined,
            // Live feeds
            sensors:       undefined as SensorInfo[] | null | undefined,
            /** Types the device streams; null until startSensors answers. */
            sensorLive:    null as number[] | null,
            sensorValues:  {} as Record<number, string>,
            gnss:          null as GnssStatusEvent | null,
            gnssStatus:    "idle" as "idle" | "live" | GnssFailure,
            /** A permission request came back refused. */
            refused:       { location: false, bluetooth: false, phone: false } as Record<Grant, boolean>,
            /** The location request failed because location is off on the device. */
            locationOff:   false,
        });

        onMounted(() => {
            if (!this.isNative) return;
            document.addEventListener("visibilitychange", this.onVisibility);
            void this.listenAppPause();
            this.state.gpuName = readGpuRenderer();
            this.activate();
        });

        onWillDestroy(() => this.teardown());

        const root = useRef("root");
        useAnchorScroll(RESOURCE_ANCHOR_IDS, () => root.el, {
            flashClass: "devres__anchor--flash",
            fallbacks: RESOURCE_ANCHOR_FALLBACKS,
        });
    }

    // ── Getters ───────────────────────────────────────────────────────────────

    get isNative(): boolean {
        return Capacitor.isNativePlatform();
    }

    get families(): readonly ResourceFamily[] {
        return FAMILIES;
    }

    /** Polling and live feeds run only on a visible page of a running app. */
    private get running(): boolean {
        return !this.destroyed && !this.appPaused && !document.hidden;
    }

    // ── Lifecycle ─────────────────────────────────────────────────────────────

    /** Reads at once, then at the refresh rate; starts the feeds of open sections. */
    private activate(): void {
        if (!this.running) return;
        this.startTimer();
        void this.tick();
        void this.sensorFeed.set(this.state.open.sensors);
        void this.gnssFeed.set(this.state.open.gps);
        this.state.active = true;
    }

    /** Stops polling and both feeds; the open state stays for `activate`. */
    private deactivate(): void {
        this.state.active = false;
        this.stopTimer();
        void this.sensorFeed.set(false);
        void this.gnssFeed.set(false);
    }

    private teardown(): void {
        this.destroyed = true;
        document.removeEventListener("visibilitychange", this.onVisibility);
        for (const handle of this.appHandles.splice(0)) void handle.remove();
        this.deactivate();
    }

    /**
     * The App `pause` also covers the screen turning off, where
     * `visibilitychange` may not fire; `resume` restarts only a visible page.
     */
    private async listenAppPause(): Promise<void> {
        const keep = (handle: PluginListenerHandle): void => {
            if (this.destroyed) void handle.remove();
            else this.appHandles.push(handle);
        };
        try {
            keep(await App.addListener("pause", () => {
                this.appPaused = true;
                this.deactivate();
            }));
            keep(await App.addListener("resume", () => {
                this.appPaused = false;
                this.activate();
            }));
        } catch (e) {
            console.warn("[resources] app pause unavailable:", e);
        }
    }

    // ── Sections ──────────────────────────────────────────────────────────────

    toggleSection(id: SectionId): void {
        this.setSections([id], !this.state.open[id]);
    }

    /** « Tout ouvrir » / « Tout fermer »: every section at once. */
    setAllSections(open: boolean): void {
        this.setSections(SECTION_IDS, open);
    }

    /**
     * Opens or closes `ids` and stores the state. A live feed follows its
     * section; a polled section just opened is read at once. A hardware
     * section needs nothing here: mounted while open, it follows
     * state.active.
     */
    private setSections(ids: readonly SectionId[], open: boolean): void {
        const opened = ids.filter((id) => open && !this.state.open[id]);
        for (const id of ids) this.state.open[id] = open;
        saveOpenSections({ ...this.state.open });
        if (ids.includes("sensors")) void this.sensorFeed.set(open && this.running);
        if (ids.includes("gps")) void this.gnssFeed.set(open && this.running);
        if (!this.running) return;
        for (const id of opened) if (POLLED_SECTIONS.includes(id)) void this.readSection(id);
    }

    /** Brings the family's heading to the top of the page and gives it the focus. */
    goToFamily(id: FamilyId): void {
        scrollToHeading(familyAnchor(id));
    }

    /** Opens Options › Ressources › Classements. */
    openTop(): void {
        this.navigate(TOP_ROUTE);
    }

    /** Opens Options › Ressources › Rapport matériel. */
    openReport(): void {
        this.navigate(REPORT_ROUTE);
    }

    sectionAnchor(id: SectionId): string {
        return sectionAnchor(id);
    }

    sectionHeadId(id: SectionId): string {
        return sectionHeadId(id);
    }

    familyAnchor(id: FamilyId): string {
        return familyAnchor(id);
    }

    /** True for a section showing a card of rows (rowsOf). */
    hasRows(id: SectionId): boolean {
        return ROW_SECTIONS.includes(id);
    }

    /** The part of the HardwareSectionComponent a section mounts, or null for none. */
    hardwarePart(id: SectionId): HardwarePart | null {
        return hardwarePart(id);
    }

    sectionTitle(id: SectionId): string {
        return this.t(`resources.section.${id}`);
    }

    // ── Polling ───────────────────────────────────────────────────────────────

    private startTimer() {
        this.stopTimer();
        this._timer = setInterval(
            () => this.tick(),
            this.state.refreshSec * 1_000
        );
    }

    private stopTimer() {
        if (this._timer !== null) {
            clearInterval(this._timer);
            this._timer = null;
        }
    }

    onRateClick(ev: MouseEvent): void {
        const raw = (ev.currentTarget as HTMLElement).dataset.sec;
        const sec = parseInt(raw ?? "5", 10) as RefreshSec;
        this.setRefreshRate(sec);
    }

    async setRefreshRate(sec: RefreshSec) {
        this.state.refreshSec = sec;
        if (this.running) this.startTimer();
    }

    /** One refresh: the stats, and the snapshot of each open polled section. */
    private async tick(): Promise<void> {
        const open: OpenSections = this.state.open;
        await Promise.all([
            this.readStats(),
            ...POLLED_SECTIONS.filter((id) => open[id]).map((id) => this.readSection(id)),
        ]);
        if (this.destroyed) return;
        this.state.updatedAt = new Date().toLocaleTimeString("fr-CA");
    }

    private async readStats(): Promise<void> {
        try {
            const s: DeviceStats = await DeviceStatsPlugin.getStats();
            if (this.destroyed) return;
            this.state.error   = "";
            this.state.ramTotal = s.ramTotal;
            this.state.ramUsed  = s.ramUsed;
            this.state.ramAvail = s.ramAvail;
            this.state.ramPct   = s.ramPct;
            this.state.cpuPct   = s.cpuPct;
            this.state.netRx    = s.netRxBytesPerSec;
            this.state.netTx    = s.netTxBytesPerSec;

            this.pushHistory(this.state.ramHistory,   s.ramPct);
            this.pushHistory(this.state.cpuHistory,   s.cpuPct);
            this.pushHistory(this.state.netRxHistory, s.netRxBytesPerSec);
            this.pushHistory(this.state.netTxHistory, s.netTxBytesPerSec);
        } catch (e: unknown) {
            if (this.destroyed) return;
            this.state.error = this.t("resources.error", {
                message: e instanceof Error ? e.message : String(e),
            });
        }
    }

    /** Reads the snapshot a polled section shows; Système's own is the GPU load. */
    private async readSection(id: SectionId): Promise<void> {
        switch (id) {
            case "system": {
                const gpu = await this.snapshot("gpu", () => DeviceStatsPlugin.getGpu());
                if (!this.destroyed) this.state.gpuBusy = gpu ? gpu.busyPct : null;
                break;
            }
            case "battery": {
                const battery = await this.snapshot("battery", () => DeviceStatsPlugin.getBattery());
                if (!this.destroyed) this.state.battery = battery;
                break;
            }
            case "networks": {
                const networks = await this.snapshot("networks", () => DeviceStatsPlugin.getNetworks());
                if (!this.destroyed) this.state.networks = networks;
                break;
            }
            case "storage": {
                const storage = await this.snapshot("storage", () => DeviceStatsPlugin.getStorage());
                if (!this.destroyed) this.state.storage = storage;
                break;
            }
        }
    }

    /** `read()`'s value, or null when it fails; each kind's failure is logged once per page. */
    private async snapshot<T>(kind: string, read: () => Promise<T>): Promise<T | null> {
        try {
            return await read();
        } catch (e) {
            this.logOnce(kind, e);
            return null;
        }
    }

    private logOnce(kind: string, e: unknown): void {
        if (this.loggedFailures.has(kind)) return;
        this.loggedFailures.add(kind);
        console.warn(`[resources] ${kind} unavailable:`, e);
    }

    private pushHistory(arr: number[], value: number) {
        arr.push(value);
        if (arr.length > HISTORY_LEN) arr.shift();
    }

    // ── Live sensors ──────────────────────────────────────────────────────────

    /**
     * Lists the sensors (until a list is read), listens, then starts them
     * all at MAX_SENSOR_HZ. Readings land in `pendingReadings` and reach the
     * page at that same pace through `flushReadings`: one render per flush,
     * not one per event. A failed start removes its listener.
     */
    private async startSensorFeed(): Promise<boolean> {
        if (!this.state.sensors) {
            const list = await this.snapshot("sensors", () => DeviceStatsPlugin.listSensors());
            if (this.destroyed) return false;
            this.state.sensors = list ? list.sensors : null;
        }
        const sensors: SensorInfo[] | null = this.state.sensors;
        if (!sensors || sensors.length === 0) return false;
        this.state.sensorLive = null;
        let handle: PluginListenerHandle;
        try {
            handle = await DeviceStatsPlugin.addListener("sensor", (r) => {
                this.pendingReadings.set(r.type, r);
            });
        } catch (e) {
            this.logOnce("sensors", e);
            return false;
        }
        try {
            const { types } = await DeviceStatsPlugin.startSensors({
                types: sensors.map((s) => s.type),
                maxHz: MAX_SENSOR_HZ,
            });
            this.state.sensorLive = types;
        } catch (e) {
            this.logOnce("sensors", e);
            this.state.sensorLive = [];
            await handle.remove().catch(() => undefined);
            return false;
        }
        this.sensorHandle = handle;
        this.flushTimer = setInterval(() => this.flushReadings(), 1_000 / MAX_SENSOR_HZ);
        return true;
    }

    private async stopSensorFeed(): Promise<void> {
        if (this.flushTimer !== null) {
            clearInterval(this.flushTimer);
            this.flushTimer = null;
        }
        this.pendingReadings.clear();
        this.state.sensorValues = {};
        const handle = this.sensorHandle;
        this.sensorHandle = null;
        await Promise.allSettled([handle?.remove(), DeviceStatsPlugin.stopSensors()]);
    }

    private flushReadings(): void {
        if (this.pendingReadings.size === 0) return;
        const sensors: SensorInfo[] = this.state.sensors ?? [];
        const units = new Map(sensors.map((s) => [s.type, s.unit]));
        for (const [type, r] of this.pendingReadings) {
            this.state.sensorValues[type] = fmtSensorValues(r.values, units.get(type) ?? "");
        }
        this.pendingReadings.clear();
    }

    // ── GNSS ──────────────────────────────────────────────────────────────────

    /** Listens, then starts GNSS; a rejection removes the listener and sets what the section shows. */
    private async startGnssFeed(): Promise<boolean> {
        this.state.gnssStatus = "idle";
        let handle: PluginListenerHandle;
        try {
            handle = await DeviceStatsPlugin.addListener("gnss", (e) => {
                this.state.gnss = { seen: e.seen, used: e.used };
            });
        } catch (e) {
            this.logOnce("gnss", e);
            this.state.gnssStatus = "unavailable";
            return false;
        }
        try {
            await DeviceStatsPlugin.startGnss();
        } catch (e) {
            await handle.remove().catch(() => undefined);
            this.state.gnssStatus = gnssFailure(e);
            return false;
        }
        this.gnssHandle = handle;
        this.state.gnssStatus = "live";
        return true;
    }

    private async stopGnssFeed(): Promise<void> {
        const handle = this.gnssHandle;
        this.gnssHandle = null;
        this.state.gnss = null;
        this.state.gnssStatus = "idle";
        await Promise.allSettled([handle?.remove(), DeviceStatsPlugin.stopGnss()]);
    }

    // ── Permissions ───────────────────────────────────────────────────────────

    /**
     * Asks for the permission through the plugin that owns it, then reads
     * again what it unlocks. A refusal — including a system that no longer
     * asks — leaves a note pointing to the app's Android settings. The
     * Geolocation plugin rejects without asking while location is off on
     * the device; that case notes to turn location on instead.
     */
    async grant(kind: Grant): Promise<void> {
        let granted = false;
        let locationOff = false;
        try {
            granted = kind === "location"
                ? (await Geolocation.requestPermissions()).location === "granted"
                : (await DeviceStatsPlugin.requestPermissions({ permissions: [kind] }))[kind] === "granted";
        } catch (e) {
            locationOff = kind === "location" && isLocationServicesOff(e);
        }
        if (this.destroyed) return;
        if (kind === "location") this.state.locationOff = locationOff;
        this.state.refused[kind] = !granted && !locationOff;
        if (!granted) return;
        if (this.state.open.networks) await this.readSection("networks");
        if (kind === "location" && this.state.open.gps && this.running) await this.gnssFeed.retry();
    }

    // ── Section rows ──────────────────────────────────────────────────────────

    private get na(): string {
        return this.t("resources.unavailable");
    }

    /** The rows of a detail section; null while its first read is pending. */
    rowsOf(id: SectionId): ResourceRow[] | null {
        switch (id) {
            case "battery":  return this.batteryRows();
            case "networks": return this.networkRows();
            case "storage":  return this.storageRows();
            case "sensors":  return this.sensorRows();
            case "gps":      return this.gpsRows();
            default:         return [];
        }
    }

    /**
     * Notes under a section, for the permissions its rows still ask for:
     * where to allow a refused one, or to turn location on first. A
     * permission granted meanwhile from the settings removes its button at
     * the next read, and its note with it.
     */
    notesOf(id: SectionId): string[] {
        const asked = new Set((this.rowsOf(id) ?? []).map((row) => row.grant));
        const refused: Record<Grant, boolean> = this.state.refused;
        const notes: string[] = [];
        if (asked.has("location") && this.state.locationOff) {
            notes.push(this.t("resources.location_services_off"));
        }
        if ((["location", "bluetooth", "phone"] as Grant[]).some((kind) => asked.has(kind) && refused[kind])) {
            notes.push(this.t("resources.permission_refused"));
        }
        return notes;
    }

    get gpuRows(): ResourceRow[] {
        const busy: number | null | undefined = this.state.gpuBusy;
        return [
            {
                key: "load",
                label: this.t("resources.gpu.load"),
                value: busy === undefined ? "…" : busy === null ? this.na : `${busy.toFixed(0)} %`,
                gauge: typeof busy === "number" ? busy : undefined,
            },
            { key: "chip", label: this.t("resources.gpu.chip"), value: this.state.gpuName ?? this.na },
        ];
    }

    private batteryRows(): ResourceRow[] | null {
        const b: BatteryInfo | null | undefined = this.state.battery;
        if (b === undefined) return null;
        if (b === null) return [{ key: "na", label: this.t("resources.section.battery"), value: this.na }];
        const plugged = b.plugged === "none" || b.plugged === "unknown"
            ? ""
            : ` · ${this.t(`resources.plugged.${b.plugged}`)}`;
        return [
            {
                key: "level",
                label: this.t("resources.battery.level"),
                value: b.levelPct === null ? this.na : `${b.levelPct} %`,
                gauge: b.levelPct ?? undefined,
            },
            {
                key: "power",
                anchor: RESOURCE_ANCHORS.power,
                label: this.t("resources.battery.power"),
                value: b.charging
                    ? this.t("resources.battery.charging") + plugged
                    : this.t("resources.battery.on_battery"),
            },
            {
                key: "temperature",
                label: this.t("resources.battery.temperature"),
                value: b.temperatureC === null ? this.na : `${b.temperatureC.toFixed(1)} °C`,
            },
            {
                key: "voltage",
                label: this.t("resources.battery.voltage"),
                value: b.voltageMv === null ? this.na : `${(b.voltageMv / 1_000).toFixed(2)} V`,
            },
            {
                key: "health",
                label: this.t("resources.battery.health"),
                value: this.t(`resources.health.${b.health}`),
            },
            {
                key: "thermal",
                label: this.t("resources.battery.thermal"),
                value: b.thermal === null ? this.na : this.t(`resources.thermal.${b.thermal}`),
            },
        ];
    }

    private networkRows(): ResourceRow[] | null {
        const n: NetworksInfo | null | undefined = this.state.networks;
        if (n === undefined) return null;
        if (n === null) return [{ key: "na", label: this.t("resources.section.networks"), value: this.na }];
        const required = this.t("resources.permission_required");
        const { wifi, cellular, bluetooth, nfc } = n;
        const rows: ResourceRow[] = [];

        rows.push({
            key: "wifi",
            head: true,
            label: this.t("resources.wifi"),
            value: !wifi.present ? this.na
                : !wifi.enabled ? this.t("resources.off")
                : !wifi.connected ? this.t("resources.disconnected")
                : this.t("resources.connected"),
        });
        if (wifi.present && wifi.enabled && wifi.connected) {
            rows.push(
                {
                    key: "wifi-signal",
                    label: this.t("resources.signal"),
                    value: wifi.rssiDbm === null ? this.na : `${wifi.rssiDbm} dBm`,
                    bars: wifi.level === null ? undefined : signalBars(wifi.level),
                },
                {
                    key: "wifi-speed",
                    label: this.t("resources.wifi.speed"),
                    value: wifi.linkSpeedMbps === null ? this.na : `${wifi.linkSpeedMbps} Mb/s`,
                },
                {
                    key: "wifi-band",
                    label: this.t("resources.wifi.band"),
                    value: wifi.band === null ? this.na
                        : wifi.frequencyMhz === null ? wifi.band
                        : `${wifi.band} (${wifi.frequencyMhz} MHz)`,
                },
                {
                    key: "wifi-network",
                    label: this.t("resources.wifi.network"),
                    value: wifi.ssid ?? (wifi.ssidNeedsPermission ? required : this.na),
                    grant: wifi.ssid === null && wifi.ssidNeedsPermission ? "location" : undefined,
                },
            );
        }

        rows.push({
            key: "cellular",
            head: true,
            label: this.t("resources.cellular"),
            value: !cellular.present ? this.na
                : !cellular.simReady ? this.t("resources.cellular.no_sim")
                : cellular.typeName !== null
                    ? (cellular.generation ? `${cellular.typeName} (${cellular.generation})` : cellular.typeName)
                : cellular.typeNeedsPermission ? required
                : this.na,
            grant: cellular.present && cellular.simReady && cellular.typeName === null
                && cellular.typeNeedsPermission ? "phone" : undefined,
        });
        if (cellular.present && cellular.simReady) {
            rows.push({
                key: "cellular-signal",
                label: this.t("resources.signal"),
                value: cellular.dbm !== null ? `${cellular.dbm} dBm`
                    : cellular.level !== null ? `${cellular.level}/4`
                    : this.na,
                bars: cellular.level === null ? undefined : signalBars(cellular.level),
            });
        }

        rows.push({
            key: "bluetooth",
            head: true,
            label: this.t("resources.bluetooth"),
            value: !bluetooth.present ? this.na
                : bluetooth.enabled ? this.t("resources.on")
                : this.t("resources.off"),
        });
        if (bluetooth.present && bluetooth.enabled) {
            const ask = bluetooth.connectedCount === null && bluetooth.needsPermission;
            rows.push({
                key: "bluetooth-connected",
                label: this.t("resources.bluetooth.connected"),
                value: bluetooth.connectedCount !== null ? String(bluetooth.connectedCount)
                    : ask ? required
                    : this.na,
                grant: ask ? "bluetooth" : undefined,
            });
        }

        rows.push({
            key: "nfc",
            head: true,
            label: this.t("resources.nfc"),
            value: !nfc.present ? this.na
                : nfc.enabled ? this.t("resources.on")
                : this.t("resources.off"),
        });
        return rows;
    }

    private storageRows(): ResourceRow[] | null {
        const s: StorageInfo | null | undefined = this.state.storage;
        if (s === undefined) return null;
        if (s === null || s.totalBytes <= 0) {
            return [{ key: "na", label: this.t("resources.section.storage"), value: this.na }];
        }
        const used = Math.max(0, s.totalBytes - s.freeBytes);
        const pct = (used / s.totalBytes) * 100;
        return [
            {
                key: "used",
                label: this.t("label.used_m"),
                value: `${fmtBytes(used)} (${pct.toFixed(0)} %)`,
                gauge: pct,
            },
            { key: "free", label: this.t("label.free"), value: fmtBytes(s.freeBytes) },
            { key: "total", label: this.t("label.total"), value: fmtBytes(s.totalBytes) },
        ];
    }

    private sensorRows(): ResourceRow[] | null {
        const sensors: SensorInfo[] | null | undefined = this.state.sensors;
        if (sensors === undefined) return null;
        if (sensors === null) return [{ key: "na", label: this.t("resources.section.sensors"), value: this.na }];
        if (sensors.length === 0) return [{ key: "none", label: this.t("resources.sensors.none"), value: "" }];
        const live: number[] | null = this.state.sensorLive;
        const values: Record<number, string> = this.state.sensorValues;
        return sensors.map((s) => ({
            key: `s${s.type}`,
            label: s.name,
            hint: s.vendor,
            value: values[s.type]
                ?? (live === null || live.includes(s.type)
                    ? this.t("resources.sensors.waiting")
                    : this.t("resources.sensors.no_live")),
        }));
    }

    private gpsRows(): ResourceRow[] {
        const status: "idle" | "live" | GnssFailure = this.state.gnssStatus;
        switch (status) {
            case "permission":
                return [{
                    key: "permission",
                    label: this.t("resources.gps.location"),
                    value: this.t("resources.permission_required"),
                    grant: "location",
                }];
            case "location_disabled":
                return [{
                    key: "disabled",
                    label: this.t("resources.gps.location"),
                    value: this.t("resources.gps.location_off"),
                }];
            case "unavailable":
                return [{ key: "na", label: this.t("resources.section.gps"), value: this.na }];
            default: {
                const g: GnssStatusEvent | null = this.state.gnss;
                const searching = this.t("resources.gps.searching");
                return [
                    { key: "seen", label: this.t("resources.gps.seen"), value: g ? String(g.seen) : searching },
                    { key: "used", label: this.t("resources.gps.used"), value: g ? String(g.used) : searching },
                ];
            }
        }
    }

    // ── Chart helpers ─────────────────────────────────────────────────────────

    /** SVG polyline points string for the sparkline line. */
    chartLine(values: number[], vMax: number): string {
        if (values.length < 2 || vMax <= 0) return "";
        const n = values.length;
        return values.map((v, i) => {
            const x = (i / (n - 1)) * CHART_W;
            const y = CHART_H - Math.min(v, vMax) / vMax * CHART_H;
            return `${x.toFixed(1)},${y.toFixed(2)}`;
        }).join(" ");
    }

    /** SVG polygon points string for the filled area under the chart. */
    chartArea(values: number[], vMax: number): string {
        const line = this.chartLine(values, vMax);
        if (!line) return "";
        return `${line} ${CHART_W},${CHART_H} 0,${CHART_H}`;
    }

    /** Dynamic peak value for network charts (used as scale denominator). */
    netPeak(history: number[]): number {
        return Math.max(...history, 1_024); // floor 1 KB/s so scale is never 0
    }

    /** Label showing the current peak scale. */
    netPeakLabel(history: number[]): string {
        return this.t("resources.peak", { value: fmtSpeed(this.netPeak(history)) });
    }

    // ── Template helpers exposed to OWL ───────────────────────────────────────

    fmtBytes(b: number): string { return fmtBytes(b); }
    fmtSpeed(b: number): string { return fmtSpeed(b); }
    fmtPct(n: number):   string { return fmtPct(n); }
}
