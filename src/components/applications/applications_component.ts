import {onWillDestroy, useState, xml} from "@odoo/owl";

import {Dialog} from "@capacitor/dialog";
import {Capacitor} from "@capacitor/core";
import type {PluginListenerHandle} from "@capacitor/core";

import {Application, ApplicationID} from "../../models/application";
import {syncConfigIdFor} from "../../models/syncConfig";
import {Server, ServerID} from "../../models/server";
import {BiometryUtils} from "../../utils/biometryUtils";
import {EnhancedComponent} from "../../js/enhancedComponent";
import {ErrorMessages} from "../../constants/errorMessages";
import {Events} from "../../constants/events";
import {openOdooApplication} from "../../utils/openOdooApplication";
import {NetworkScanPlugin} from "../../plugins/networkScanPlugin";
import type {ScannedHost} from "../../plugins/networkScanPlugin";
import {SecurityPlugin} from "../../plugins/securityPlugin";
import type {WifiTarget} from "../../plugins/securityPlugin";
import {confirmedNetwork} from "../options/security/lan_check";
import {unsentChat, unsentChatLines} from "../../services/chat/unsentChat";
import type {UnsentChat} from "../../services/chat/unsentChat";

import {ApplicationsItemComponent} from "./item/applications_item_component";
import {ServersItemComponent} from "../servers/item/servers_item_component";
import {HeadingComponent} from "../heading/heading_component";

interface ScanResult extends ScannedHost {
    added: boolean;
    alreadyExists: boolean;
}

/** The refusals of the SSH discovery that the page explains, each under applications.scan.error.<code>. */
const SCAN_ERRORS: readonly string[] = [
    "no_wifi", "subnet_too_large", "no_hosts", "network_changed", "busy", "bind_failed",
];

/** The error code of a plugin rejection; null when it carries none. */
function rejectionCode(error: unknown): string | null {
    if (typeof error !== "object" || error === null || !("code" in error)) return null;
    return typeof error.code === "string" ? error.code : null;
}

const ENV = {
    // @ts-ignore
    TITLE: import.meta.env.VITE_TITLE ?? "TITLE",
    // @ts-ignore
    LABEL_NOTE: import.meta.env.VITE_LABEL_NOTE ?? "Note",
    // @ts-ignore
    LOGO_KEY: import.meta.env.VITE_LOGO_KEY ?? "techno",
    // @ts-ignore
    WEBSITE_URL: import.meta.env.VITE_WEBSITE_URL ?? "https://erplibre.ca",
};

