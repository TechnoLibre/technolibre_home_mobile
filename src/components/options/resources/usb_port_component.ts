import { onMounted, onWillUnmount, onWillUpdateProps, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HardwarePlugin, USB_FUNCTIONS } from "../../../plugins/hardwarePlugin";
import type { UsbAccessoryInfo, UsbDeviceInfo, UsbFunction, UsbPortInfo } from "../../../plugins/hardwarePlugin";
import { ResourceRowComponent } from "./resource_row_component";
import type { ResourceRow } from "./resource_row_component";
import {
    currentFlow,
    currentMa,
    dataModes,
    debuggingOnCable,
    deviceName,
    fmtVolts,
    fmtWatts,
    linkSummary,
    powerW,
    showsPower,
    usbIdText,
} from "./usb_view";

interface PortProps {
    active: boolean;
    /** The page's refresh rate, in seconds: the section reads the port again at that pace. */
    refreshSec: number;
}

interface BlockView {
    key: string;
    titleId: string;
    title: string;
    rows: ResourceRow[];
}

/**
 * The cards of Options › Ressources › Port USB: Alimentation (the source,
 * the charge status, the current and its direction, the voltage and, while
 * charging, the power), Données et débogage (the computer link, each data
 * mode with what it means, USB debugging and the developer options, a
 * button to the latter, and every mode explained in a fold), and Appareils
 * branchés (the USB devices plugged in through OTG, and the accessories).
 *
 * The page mounts it only while the section is open. It reads getUsbPort
 * at mount, then, while `active` (page visible, app not paused), every
 * `refreshSec` seconds, the page's rate; a change of rate restarts the
 * timer. An older read never replaces a newer one. A failed first read
 * shows « Non disponible »; a later failure keeps the reading shown. The
 * current's sign varies by maker, so its size is shown and its direction
 * comes from the charge status. No serial number is read or shown.
 */
export class UsbPortComponent extends EnhancedComponent {
    static template = xml`
        <div class="devres__usb">
            <div class="devres__card">
                <div class="devres__card-header">
                    <span class="devres__card-title" t-esc="t('resources.usb.power')"/>
                </div>
                <div t-if="state.info === undefined" class="devres__reading">…</div>
                <p t-elif="state.info === null" class="devres__reading" t-esc="na"/>
                <t t-else="">
                    <t t-foreach="powerRows" t-as="row" t-key="row.key">
                        <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                    </t>
                </t>
            </div>
            <t t-if="state.info">
                <section class="devres__card" aria-labelledby="devres-usb-data-title">
                    <div class="devres__card-header">
                        <span id="devres-usb-data-title" class="devres__card-title" t-esc="t('resources.usb.data')"/>
                    </div>
                    <t t-foreach="dataRows" t-as="row" t-key="row.key">
                        <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                    </t>
                    <button type="button" class="devres__hw-action devres__usb-dev" t-on-click="openDeveloperSettings"
                            t-esc="t('resources.usb.open_dev')"/>
                    <p t-if="state.devFailed" class="devres__note" role="status" t-esc="t('resources.usb.open_dev_failed')"/>
                    <details class="devres__usb-modes">
                        <summary class="devres__usb-summary devres__row-label" t-esc="t('resources.usb.modes_explained')"/>
                        <div class="devres__usb-explained">
                            <t t-foreach="modeRows" t-as="row" t-key="row.key">
                                <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                            </t>
                        </div>
                    </details>
                </section>
                <section class="devres__card" aria-labelledby="devres-usb-devices-title">
                    <div class="devres__card-header">
                        <span id="devres-usb-devices-title" class="devres__card-title" t-esc="t('resources.usb.devices')"/>
                    </div>
                    <ResourceRowComponent row="hostRow" onGrant.bind="noGrant"/>
                    <section t-foreach="deviceViews" t-as="b" t-key="b.key" class="devres__camera devres__usb-device"
                             t-att-aria-labelledby="b.titleId">
                        <span class="devres__camera-title devres__row-value" t-att-id="b.titleId" t-esc="b.title"/>
                        <t t-foreach="b.rows" t-as="row" t-key="row.key">
                            <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                        </t>
                    </section>
                    <ResourceRowComponent row="accessoryRow" onGrant.bind="noGrant"/>
                    <section t-foreach="accessoryViews" t-as="b" t-key="b.key" class="devres__camera devres__usb-device"
                             t-att-aria-labelledby="b.titleId">
                        <span class="devres__camera-title devres__row-value" t-att-id="b.titleId" t-esc="b.title"/>
                        <t t-foreach="b.rows" t-as="row" t-key="row.key">
                            <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                        </t>
                    </section>
                </section>
            </t>
        </div>
    `;

