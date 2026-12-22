import { Application, ApplicationID, ApplicationPairing } from "../../models/application";
import { t } from "../../i18n";
import { BiometryUtils } from "../../utils/biometryUtils";
import { normalizeOdooUrl } from "../../utils/odooUrl";
import { assertUrlAllowed } from "../odoo/httpPolicy";
import type { AppService } from "../appService";
import type { SyncService } from "../syncService";
import { askCodeUntil, MAX_CODE_ATTEMPTS, sendCodeAction } from "./codePrompt";
import type { DeviceFacts } from "./deviceFacts";
import { idOf, pairingOf } from "./keyRenewalService";
import { keyStatus } from "./keyStatus";
import type { PairingClient } from "./pairingClient";
import { nativePairingHttp } from "./pairingHttp";
import { DeviceFields, PairingResponse, ServerUnavailableError } from "./pairingTypes";
import { parsePairingUri } from "./pairingUri";
import type { PromptService } from "./promptService";
import type { SecurityEventSink } from "../security/appEvents";
import { requireCleartextConsent, ServerIdentity, serverIdentity } from "./serverIdentity";
import { WebPasswordCheck } from "./webPasswordCheck";

export { pairingErrorText } from "./pairingErrorText";

/** Longest values the server accepts; longer ones are cut, never sent whole. */
const MAX_DEVICE_NAME = 64;
const MAX_PHONE_MODEL = 128;
const MAX_APP_VERSION = 32;
const MAX_HARDWARE_ID = 128;

/** What `login` needs besides the device facts. */
interface LoginRequest {
  db: string;
  login: string;
  password: string;
  deviceName?: string;
  deviceUuid?: string;
  /** The user confirmed sending to an http:// server. */
  cleartextConsented?: boolean;
}

/** The value cut to `max` characters; undefined when empty. */
function clip(value: string | undefined, max: number): string | undefined {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed.slice(0, max) : undefined;
}

/**
 * The pairing flows of the app: a QR claim, a login, the switch of a
 * password record to a key, and what the user does with a stored password.
 * A pairing ends in `storePairing`, which writes a key-mode record or
 * updates the matching one. Every write to a record's credentials runs
 * `onStored`, so services holding a copy of the records reload them.
 */
export class PairingService {
  /** Runs after each write to a record's credentials; set by the app. */
  onStored: (() => void) | null = null;
  /** Told of each pairing stored, for the security log; set by the app. */
  events: SecurityEventSink | null = null;

  /** Answer of `info` per `normalized url|database`, kept for the app's life. */
  private readonly support = new Map<string, Promise<boolean>>();

  constructor(
    private readonly client: PairingClient,
    private readonly apps: AppService,
    private readonly prompts: PromptService,
    private readonly sync: SyncService,
    private readonly facts: () => Promise<DeviceFacts>,
    private readonly webCheck: WebPasswordCheck = new WebPasswordCheck(nativePairingHttp)
  ) {}

  /**
   * Parses a scanned text and trades its code for a key. Sends the
   * `device_uuid` of the single key-mode record of the same server and
   * database, so the server re-pairs that device; none when zero or several
   * records match. Stores no password. Throws `InvalidPairingQrError`
   * before any request when the text is not a pairing URI. For an http://
   * server, where the one-time code goes and the API key comes back
   * unencrypted, the app-wide option is checked first (`InsecureHttpError`,
   * nothing asked); then `opts.confirmCleartext` is asked with the
   * server's identity, and anything but true throws
   * `CleartextNotConfirmedError` before any request.
   */
  async claimQr(
    text: string,
    opts: {
      deviceName?: string;
      confirmCleartext?: (server: ServerIdentity) => boolean | Promise<boolean>;
    } = {}
  ): Promise<Application> {
    const qr = parsePairingUri(text);
    assertUrlAllowed(normalizeOdooUrl(qr.url));
    const server = serverIdentity(qr.url, qr.db, "");
    const confirmed = !server.cleartext || (await opts.confirmCleartext?.(server)) === true;
    requireCleartextConsent(qr.url, confirmed);
    const res = await this.client.claim(qr.url, {
      db: qr.db,
      code: qr.code,
      ...(await this.deviceFields(opts.deviceName)),
      deviceUuid: await this.knownDeviceUuid(qr.url, qr.db),
    });
    return this.storePairing(res, { reachedUrl: qr.url, password: null });
  }