export class ApplicationsComponent extends EnhancedComponent {
    static template = xml`
      <div id="applications-component">
        <HeadingComponent title="t('nav.applications')" />
        <section id="applications">
          <div id="applications-options">
            <button class="section__btn-toggle"
                    t-att-aria-expanded="state.showApps ? 'true' : 'false'"
                    aria-controls="applications-list"
                    t-on-click="() => this.state.showApps = !this.state.showApps">
              <t t-if="state.showApps"><t t-esc="t('button.hide')"/> (<t t-esc="state.applications.length" />)</t>
              <t t-else=""><t t-esc="t('button.show')"/> (<t t-esc="state.applications.length" />)</t>
            </button>
            <a
              id="applications-add"
              href="#"
              role="button"
              t-att-aria-label="t('button.add_application')"
              t-on-click.stop.prevent="onAppAddClick"
              t-esc="t('button.add_application')"
            />
          </div>
          <t t-if="state.showApps">
            <ul id="applications-list" t-if="state.applications.length != 0">
              <ApplicationsItemComponent
                t-foreach="state.applications"
                t-as="app"
                t-key="app.url + ':' + app.username"
                app="app"
                openApp.bind="openApplication"
                editApp.bind="editApplication"
                deleteApp.bind="deleteApplication"
              />
            </ul>
            <div id="applications-empty" t-else="">
              <p t-esc="t('message.no_applications')" />
            </div>
          </t>
        </section>

        <HeadingComponent title="t('nav.servers')" />
        <section id="servers">
          <div id="servers-options">
            <button class="section__btn-toggle"
                    t-att-aria-expanded="state.showServers ? 'true' : 'false'"
                    aria-controls="servers-list"
                    t-on-click="() => this.state.showServers = !this.state.showServers">
              <t t-if="state.showServers"><t t-esc="t('button.hide')"/> (<t t-esc="state.servers.length" />)</t>
              <t t-else=""><t t-esc="t('button.show')"/> (<t t-esc="state.servers.length" />)</t>
            </button>
            <button id="servers-scan"
                    t-if="isNative"
                    t-att-disabled="state.isScanning"
                    t-att-aria-label="state.isScanning ? t('label.scan_in_progress') : t('button.scan_network')"
                    t-on-click="onScanClick">
              <t t-if="!state.isScanning" t-esc="t('label.scan')"/>
              <t t-else="" t-esc="t('label.scanning')"/>
            </button>
            <button id="servers-scan-cancel"
                    t-if="state.isScanning"
                    t-att-aria-label="t('button.cancel_scan')"
                    t-on-click="onScanCancel"
                    t-esc="t('button.cancel')"
            />
            <a
              id="servers-add"
              href="#"
              role="button"
              t-att-aria-label="t('button.add_server')"
              t-on-click.stop.prevent="onServerAddClick"
              t-esc="t('button.add_server')"
            />
          </div>
          <p t-if="state.scanError" class="scan-error" role="status" t-esc="t(state.scanError)"/>

          <!-- ── Scan results panel ── -->
          <div t-if="state.scannedHosts.length > 0" id="servers-scan-results">
            <div class="scan-results__header">
              <span><t t-esc="t('section.ssh_machines')"/> (<t t-esc="state.scannedHosts.length" />)</span>
              <button class="scan-results__close" t-att-aria-label="t('button.close')" t-on-click="clearScanResults"><span aria-hidden="true">✕</span></button>
            </div>
            <t t-foreach="state.scannedHosts" t-as="found" t-key="found.host">
              <div class="scan-host">
                <div class="scan-host__info">
                  <span class="scan-host__ip" t-esc="found.host" />
                  <span t-if="found.hostname" class="scan-host__hostname" t-esc="found.hostname" />
                  <span class="scan-host__banner" t-esc="found.banner" />
                </div>
                <t t-if="found.alreadyExists">
                  <span class="scan-host__tag scan-host__tag--exists" t-esc="t('label.already_in_list')" />
                </t>
                <t t-elif="found.added">
                  <span class="scan-host__tag scan-host__tag--added" t-esc="t('label.added')" />
                </t>
                <t t-else="">
                  <button class="scan-host__btn"
                          t-att-data-host="found.host"
                          t-on-click="onAddScannedHostClick"
                          t-esc="t('button.add')"
                  />
                </t>
              </div>
            </t>
          </div>

          <t t-if="state.showServers">
            <ul id="servers-list" t-if="state.servers.length != 0">
              <ServersItemComponent
                t-foreach="state.servers"
                t-as="server"
                t-key="server.host + ':' + server.username"
                server="server"
                deleteServer.bind="deleteServer"
                editServer.bind="editServer"
              />
            </ul>
            <div id="servers-empty" t-else="">
              <p t-esc="t('message.no_servers')" />
            </div>
          </t>
        </section>

        <HeadingComponent title="t('heading.tools')" />
        <section id="services-tools">
          <ul id="services-tools-list" t-att-aria-label="t('aria.tools')">
            <li class="services-tools__item">
              <a href="#"
                 role="button"
                 t-att-aria-label="t('aria.image_gallery')"
                 t-on-click.stop.prevent="onGalleryClick">
                🖼️ Galerie ›
              </a>
            </li>
          </ul>
        </section>
      </div>
    `;

    static components = {HeadingComponent, ApplicationsItemComponent, ServersItemComponent};

