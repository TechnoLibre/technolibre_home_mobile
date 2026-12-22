import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { SecurityPlugin } from "../../../plugins/securityPlugin";
import type { ScanState } from "../../../plugins/securityPlugin";
import { countFindings, countReview } from "./findings";
import type { Finding } from "./findings";
import { askScanNoticePermission, endedLine } from "./lan_check";
import { SECURITY_ROUTE } from "./options_security_component";
import { buildPortFindings, portTitle, progressPercent } from "./ports_check";
import { SecurityFindingCard } from "./security_finding_card";

/**
 * The live region's step, in percent: a screen reader hears the progress
 * ten times over a scan at most, while the bar and its text follow every
 * event.
 */
const LIVE_STEP = 10;

interface PortsState {
    /** The last phone scan shown; null when none ran in this process. */
    scan: ScanState | null;
    /** getScan answered, or failed: the start button may enable. */
    loaded: boolean;
    /** A scan of another kind holds the scanner. */
    otherRunning: boolean;
    /** A start was asked and has not answered yet. */
    starting: boolean;
    /** The line under the start button when the start was refused. */
    error: string | null;
    /** The build runs scans in a foreground service; false: only while the page is open. */
    scanService: boolean;
}

/** The code of a plugin rejection, or null. */
function errorCode(e: unknown): string | null {
    return typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : null;
}

/**
 * Options › Sécurité › Ports du téléphone: the TCP ports open on the phone
 * itself, scanned on demand, 1 to 65535 on the loopback and on the phone's
 * Wi-Fi address (SecurityPlugin.startPhoneScan). The scan contacts nothing
 * outside the phone, and goes on in its foreground service when the page
 * closes: the page reads the last phone scan at mount (getScan) and
 * follows the `scanProgress` events while mounted, ignoring the scans of
 * another kind, whose run only disables the start and says the scanner is
 * busy. Before the first scan it asks once for the notification right.
 *
 * While a scan runs the page shows its progress and « Arrêter »; once it
 * ended, its status line, when it ended, the score, the count « To
 * review », and one card per finding (ports_check.ts). The start stays
 * disabled while a stopped scan has not ended. With the scan service,
 * leaving the page never stops a scan; a build without it says so, and
 * leaving the page stops the scan. A live region says the progress by
 * steps of LIVE_STEP percent, then the status line.
 *
 * Off Android the page says that the scan runs on the phone and reads
 * nothing.
 */
