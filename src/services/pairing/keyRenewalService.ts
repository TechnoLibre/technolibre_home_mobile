import { Application, ApplicationID, KeyState, pairingOf } from "../../models/application";
import { t } from "../../i18n";
import type { AppService } from "../appService";
import type { KeyGuard, PingResult, SyncCredentials } from "../syncService";
import { askCodeUntil, sendCodeAction } from "./codePrompt";
import type { DeviceFacts } from "./deviceFacts";
import { expiryTime, keyStatus } from "./keyStatus";
import type { PairingClient } from "./pairingClient";
import {
  ModuleAbsentError,
  PairCredentials,
  PairingError,
  retryAfterSeconds,
  ServerUnavailableError,
} from "./pairingTypes";
import type { PromptService } from "./promptService";
import { serverIdentity } from "./serverIdentity";
import type { SecurityEventSink } from "../security/appEvents";

/** What one renewal attempt ended in. */
export type RenewOutcome =
  | "fresh"
  | "renewed"
  | "kept"
  | "needs_code"
  | "needs_login"
  | "revoked"
  | "rate_limited"
  | "unreachable";

/** Key of a record in the maps of this service and of `checkAll`'s result. */
function configId(app: ApplicationID): string {
  return `${app.url}|${app.username}`;
}

/** The key of a record in `AppService`: its URL and username only. */
export function idOf(app: ApplicationID): ApplicationID {
  return { url: app.url, username: app.username };
}

export { pairingOf };

/**
 * Keeps the keys of paired records usable. `renew` walks one record through
 * the renewal table: the key renews itself under `RENEW_THRESHOLD_MS` left;
 * past expiry, after a refused key or a re-confirmation, the stored password
 * renews it, with the TOTP code asked only when `interactive`. A revoked
 * record never sends a request again. A `needs_login` or `needs_code`
 * record sends nothing in the background: the server already refused its
 * password or asked a code, and each resend would count against the
 * server's rate limit, on every sync. `needs_code` is tried again by an
 * interactive run, `needs_login` only by an interactive forced one; a new
 * stored password clears `needs_login`, a new pairing clears both. One
 * renewal runs per record at a time, and a `rate_limited` answer blocks
 * the record in memory until its `retry_after` has passed.
 */
export class KeyRenewalService implements KeyGuard {
  private readonly inFlight = new Map<string, Promise<RenewOutcome>>();
  /** Epoch milliseconds before which a record sends no request. */
  private readonly blockedUntil = new Map<string, number>();
  /**
   * Called when a ping changed the applied sync settings of a record that
   * follows Odoo: the poll timers and ntfy streams read them only when they
   * start, so the caller restarts them.
   */
  onSyncDefaultsChanged: (() => void) | null = null;
  /** Told of each key renewed and of a revocation, for the security log; set by the app. */
  events: SecurityEventSink | null = null;

  constructor(
    private readonly client: PairingClient,
    private readonly apps: AppService,
    private readonly prompts: PromptService | null,
    private readonly facts: () => Promise<DeviceFacts>,
    private readonly now: () => Date = () => new Date()
  ) {}

  /**
   * Renews the record's key when its status asks for it, or when `force` is
   * set on an unexpired key. The stored record is read again first, so a
   * stale `app` does not undo an earlier renewal. A second call for the same
   * record while one runs returns the running one's promise. Never rejects
   * for a pairing or network error: those become outcomes.
   */
  renew(app: Application, opts: { interactive: boolean; force?: boolean }): Promise<RenewOutcome> {
    const id = configId(app);
    const running = this.inFlight.get(id);
    if (running) return running;
    const run = this.run(app, opts).finally(() => this.inFlight.delete(id));
    this.inFlight.set(id, run);
    return run;
  }

  /** Renews every stored record in turn; the map is keyed by `url|username`. */
  async checkAll(opts: { interactive: boolean }): Promise<Map<string, RenewOutcome>> {
    const out = new Map<string, RenewOutcome>();
    for (const app of await this.apps.getApps()) {
      out.set(configId(app), await this.renew(app, opts));
    }
    return out;
  }

  /**
   * Renews creds' record (forced when the server `refused` its key), then
   * rebuilds key creds from the stored record. Returns null when the record
   * is gone, back in password mode, revoked or past its expiry; an unexpired
   * key is returned whatever `needs_code` or `needs_login` says.
   */
  async fresh(creds: SyncCredentials, opts: { refused?: boolean }): Promise<SyncCredentials | null> {
    const app = await this.apps.findByUrlAndUser(creds.odooUrl, creds.username);
    if (!app) return null;
    await this.renew(app, opts.refused ? { interactive: false, force: true } : { interactive: false });
    const after = await this.apps.findByUrlAndUser(creds.odooUrl, creds.username);
    if (!after || after.authMode !== "apikey" || after.keyState === "revoked") return null;
    if (!(expiryTime(after) > this.now().getTime()) || !after.apiKey) return null;
    return {
      ...creds,
      password: after.password,
      authMode: "apikey",
      key: { uid: after.uid, key: after.apiKey, deviceUuid: after.deviceUuid },
    };
  }