    private _scanListener: PluginListenerHandle | null = null;
    /** True from the click until the scan starts or is given up: the target read and the confirmation. */
    private _preparing = false;

    async setup() {
        this.state = useState({
            applications:  new Array<Application>(),
            servers:       new Array<Server>(),
            showApps:      false,
            showServers:   false,
            isScanning:    false,
            scanError:     "",
            scannedHosts:  [] as ScanResult[],
        });

        onWillDestroy(() => {
            if (this._scanListener) {
                this._scanListener.remove().catch(() => {});
                this._scanListener = null;
            }
            if (this.state.isScanning) {
                NetworkScanPlugin.cancelScan().catch(() => {});
            }
        });

        this.state.applications = await this.appService.getApps();
        this.state.servers = await this.serverService.getServers();
    }

    get isNative(): boolean {
        return Capacitor.isNativePlatform();
    }

    // ── Scan ──────────────────────────────────────────────────────────────────

    /**
     * The SSH discovery covers the phone's own Wi-Fi subnet only, and only
     * once the user confirms it: the dialog names the network, its subnet,
     * its gateway and its address count. A refused target (no Wi-Fi, a
     * subnet too large or without hosts) is explained without asking, and
     * the plugin receives the confirmed network (subnet, gateway and network
     * handle), which it compares with the network the phone is on when the
     * scan starts, so that a network changed while the dialog is open is
     * refused even on the same subnet. A known rejection code shows under
     * the buttons.
     */
    async onScanClick() {
        if (this.state.isScanning || this._preparing) return;
        this._preparing = true;
        this.state.scanError = "";
        let target: WifiTarget | null;
        let confirmed: boolean;
        try {
            target = await this.scanTarget();
            confirmed = target !== null && await this.confirmScan(target);
        } finally {
            this._preparing = false;
        }
        const network = target ? confirmedNetwork(target) : null;
        if (!network || !confirmed) return;

        this.state.isScanning   = true;
        this.state.scannedHosts = [];
        this.state.showServers  = true;

        // Pre-load existing hosts to mark duplicates immediately
        const existing     = await this.serverService.getServers();
        const existingHosts = new Set(existing.map(s => s.host));

        this._scanListener = await NetworkScanPlugin.addListener("hostFound", (found) => {
            this.state.scannedHosts.push({
                ...found,
                added:         false,
                alreadyExists: existingHosts.has(found.host),
            });
        });

        try {
            await NetworkScanPlugin.scan({ timeoutMs: 500, ...network });
        } catch (error: unknown) {
            // A refusal is explained; anything else keeps the hosts already found
            const code = rejectionCode(error);
            if (code && SCAN_ERRORS.includes(code)) this.state.scanError = `applications.scan.error.${code}`;
        } finally {
            if (this._scanListener) {
                await this._scanListener.remove();
                this._scanListener = null;
            }
            this.state.isScanning = false;
        }
    }

    /**
     * The Wi-Fi subnet the scan would cover; null, with the reason shown,
     * when the target is refused or cannot be read.
     */
    private async scanTarget(): Promise<WifiTarget | null> {
        let target: WifiTarget;
        try {
            target = await SecurityPlugin.getWifiTarget();
        } catch {
            this.state.scanError = "applications.scan.error.no_wifi";
            return null;
        }
        if (target.refusal || !target.cidr) {
            const code = target.refusal ?? "no_wifi";
            this.state.scanError = `applications.scan.error.${code}`;
            return null;
        }
        return target;
    }

    /** Asks the user to confirm the subnet; true when accepted, false when declined or when the dialog fails. */
    private async confirmScan(target: WifiTarget): Promise<boolean> {
        const answer = await Dialog.confirm({
            title: this.t("applications.scan.confirm.title"),
            message: this.t("applications.scan.confirm.message", {
                network: target.ssid ?? this.t("security.lan.target.no_name"),
                cidr: target.cidr ?? "?",
                gateway: target.gateway ?? "?",
                count: target.addressCount === null ? "?" : Math.max(0, target.addressCount - 2),
            }),
            okButtonTitle: this.t("security.lan.confirm.ok"),
            cancelButtonTitle: this.t("button.cancel"),
        }).catch(() => ({value: false}));
        return answer.value;
    }

