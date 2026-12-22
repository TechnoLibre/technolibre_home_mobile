import { onWillUnmount, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import type { Application } from "../../../models/application";
import { t } from "../../../i18n";
import {
	openQrScanSettings,
	QrScanPermissionError,
	QrScanUnavailableError,
	scanQrCode,
} from "../../../plugins/qrScanPlugin";
import { getDeviceFacts } from "../../../services/pairing/deviceFacts";
import { pairingErrorText } from "../../../services/pairing/pairingService";
import {
	cleartextConsented,
	ServerIdentity,
	serverIdentity,
} from "../../../services/pairing/serverIdentity";
import { isHttpAllowed } from "../../../services/odoo/httpPolicy";
import { defaultOfferDeps, offerPwnedCheck } from "../../../services/security/pwnedOffer";

import { HeadingComponent } from "../../heading/heading_component";
import { PasswordFieldComponent } from "../../password_field/password_field_component";

/** `scan` and `login` are entered from the route; the others follow a scan. */
type PairStep = "scan" | "claiming" | "chat_password" | "login";

/**
 * The text of a failed scan: a refused camera asks to scan again and allow
 * it, or, when Android no longer asks, to allow it in the app settings; a
 * scanner that cannot run offers the pasted link; anything else reads as a
 * pairing failure.
 */
export function scanErrorText(e: unknown): string {
	if (e instanceof QrScanPermissionError) {
		return t(e.blocked ? "pairing.scan.camera_blocked" : "pairing.scan.camera_denied");
	}
	if (e instanceof QrScanUnavailableError) return t("pairing.scan.unavailable");
	return pairingErrorText(e);
}

const LONG_ROUTE = "/applications/pair/:mode/:url/:username";
const SHORT_ROUTE = "/applications/pair/:mode";

/**
 * Pairs the phone with an Odoo server, by QR code (`/applications/pair/scan`)
 * or by login (`/applications/pair/login`, whose long form pre-fills the URL
 * and the username). After a scan, the record holds a key but no password:
 * the `chat_password` step offers to store one, checked by Odoo first, or to
 * skip. That step names the server the QR pointed to (parsed host, database,
 * login) before anything is typed. An http:// server refused by the app-wide
 * option (httpPolicy) gets nothing, and the step says so; one it allows gets
 * a password only once the user ticks the cleartext box for that very host,
 * on this step and on the login step alike. Every secret field is emptied when its step is
 * left, and the claimed record is dropped when the screen is. Both password
 * fields are PasswordFieldComponent: masked when their step shows, their
 * eye shows the typed password, and a submit masks it again.
 */
export class ApplicationsPairComponent extends EnhancedComponent {
	static template = xml`
    <div id="applications-pair-component">
      <HeadingComponent title="state.mode === 'login' ? t('pairing.login.title') : t('pairing.scan.title')" />

      <t t-if="state.step === 'scan'">
        <form id="app-pair__form" t-on-submit.prevent="onPasteSubmit">
          <p class="app-pair__hint" t-esc="t('pairing.scan.hint')"/>
          <div class="app-pair__form-group">
            <button type="button" id="app-pair__scan" t-att-disabled="state.busy" t-on-click="onScanClick">
              <t t-esc="t('pairing.scan.button')"/>
            </button>
          </div>
          <div class="app-pair__form-group">
            <label for="app-pair__paste"><t t-esc="t('pairing.scan.paste_label')"/></label>
            <input type="text" id="app-pair__paste" autocomplete="off" autocapitalize="off"
                   t-model="state.pasted"/>
          </div>
          <p t-if="state.error" class="app-pair__error" role="alert" t-esc="state.error"/>
          <div t-if="state.cameraBlocked" class="app-pair__form-group">
            <button type="button" id="app-pair__camera-settings" t-on-click="onCameraSettingsClick">
              <t t-esc="t('pairing.scan.open_settings')"/>
            </button>
          </div>
          <div class="app-pair__form-group app-pair__form-actions">
            <input type="submit" id="app-pair__submit" t-att-value="t('pairing.scan.paste_submit')"
                   t-att-disabled="state.busy || !state.pasted.trim()"/>
          </div>
        </form>
      </t>

      <t t-elif="state.step === 'claiming'">
        <div id="app-pair__form">
          <p class="app-pair__status" role="status" t-esc="t('pairing.scan.claiming')"/>
        </div>
      </t>

      <t t-elif="state.step === 'chat_password'">
        <form id="app-pair__form" t-on-submit.prevent="onChatPasswordSave">
          <h2 class="app-pair__subtitle" t-esc="t('pairing.chat_password.title')"/>
          <div t-if="state.server" class="app-pair__server">
            <p class="app-pair__server-check" t-esc="t('pairing.server.check')"/>
            <p class="app-pair__host" t-esc="state.server.host"/>
            <p class="app-pair__account"
               t-esc="t('pairing.server.account', { database: state.server.database, login: state.server.login })"/>
          </div>
          <p class="app-pair__hint" t-esc="t('pairing.chat_password.explain')"/>
          <t t-set="server" t-value="state.server"/>
          <t t-if="server and server.cleartext">
            <p t-if="httpBlocked()" class="app-pair__cleartext" role="alert" t-esc="t('pairing.cleartext.blocked')"/>
            <t t-else="">
              <p class="app-pair__cleartext" role="alert" t-esc="t('pairing.cleartext.warning')"/>
              <label class="app-pair__confirm">
                <input type="checkbox" class="app-pair__confirm-input"
                       t-att-checked="state.cleartextHost === server.host"
                       t-on-change="onCleartextChange"/>
                <span t-esc="t('pairing.cleartext.confirm', { host: server.host })"/>
              </label>
            </t>
          </t>
          <div class="app-pair__form-group">
            <label for="app-pair__chat_password"><t t-esc="t('label.password')"/></label>
            <PasswordFieldComponent id="'app-pair__chat_password'" placeholder="t('placeholder.password')"
                                    value="state.password" disabled="state.busy"
                                    onInput.bind="onChatPasswordInput"/>
            <p class="app-pair__warning" t-esc="t('pairing.password_warning')"/>
          </div>
          <p t-if="state.busy" class="app-pair__status" role="status" t-esc="t('pairing.chat_password.checking')"/>
          <p t-if="state.error" class="app-pair__error" role="alert" t-esc="state.error"/>
          <div class="app-pair__form-group app-pair__form-actions">
            <input type="submit" id="app-pair__submit" t-att-value="t('pairing.chat_password.save')"
                   t-att-disabled="state.busy || !state.password || !sendAllowed()"/>
            <button type="button" id="app-pair__cancel" t-att-disabled="state.busy" t-on-click="onChatPasswordSkip">
              <t t-esc="t('pairing.chat_password.skip')"/>
            </button>
          </div>
        </form>
      </t>

      <t t-elif="state.step === 'login'">
        <form id="app-pair__form" t-on-submit.prevent="onLoginSubmit">
          <div class="app-pair__form-group">
            <label for="app-pair__url"><t t-esc="t('label.website_address')"/></label>
            <input type="text" id="app-pair__url" autocomplete="off" autocapitalize="off" required="true"
                   t-att-placeholder="t('placeholder.example_url')" t-model="state.login.url"/>
          </div>
          <div class="app-pair__form-group">
            <label for="app-pair__database"><t t-esc="t('label.odoo_database')"/></label>
            <div class="app-pair__db-row">
              <input type="text" id="app-pair__database" autocomplete="off" autocapitalize="off" required="true"
                     t-att-placeholder="t('placeholder.database')" t-model="state.login.database"/>
              <button type="button" class="app-pair__autocomplete-btn"
                      t-on-click="autocompleteDatabase"
                      t-att-disabled="state.isLoadingDb || !state.login.url">
                <t t-if="state.isLoadingDb">…</t>
                <t t-else=""><t t-esc="t('button.autocomplete')"/></t>
              </button>
            </div>
          </div>
          <div class="app-pair__form-group">
            <label for="app-pair__username"><t t-esc="t('label.username')"/></label>
            <input type="text" id="app-pair__username" autocomplete="off" autocapitalize="off" required="true"
                   t-att-placeholder="t('placeholder.username')" t-model="state.login.username"/>
          </div>
          <div class="app-pair__form-group">
            <label for="app-pair__password"><t t-esc="t('label.password')"/></label>
            <PasswordFieldComponent id="'app-pair__password'" required="true"
                                    placeholder="t('placeholder.password')" value="state.login.password"
                                    onInput.bind="onLoginPasswordInput"/>
            <p class="app-pair__warning" t-esc="t('pairing.password_warning')"/>
          </div>
          <div class="app-pair__form-group">
            <label for="app-pair__device_name"><t t-esc="t('pairing.login.device_name')"/></label>
            <input type="text" id="app-pair__device_name" autocomplete="off" t-model="state.login.deviceName"/>
          </div>
          <t t-set="server" t-value="currentServer()"/>
          <t t-if="server and server.cleartext">
            <p t-if="httpBlocked()" class="app-pair__cleartext" role="alert" t-esc="t('pairing.cleartext.blocked')"/>
            <t t-else="">
              <p class="app-pair__cleartext" role="alert" t-esc="t('pairing.cleartext.warning')"/>
              <label class="app-pair__confirm">
                <input type="checkbox" class="app-pair__confirm-input"
                       t-att-checked="state.cleartextHost === server.host"
                       t-on-change="onCleartextChange"/>
                <span t-esc="t('pairing.cleartext.confirm', { host: server.host })"/>
              </label>
            </t>
          </t>
          <p t-if="state.busy" class="app-pair__status" role="status" t-esc="t('pairing.login.working')"/>
          <p t-if="state.error" class="app-pair__error" role="alert" t-esc="state.error"/>
          <div class="app-pair__form-group app-pair__form-actions">
            <input type="submit" id="app-pair__submit" t-att-value="t('pairing.login.submit')"
                   t-att-disabled="state.busy || !sendAllowed()"/>
          </div>
        </form>
      </t>
    </div>
  `;

	static components = { HeadingComponent, PasswordFieldComponent };

	/** The record the scan created; kept out of the reactive state. */
	private claimed: Application | null = null;

	setup() {
		const path = window.location.pathname;
		const params = this.router.getRouteParams(
			path,
			this.router.doRoutesMatch(path, LONG_ROUTE) ? LONG_ROUTE : SHORT_ROUTE
		);
		const mode = params.get("mode") === "login" ? "login" : "scan";
		this.state = useState({
			mode,
			step: mode as PairStep,
			error: "",
			busy: false,
			/** The camera permission is refused for good: the settings button shows. */
			cameraBlocked: false,
			pasted: "",
			password: "",
			isLoadingDb: false,
			/** The claimed record's server, shown on the `chat_password` step. */
			server: null as ServerIdentity | null,
			/** Host the user accepted to send to in clear; "" when none. */
			cleartextHost: "",
			login: {
				url: params.get("url") ?? "",
				database: "",
				username: params.get("username") ?? "",
				password: "",
				deviceName: "",
			},
		});
		if (mode === "login") this.prefillDeviceName();
		onWillUnmount(() => this.clearSecrets());
	}

	/**
	 * Opens the scanner and claims what it reads. `busy` covers the scanner
	 * and the claim, so a second tap while the scanner opens starts neither a
	 * second scanner nor a second claim of the same one-time code.
	 */
	async onScanClick(): Promise<void> {
		if (this.state.busy) return;
		this.state.busy = true;
		this.state.error = "";
		try {
			let text: string | null;
			try {
				text = await scanQrCode();
			} catch (e: unknown) {
				this.state.error = scanErrorText(e);
				this.state.cameraBlocked = e instanceof QrScanPermissionError && e.blocked;
				return;
			}
			this.state.cameraBlocked = false;
			if (text !== null) await this.claim(text);
		} finally {
			this.state.busy = false;
		}
	}

	/** Opens the app's system settings, where a camera refused for good is allowed again. */
	async onCameraSettingsClick(): Promise<void> {
		try {
			await openQrScanSettings();
		} catch {
			this.state.error = this.t("pairing.scan.settings_unavailable");
		}
	}

	async onPasteSubmit(): Promise<void> {
		const text = this.state.pasted.trim();
		if (!text || this.state.busy) return;
		this.state.busy = true;
		try {
			await this.claim(text);
		} finally {
			this.state.busy = false;
		}
	}

	/**
	 * Has Odoo check the typed password, storing it on `stored` and leaving.
	 * `refused` empties the field; `cancelled` and a failure keep the step.
	 */
	async onChatPasswordSave(): Promise<void> {
		if (!this.claimed || !this.state.password || this.state.busy || !this.sendAllowed()) return;
		this.state.busy = true;
		this.state.error = "";
		const app = this.claimed;
		const password = this.state.password;
		try {
			const outcome = await this.pairingService.checkAndStoreChatPassword(
				app,
				password,
				{ cleartextConfirmed: this.sendAllowed() }
			);
			if (outcome === "stored") {
				await offerPwnedCheck(
					{ password, account: `${app.url}|${app.username}` },
					defaultOfferDeps({ securityLog: this.securityLog }),
				);
				this.leave();
				return;
			}
			if (outcome === "refused") {
				this.state.password = "";
				this.state.error = this.t("pairing.chat_password.refused");
			}
		} catch (e: unknown) {
			this.state.error = pairingErrorText(e);
		} finally {
			this.state.busy = false;
		}
	}

	/** Keeps the typed password of the `chat_password` step. */
	onChatPasswordInput(value: string): void {
		this.state.password = value;
	}

	/** Keeps the typed password of the `login` step. */
	onLoginPasswordInput(value: string): void {
		this.state.login.password = value;
	}

	/** Leaves the record without a password; the chat asks for it later. */
	onChatPasswordSkip(): void {
		if (this.state.busy) return;
		this.leave();
	}

	async onLoginSubmit(): Promise<void> {
		const f = this.state.login;
		if (this.state.busy || !f.url || !f.database || !f.username || !f.password) return;
		if (!this.sendAllowed()) return;
		this.state.busy = true;
		this.state.error = "";
		const password = f.password;
		try {
			const app = await this.pairingService.loginPair({
				url: f.url.trim(),
				db: f.database.trim(),
				login: f.username.trim(),
				password,
				deviceName: f.deviceName.trim() || undefined,
				cleartextConfirmed: this.sendAllowed(),
			});
			await offerPwnedCheck(
				{ password, account: `${app.url}|${app.username}` },
				defaultOfferDeps({ securityLog: this.securityLog }),
			);
			this.leave();
		} catch (e: unknown) {
			this.state.error = pairingErrorText(e);
		} finally {
			this.state.busy = false;
		}
	}

	/**
	 * The server a password of the current step goes to: the claimed record's
	 * on `chat_password`, the typed URL's on `login`; null otherwise.
	 */
	currentServer(): ServerIdentity | null {
		if (this.state.step === "chat_password") return this.state.server;
		if (this.state.step !== "login") return null;
		const f = this.state.login;
		const url = f.url.trim();
		return url ? serverIdentity(url, f.database.trim(), f.username.trim()) : null;
	}

	/**
	 * True when the current step's server is reached over http:// while the
	 * app-wide option refuses http (httpPolicy): nothing can be sent there,
	 * whatever the cleartext box.
	 */
	httpBlocked(): boolean {
		return this.currentServer()?.cleartext === true && !isHttpAllowed();
	}

	/**
	 * False while an http:// server is refused by the app-wide option, or
	 * waits for its cleartext confirmation.
	 */
	sendAllowed(): boolean {
		return !this.httpBlocked() && cleartextConsented(this.currentServer(), this.state.cleartextHost);
	}

	/** Ticking the box accepts cleartext for the host shown, and that host only. */
	onCleartextChange(ev: Event): void {
		const server = this.currentServer();
		const checked = (ev.target as HTMLInputElement).checked;
		this.state.cleartextHost = checked && server ? server.host : "";
	}

	/**
	 * Fills the database from the server's list: the only one directly, one
	 * of several by number or name through a prompt.
	 */
	async autocompleteDatabase(): Promise<void> {
		const url = this.state.login.url;
		if (!url) return;
		this.state.isLoadingDb = true;
		this.state.error = "";
		try {
			const databases = await this.syncService.listDatabases(url);
			if (databases.length === 1) {
				this.state.login.database = databases[0];
			} else if (databases.length > 1) {
				const list = databases.map((db, i) => `${i + 1}. ${db}`).join("\n");
				const choice = window.prompt(`${this.t("label.odoo_database")}\n${list}`);
				const idx = parseInt(choice ?? "", 10);
				if (idx >= 1 && idx <= databases.length) this.state.login.database = databases[idx - 1];
				else if (choice && databases.includes(choice)) this.state.login.database = choice;
			}
		} catch (e: unknown) {
			this.state.error = pairingErrorText(e);
		} finally {
			this.state.isLoadingDb = false;
		}
	}

	/**
	 * Trades a scanned or pasted pairing link for a key. On success the link
	 * is emptied and the `chat_password` step opens; on failure the `scan`
	 * step comes back with the error.
	 */
	private async claim(text: string): Promise<void> {
		this.state.step = "claiming";
		this.state.error = "";
		try {
			this.claimed = await this.pairingService.claimQr(text, {
				confirmCleartext: (server) => window.confirm(this.t("pairing.cleartext.claim_confirm", { host: server.host })),
			});
			this.state.pasted = "";
			this.state.server = serverIdentity(this.claimed.url, this.claimed.database, this.claimed.username);
			this.state.cleartextHost = "";
			this.state.step = "chat_password";
		} catch (e: unknown) {
			this.state.error = pairingErrorText(e);
			this.state.step = "scan";
		}
	}

	private async prefillDeviceName(): Promise<void> {
		const facts = await getDeviceFacts();
		if (!this.state.login.deviceName) this.state.login.deviceName = facts.phoneModel;
	}

	private leave(): void {
		this.clearSecrets();
		this.navigate("/applications");
	}

	private clearSecrets(): void {
		this.claimed = null;
		this.state.server = null;
		this.state.cleartextHost = "";
		this.state.pasted = "";
		this.state.password = "";
		this.state.login.password = "";
	}
}
