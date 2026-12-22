import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { OptionsIconComponent } from "../optionsIcons";
import { getCurrentLocale } from "../../../i18n";
import { relativeTime } from "../../../utils/relativeTime";
import { openInBrowser } from "../../../services/openInBrowser";
import type { Application } from "../../../models/application";
import { countFindings } from "./findings";
import type { CheckCounts } from "./findings";
import { SECURITY_ROUTE } from "./options_security_component";
import { SecurityFindingCard } from "./security_finding_card";
import {
    buildServerFindings,
    channelUsable,
    deviceLine,
    deviceRevokeUrl,
    listsDevices,
    pairLoginRoute,
    probeServer,
    readPairedDevices,
    serverEntries,
} from "./server_check";
import type { PairedDevice, ProbeError, ServerEntry, ServerFinding } from "./server_check";

/** Where the app's servers are added and edited. */
export const SERVERS_OPTIONS_ROUTE = "/options/erplibre";

/**
 * The paired devices of one account on a server: `unpaired` for an
 * account that signs in with its password, `skipped` when the server's
 * certificate does not let the app send its key, then `reading`,
 * `failed` or `read` with `devices`.
 */
interface AccountDevices {
    username: string;
    app: Application;
    state: "unpaired" | "skipped" | "reading" | "failed" | "read";
    devices: PairedDevice[];
}

/** One server card: its entry, whether a check runs, and what the last check gave. */
interface ServerRow {
    entry: ServerEntry;
    running: boolean;
    error: ProbeError | null;
    findings: ServerFinding[] | null;
    accounts: AccountDevices[];
}

/**
 * Options › Sécurité › Serveurs Odoo et TLS: one card per server the app
 * knows, each checked on demand. « Vérifier › » probes the server from
 * the phone (probeServer), sending no cookie and no credential, and lists
 * its findings: http or https, the certificate, TLS, HSTS, the software it
 * names. Then, for each paired account on it, and only when the probe
 * found a certificate the app trusts for the host (or http), it reads the
 * account's active devices with the account's key; each device opens its
 * page in Odoo, where « Revoke » is, in the system browser. An account
 * that signs in by password offers « Appairer ce compte », the pairing by
 * login with its server and user filled in.
 *
 * The probe runs on Android only; elsewhere the page says so. The live
 * region says when a check starts and what it gave. An https server's
 * leaf certificate goes to the security log (AppEventLog.serverProbed),
 * which notes a change since the one last accepted for that server.
 */