    async onScanCancel() {
        await NetworkScanPlugin.cancelScan();
    }

    clearScanResults() {
        this.state.scannedHosts = [];
    }

    async onAddScannedHostClick(event: MouseEvent) {
        const host  = (event.currentTarget as HTMLElement).dataset.host!;
        const found = this.state.scannedHosts.find((h: ScanResult) => h.host === host);
        if (!found) return;

        // Use hostname if available, otherwise fall back to the IP.
        // e.g. "ubuntu-server.local @ 192.168.1.5" or "192.168.1.5"
        const label = found.hostname ? found.hostname + " @ " + host : host;

        try {
            await this.serverService.add({
                host:       host,
                port:       found.port,
                username:   "",
                authType:   "password",
                password:   "",
                privateKey: "",
                passphrase: "",
                label:      label,
                deployPath: "~/erplibre",
            });
            found.added = true;
            this.state.servers = await this.serverService.getServers();
        } catch {
            // ServerAlreadyExistsError or host already present under different username
            found.alreadyExists = true;
        }
    }

    // ── Server CRUD ───────────────────────────────────────────────────────────

    onAppAddClick(event: Event) {
        event.preventDefault();
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/applications/add"});
    }

    onGalleryClick() {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/applications/gallery"});
    }

    // ── Servers ───────────────────────────────────────────────────────────────

    onServerAddClick(event: Event) {
        event.preventDefault();
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/servers/add"});
    }

    async editServer(serverID: ServerID) {
        const qs = new URLSearchParams({ host: serverID.host, username: serverID.username });
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: `/servers/edit?${qs}` });
    }

    async deleteServer(serverID: ServerID) {
        const deleteSucceeded = await this.serverService.delete(serverID).catch((error: unknown) => {
            Dialog.alert({message: error instanceof Error ? error.message : ErrorMessages.SERVER_DELETE});
            return false;
        });

        if (deleteSucceeded) {
            this.state.servers = await this.serverService.getServers();
        }
    }

    async openApplication(appID: ApplicationID) {
        await openOdooApplication(this.appService, appID);
    }

    async editApplication(appID: ApplicationID) {
        const encodedURL = encodeURIComponent(appID.url);
        const encodedUsername = encodeURIComponent(appID.username);
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {
            url: `/applications/edit/${encodedURL}/${encodedUsername}`,
        });
    }

    /** Chat posts and files of the application not sent yet (the outbox's and the drafts'); 0 each when it cannot be told. */
    private async unsentChat(appID: ApplicationID): Promise<UnsentChat> {
        try {
            const app = await this.appService.getMatch(appID);
            if (!app.database) return { posts: 0, files: 0 };
            return await unsentChat(this.syncService.chat, syncConfigIdFor(app.url, app.username, app.database));
        } catch {
            return { posts: 0, files: 0 };
        }
    }

    async deleteApplication(appID: ApplicationID) {
        // The application's chat goes with it: posts and files still waiting are announced
        const unsent = await this.unsentChat(appID);
        const deleteConfirmed = confirm(
            this.t("dialog.confirm_delete_app", { url: appID.url, username: appID.username })
            + unsentChatLines(unsent, "dialog.confirm_delete_app_chat")
        );

        if (!deleteConfirmed) {
            return;
        }

        const isBiometricAuthSuccessful: boolean = await BiometryUtils.authenticateIfAvailable();

        if (!isBiometricAuthSuccessful) {
            Dialog.alert({message: ErrorMessages.BIOMETRIC_AUTH});
            return;
        }

        const deleteSucceeded: boolean = await this.appService.delete(appID);

        if (!deleteSucceeded) {
            Dialog.alert({message: ErrorMessages.APP_DELETE});
            return;
        }

        this.state.applications = await this.appService.getApps();
    }
}