  /**
   * Pairs with a login and stores the password it was given. For an
   * http:// URL, throws `CleartextNotConfirmedError` before any request
   * unless `cleartextConfirmed`; the code prompt then carries that consent.
   */
  async loginPair(input: {
    url: string;
    db: string;
    login: string;
    password: string;
    deviceName?: string;
    cleartextConfirmed?: boolean;
  }): Promise<Application> {
    requireCleartextConsent(input.url, input.cleartextConfirmed);
    const existing = await this.apps.findByUrlAndUser(input.url, input.login);
    const res = await this.loginWithCode(input.url, {
      db: input.db,
      login: input.login,
      password: input.password,
      deviceName: input.deviceName,
      deviceUuid: existing?.deviceUuid || undefined,
      cleartextConsented: input.cleartextConfirmed,
    });
    return this.storePairing(res, { reachedUrl: input.url, password: input.password });
  }

  /**
   * Pairs a record with its stored password through `login`, sending the
   * record's own device uuid and name when it has them. Throws when the
   * record holds no password.
   */
  async switchToKey(app: Application): Promise<Application> {
    const current = await this.apps.getMatch(idOf(app));
    if (!current.password) throw new Error("no stored password to pair with");
    const res = await this.loginWithCode(current.url, {
      db: current.database,
      login: current.username,
      password: current.password,
      deviceName: current.deviceName || undefined,
      deviceUuid: current.deviceUuid || undefined,
    });
    return this.storePairing(res, { reachedUrl: current.url, password: null });
  }

  /**
   * Puts a record in password mode. The key fields stay, so `useKeyAgain`
   * can return to the key. Throws when no password is stored.
   */
  async usePassword(app: Application): Promise<void> {
    const current = await this.apps.getMatch(idOf(app));
    if (!current.password) throw new Error("no stored password to sign in with");
    await this.apps.setPairing(idOf(current), { ...pairingOf(current), authMode: "password" });
    this.onStored?.();
  }

  /**
   * Puts a record back in key mode when its key is `valid` or `renew_due`;
   * returns false, changing nothing, for an expired, revoked or blocked key.
   */
  async useKeyAgain(app: Application): Promise<boolean> {
    const current = await this.apps.getMatch(idOf(app));
    const status = keyStatus({ ...current, authMode: "apikey" }, new Date());
    if (status !== "valid" && status !== "renew_due") return false;
    await this.apps.setPairing(idOf(current), { ...pairingOf(current), authMode: "apikey" });
    this.onStored?.();
    return true;
  }

  /** Stores a password the caller has had accepted by Odoo. */
  async storeChatPassword(id: ApplicationID, password: string): Promise<void> {
    await this.apps.setPassword(idOf(id), password);
    this.onStored?.();
  }

  /**
   * Has Odoo's web login check `password` for the record, then stores it.
   * A 2FA user is asked the 6-digit code; a wrong code is asked again, up to
   * `MAX_CODE_ATTEMPTS` codes in all. An expired pre-session restarts the
   * login once. The password is stored only after Odoo accepts it; `refused`
   * and `cancelled` (prompt cancelled, codes used up, a second expiry)
   * store nothing. `ServerUnavailableError` propagates. For an http://
   * record, throws `CleartextNotConfirmedError` before any request unless
   * `opts.cleartextConfirmed`.
   */
  async checkAndStoreChatPassword(
    app: Application,
    password: string,
    opts: { cleartextConfirmed?: boolean } = {}
  ): Promise<"stored" | "refused" | "cancelled"> {
    requireCleartextConsent(app.url, opts.cleartextConfirmed);
    const codes = { asked: 0, error: undefined as string | undefined };
    for (let run = 0; run < 2; run++) {
      const res = await this.webCheck.login(app.url, app.database, app.username, password);
      if (res.kind === "refused") return "refused";
      const outcome =
        res.kind === "ok"
          ? "ok"
          : await this.answerWebTotp(app, res.preSessionId, codes, opts.cleartextConfirmed);
      if (outcome === "ok") {
        await this.storeChatPassword(app, password);
        return "stored";
      }
      if (outcome === "cancelled") return "cancelled";
    }
    return "cancelled";
  }

