import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";

import { Dialog } from "@capacitor/dialog";

import { getCurrentLocale } from "../../../i18n";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import type { Application, ApplicationID, AuthMode } from "../../../models/application";
import type { RenewOutcome } from "../../../services/pairing/keyRenewalService";
import { expiryTime, keyStatus, KeyStatus } from "../../../services/pairing/keyStatus";
import { pairingErrorText, PairingService } from "../../../services/pairing/pairingService";

/** How long a revealed password stays on screen. */
export const REVEAL_MS = 30 * 1000;

/** What the section shows of a record's key and which ways out it offers. */
export interface PairingRecordView {
  /**
   * `keyStatus`, except that a key past its expiry reads `expired` whatever
   * `keyState` says, unless it is `revoked`.
   */
  status: KeyStatus;
  /** The record holds a key, in either mode. */
  paired: boolean;
  /** Renew now: key to renew, code needed, or expired with a stored password. */
  canRenew: boolean;
  /** A new QR scan and a login: expired, login needed or revoked. */
  canRepair: boolean;
}

export function pairingRecordView(app: Application, now: Date): PairingRecordView {
  let status = keyStatus(app, now);
  if (status !== "password_mode" && status !== "revoked" && !(expiryTime(app) > now.getTime())) {
    status = "expired";
  }
  return {
    status,
    paired: app.apiKey !== "",
    canRenew:
      status === "renew_due" ||
      status === "needs_code" ||
      (status === "expired" && app.password !== ""),
    canRepair: status === "expired" || status === "needs_login" || status === "revoked",
  };
}

/**
 * The "Use the password" switch. On, the record signs in with its password;
 * off, it goes back to its key when the key is still usable, and otherwise
 * pairs again with the stored password.
 */
export async function setUsePassword(
  pairing: Pick<PairingService, "usePassword" | "useKeyAgain" | "switchToKey">,
  app: Application,
  use: boolean
): Promise<void> {
  if (use) {
    await pairing.usePassword(app);
    return;
  }
  if (!(await pairing.useKeyAgain(app))) await pairing.switchToKey(app);
}

/** The text a renewal outcome leaves on screen; the others show in the status. */
function renewText(outcome: RenewOutcome, t: (key: string) => string): string {
  if (outcome === "unreachable") return t("pairing.error.unreachable");
  if (outcome === "rate_limited") return t("pairing.record.renew_later");
  return "";
}

/**
 * The pairing block of an application record: auth mode, device name, key
 * expiry and state, the stored-password notice with Show and Forget, and
 * the actions that lead back to a working key. The record is read from
 * `appService` on mount and after each action, and kept out of the reactive
 * state; only a revealed password enters it, for `REVEAL_MS` at most and
 * never past the screen's life. `onChange` receives the auth mode after
 * each read.
 */
export class ApplicationsPairingSectionComponent extends EnhancedComponent {
  static template = xml`
    <section id="app-pairing" t-if="state.loaded">
      <h2 class="app-pairing__title" t-esc="t('pairing.record.title')"/>
      <p class="app-pairing__mode"
         t-esc="state.authMode === 'apikey' ? t('pairing.record.mode_key') : t('pairing.record.mode_password')"/>
      <t t-if="state.view.paired">
        <p t-if="state.deviceName" class="app-pairing__line"
           t-esc="t('pairing.record.device', { name: state.deviceName })"/>
        <p t-if="state.expiry" class="app-pairing__line"
           t-esc="t('pairing.record.expiry', { date: state.expiry })"/>
      </t>
      <p t-if="state.authMode === 'apikey'"
         t-attf-class="app-pairing__status app-pairing__status--{{ state.view.status }}"
         t-esc="t('pairing.status.' + state.view.status)"/>
      <p t-if="state.view.status === 'revoked'" class="app-pairing__line"
         t-esc="t('pairing.record.revoked_hint')"/>

      <div class="app-pairing__password">
        <t t-if="state.hasPassword">
          <p class="app-pairing__line" t-esc="t('pairing.record.password_stored')"/>
          <p t-if="state.revealed" class="app-pairing__revealed" t-esc="state.revealed"/>
          <div class="app-pairing__actions">
            <button t-if="state.revealed" type="button" class="app-pairing__btn" t-on-click="hidePassword">
              <t t-esc="t('pairing.record.hide')"/>
            </button>
            <button t-else="" type="button" class="app-pairing__btn" id="app-pairing__show"
                    t-att-disabled="state.busy" t-on-click="onShowClick">
              <t t-esc="t('pairing.record.show')"/>
            </button>
            <button t-if="state.authMode === 'apikey'" type="button" class="app-pairing__btn"
                    id="app-pairing__forget" t-att-disabled="state.busy" t-on-click="onForgetClick">
              <t t-esc="t('pairing.record.forget')"/>
            </button>
          </div>
        </t>
        <p t-else="" class="app-pairing__line" t-esc="t('pairing.record.no_password')"/>
      </div>

      <label t-if="state.view.paired" class="app-pairing__toggle">
        <input type="checkbox" id="app-pairing__use-password"
               t-att-checked="state.authMode === 'password'"
               t-att-disabled="state.busy or !state.hasPassword"
               t-on-change="onUsePasswordChange"/>
        <span t-esc="t('pairing.record.use_password')"/>
      </label>

      <div class="app-pairing__actions">
        <button t-if="state.authMode === 'password' and !state.view.paired and state.canPair"
                type="button" class="app-pairing__btn app-pairing__btn--main" id="app-pairing__switch"
                t-att-disabled="state.busy or !state.hasPassword" t-on-click="onSwitchToKeyClick">
          <t t-esc="t('pairing.record.switch_to_key')"/>
        </button>
        <button t-if="state.view.canRenew" type="button" class="app-pairing__btn app-pairing__btn--main"
                id="app-pairing__renew" t-att-disabled="state.busy" t-on-click="onRenewClick">
          <t t-esc="t('pairing.record.renew')"/>
        </button>
        <t t-if="state.view.canRepair">
          <button type="button" class="app-pairing__btn app-pairing__btn--main" id="app-pairing__scan"
                  t-att-disabled="state.busy" t-on-click="onScanClick">
            <t t-esc="t('pairing.record.scan')"/>
          </button>
          <button type="button" class="app-pairing__btn" id="app-pairing__login"
                  t-att-disabled="state.busy" t-on-click="onLoginClick">
            <t t-esc="t('pairing.record.login')"/>
          </button>
        </t>
      </div>
      <p t-if="state.message" class="app-pairing__message" role="alert" t-esc="state.message"/>
    </section>
  `;

