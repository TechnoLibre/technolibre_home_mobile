import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { OptionsIconComponent } from "../optionsIcons";
import type { OptionsIconName } from "../optionsIcons";
import { countFindings, readFindings } from "./device_check";
import { rememberDeviceCounts } from "./device_check_cache";
import { AlertNoticeComponent } from "./alert_notice_component";
import { SecurityPlugin } from "../../../plugins/securityPlugin";
import type { HibpState } from "../../../plugins/securityPlugin";
import { useAnchorScroll } from "../../../utils/anchorScroll";
import type { CheckCounts } from "./device_check";

/** Options › Sécurité & appareil › Sécurité. */
export const SECURITY_ROUTE = "/options/security";

/** The best-practices guide, opened from the page's summary card and from its tool list. */
export const SECURITY_PRACTICES_ROUTE = "/options/security/practices";

/** The device check, opened from its summary card and from the tool list. */
export const SECURITY_DEVICE_ROUTE = "/options/security/device";

/** The network check, opened from the tool list. */
export const SECURITY_NETWORK_ROUTE = "/options/security/network";

/** The check of the Odoo servers, opened from the tool list. */
export const SECURITY_SERVERS_ROUTE = "/options/security/servers";

/** The check of the app's own protections, opened from the tool list. */
export const SECURITY_APP_ROUTE = "/options/security/app";

/** The scan of the phone's own TCP ports, opened from the tool list. */
export const SECURITY_PORTS_ROUTE = "/options/security/ports";

/** The scan of the phone's own Wi-Fi network, opened from the tool list. */
export const SECURITY_LAN_ROUTE = "/options/security/lan";

/** The audit of the installed apps and their powerful access, opened from the tool list. */
export const SECURITY_AUDIT_ROUTE = "/options/security/audit";

/** The security log of the scans, the phone's changes and the app's events, opened from the tool list. */
export const SECURITY_LOG_ROUTE = "/options/security/log";

/** The leaked password check, opened from the tool list. */
export const SECURITY_HIBP_ROUTE = "/options/security/hibp";

/** The id of the hub's « Réglages » section, which holds the leaked password check's option. */
export const SECURITY_SETTINGS_ID = "security-settings";

/** The lost or stolen phone guide, opened from the tool list and from the best practices. */
export const SECURITY_LOST_ROUTE = "/options/security/lost";

/**
 * One entry of the page's tool list: the page it opens, its icon, its
 * title and the line under it, both dictionary keys.
 */
export interface SecurityTool {
    id: string;
    url: string;
    icon: OptionsIconName;
    titleKey: string;
    textKey: string;
}

/** The tools and guides, in display order. */
export const SECURITY_TOOLS: readonly SecurityTool[] = [
    {
        id: "practices",
        url: SECURITY_PRACTICES_ROUTE,
        icon: "license",
        titleKey: "security.practices.title",
        textKey: "security.tools.practices",
    },
    {
        id: "device",
        url: SECURITY_DEVICE_ROUTE,
        icon: "phone",
        titleKey: "security.device.title",
        textKey: "security.tools.device",
    },
    {
        id: "network",
        url: SECURITY_NETWORK_ROUTE,
        icon: "globe",
        titleKey: "security.network.title",
        textKey: "security.tools.network",
    },
    {
        id: "servers",
        url: SECURITY_SERVERS_ROUTE,
        icon: "server",
        titleKey: "security.servers.title",
        textKey: "security.tools.servers",
    },
    {
        id: "app",
        url: SECURITY_APP_ROUTE,
        icon: "shield",
        titleKey: "security.app.title",
        textKey: "security.tools.app",
    },
    {
        id: "ports",
        url: SECURITY_PORTS_ROUTE,
        icon: "probe",
        titleKey: "security.ports.title",
        textKey: "security.tools.ports",
    },
    {
        id: "lan",
        url: SECURITY_LAN_ROUTE,
        icon: "search",
        titleKey: "security.lan.title",
        textKey: "security.tools.lan",
    },
    {
        id: "audit",
        url: SECURITY_AUDIT_ROUTE,
        icon: "list",
        titleKey: "security.audit.title",
        textKey: "security.tools.audit",
    },
    {
        id: "log",
        url: SECURITY_LOG_ROUTE,
        icon: "history",
        titleKey: "security.log.title",
        textKey: "security.tools.log",
    },
    {
        id: "hibp",
        url: SECURITY_HIBP_ROUTE,
        icon: "unlock",
        titleKey: "security.hibp.title",
        textKey: "security.tools.hibp",
    },
    {
        id: "lost",
        url: SECURITY_LOST_ROUTE,
        icon: "where",
        titleKey: "security.lost.title",
        textKey: "security.tools.lost",
    },
];