  /**
   * Empties the stored password of a key-mode record and drops its password
   * session. Throws in password mode, where the password is the only
   * credential.
   */
  async forgetPassword(app: Application): Promise<void> {
    const current = await this.apps.getMatch(idOf(app));
    if (current.authMode !== "apikey") {
      throw new Error("password mode: the password is the only credential");
    }
    await this.apps.setPassword(idOf(current), "");
    await this.sync.forgetSession({ odooUrl: current.url, username: current.username, database: current.database });
    this.onStored?.();
  }

  /**
   * Returns the stored password once the phone's own lock is passed; a
   * phone without a lock, or a cancelled unlock, gets no password.
   */
  async revealPassword(
    app: Application
  ): Promise<{ password: string } | { refused: "no_lock" | "failed" }> {
    const unlock = await BiometryUtils.unlockWithDeviceCredential(t("pairing.reveal_reason"));
    if (unlock !== "ok") return { refused: unlock };
    const current = await this.apps.getMatch(idOf(app));
    return { password: current.password };
  }

  /**
   * True when the server's `info` route answers for this database. An
   * answer, or a module found absent, is kept for the app's life; an
   * unreachable server gives false and is asked again next time.
   */
  supportsPairing(app: Pick<Application, "url" | "database">): Promise<boolean> {
    const id = `${normalizeOdooUrl(app.url)}|${app.database}`;
    const cached = this.support.get(id);
    if (cached) return cached;
    const probe = this.client.info(app.url, app.database || undefined).then(
      () => true,
      (e: unknown) => {
        if (e instanceof ServerUnavailableError) this.support.delete(id);
        return false;
      }
    );
    this.support.set(id, probe);
    return probe;
  }

  /**
   * Writes a pairing response to the record of `reachedUrl` and the
   * returned username, matched by normalized URL. A new record takes every
   * field of the payload, the URL the server was reached with, key mode and
   * `opts.password ?? ""`, and follows Odoo's sync settings. An existing
   * record keeps its URL; its credentials, device and ntfy fields (the
   * topic belongs to this device), database and Odoo version are replaced,
   * and its password only when `opts.password` is not null. Its sync
   * settings take the pairing's when it follows Odoo, and stay when they
   * are a choice made on the phone (syncPrefsLocal); either way the server
   * values are stored (AppService.setServerSyncDefaults). `events` is told
   * once the record is written, a re-pairing when the record held a device
   * uuid, which only an earlier pairing stores; a password-mode record
   * paired for the first time is a pairing.
   */
  async storePairing(
    res: PairingResponse,
    opts: { reachedUrl: string; password: string | null }
  ): Promise<Application> {
    const a = res.application;
    const c = res.credentials;
    const pairing: ApplicationPairing = {
      authMode: "apikey",
      uid: c.uid,
      apiKey: c.key,
      keyExpiry: c.keyExpiry,
      reconfirmDeadline: c.reconfirmDeadline,
      deviceUuid: a.deviceUuid,
      deviceName: a.deviceName,
      keyState: "",
    };
    const fromServer = {
      database: a.database,
      odooVersion: a.odooVersion,
      ntfyUrl: a.ntfyUrl,
      ntfyTopic: a.ntfyTopic,
      ntfyToken: a.ntfyToken,
    };
    const existing = await this.apps.findByUrlAndUser(opts.reachedUrl, a.username);
    let app: Application;
    if (existing) {
      app = {
        ...existing,
        ...fromServer,
        ...pairing,
        ...(existing.syncPrefsLocal ? {} : { autoSync: a.autoSync, pollIntervalMinutes: a.pollIntervalMinutes }),
        serverAutoSync: a.serverSync.autoSync,
        serverPollIntervalMinutes: a.serverSync.pollIntervalMinutes,
        password: opts.password ?? existing.password,
      };
      await this.apps.edit(idOf(existing), app);
      await this.apps.setServerSyncDefaults(idOf(app), a.serverSync);
    } else {
      app = {
        url: opts.reachedUrl,
        username: a.username,
        password: opts.password ?? "",
        autoSync: a.autoSync,
        pollIntervalMinutes: a.pollIntervalMinutes,
        syncPrefsLocal: false,
        serverAutoSync: a.serverSync.autoSync,
        serverPollIntervalMinutes: a.serverSync.pollIntervalMinutes,
        ...fromServer,
        ...pairing,
      };
      await this.apps.add(app);
    }
    this.events?.paired(idOf(app), !!existing?.deviceUuid);
    this.onStored?.();
    return app;
  }