  static props = {
    appId: { type: Object },
    onChange: { type: Function, optional: true },
  };

  /** The stored record as last read; never in the reactive state. */
  private app: Application | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  /** False once the screen is left: a late answer then shows nothing. */
  private alive = true;

  setup() {
    this.state = useState({
      loaded: false,
      authMode: "password" as AuthMode,
      deviceName: "",
      expiry: "",
      hasPassword: false,
      view: null as PairingRecordView | null,
      canPair: false,
      busy: false,
      revealed: "",
      message: "",
    });
    onMounted(() => this.reload());
    onWillUnmount(() => {
      this.alive = false;
      this.hidePassword();
      this.app = null;
    });
  }

  /** Asks the phone's unlock, then shows the password for `REVEAL_MS`. */
  async onShowClick(): Promise<void> {
    if (this.state.busy || !this.app) return;
    this.state.busy = true;
    this.state.message = "";
    try {
      const res = await this.pairingService.revealPassword(this.app);
      if ("password" in res) {
        this.showPassword(res.password);
      } else if (res.refused === "no_lock") {
        this.state.message = this.t("pairing.record.show_needs_lock");
      }
    } catch (e: unknown) {
      this.state.message = pairingErrorText(e);
    } finally {
      this.state.busy = false;
    }
  }

  hidePassword(): void {
    if (this.hideTimer !== null) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    this.state.revealed = "";
  }

  async onForgetClick(): Promise<void> {
    if (this.state.busy || !this.app) return;
    const { value } = await Dialog.confirm({
      title: this.t("pairing.record.forget"),
      message: this.t("pairing.record.forget_confirm"),
    });
    if (!value) return;
    this.hidePassword();
    await this.act((app) => this.pairingService.forgetPassword(app));
  }

  /**
   * Runs the switch, then sets the checkbox back to the stored mode, which
   * stays unchanged when the switch fails.
   */
  async onUsePasswordChange(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const use = input.checked;
    await this.act((app) => setUsePassword(this.pairingService, app, use));
    input.checked = this.state.authMode === "password";
  }

  onSwitchToKeyClick(): Promise<void> {
    return this.act(async (app) => {
      await this.pairingService.switchToKey(app);
    });
  }

  onRenewClick(): Promise<void> {
    return this.act(async (app) =>
      renewText(await this.keyRenewalService.renew(app, { interactive: true, force: true }), this.t)
    );
  }

  onScanClick(): void {
    this.navigate("/applications/pair/scan");
  }

  onLoginClick(): void {
    if (!this.app) return;
    const url = encodeURIComponent(this.app.url);
    const username = encodeURIComponent(this.app.username);
    this.navigate(`/applications/pair/login/${url}/${username}`);
  }

  /**
   * Runs one action on the record with the buttons disabled; a returned
   * text, or the text of a thrown error, is shown. The record is read
   * again afterwards, whatever the action ended in.
   */
  private async act(action: (app: Application) => Promise<string | void>): Promise<void> {
    if (this.state.busy || !this.app) return;
    this.state.busy = true;
    this.state.message = "";
    try {
      this.state.message = (await action(this.app)) || "";
    } catch (e: unknown) {
      this.state.message = pairingErrorText(e);
    } finally {
      await this.reload();
      this.state.busy = false;
    }
  }

  /**
   * Reads the record and refreshes what the section shows. A password
   * record that has never held a key asks the server, once per server and
   * database for the app's life, whether it can pair.
   */
  private async reload(): Promise<void> {
    const id: ApplicationID = this.props.appId;
    let app: Application;
    try {
      app = await this.appService.getMatch({ url: id.url, username: id.username });
    } catch {
      this.app = null;
      this.state.loaded = false;
      return;
    }
    if (!this.alive) return;
    this.app = app;
    const view = pairingRecordView(app, new Date());
    Object.assign(this.state, {
      loaded: true,
      authMode: app.authMode,
      deviceName: app.deviceName,
      expiry: view.paired ? localDate(app) : "",
      hasPassword: app.password !== "",
      view,
    });
    if (!app.password) this.hidePassword();
    this.props.onChange?.(app.authMode);
    if (app.authMode === "password" && !view.paired && !this.state.canPair) {
      const canPair = await this.pairingService.supportsPairing(app);
      if (this.app) this.state.canPair = canPair;
    }
  }

  private showPassword(password: string): void {
    if (!this.alive) return;
    this.hidePassword();
    this.state.revealed = password;
    this.hideTimer = setTimeout(() => this.hidePassword(), REVEAL_MS);
  }
}

/** `keyExpiry` as a date of the phone's time zone; "" when it does not parse. */
function localDate(app: Application): string {
  const ms = expiryTime(app);
  if (!Number.isFinite(ms)) return "";
  const locale = getCurrentLocale() === "en" ? "en-CA" : "fr-CA";
  return new Date(ms).toLocaleDateString(locale, { year: "numeric", month: "long", day: "numeric" });
}