    static components = { ResourceRowComponent };
    static props = ["active", "refreshSec"];

    private unmounted = false;
    private timer: ReturnType<typeof setInterval> | null = null;
    /** Bumped by each read: an older read never replaces a newer reading. */
    private readSeq = 0;
    private logged = false;

    setup() {
        this.state = useState({
            /** undefined while the first read runs, null when it failed. */
            info: undefined as UsbPortInfo | null | undefined,
            /** The developer options screen did not open. */
            devFailed: false,
        });

        onMounted(() => {
            const p = this.props as PortProps;
            void this.read();
            this.follow(!!p.active, p.refreshSec);
        });
        onWillUpdateProps((next: PortProps) => {
            const p = this.props as PortProps;
            if (!!next.active === !!p.active && next.refreshSec === p.refreshSec) return;
            // A page coming back reads at once: the port may have changed while away
            if (next.active && !p.active) void this.read();
            this.follow(!!next.active, next.refreshSec);
        });
        onWillUnmount(() => {
            this.unmounted = true;
            this.follow(false, 0);
        });
    }

    // ── Reads ────────────────────────────────────────────────────────────────

    /** Reads every `sec` seconds while `on`; stops otherwise. */
    private follow(on: boolean, sec: number): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
        if (!on || this.unmounted || !(sec > 0)) return;
        this.timer = setInterval(() => void this.read(), sec * 1_000);
    }

    /** Reads the port; a failed read keeps a reading already shown. */
    private async read(): Promise<void> {
        const seq = ++this.readSeq;
        let info: UsbPortInfo | null;
        try {
            info = await HardwarePlugin.getUsbPort();
        } catch (e) {
            if (!this.logged) console.warn("[resources] usb port unavailable:", e);
            this.logged = true;
            info = null;
        }
        if (this.unmounted || seq !== this.readSeq) return;
        if (info) this.state.info = info;
        else if (this.state.info === undefined) this.state.info = null;
    }

    async openDeveloperSettings(): Promise<void> {
        try {
            await HardwarePlugin.openDeveloperSettings();
            if (!this.unmounted) this.state.devFailed = false;
        } catch {
            if (!this.unmounted) this.state.devFailed = true;
        }
    }

    /** The rows have no permission button: nothing to grant. */
    noGrant(): void {}

    // ── View ─────────────────────────────────────────────────────────────────

    get na(): string {
        return this.t("resources.unavailable");
    }

    private get info(): UsbPortInfo {
        return this.state.info;
    }

    get powerRows(): ResourceRow[] {
        const p = this.info;
        const rows: ResourceRow[] = [
            {
                key: "source",
                label: this.t("resources.usb.source"),
                value: this.t(`resources.usb.source.${p.plugged}`),
                hint: p.plugged === "ac" || p.plugged === "usb" ? this.t(`resources.usb.source.${p.plugged}_hint`) : undefined,
            },
            { key: "status", label: this.t("resources.usb.status"), value: this.t(`resources.usb.status.${p.status}`) },
            {
                key: "current",
                label: this.t("resources.usb.current"),
                hint: p.currentUa === null ? undefined : this.t("resources.usb.current_hint"),
                value: p.currentUa === null ? this.na
                    : this.t(`resources.usb.current.${currentFlow(p.status) ?? "plain"}`, { n: currentMa(p.currentUa) }),
            },
            {
                key: "voltage",
                label: this.t("resources.usb.voltage"),
                value: p.voltageMv === null ? this.na : fmtVolts(p.voltageMv),
            },
        ];
        if (showsPower(p.status)) {
            const w = powerW(p.currentUa, p.voltageMv);
            rows.push({
                key: "watts",
                label: this.t("resources.usb.watts"),
                hint: w === null ? undefined : this.t("resources.usb.watts_hint"),
                value: w === null ? this.na : this.t("resources.usb.watts_value", { w: fmtWatts(w) }),
            });
        }
        return rows;
    }

    private modeName(f: UsbFunction): string {
        return this.t(`resources.usb.mode.${f}`);
    }

    get dataRows(): ResourceRow[] {
        const p = this.info;
        const summary = linkSummary(p.data);
        const rows: ResourceRow[] = [{
            key: "link",
            label: this.t("resources.usb.link"),
            value: p.data === null ? this.t("resources.usb.link.unknown") : this.t(`resources.usb.link.${p.data.link}`),
            hint: p.data === null ? this.t("resources.usb.link.unknown_hint") : undefined,
        }];
        if (summary === "charge_only") {
            rows.push({
                key: "charge-only",
                label: this.t("resources.usb.exchange"),
                value: this.t("resources.usb.charge_only"),
                hint: this.t("resources.usb.charge_only_hint"),
            });
        } else if (summary === "data") {
            for (const f of dataModes(p.data!.functions)) {
                rows.push({
                    key: `mode-${f}`,
                    label: this.modeName(f),
                    hint: this.t(`resources.usb.mode.${f}_hint`),
                    value: this.t("resources.usb.mode_on"),
                });
            }
        }
        rows.push(
            {
                key: "adb",
                label: this.t("resources.usb.adb"),
                hint: p.adb ? this.t("resources.usb.adb_hint") : undefined,
                value: p.adb === null ? this.na
                    : !p.adb ? this.t("resources.usb.off")
                    : debuggingOnCable(p.data) ? this.t("resources.usb.adb_on_cable")
                    : this.t("resources.usb.on"),
            },
            {
                key: "dev",
                label: this.t("resources.usb.dev_options"),
                value: p.developerOptions === null ? this.na
                    : this.t(p.developerOptions ? "resources.usb.dev_on" : "resources.usb.dev_off"),
            },
        );
        return rows;
    }

    /** Every mode with what it means, for the fold: a row per mode, « actif » for those on. */
    get modeRows(): ResourceRow[] {
        const on = this.info.data?.link === "disconnected" ? [] : this.info.data?.functions ?? [];
        return USB_FUNCTIONS.map((f) => ({
            key: `explain-${f}`,
            label: this.modeName(f),
            hint: this.t(`resources.usb.mode.${f}_hint`),
            value: on.includes(f) ? this.t("resources.usb.mode_on") : "",
        }));
    }

    get hostRow(): ResourceRow {
        const p = this.info;
        const label = this.t("resources.usb.host");
        if (p.hostSupported === false) {
            return { key: "host", label, value: this.t("resources.usb.unsupported"), hint: this.t("resources.usb.host_unsupported_hint") };
        }
        if (p.devices === null) return { key: "host", label, value: this.na };
        if (p.devices.length === 0) {
            return { key: "host", label, value: this.t("resources.usb.none"), hint: this.t("resources.usb.host_none_hint") };
        }
        return { key: "host", label, value: String(p.devices.length) };
    }

    get accessoryRow(): ResourceRow {
        const p = this.info;
        const label = this.t("resources.usb.accessories");
        const hint = this.t("resources.usb.accessories_hint");
        if (p.accessorySupported === false) {
            return { key: "accessories", label, hint, value: this.t("resources.usb.unsupported") };
        }
        if (p.accessories === null) return { key: "accessories", label, hint, value: this.na };
        return {
            key: "accessories",
            label,
            hint,
            value: p.accessories.length === 0 ? this.t("resources.usb.none") : String(p.accessories.length),
        };
    }

    private classesText(d: UsbDeviceInfo): string {
        if (d.classes.length === 0) return this.t("resources.usb.class.other");
        return d.classes.map((c) => this.t(`resources.usb.class.${c}`)).join(", ");
    }

    get deviceViews(): BlockView[] {
        return (this.info.devices ?? []).map((d: UsbDeviceInfo) => {
            const rows: ResourceRow[] = [{ key: "kind", label: this.t("resources.usb.kind"), value: this.classesText(d) }];
            if (d.product !== null && d.manufacturer !== null) {
                rows.push({ key: "maker", label: this.t("resources.usb.maker"), value: d.manufacturer });
            }
            rows.push({
                key: "id",
                label: this.t("resources.usb.id"),
                hint: this.t("resources.usb.id_hint"),
                value: usbIdText(d),
            });
            return {
                key: `d${d.id}`,
                titleId: `devres-usb-device-${d.id}`,
                title: deviceName(d) ?? this.t("resources.usb.device_unnamed"),
                rows,
            };
        });
    }

    get accessoryViews(): BlockView[] {
        return (this.info.accessories ?? []).map((a: UsbAccessoryInfo, i: number) => {
            const rows: ResourceRow[] = [];
            if (a.model !== null && a.manufacturer !== null) {
                rows.push({ key: "maker", label: this.t("resources.usb.maker"), value: a.manufacturer });
            }
            if (a.description !== null) {
                rows.push({ key: "description", label: this.t("resources.usb.description"), value: a.description });
            }
            if (a.version !== null) {
                rows.push({ key: "version", label: this.t("resources.usb.version"), value: a.version });
            }
            return {
                key: `a${i}`,
                titleId: `devres-usb-accessory-${i}`,
                title: a.model ?? a.manufacturer ?? this.t("resources.usb.accessory_unnamed"),
                rows,
            };
        });
    }
}