  /**
   * Asks codes for the pre-session until Odoo accepts one, the pre-session
   * expires, or `codes.asked` reaches `MAX_CODE_ATTEMPTS`. `codes` is
   * shared across a restarted login, so the limit counts every code; the
   * "code refused" text follows a refused code only. The prompt names the
   * record's server, database and login.
   */
  private async answerWebTotp(
    app: Application,
    preSessionId: string,
    codes: { asked: number; error: string | undefined },
    cleartextConsented: boolean | undefined
  ): Promise<"ok" | "expired" | "cancelled"> {
    while (codes.asked < MAX_CODE_ATTEMPTS) {
      const code = await this.prompts.ask({
        kind: "totp",
        title: t("pairing.chat_password.code_title"),
        message: t("pairing.chat_password.code_message"),
        server: serverIdentity(app.url, app.database, app.username),
        cleartextConsented,
        error: codes.error,
      });
      if (code === null) return "cancelled";
      codes.asked++;
      const result = await this.webCheck.completeTotp(app.url, preSessionId, code);
      if (result !== "refused") {
        codes.error = undefined;
        return result;
      }
      codes.error = t("pairing.chat_password.code_refused");
    }
    return "cancelled";
  }

  /** The device facts and the given name, each cut to the server's limit. */
  private async deviceFields(deviceName?: string): Promise<DeviceFields> {
    const f = await this.facts();
    return {
      deviceName: clip(deviceName, MAX_DEVICE_NAME),
      phoneModel: clip(f.phoneModel, MAX_PHONE_MODEL),
      appVersion: clip(f.appVersion, MAX_APP_VERSION),
      hardwareId: clip(f.hardwareId, MAX_HARDWARE_ID),
    };
  }

  /** The device uuid of the single key-mode record of this server and database. */
  private async knownDeviceUuid(url: string, db: string): Promise<string | undefined> {
    const target = normalizeOdooUrl(url);
    const matches = (await this.apps.getApps()).filter(
      (app) =>
        app.authMode === "apikey" &&
        app.deviceUuid !== "" &&
        app.database === db &&
        normalizeOdooUrl(app.url) === target
    );
    return matches.length === 1 ? matches[0].deviceUuid : undefined;
  }

  /**
   * Runs `login` and answers a TOTP demand through `askCodeUntil`, as the
   * renewal does. A cancel, or one code too many, throws the last
   * `PairingError`.
   */
  private async loginWithCode(url: string, req: LoginRequest): Promise<PairingResponse> {
    const fields = { ...(await this.deviceFields(req.deviceName)), deviceUuid: req.deviceUuid };
    const account = { db: req.db, login: req.login, password: req.password };
    return askCodeUntil(
      this.prompts,
      {
        title: t("pairing.prompt.pair_title"),
        server: serverIdentity(url, req.db, req.login),
        cleartextConsented: req.cleartextConsented,
        sendCode: (mfaType) => sendCodeAction(this.client, url, account, mfaType),
      },
      (totpCode) => this.client.login(url, { ...account, totpCode, ...fields }),
      async (e) => {
        throw e;
      }
    );
  }
}
