import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { App as CapApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { Geolocation } from "@capacitor/geolocation";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { SecurityPlugin } from "../../../plugins/securityPlugin";
import type { LanMode, ScanKind, ScanState, WifiTarget } from "../../../plugins/securityPlugin";
import { countFindings, countReview } from "./findings";
import type { Finding } from "./findings";
import {
    askScanNoticePermission,
    buildLanFindings,
    confirmMessage,
    confirmedNetwork,
    endedLine,
    hostTitle,
    modeEstimate,
    phaseLine,
    targetLine,
} from "./lan_check";
import { SECURITY_ROUTE } from "./options_security_component";
import { progressPercent } from "./ports_check";
import { SecurityFindingCard } from "./security_finding_card";

/** The live region's step, in percent, as on the phone ports page. */
const LIVE_STEP = 10;

/** The two scan kinds this page shows. */
const LAN_KINDS: readonly ScanKind[] = ["lan_risky", "lan_all"];

/** The rejections of a start that the page names; any other reads `failed`. */
const START_ERRORS = new Set(["no_wifi", "subnet_too_large", "no_hosts", "network_changed", "busy", "not_started"]);

/** The failures a stopped scan may carry, each with its line; any other reads `failed`. */
const FAILURES = new Set([...START_ERRORS, "bind_failed", "process_killed", "left_screen", "left_page", "failed"]);

/** The rejections after which the target is read again: the network is not what the page shows. */
const TARGET_ERRORS = new Set(["no_wifi", "subnet_too_large", "no_hosts", "network_changed"]);

interface LanState {
    /** The Wi-Fi target; undefined while the first read runs, null when it failed. */
    target: WifiTarget | null | undefined;
    /** The last local network scan shown; null when none is known. */
    scan: ScanState | null;
    /** getScan answered, or failed: the mode buttons may enable. */
    loaded: boolean;
    /** A scan of another kind holds the scanner. */
    otherRunning: boolean;
    /** A start was asked, from the click to the plugin's answer. */
    starting: boolean;
    /** The line under the mode buttons when a start was refused. */
    error: string | null;
    /** The location permission was refused. */
    grantFailed: boolean;
    /** The build runs scans in a foreground service; false: only while the page is open. */
    scanService: boolean;
}

/** The code of a plugin rejection, or null. */
function errorCode(e: unknown): string | null {
    return typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : null;
}

function isLan(kind: ScanKind): boolean {
    return LAN_KINDS.includes(kind);
}

/**
 * Options › Sécurité › Réseau local: the devices of the phone's own Wi-Fi
 * network and what they expose, scanned on demand after a confirmation
 * (SecurityPlugin.getWifiTarget, startLanScan).
 *
 * A target card names the Wi-Fi network (or offers « Autoriser la
 * localisation », which its name needs), its subnet, its gateway and its
 * address count, read at mount and on each return to the app. Two modes:
 * « Appareils et services à risque » probes 25 telling ports of each
 * address and listens for mDNS names; « Appareils et tous les ports » then
 * probes every port of each device found. Each starts only after a
 * Dialog.confirm that names the network, read again at the tap, and the
 * estimate; the confirmed network (subnet, gateway, network handle) goes
 * with the start, which the plugin refuses when the phone is on another
 * network, even one with the same subnet. Before the first scan the page
 * asks once for the notification right.
 *
 * While a scan runs the page shows its phase and progress, « Arrêter », and
 * the hosts found so far; once it ended, its status line, why it stopped,
 * when it ended, the score, the count « To review », and one card per
 * finding (lan_check.ts). The page shows only the local network kinds: it
 * reads both and shows the later one; a phone scan only disables the modes
 * and says the scanner is busy. The modes stay disabled while a stopped
 * scan has not ended. With the scan service, leaving the page never stops a
 * scan; without it, leaving the page stops it.
 *
 * Off Android the page says that the scan runs on the phone and reads
 * nothing.
 */
export class OptionsSecurityLanComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-security-lan-component" class="guide security">
      <HeadingComponent title="t('security.lan.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body">
        <p class="guide__lead" t-esc="t('security.lan.intro')"/>
        <p t-if="!native" class="guide__muted security__native-only" t-esc="t('security.lan.native_only')"/>
        <t t-else="">
          <section class="guide__card security__target" data-target="">
            <h2 class="guide__card-title" t-esc="t('security.lan.target.title')"/>
            <p t-if="state.target === undefined" class="guide__muted" t-esc="t('security.lan.reading')"/>
            <t t-elif="state.target">
              <p t-if="state.target.cidr" class="security__target-line" t-esc="targetLine"/>
              <p t-if="state.target.refusal" class="guide__error security__refusal"
                 t-esc="t('security.lan.error.' + state.target.refusal)"/>
              <button t-if="state.target.needsPermission" type="button" class="guide__action guide__go security__grant"
                      data-grant="" t-on-click="() => this.grant()">
                <t t-esc="t('security.lan.target.grant')"/>
                <span aria-hidden="true"> ›</span>
              </button>
              <p t-if="state.grantFailed" class="guide__error" t-esc="t('security.finding.grant_failed')"/>
            </t>
            <p t-else="" class="guide__error" t-esc="t('security.lan.error.failed')"/>
          </section>
          <p t-if="!state.scanService" class="guide__muted security__page-open" t-esc="t('security.scan.page_open')"/>
          <div class="security__modes">
            <t t-foreach="modes" t-as="mode" t-key="mode">
              <button type="button" class="guide__action guide__go security__scan" t-att-data-mode="mode"
                      t-att-disabled="startDisabled" t-att-aria-busy="scanning ? 'true' : 'false'"
                      t-on-click="() => this.start(mode)">
                <t t-esc="t('security.lan.mode.' + mode)"/>
                <span aria-hidden="true"> ›</span>
              </button>
              <p class="guide__muted security__mode-line" t-att-data-mode-line="mode" t-esc="modeLine(mode)"/>
            </t>
          </div>
          <p t-if="state.otherRunning" class="guide__muted security__busy" t-esc="t('security.lan.busy')"/>
          <p t-if="state.error" class="guide__error" t-esc="state.error"/>
          <t t-if="running">
            <progress class="security__progress" max="100" t-att-value="percent" t-att-aria-label="progressText"/>
            <p t-if="phase" class="security__phase" t-esc="phase"/>
            <button type="button" class="guide__action security__stop" data-stop="lan" t-on-click="() => this.stop()">
              <t t-esc="t('security.lan.stop')"/>
            </button>
          </t>
          <t t-elif="state.scan">
            <p class="security__scan-status" t-esc="statusLine"/>
            <p t-if="failureLine" class="guide__muted security__failure" t-esc="failureLine"/>
            <p t-if="ended" class="guide__muted security__ended" t-esc="ended"/>
            <p class="security__score" t-esc="t('security.score', counts)"/>
            <p t-if="review" class="security__review-count" t-esc="t('security.review_count', { review })"/>
          </t>
          <ul t-if="state.scan" class="guide__checks security__findings">
            <SecurityFindingCard t-foreach="findings" t-as="f" t-key="f.id" finding="f" title="title(f)"/>
          </ul>
          <p class="sr-only" role="status" t-esc="live"/>
        </t>
      </div>
    </div>
  `;

    static components = { HeadingComponent, SecurityFindingCard };

    declare state: LanState;

    readonly modes: readonly LanMode[] = ["risky", "all"];

    private unmounted = false;
    private listener: Promise<PluginListenerHandle | null> | null = null;
    private removeResume: (() => void) | null = null;

    setup(): void {
        this.state = useState<LanState>({
            target: undefined,
            scan: null,
            loaded: false,
            otherRunning: false,
            starting: false,
            error: null,
            grantFailed: false,
            scanService: true,
        });
        onMounted(() => {
            if (!this.native) return;
            this.listener = SecurityPlugin.addListener("scanProgress", (s) => this.onProgress(s)).catch((e: unknown) => {
                console.warn("[security] scan progress not followed:", e);
                return null;
            });
            CapApp.addListener("resume", () => void this.readTarget()).then(
                (handle) => {
                    if (this.unmounted) void handle.remove();
                    else this.removeResume = () => void handle.remove();
                },
                (e: unknown) => console.warn("[security] resume not watched:", e),
            );
            void this.readCapabilities();
            void this.readTarget();
            void this.load();
        });
        onWillUnmount(() => {
            this.unmounted = true;
            this.removeResume?.();
            this.removeResume = null;
            void this.listener?.then((handle) => handle?.remove());
            // Without the scan service a scan lives only while its page is open: it ends interrupted
            if (!this.state.scanService && this.scanning) {
                SecurityPlugin.leaveScan().catch((e: unknown) => console.warn("[security] scan not stopped:", e));
            }
        });
    }

    get native(): boolean {
        return Capacitor.isNativePlatform();
    }

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [
            { label: this.t("options.title"), url: "/options" },
            { label: this.t("security.title"), url: SECURITY_ROUTE },
        ];
    }

    private get tr(): (key: string, params?: Record<string, string | number>) => string {
        return (key, params) => this.t(key, params);
    }

    /** The shown scan is running. */
    get running(): boolean {
        return this.state.scan?.status === "running";
    }

    /** The shown scan has not ended: running, or stopping after a cancel. */
    get scanning(): boolean {
        return !!this.state.scan && this.state.scan.endedAt === null;
    }

    /** The target allows a scan: Wi-Fi, a subnet, no refusal. */
    get targetReady(): boolean {
        const target = this.state.target;
        return !!target && target.wifi && !!target.cidr && target.refusal === null;
    }

    get startDisabled(): boolean {
        return !this.state.loaded || !this.targetReady || this.state.starting || this.state.otherRunning || this.scanning;
    }

    get targetLine(): string {
        return this.state.target ? targetLine(this.state.target, this.tr) : "";
    }

    /** A mode's line, with its estimate when the target has one. */
    modeLine(mode: LanMode): string {
        const line = this.t(`security.lan.mode.${mode}_line`);
        const estimate = this.state.target ? modeEstimate(this.state.target, mode, this.tr) : null;
        return estimate ? `${line} ${this.t("security.lan.mode.estimate", { estimate })}` : line;
    }

    get percent(): number {
        return this.state.scan ? progressPercent(this.state.scan) : 0;
    }

    get phase(): string | null {
        return this.state.scan ? phaseLine(this.state.scan, this.tr) : null;
    }

    get progressText(): string {
        return this.phase ?? this.t("security.lan.progress", { percent: this.percent });
    }

    get statusLine(): string {
        const scan = this.state.scan;
        if (!scan || scan.status === "running") return "";
        return this.t(`security.lan.status.${scan.status}`, { hosts: scan.lan?.hosts.length ?? 0 });
    }

    /** Why the shown scan stopped or failed; null for a scan done or stopped by the user. */
    get failureLine(): string | null {
        const failure = this.state.scan?.failure;
        if (!failure) return null;
        return this.t(`security.lan.error.${FAILURES.has(failure) ? failure : "failed"}`);
    }

    get ended(): string | null {
        if (!this.state.scan) return null;
        return endedLine(this.state.scan, this.tr, getCurrentLocale() === "en" ? "en-CA" : "fr-CA");
    }

    get findings(): Finding[] {
        return this.state.scan ? buildLanFindings(this.state.scan, this.tr) : [];
    }

    get counts(): Record<string, number> {
        return { ...countFindings(this.findings) };
    }

    get review(): number {
        return countReview(this.findings);
    }

    /** What the live region says: the progress by steps of LIVE_STEP while running, then the status line. */
    get live(): string {
        if (this.running) {
            return this.t("security.lan.progress", { percent: Math.floor(this.percent / LIVE_STEP) * LIVE_STEP });
        }
        return this.statusLine;
    }

    /** A host's card by its name and address; every other line by its id. */
    title(f: Finding): string {
        const host = f.id.startsWith("host_") ? this.state.scan?.lan?.hosts.find((h) => `host_${h.address}` === f.id) : undefined;
        return host ? hostTitle(host, this.tr) : this.t(`security.lan.heading.${f.id}`);
    }

    /** Whether the build has the scan service; an unreadable answer keeps the default, with the service. */
    async readCapabilities(): Promise<void> {
        try {
            const { scanService } = await SecurityPlugin.getScanCapabilities();
            if (!this.unmounted) this.state.scanService = scanService;
        } catch (e) {
            console.warn("[security] scan capabilities unreadable:", e);
        }
    }

    /** Reads the Wi-Fi target; a failed read shows the failure, a failed re-read keeps the target shown. */
    async readTarget(): Promise<void> {
        try {
            const target = await SecurityPlugin.getWifiTarget();
            if (!this.unmounted) this.state.target = target;
        } catch (e) {
            console.warn("[security] Wi-Fi target unreadable:", e);
            if (!this.unmounted && this.state.target === undefined) this.state.target = null;
        }
    }

    /** Reads the last scan of each local network kind, shows the later, and whether a scan of another kind runs. */
    async load(): Promise<void> {
        try {
            const answers = await Promise.all(LAN_KINDS.map((kind) => SecurityPlugin.getScan({ kind })));
            if (this.unmounted) return;
            for (const { scan } of answers) this.adopt(scan);
            const running = answers[0].running;
            this.state.otherRunning = running !== null && !isLan(running);
        } catch (e) {
            console.warn("[security] last scan unreadable:", e);
        }
        if (!this.unmounted) this.state.loaded = true;
    }

    /** Shows a state read in one shot unless the page already shows the same scan or a later one. */
    private adopt(scan: ScanState | null): void {
        if (!scan || !isLan(scan.kind)) return;
        const shown = this.state.scan;
        if (!shown || scan.startedAt > shown.startedAt) this.state.scan = scan;
    }

    /** A local network scan's event replaces the shown state; another kind's only says whether it holds the scanner. */
    onProgress(s: ScanState): void {
        if (this.unmounted) return;
        if (!isLan(s.kind)) {
            this.state.otherRunning = s.endedAt === null;
            return;
        }
        this.state.otherRunning = false;
        this.state.scan = s;
    }

    /**
     * Asks for location through the Geolocation plugin, then reads the
     * target again, now with the network's name; a refusal, or a plugin
     * that rejects, leaves a line under the button.
     */
    async grant(): Promise<void> {
        this.state.grantFailed = false;
        let granted = false;
        try {
            granted = (await Geolocation.requestPermissions()).location === "granted";
        } catch (e) {
            console.warn("[security] location not granted:", e);
        }
        if (this.unmounted) return;
        if (!granted) {
            this.state.grantFailed = true;
            return;
        }
        await this.readTarget();
    }

    /**
     * Reads the Wi-Fi network again, confirms it, asks once for the
     * notification right, then starts the scan of `mode` on the network
     * just confirmed. The dialog names the network the phone is on at the
     * tap, not the one read at mount or on resume, and the start gives back
     * its subnet, gateway and network handle, which the plugin compares
     * with the network the phone is on then. A target that no longer
     * allows a scan shows its refusal and asks nothing. A refused start
     * says why; a network that changed is read again.
     */
    async start(mode: LanMode): Promise<void> {
        if (this.startDisabled) return;
        this.state.starting = true;
        this.state.error = null;
        try {
            const target = await SecurityPlugin.getWifiTarget();
            if (this.unmounted) return;
            this.state.target = target;
            const confirmed = target.wifi && target.refusal === null ? confirmedNetwork(target) : null;
            if (!confirmed) return;
            const { value } = await Dialog.confirm({
                title: this.t("security.lan.confirm.title"),
                message: confirmMessage(target, mode, this.tr),
                okButtonTitle: this.t("security.lan.confirm.ok"),
                cancelButtonTitle: this.t("security.lan.confirm.cancel"),
            });
            if (!value || this.unmounted) return;
            if (this.state.scanService) await askScanNoticePermission();
            if (this.unmounted) return;
            const { scan } = await SecurityPlugin.startLanScan({ mode, ...confirmed });
            if (!this.unmounted) this.adopt(scan);
        } catch (e) {
            if (this.unmounted) return;
            const code = errorCode(e);
            if (code === null || !START_ERRORS.has(code)) console.warn("[security] local network scan not started:", e);
            this.state.error = this.t(`security.lan.error.${code !== null && START_ERRORS.has(code) ? code : "failed"}`);
            if (code !== null && TARGET_ERRORS.has(code)) await this.readTarget();
        } finally {
            if (!this.unmounted) this.state.starting = false;
        }
    }

    stop(): void {
        SecurityPlugin.cancelScan().catch((e: unknown) => console.warn("[security] scan not stopped:", e));
    }
}