  /**
   * An `active` ping stores the dates it returns and, when it carries
   * them, Odoo's sync settings (AppService.setServerSyncDefaults), calling
   * onSyncDefaultsChanged when the applied ones changed; `unknown` is only
   * logged.
   */
  async noteServerState(creds: SyncCredentials, ping: PingResult): Promise<void> {
    if (ping.state !== "active") {
      console.warn("[pairing] the server does not know this device");
      return;
    }
    const app = await this.apps.findByUrlAndUser(creds.odooUrl, creds.username);
    if (!app || app.authMode !== "apikey") return;
    await this.apps.setPairing(idOf(app), {
      ...pairingOf(app),
      keyExpiry: ping.keyExpiry ?? app.keyExpiry,
      reconfirmDeadline: ping.reconfirmDeadline ?? app.reconfirmDeadline,
    });
    if (ping.sync && (await this.apps.setServerSyncDefaults(idOf(app), ping.sync))) {
      this.onSyncDefaultsChanged?.();
    }
  }

  private async run(
    given: Application,
    opts: { interactive: boolean; force?: boolean }
  ): Promise<RenewOutcome> {
    const app = (await this.apps.findByUrlAndUser(given.url, given.username)) ?? given;
    const status = keyStatus(app, this.now());
    if (status === "password_mode") return "fresh";
    if (status === "revoked") return "revoked";
    if (status === "valid" && !opts.force) return "fresh";
    if (status === "needs_login" && !(opts.interactive && opts.force)) return "needs_login";
    if (status === "needs_code" && !opts.interactive) return "needs_code";
    if ((this.blockedUntil.get(configId(app)) ?? 0) > this.now().getTime()) return "rate_limited";

    try {
      if (status === "valid" || status === "renew_due") {
        try {
          return await this.store(app, await this.renewWithKey(app), "key");
        } catch (e) {
          if (!(e instanceof PairingError)) throw e;
          if (e.code !== "reconfirm_required" && e.code !== "key_invalid") throw e;
          if (e.code === "reconfirm_required" && !app.password) return "kept";
        }
      }
      return await this.renewWithPassword(app, opts.interactive);
    } catch (e) {
      return this.classify(app, e);
    }
  }

  private async renewWithKey(app: Application): Promise<PairCredentials> {
    const { phoneModel, appVersion } = await this.facts();
    return this.client.renew(
      app.url,
      { db: app.database, deviceUuid: app.deviceUuid, key: app.apiKey },
      { phoneModel, appVersion }
    );
  }

  /**
   * The password path: without a stored password the record needs a login.
   * A TOTP demand marks `needs_code` in the background; in front it asks
   * the code through `askCodeUntil`, and a cancel or one code too many
   * marks `needs_code` too.
   */
  private async renewWithPassword(app: Application, interactive: boolean): Promise<RenewOutcome> {
    if (!app.password) return this.mark(app, "needs_login");
    const { phoneModel, appVersion } = await this.facts();
    const account = { db: app.database, login: app.username, password: app.password };
    return askCodeUntil(
      interactive ? this.prompts : null,
      {
        title: t("pairing.prompt.renew_title"),
        server: serverIdentity(app.url, app.database, app.username),
        sendCode: (mfaType) => sendCodeAction(this.client, app.url, account, mfaType),
      },
      async (totpCode) => {
        const creds = await this.client.renew(
          app.url,
          { ...account, deviceUuid: app.deviceUuid, totpCode },
          { phoneModel, appVersion }
        );
        return this.store(app, creds, "password");
      },
      () => this.mark(app, "needs_code")
    );
  }

  /** Maps a failed exchange to its outcome and stores what it says about the record. */
  private async classify(app: Application, e: unknown): Promise<RenewOutcome> {
    if (e instanceof PairingError) {
      switch (e.code) {
        case "device_revoked":
        case "device_unknown":
          return this.mark(app, "revoked");
        case "rate_limited": {
          this.blockedUntil.set(configId(app), this.now().getTime() + retryAfterSeconds(e) * 1000);
          return "rate_limited";
        }
        case "credentials_invalid":
        case "mfa_unsupported":
        case "user_not_allowed":
          return this.mark(app, "needs_login");
      }
      console.warn(`[pairing] renewal refused: ${e.code}`);
      return "unreachable";
    }
    if (!(e instanceof ServerUnavailableError) && !(e instanceof ModuleAbsentError)) {
      console.warn("[pairing] renewal failed:", e instanceof Error ? e.name : typeof e);
    }
    return "unreachable";
  }

  /** Stores the renewed key, then tells `events` how it was renewed. */
  private async store(app: Application, creds: PairCredentials, via: "key" | "password"): Promise<RenewOutcome> {
    await this.apps.setPairing(idOf(app), {
      ...pairingOf(app),
      apiKey: creds.key,
      keyExpiry: creds.keyExpiry,
      reconfirmDeadline: creds.reconfirmDeadline,
      keyState: "",
    });
    this.events?.keyRenewed(idOf(app), via);
    return "renewed";
  }

  /** Stores the record's key state; a revocation the record did not hold yet is told to `events`. */
  private async mark(app: Application, state: Exclude<KeyState, "">): Promise<RenewOutcome> {
    await this.apps.setPairing(idOf(app), { ...pairingOf(app), keyState: state });
    if (state === "revoked" && app.keyState !== "revoked") this.events?.revoked(idOf(app));
    return state;
  }
}