export class OptionsSecurityServersComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-security-servers-component" class="guide security">
      <HeadingComponent title="t('security.servers.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body">
        <p class="guide__lead" t-esc="t('security.servers.intro')"/>
        <p t-if="!native" class="guide__muted security__native-only" t-esc="t('security.servers.native_only')"/>
        <p t-elif="state.servers === undefined" class="guide__muted security__reading" t-esc="t('security.servers.reading')"/>
        <p t-elif="state.servers === null" class="guide__error security__failed" t-esc="t('security.servers.failed')"/>
        <t t-elif="!state.servers.length">
          <p class="guide__muted security__none" t-esc="t('security.servers.none')"/>
          <button type="button" class="guide__action guide__go security__servers-open"
                  t-on-click="() => this.navigate(serversRoute)">
            <t t-esc="t('security.servers.open_list')"/> <span aria-hidden="true">›</span>
          </button>
        </t>
        <t t-else="">
          <section t-foreach="state.servers" t-as="s" t-key="s.entry.url" class="guide__card security__server"
                   t-att-data-server="s.entry.host" t-att-aria-labelledby="'security-server-' + s_index">
            <div class="guide__card-head">
              <span class="guide__tile"><OptionsIconComponent name="'server'"/></span>
              <h2 t-att-id="'security-server-' + s_index" class="security__server-host" t-esc="s.entry.host"/>
            </div>
            <p class="guide__muted security__server-line" t-esc="serverLine(s.entry)"/>
            <button type="button" class="guide__action guide__go security__check" t-att-data-check="s.entry.host"
                    t-att-disabled="s.running" t-att-aria-busy="s.running ? 'true' : 'false'"
                    t-on-click="() => this.check(s)">
              <t t-esc="checkLabel(s)"/>
              <span class="sr-only" t-esc="' : ' + s.entry.host"/>
              <span t-if="!s.running" aria-hidden="true"> ›</span>
            </button>
            <p t-if="s.error" class="guide__error security__server-error" t-esc="t('security.servers.error.' + s.error)"/>
            <t t-if="s.findings">
              <p class="security__score" t-esc="t('security.score', counts(s.findings))"/>
              <ul class="guide__checks security__findings">
                <SecurityFindingCard t-foreach="s.findings" t-as="f" t-key="f.id" finding="f" level="3"
                                     title="t('security.servers.' + f.id + '.title')" scope="'s' + s_index"/>
              </ul>
              <section t-foreach="s.accounts" t-as="a" t-key="a.username" class="security__devices"
                       t-att-data-account="a.username" t-att-aria-labelledby="'security-devices-' + s_index + '-' + a_index">
                <h3 t-att-id="'security-devices-' + s_index + '-' + a_index"
                    t-esc="t('security.servers.devices.title', { user: a.username })"/>
                <t t-if="a.state === 'unpaired'">
                  <p class="guide__muted" t-esc="t('security.servers.devices.unpaired')"/>
                  <button type="button" class="guide__action guide__go security__pair" t-att-data-pair="a.username"
                          t-on-click="() => this.navigate(pairRoute(a.app))">
                    <t t-esc="t('security.servers.devices.pair')"/>
                    <span class="sr-only" t-esc="' : ' + a.username"/>
                    <span aria-hidden="true"> ›</span>
                  </button>
                </t>
                <p t-elif="a.state === 'skipped'" class="guide__muted" t-esc="t('security.servers.devices.skipped')"/>
                <p t-elif="a.state === 'reading'" class="guide__muted" t-esc="t('security.servers.devices.reading')"/>
                <p t-elif="a.state === 'failed'" class="guide__error" t-esc="t('security.servers.devices.failed')"/>
                <p t-elif="!a.devices.length" class="guide__muted" t-esc="t('security.servers.devices.none')"/>
                <ul t-else="" class="security__device-list">
                  <li t-foreach="a.devices" t-as="d" t-key="d.id" class="security__device" t-att-data-device="d.id">
                    <span class="security__device-name">
                      <t t-esc="d.name or t('security.servers.devices.unnamed')"/>
                      <t t-if="d.current" t-esc="' · ' + t('security.servers.devices.this_phone')"/>
                    </span>
                    <span class="security__device-line" t-esc="line(d)"/>
                    <button type="button" class="guide__action security__revoke" t-att-data-revoke="d.id"
                            t-on-click="() => this.revoke(s.entry, d)">
                      <t t-esc="t('security.servers.devices.revoke')"/>
                      <span class="sr-only" t-esc="' : ' + (d.name or t('security.servers.devices.unnamed'))"/>
                      <span aria-hidden="true"> ›</span>
                    </button>
                    <p t-if="state.openFailed === s.entry.url + '#' + d.id" class="guide__error"
                       t-esc="t('security.servers.devices.open_failed')"/>
                  </li>
                </ul>
              </section>
            </t>
          </section>
        </t>
        <p class="sr-only" role="status" t-esc="state.live"/>
      </div>
    </div>
  `;

    static components = { HeadingComponent, OptionsIconComponent, SecurityFindingCard };

    private unmounted = false;

    setup(): void {
        this.state = useState({
            // undefined while the applications are read, null when that failed
            servers: undefined as ServerRow[] | null | undefined,
            live: "",
            openFailed: null as string | null,
        });
        onMounted(() => {
            if (!this.native) return;
            void this.load();
        });
        onWillUnmount(() => {
            this.unmounted = true;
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

    get serversRoute(): string {
        return SERVERS_OPTIONS_ROUTE;
    }

    pairRoute(app: Application): string {
        return pairLoginRoute(app);
    }

    /** Reads the applications into one row per server. */
    async load(): Promise<void> {
        let apps: Application[];
        try {
            apps = await this.appService.getApps();
        } catch (e) {
            console.warn("[security] applications unreadable:", e);
            if (!this.unmounted) this.state.servers = null;
            return;
        }
        if (this.unmounted) return;
        this.state.servers = serverEntries(apps).map((entry) => ({
            entry,
            running: false,
            error: null,
            findings: null,
            accounts: [],
        }));
    }

    /** The line under a server's name: its URL, its accounts, and the Odoo version the app knows. */
    serverLine(entry: ServerEntry): string {
        const users = [...new Set(entry.apps.map((a) => a.username).filter(Boolean))].join(", ");
        const version = entry.apps.map((a) => a.odooVersion).find((v) => !!v);
        const parts = [entry.url, users && this.t("security.servers.accounts", { users })];
        if (version) parts.push(this.t("security.servers.odoo_version", { version }));
        return parts.filter(Boolean).join(" · ");
    }

    checkLabel(s: ServerRow): string {
        if (s.running) return this.t("security.servers.checking");
        return this.t(s.findings ? "security.servers.check_again" : "security.servers.check");
    }

    counts(findings: ServerFinding[]): CheckCounts {
        return countFindings(findings);
    }

    line(d: PairedDevice): string {
        const when = d.lastActivity ? relativeTime(d.lastActivity, getCurrentLocale()) : null;
        return deviceLine(d, when, (key, params) => this.t(key, params));
    }

    /**
     * Probes the server and shows its findings, then reads the devices of
     * each paired account when the channel lets the app send its key.
     */
    async check(s: ServerRow): Promise<void> {
        if (s.running) return;
        s.running = true;
        s.error = null;
        this.state.live = this.t("security.servers.live.checking", { host: s.entry.host });
        const probe = await probeServer(s.entry.url);
        if (this.unmounted) return;
        s.running = false;
        if (typeof probe === "string") {
            s.error = probe;
            s.findings = null;
            s.accounts = [];
            this.state.live = this.t(`security.servers.error.${probe}`);
            return;
        }
        s.findings = buildServerFindings(probe, new Date());
        // The certificate is compared with the one last accepted for this server, for the security log
        if (probe.scheme === "https") {
            void this.securityEvents?.serverProbed(`${probe.scheme}://${probe.host}:${probe.port}`, probe);
        }
        this.state.live = this.t("security.servers.live.done", {
            host: s.entry.host,
            score: this.t("security.score", { ...countFindings(s.findings) }),
        });
        const usable = channelUsable(probe);
        s.accounts = s.entry.apps.map((app) => ({
            username: app.username,
            app,
            state: !listsDevices(app) ? "unpaired" : usable ? "reading" : "skipped",
            devices: [],
        }));
        await Promise.all(s.accounts.filter((a) => a.state === "reading").map((a) => this.readDevices(a)));
    }

    private async readDevices(a: AccountDevices): Promise<void> {
        try {
            const devices = await readPairedDevices(this.syncService.rpc, a.app);
            if (this.unmounted) return;
            a.devices = devices;
            a.state = "read";
        } catch (e) {
            console.warn("[security] paired devices unreadable:", e);
            if (!this.unmounted) a.state = "failed";
        }
    }

    /** Opens the device's page in Odoo in the system browser; a refusal leaves a line under its button. */
    async revoke(entry: ServerEntry, d: PairedDevice): Promise<void> {
        this.state.openFailed = null;
        try {
            await openInBrowser(deviceRevokeUrl(entry.url, d.id));
        } catch (e) {
            console.warn("[security] Odoo not opened:", e);
            if (!this.unmounted) this.state.openFailed = `${entry.url}#${d.id}`;
        }
    }
}
