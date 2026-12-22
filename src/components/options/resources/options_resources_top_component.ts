import { Component, onMounted, onWillDestroy, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import { App } from "@capacitor/app";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { t } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { DeviceStatsPlugin, TOP_LIMIT, TOP_PERIODS } from "../../../plugins/deviceStatsPlugin";
import type {
    AppNetworkUsage,
    AppScreenTime,
    OwnProcess,
    OwnProcessesResult,
    RendererProcess,
    TopNetworkResult,
    TopPeriod,
    TopScreenTimeResult,
} from "../../../plugins/deviceStatsPlugin";
import { PERMISSIONS_OPTIONS_ROUTE } from "../security/device_check";
import { ResourceRowComponent } from "./resource_row_component";
import type { ResourceRow } from "./resource_row_component";
import { fmtBytes, fmtPct } from "./resources_view";
import {
    DEFAULT_TOP_PERIOD,
    errorText,
    fmtCpuTime,
    fmtDuration,
    networkLabel,
    periodLabel,
    sharePct,
    topFailure,
} from "./resources_top_view";

/** One list of the page: its read state, its last answer, the failure text. */
export interface TopList<T> {
    status: "loading" | "ready" | "error";
    data: T | null;
    message: string;
}

type UsageAccess = "checking" | "granted" | "missing";

function loading<T>(): TopList<T> {
    return { status: "loading", data: null, message: "" };
}

function ready<T>(data: T): TopList<T> {
    return { status: "ready", data, message: "" };
}

function failed<T>(error: unknown): TopList<T> {
    return { status: "error", data: null, message: errorText(error) };
}

/**
 * The card shown in place of a ranking while usage access is missing: why
 * Android asks for it, and a button that opens the system setting.
 */
class UsageAccessCard extends Component {
    static template = xml`
        <div class="devtop__access">
            <p class="devtop__access-title" t-esc="t('resources.top.access_title')"/>
            <p class="devtop__access-text" t-esc="t('resources.top.access_explain')"/>
            <button type="button" class="devres__grant" t-on-click="() => props.onOpen()"
                    t-esc="t('resources.top.access_open')"/>
            <p t-if="props.openFailed" class="devres__note" t-esc="t('resources.top.access_open_failed')"/>
        </div>
    `;

    static props = ["openFailed", "onOpen"];

    readonly t = t;
}

/**
 * Options › Ressources › Classements: the apps ranked by network data
 * (Wi-Fi and mobile) and by screen time over 1 h, 24 h or 7 d, and
 * ERPLibre's own processes.
 *
 * Everything is read on open, by the Refresh button and on a period change;
 * nothing runs between two reads (no timer). The rankings need Android's
 * usage access: without it the page shows why and a button to the system
 * setting, never a ranking, and the App `resume` that follows a visit to
 * the setting reads again, only while access is missing. Each read carries
 * a sequence number: an answer of an older read, such as the previous
 * period's, is dropped. Below Android 10 the mobile bytes need
 * READ_PHONE_STATE, asked from a line of the network ranking. When a
 * ranking was read with « See every installed app » off, a line says the
 * lists are partial and opens that option.
 */
export class OptionsResourcesTopComponent extends EnhancedComponent {
    static template = xml`
        <div id="options-resources-top-component">
            <HeadingComponent title="t('heading.resources_top')" breadcrumbs="breadcrumbs" />

            <div class="devres__body">
                <p t-if="!isNative" class="devres__unavailable" t-esc="t('resources.native_only')"/>

                <t t-if="isNative">
                    <div class="devtop__toolbar">
                        <div class="devtop__periods" role="group">
                            <t t-foreach="periods" t-as="p" t-key="p">
                                <button type="button" class="devtop__period"
                                        t-att-class="{'devtop__period--active': state.period === p}"
                                        t-att-aria-pressed="state.period === p ? 'true' : 'false'"
                                        t-on-click="() => this.setPeriod(p)"
                                        t-esc="periodLabel(p)"/>
                            </t>
                        </div>
                        <button type="button" class="devtop__refresh" t-on-click="() => this.refresh()"
                                t-esc="t('resources.top.refresh')"/>
                        <span class="devres__updated" t-if="state.updatedAt" t-esc="state.updatedAt"/>
                    </div>

                    <p t-if="optionOff" class="devtop__partial devres__note">
                        <t t-esc="t('resources.top.option_off')"/>
                        <button type="button" class="devres__grant" t-on-click="() => this.navigate(permissionsRoute)"
                                t-esc="t('resources.top.open_option')"/>
                    </p>

                    <!-- ── Network data by app ─────────────────────── -->
                    <section class="devtop__section devres__card">
                        <h2 class="devtop__section-title" t-esc="t('resources.top.section.network')"/>
                        <UsageAccessCard t-if="state.access === 'missing'"
                                         openFailed="state.openFailed" onOpen.bind="openUsageAccess"/>
                        <t t-else="">
                            <p t-if="state.network.status === 'loading'" class="devtop__status"
                               t-esc="t('resources.top.loading')"/>
                            <p t-elif="state.network.status === 'error'" class="devtop__status devtop__status--error"
                               t-esc="listError(state.network)"/>
                            <t t-else="">
                                <t t-if="state.network.data.mobile === 'needs_permission'">
                                    <ResourceRowComponent row="mobileDataRow" onGrant.bind="grantPhone"/>
                                    <p t-if="state.refusedPhone" class="devres__note"
                                       t-esc="t('resources.permission_refused')"/>
                                </t>
                                <p t-if="!state.network.data.apps.length" class="devtop__status"
                                   t-esc="t('resources.top.empty')"/>
                                <ol t-else="" class="devtop__list">
                                    <t t-set="netMax" t-value="networkMax(state.network.data.apps)"/>
                                    <li t-foreach="state.network.data.apps" t-as="row" t-key="row.uid" class="devtop__row">
                                        <img t-if="row.icon" class="devtop__icon" t-att-src="row.icon" alt=""/>
                                        <span t-else="" class="devtop__icon devtop__icon--none" aria-hidden="true"/>
                                        <div class="devtop__main">
                                            <span class="devtop__name" t-esc="networkLabel(row)"/>
                                            <div class="devtop__figures">
                                                <span class="devtop__figure devtop__figure--wifi">
                                                    <span class="devtop__figure-label" t-esc="t('resources.top.wifi')"/>
                                                    <t t-esc="fmtBytes(row.wifiBytes)"/>
                                                </span>
                                                <span class="devtop__figure devtop__figure--mobile">
                                                    <span class="devtop__figure-label" t-esc="t('resources.top.mobile')"/>
                                                    <t t-esc="row.mobileBytes === null ? '—' : fmtBytes(row.mobileBytes)"/>
                                                </span>
                                            </div>
                                            <div class="devres__bar devtop__share">
                                                <div class="devres__bar-fill devtop__share-fill"
                                                     t-att-style="'width:' + sharePct(networkTotal(row), netMax) + '%'"/>
                                            </div>
                                        </div>
                                    </li>
                                </ol>
                            </t>
                        </t>
                    </section>

                    <!-- ── Screen time by app ──────────────────────── -->
                    <section class="devtop__section devres__card">
                        <h2 class="devtop__section-title" t-esc="t('resources.top.section.screen')"/>
                        <UsageAccessCard t-if="state.access === 'missing'"
                                         openFailed="state.openFailed" onOpen.bind="openUsageAccess"/>
                        <t t-else="">
                            <p t-if="state.screen.status === 'loading'" class="devtop__status"
                               t-esc="t('resources.top.loading')"/>
                            <p t-elif="state.screen.status === 'error'" class="devtop__status devtop__status--error"
                               t-esc="listError(state.screen)"/>
                            <p t-elif="!state.screen.data.apps.length" class="devtop__status"
                               t-esc="t('resources.top.empty')"/>
                            <ol t-else="" class="devtop__list">
                                <t t-set="screenMax" t-value="screenTimeMax(state.screen.data.apps)"/>
                                <li t-foreach="state.screen.data.apps" t-as="row" t-key="row.packageName" class="devtop__row">
                                    <img t-if="row.icon" class="devtop__icon" t-att-src="row.icon" alt=""/>
                                    <span t-else="" class="devtop__icon devtop__icon--none" aria-hidden="true"/>
                                    <div class="devtop__main">
                                        <div class="devtop__line">
                                            <span class="devtop__name" t-esc="screenLabel(row)"/>
                                            <span class="devtop__value" t-esc="fmtDuration(row.foregroundMs)"/>
                                        </div>
                                        <div class="devres__bar devtop__share">
                                            <div class="devres__bar-fill devtop__share-fill"
                                                 t-att-style="'width:' + sharePct(row.foregroundMs, screenMax) + '%'"/>
                                        </div>
                                    </div>
                                </li>
                            </ol>
                        </t>
                    </section>

                    <!-- ── ERPLibre's processes ────────────────────── -->
                    <section class="devtop__section devres__card">
                        <h2 class="devtop__section-title" t-esc="t('resources.top.section.own')"/>
                        <p t-if="state.own.status === 'loading'" class="devtop__status"
                           t-esc="t('resources.top.loading')"/>
                        <p t-elif="state.own.status === 'error'" class="devtop__status devtop__status--error"
                           t-esc="listError(state.own)"/>
                        <t t-else="">
                            <t t-foreach="processRows" t-as="row" t-key="row.key">
                                <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                            </t>
                            <p class="devtop__note" t-esc="rendererNote(state.own.data.renderer)"/>
                        </t>
                        <p class="devtop__note" t-esc="t('resources.top.third_party_hidden')"/>
                    </section>
                </t>
            </div>
        </div>
    `;

    static components = { HeadingComponent, ResourceRowComponent, UsageAccessCard };

    /** Answers of a read are applied only while this is still the read's number. */
    private seq = 0;
    private destroyed = false;
    private resumeHandle: PluginListenerHandle | null = null;

    get breadcrumbs() {
        return [
            { label: "Options", url: "/options" },
            { label: this.t("heading.resources"), url: "/options/resources" },
        ];
    }

    setup() {
        this.state = useState({
            period: DEFAULT_TOP_PERIOD as TopPeriod,
            access: "checking" as UsageAccess,
            network: loading<TopNetworkResult>(),
            screen: loading<TopScreenTimeResult>(),
            own: loading<OwnProcessesResult>(),
            /** The usage-access setting did not open. */
            openFailed: false,
            /** READ_PHONE_STATE came back refused. */
            refusedPhone: false,
            updatedAt: "",
        });

        onMounted(() => {
            if (!this.isNative) return;
            void this.listenResume();
            void this.refresh();
        });

        onWillDestroy(() => {
            this.destroyed = true;
            const handle = this.resumeHandle;
            this.resumeHandle = null;
            if (handle) void handle.remove();
        });
    }

    get isNative(): boolean {
        return Capacitor.isNativePlatform();
    }

    get periods(): readonly TopPeriod[] {
        return TOP_PERIODS;
    }

    /**
     * A return from the usage-access setting comes back as an App `resume`:
     * it reads again only while access is missing. `document.hidden` is not
     * consulted: the WebView's visibility change and Capacitor's `resume`
     * reach the page in no fixed order, so it may still read `true` here,
     * while a `resume` already means the app is in the foreground. The
     * listener exists only while the page is mounted.
     */
    private async listenResume(): Promise<void> {
        try {
            const handle = await App.addListener("resume", () => {
                if (this.state.access === "missing") void this.refresh();
            });
            if (this.destroyed) void handle.remove();
            else this.resumeHandle = handle;
        } catch (e) {
            console.warn("[resources-top] app resume unavailable:", e);
        }
    }

    // ── Reads ─────────────────────────────────────────────────────────────────

    /**
     * Reads ERPLibre's processes and the usage access together, then, when
     * access is granted, both rankings of the selected period. A ranking
     * rejected with `no_usage_access` turns the page to the access card.
     */
    async refresh(): Promise<void> {
        if (this.destroyed || !this.isNative) return;
        const seq = ++this.seq;
        const current = (): boolean => seq === this.seq && !this.destroyed;
        const period: TopPeriod = this.state.period;

        const [own, access] = await Promise.allSettled([
            DeviceStatsPlugin.getOwnProcesses(),
            DeviceStatsPlugin.getUsageAccess(),
        ]);
        if (!current()) return;
        this.state.own = own.status === "fulfilled" ? ready(own.value) : failed(own.reason);
        if (access.status === "rejected") {
            this.state.network = failed(access.reason);
            this.state.screen = failed(access.reason);
        } else if (!access.value.granted) {
            this.state.access = "missing";
        } else {
            this.state.access = "granted";
            const options = { period, limit: TOP_LIMIT };
            await Promise.all([
                this.readRanking("network", () => DeviceStatsPlugin.getTopNetwork(options), current),
                this.readRanking("screen", () => DeviceStatsPlugin.getTopScreenTime(options), current),
            ]);
            if (!current()) return;
        }
        this.state.updatedAt = new Date().toLocaleTimeString("fr-CA");
    }

    private async readRanking<T>(
        key: "network" | "screen",
        read: () => Promise<T>,
        current: () => boolean,
    ): Promise<void> {
        try {
            const data = await read();
            if (current()) this.state[key] = ready(data);
        } catch (e) {
            if (!current()) return;
            if (topFailure(e) === "usage_access") this.state.access = "missing";
            else this.state[key] = failed(e);
        }
    }

    /** Selects a period and reads its rankings; the lists show « Chargement… » meanwhile. */
    async setPeriod(p: TopPeriod): Promise<void> {
        this.state.period = p;
        this.state.network = loading<TopNetworkResult>();
        this.state.screen = loading<TopScreenTimeResult>();
        await this.refresh();
    }

    // ── Permissions ───────────────────────────────────────────────────────────

    /** Opens Android's usage-access setting; a failure notes where to find it. */
    async openUsageAccess(): Promise<void> {
        this.state.openFailed = false;
        try {
            await DeviceStatsPlugin.openUsageAccessSettings();
        } catch {
            if (!this.destroyed) this.state.openFailed = true;
        }
    }

    /** Asks READ_PHONE_STATE for the mobile bytes below Android 10, then reads again once granted. */
    async grantPhone(): Promise<void> {
        let granted = false;
        try {
            granted = (await DeviceStatsPlugin.requestPermissions({ permissions: ["phone"] })).phone === "granted";
        } catch {
            granted = false;
        }
        if (this.destroyed) return;
        this.state.refusedPhone = !granted;
        if (granted) await this.refresh();
    }

    /** The own-process rows never ask a permission. */
    noGrant(): void {}

    // ── Template helpers ──────────────────────────────────────────────────────

    /** Either ranking was read with « See every installed app » off: the lists are partial. */
    get optionOff(): boolean {
        const net: TopNetworkResult | null = this.state.network.data;
        const screen: TopScreenTimeResult | null = this.state.screen.data;
        return net?.visibility === "option_off" || screen?.visibility === "option_off";
    }

    readonly permissionsRoute = PERMISSIONS_OPTIONS_ROUTE;

    listError(list: TopList<unknown>): string {
        return this.t("resources.top.error", { message: list.message });
    }

    get mobileDataRow(): ResourceRow {
        return {
            key: "mobile-data",
            label: this.t("resources.top.mobile_data"),
            value: this.t("resources.permission_required"),
            grant: "phone",
        };
    }

    /** Wi-Fi plus mobile bytes of a row; unread mobile bytes count as none. */
    networkTotal(app: AppNetworkUsage): number {
        return app.wifiBytes + (app.mobileBytes ?? 0);
    }

    networkMax(apps: AppNetworkUsage[]): number {
        return Math.max(0, ...apps.map((a) => this.networkTotal(a)));
    }

    screenTimeMax(apps: AppScreenTime[]): number {
        return Math.max(0, ...apps.map((a) => a.foregroundMs));
    }

    /** One head row per process, then its four figures; an unread figure reads « Non disponible ». */
    get processRows(): ResourceRow[] {
        const data: OwnProcessesResult | null = this.state.own.data;
        if (!data) return [];
        const na = this.t("resources.unavailable");
        const show = <V>(v: V | null, fmt: (v: V) => string): string => (v === null ? na : fmt(v));
        return data.processes.flatMap((p: OwnProcess) => [
            { key: `${p.pid}`, head: true, label: `${p.name} (${p.pid})`, value: "" },
            {
                key: `${p.pid}-memory`,
                label: this.t("resources.top.own.memory"),
                value: show(p.pssKb, (kb) => fmtBytes(kb * 1024)),
            },
            { key: `${p.pid}-cpu-time`, label: this.t("resources.top.own.cpu_time"), value: show(p.cpuMs, fmtCpuTime) },
            { key: `${p.pid}-cpu-pct`, label: this.t("resources.top.own.cpu_pct"), value: show(p.cpuPctSinceStart, fmtPct) },
            { key: `${p.pid}-threads`, label: this.t("resources.top.own.threads"), value: show(p.threads, String) },
        ]);
    }

    rendererNote(renderer: RendererProcess): string {
        switch (renderer) {
            case "separate": return this.t("resources.top.renderer.separate");
            case "in_app":   return this.t("resources.top.renderer.in_app");
            default:         return this.t("resources.top.renderer.unknown");
        }
    }

    screenLabel(app: AppScreenTime): string {
        return app.label || app.packageName;
    }

    periodLabel(p: TopPeriod): string { return periodLabel(p); }
    networkLabel(app: AppNetworkUsage): string { return networkLabel(app); }
    sharePct(value: number, max: number): number { return sharePct(value, max); }
    fmtBytes(b: number): string { return fmtBytes(b); }
    fmtDuration(ms: number): string { return fmtDuration(ms); }
}