/**
 * Options › Sécurité & appareil › Sécurité: a lead, the summary card, the
 * device check's card and the list of tools. The summary card sends to the
 * best-practices guide; each tool is one button, 48 px at least, whose
 * text is its title then its line, so a screen reader reads both, and a
 * touch navigates to its page.
 *
 * On a native platform the device check's card reads the phone's settings
 * at mount, through the same findings as its page, and shows how many are
 * OK, to fix and unknown; off Android, or when the read fails, it says so
 * instead. Under the log's tool, AlertNoticeComponent says when the
 * security alerts cannot show. Nothing is read from the network.
 *
 * On a native platform the « Réglages » section (#security-settings, where
 * the page scrolls when opened with that hash) holds the option of the
 * leaked password check, read from getHibp at mount: greyed with « Retiré
 * de cette version » in a -PnoHibp build. A change stores it through
 * setHibp; a refused store puts the box back and says so.
 */
export class OptionsSecurityComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-security-component" class="guide security" t-ref="root">
      <HeadingComponent title="t('security.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body">
        <p class="guide__lead" t-esc="t('security.intro')"/>

        <section class="guide__card security__summary" aria-labelledby="security-summary">
          <div class="guide__card-head">
            <span class="guide__tile"><OptionsIconComponent name="'security'"/></span>
            <h2 id="security-summary" t-esc="t('security.summary.title')"/>
          </div>
          <p t-esc="t('security.summary.start')"/>
          <button type="button" class="guide__action guide__go security__start"
                  t-on-click="() => this.navigate(practicesRoute)">
            <t t-esc="t('security.summary.read')"/> <span aria-hidden="true">›</span>
          </button>
        </section>

        <section class="guide__card security__device" aria-labelledby="security-device-summary">
          <div class="guide__card-head">
            <span class="guide__tile"><OptionsIconComponent name="'phone'"/></span>
            <h2 id="security-device-summary" t-esc="t('security.device.title')"/>
          </div>
          <p t-if="!native" class="guide__muted" t-esc="t('security.device.native_only')"/>
          <p t-elif="state.counts === undefined" class="guide__muted" t-esc="t('security.device.reading')"/>
          <p t-elif="state.counts === null" class="guide__error" t-esc="t('security.device.failed')"/>
          <p t-else="" class="security__score" t-esc="t('security.score', state.counts)"/>
          <button t-if="native" type="button" class="guide__action guide__go security__device-open"
                  t-on-click="() => this.navigate(deviceRoute)">
            <t t-esc="t('security.device.open')"/> <span aria-hidden="true">›</span>
          </button>
        </section>

        <section class="guide__section" aria-labelledby="security-tools">
          <h2 id="security-tools" t-esc="t('security.tools.title')"/>
          <ul class="security__tools">
            <li t-foreach="tools" t-as="tool" t-key="tool.id">
              <button type="button" class="security__tool" t-att-data-tool="tool.id"
                      t-on-click="() => this.navigate(tool.url)">
                <span class="guide__tile"><OptionsIconComponent name="tool.icon"/></span>
                <span class="security__tool-text">
                  <span class="security__tool-title" t-esc="t(tool.titleKey)"/>
                  <!-- A space between the two, so a screen reader reads them as two phrases -->
                  <t t-esc="' '"/>
                  <span class="security__tool-line" t-esc="t(tool.textKey)"/>
                </span>
                <span class="security__tool-next"><OptionsIconComponent name="'next'"/></span>
              </button>
              <AlertNoticeComponent t-if="native and tool.id === 'log'"/>
            </li>
          </ul>
        </section>

        <section t-if="native" id="security-settings" class="guide__section" aria-labelledby="security-settings-title">
          <h2 id="security-settings-title" t-esc="t('security.settings.title')"/>
          <p t-if="state.hibp === undefined" class="guide__muted" t-esc="t('security.hibp.reading')"/>
          <p t-elif="state.hibp === null" class="guide__error" t-esc="t('security.hibp.read_failed')"/>
          <t t-else="">
            <label class="options-check">
              <input type="checkbox" id="security-hibp-option"
                     t-att-checked="state.hibp.option and state.hibp.inBuild"
                     t-att-disabled="!state.hibp.inBuild or state.hibpSaving"
                     t-on-change="(ev) => this.onHibpChange(ev)"/>
              <t t-esc="t('security.hibp.option')"/>
            </label>
            <p t-if="!state.hibp.inBuild" class="options-check__hint" t-esc="t('security.hibp.removed')"/>
            <p t-if="state.hibpFailed" class="guide__error" t-esc="t('security.hibp.save_failed')"/>
          </t>
        </section>
      </div>
    </div>
  `;

    static components = { HeadingComponent, OptionsIconComponent, AlertNoticeComponent };

    private unmounted = false;

    setup(): void {
        const native = Capacitor.isNativePlatform();
        this.state = useState({
            // undefined while read, null when the read failed
            counts: (native ? undefined : null) as CheckCounts | null | undefined,
            // undefined while read, null when the read failed
            hibp: undefined as HibpState | null | undefined,
            hibpSaving: false,
            hibpFailed: false,
        });
        const root = useRef("root");
        useAnchorScroll([SECURITY_SETTINGS_ID], () => root.el, { flashClass: "security__anchor--flash" });
        onMounted(() => {
            if (!native) return;
            void this.readHibp();
            void readFindings(new Date(), (key, params) => this.t(key, params)).then((findings) => {
                const counts = findings ? countFindings(findings) : null;
                // The home page's device card shows these counts in turn
                rememberDeviceCounts(counts);
                if (!this.unmounted) this.state.counts = counts;
            });
        });
        onWillUnmount(() => {
            this.unmounted = true;
        });
    }

    get native(): boolean {
        return Capacitor.isNativePlatform();
    }

    /** Reads the leaked password check's option and whether the build keeps the check. */
    async readHibp(): Promise<void> {
        try {
            const hibp = await SecurityPlugin.getHibp();
            if (!this.unmounted) this.state.hibp = hibp;
        } catch (e) {
            console.warn("[security] leaked password option unreadable:", e instanceof Error ? e.name : typeof e);
            if (!this.unmounted) this.state.hibp = null;
        }
    }

    /**
     * Stores the box's new value and shows the one native answers. A failed
     * store puts the box back by hand, since an unchanged state renders
     * nothing, and shows the failure line.
     */
    async onHibpChange(ev: Event): Promise<void> {
        const box = ev.target as HTMLInputElement;
        const on = box.checked;
        this.state.hibpFailed = false;
        this.state.hibpSaving = true;
        try {
            const hibp = await SecurityPlugin.setHibp({ on });
            if (this.unmounted) return;
            this.state.hibp = hibp;
            box.checked = hibp.option && hibp.inBuild;
        } catch (e) {
            console.warn("[security] leaked password option not stored:", e instanceof Error ? e.name : typeof e);
            box.checked = !on;
            if (!this.unmounted) this.state.hibpFailed = true;
        } finally {
            if (!this.unmounted) this.state.hibpSaving = false;
        }
    }

    get deviceRoute(): string {
        return SECURITY_DEVICE_ROUTE;
    }

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [{ label: this.t("options.title"), url: "/options" }];
    }

    get tools(): readonly SecurityTool[] {
        return SECURITY_TOOLS;
    }

    get practicesRoute(): string {
        return SECURITY_PRACTICES_ROUTE;
    }
}