export class OptionsSecurityPortsComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-security-ports-component" class="guide security">
      <HeadingComponent title="t('security.ports.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body">
        <p class="guide__lead" t-esc="t('security.ports.intro')"/>
        <p class="security__app-none" t-esc="t('security.ports.app_none')"/>
        <p class="guide__muted security__attribution" t-esc="t('security.ports.attribution')"/>
        <p t-if="!native" class="guide__muted security__native-only" t-esc="t('security.ports.native_only')"/>
        <t t-else="">
          <button type="button" class="guide__action guide__go security__scan" data-scan="phone"
                  t-att-disabled="startDisabled" t-att-aria-busy="scanning ? 'true' : 'false'"
                  t-on-click="() => this.start()">
            <t t-esc="startLabel"/>
            <span t-if="!scanning" aria-hidden="true"> ›</span>
          </button>
          <p t-if="!state.scanService" class="guide__muted security__page-open" t-esc="t('security.scan.page_open')"/>
          <p t-if="state.otherRunning" class="guide__muted security__busy" t-esc="t('security.ports.busy')"/>
          <p t-if="state.error" class="guide__error" t-esc="state.error"/>
          <t t-if="running">
            <progress class="security__progress" max="100" t-att-value="percent" t-att-aria-label="progressText"/>
            <p class="security__progress-text" t-esc="progressText"/>
            <button type="button" class="guide__action security__stop" data-stop="phone" t-on-click="() => this.stop()">
              <t t-esc="t('security.ports.stop')"/>
            </button>
          </t>
          <t t-elif="state.scan">
            <p class="security__scan-status" t-esc="statusLine"/>
            <p t-if="ended" class="guide__muted security__ended" t-esc="ended"/>
            <p class="security__score" t-esc="t('security.score', counts)"/>
            <p t-if="review" class="security__review-count" t-esc="t('security.review_count', { review })"/>
            <ul class="guide__checks security__findings">
              <SecurityFindingCard t-foreach="findings" t-as="f" t-key="f.id" finding="f" title="title(f)"/>
            </ul>
          </t>
          <p class="sr-only" role="status" t-esc="live"/>
        </t>
      </div>
    </div>
  `;

    static components = { HeadingComponent, SecurityFindingCard };

    declare state: PortsState;

    private unmounted = false;
    private listener: Promise<PluginListenerHandle | null> | null = null;

    setup(): void {
        this.state = useState<PortsState>({
            scan: null, loaded: false, otherRunning: false, starting: false, error: null, scanService: true,
        });
        onMounted(() => {
            if (!this.native) return;
            this.listener = SecurityPlugin.addListener("scanProgress", (s) => this.onProgress(s)).catch((e: unknown) => {
                console.warn("[security] scan progress not followed:", e);
                return null;
            });
            void this.readCapabilities();
            void this.load();
        });
        onWillUnmount(() => {
            this.unmounted = true;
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

    /** The shown scan is running. */
    get running(): boolean {
        return this.state.scan?.status === "running";
    }

    /** The shown scan has not ended: running, or stopping after a cancel. */
    get scanning(): boolean {
        return !!this.state.scan && this.state.scan.endedAt === null;
    }

    get startDisabled(): boolean {
        return !this.state.loaded || this.state.starting || this.state.otherRunning || this.scanning;
    }

    get startLabel(): string {
        if (this.scanning || this.state.starting) return this.t("security.ports.running");
        return this.t(this.state.scan ? "security.ports.again" : "security.ports.start");
    }

    get percent(): number {
        return this.state.scan ? progressPercent(this.state.scan) : 0;
    }

    get progressText(): string {
        return this.t("security.ports.progress", { percent: this.percent });
    }

    get statusLine(): string {
        const scan = this.state.scan;
        if (!scan || scan.status === "running") return "";
        return this.t(`security.ports.status.${scan.status}`, { open: scan.phone?.ports.length ?? 0 });
    }

    get ended(): string | null {
        if (!this.state.scan) return null;
        return endedLine(this.state.scan, (key, params) => this.t(key, params), getCurrentLocale() === "en" ? "en-CA" : "fr-CA");
    }

    get findings(): Finding[] {
        return this.state.scan ? buildPortFindings(this.state.scan, (key, params) => this.t(key, params)) : [];
    }

    get counts(): Record<string, number> {
        return { ...countFindings(this.findings) };
    }

    get review(): number {
        return countReview(this.findings);
    }

    /**
     * What the live region says: the progress rounded down to LIVE_STEP
     * while running, then the status line. Its text changes only at each
     * step, and an unchanged text is not announced again.
     */
    get live(): string {
        if (this.running) {
            return this.t("security.ports.progress", { percent: Math.floor(this.percent / LIVE_STEP) * LIVE_STEP });
        }
        return this.statusLine;
    }

    title(f: Finding): string {
        return portTitle(f, (key, params) => this.t(key, params));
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

    /** Reads the last phone scan and whether a scan of another kind runs. */
    async load(): Promise<void> {
        try {
            const { scan, running } = await SecurityPlugin.getScan({ kind: "phone" });
            if (this.unmounted) return;
            this.adopt(scan);
            this.state.otherRunning = running !== null && running !== "phone";
        } catch (e) {
            console.warn("[security] last scan unreadable:", e);
        }
        if (!this.unmounted) this.state.loaded = true;
    }

    /**
     * Shows a state read in one shot (getScan, startPhoneScan) unless the
     * page already shows the same scan or a later one: the events that may
     * have arrived in between are fresher.
     */
    private adopt(scan: ScanState | null): void {
        if (!scan) return;
        const shown = this.state.scan;
        if (!shown || scan.startedAt > shown.startedAt) this.state.scan = scan;
    }

    /** A phone scan's event replaces the shown state; another kind's only says whether it holds the scanner. */
    onProgress(s: ScanState): void {
        if (this.unmounted) return;
        if (s.kind !== "phone") {
            this.state.otherRunning = s.endedAt === null;
            return;
        }
        this.state.otherRunning = false;
        this.state.scan = s;
    }

    async start(): Promise<void> {
        if (this.startDisabled) return;
        this.state.starting = true;
        this.state.error = null;
        try {
            if (this.state.scanService) await askScanNoticePermission();
            if (this.unmounted) return;
            const { scan } = await SecurityPlugin.startPhoneScan();
            if (!this.unmounted) this.adopt(scan);
        } catch (e) {
            if (this.unmounted) return;
            if (errorCode(e) === "busy") {
                this.state.error = this.t("security.ports.busy");
            } else {
                console.warn("[security] phone scan not started:", e);
                this.state.error = this.t("security.ports.failed_start");
            }
        } finally {
            if (!this.unmounted) this.state.starting = false;
        }
    }

    stop(): void {
        SecurityPlugin.cancelScan().catch((e: unknown) => console.warn("[security] scan not stopped:", e));
    }
}
