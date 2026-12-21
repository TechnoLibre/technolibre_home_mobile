import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { BiometricAuth } from "@aparajita/capacitor-biometric-auth";
import { Application, PASSWORD_MODE } from "../models/application";
import { AppService } from "../services/appService";
import { DatabaseService } from "../services/databaseService";
import { SyncService, syncSessionKey } from "../services/syncService";
import { InsecureHttpError, setHttpAllowed } from "../services/odoo/httpPolicy";
import type { PairingClient } from "../services/pairing/pairingClient";
import type { PromptRequest, PromptService } from "../services/pairing/promptService";
import {
  ModuleAbsentError,
  PairingError,
  PairingErrorCode,
  PairingResponse,
  ServerUnavailableError,
} from "../services/pairing/pairingTypes";
import { InvalidPairingQrError } from "../services/pairing/pairingUri";
import { PairingService, pairingErrorText } from "../services/pairing/pairingService";
import type { WebPasswordCheck } from "../services/pairing/webPasswordCheck";
import { CleartextNotConfirmedError } from "../services/pairing/serverIdentity";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";

const URL = "https://odoo.example.org";
const LOGIN = "pair_a@example.org";
const PASSWORD = "Pair-A-example-1";
const KEY = "0123456789abcdef0123456789abcdef01234567";
const DEVICE_UUID = "3f0c2a8e-6d1b-4c55-9a47-0b5e2d7c9f10";
const QR =
  "erplibre://pair?v=1&url=https%3A%2F%2Fodoo.example.org&db=demo_db" +
  "&code=CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC&exp=1796385600";
const HTTP_URL = "http://odoo.example.org:8069";

/** Sets the app-wide « allow http » option (httpPolicy) over an in-memory localStorage. */
function httpOption(allowed: boolean): void {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
  setHttpAllowed(allowed);
}

afterEach(() => {
  vi.unstubAllGlobals();
});
const HTTP_QR =
  "erplibre://pair?v=1&url=http%3A%2F%2Fodoo.example.org%3A8069&db=demo_db" +
  "&code=CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC&exp=1796385600";
const SERVER = { host: "odoo.example.org", database: "demo_db", login: LOGIN, cleartext: false };
const FACTS = { phoneModel: "Example Phone", appVersion: "1.2.3", hardwareId: "hw-example-1" };

/** The pairing response of the HTTP contract, decoded. */
function response(): PairingResponse {
  return {
    application: {
      url: URL,
      database: "demo_db",
      username: LOGIN,
      odooVersion: "18.0",
      deviceUuid: DEVICE_UUID,
      deviceName: "Test phone",
      autoSync: false,
      pollIntervalMinutes: 5,
      serverSync: { autoSync: false, pollIntervalMinutes: 5 },
      ntfyUrl: "",
      ntfyTopic: "erplibre-q8Zt0bWc3Jm1xYr5Lp2N4a",
      ntfyToken: "",
    },
    credentials: {
      uid: 7,
      key: KEY,
      keyExpiry: "2027-01-03T12:00:00Z",
      reconfirmDeadline: "2027-03-04T12:00:00Z",
    },
  };
}

function record(over: Partial<Application> = {}): Application {
  return {
    url: URL,
    username: LOGIN,
    password: PASSWORD,
    database: "demo_db",
    odooVersion: "18.0",
    autoSync: false,
    pollIntervalMinutes: 5,
    ntfyUrl: "",
    ntfyTopic: "",
    ntfyToken: "",
    ...PASSWORD_MODE,
    ...over,
  };
}

function keyRecord(over: Partial<Application> = {}): Application {
  return record({
    authMode: "apikey",
    uid: 7,
    apiKey: KEY,
    keyExpiry: "2099-01-01T00:00:00Z",
    reconfirmDeadline: "2099-03-01T00:00:00Z",
    deviceUuid: DEVICE_UUID,
    deviceName: "Test phone",
    ...over,
  });
}

function fakeClient() {
  return {
    claim: vi.fn<PairingClient["claim"]>(async () => response()),
    login: vi.fn<PairingClient["login"]>(async () => response()),
    info: vi.fn(),
    mailCode: vi.fn(async () => {}),
  };
}

function fakePrompts(answer: (req: PromptRequest) => Promise<string | null> = async () => null) {
  return { ask: vi.fn(answer) };
}

describe("PairingService", () => {
  let apps: AppService;
  let sync: SyncService;
  let client: ReturnType<typeof fakeClient>;
  let prompts: ReturnType<typeof fakePrompts>;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    (BiometricAuth as any)._reset();
    const db = new DatabaseService();
    await db.initialize();
    apps = new AppService(db);
    sync = new SyncService(db);
    client = fakeClient();
    prompts = fakePrompts();
  });

  function service(): PairingService {
    return new PairingService(
      client as unknown as PairingClient,
      apps,
      prompts as unknown as PromptService,
      sync,
      async () => FACTS
    );
  }

  async function stored(): Promise<Application> {
    const found = await apps.findByUrlAndUser(URL, LOGIN);
    expect(found).not.toBeNull();
    return found!;
  }

  it("claim stores a key-mode record without a password", async () => {
    const svc = service();
    const onStored = vi.fn();
    svc.onStored = onStored;
    await svc.claimQr(QR);

    expect(client.claim).toHaveBeenCalledWith(URL, expect.objectContaining({
      db: "demo_db",
      code: "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC",
    }));
    expect(await stored()).toEqual({
      url: URL,
      username: LOGIN,
      password: "",
      database: "demo_db",
      odooVersion: "18.0",
      autoSync: false,
      pollIntervalMinutes: 5,
      ntfyUrl: "",
      ntfyTopic: "erplibre-q8Zt0bWc3Jm1xYr5Lp2N4a",
      ntfyToken: "",
      authMode: "apikey",
      uid: 7,
      apiKey: KEY,
      keyExpiry: "2027-01-03T12:00:00Z",
      reconfirmDeadline: "2027-03-04T12:00:00Z",
      deviceUuid: DEVICE_UUID,
      deviceName: "Test phone",
      keyState: "",
      syncPrefsLocal: false,
      serverAutoSync: false,
      serverPollIntervalMinutes: 5,
    });
    expect(onStored).toHaveBeenCalledTimes(1);
  });

  it("login stores the password it was given", async () => {
    await service().loginPair({ url: URL, db: "demo_db", login: LOGIN, password: PASSWORD });
    const app = await stored();
    expect(app.password).toBe(PASSWORD);
    expect(app.authMode).toBe("apikey");
    expect(app.apiKey).toBe(KEY);
  });

  it("pairing an existing record keeps the sync settings chosen on the phone and replaces ntfy", async () => {
    await apps.add(record({ autoSync: true, pollIntervalMinutes: 15, ntfyTopic: "old-topic", syncPrefsLocal: true }));
    await service().claimQr(QR);
    const app = await stored();
    expect((await apps.getApps()).length).toBe(1);
    expect(app.autoSync).toBe(true);
    expect(app.pollIntervalMinutes).toBe(15);
    expect(app.syncPrefsLocal).toBe(true);
    expect([app.serverAutoSync, app.serverPollIntervalMinutes]).toEqual([false, 5]);
    expect(app.ntfyTopic).toBe("erplibre-q8Zt0bWc3Jm1xYr5Lp2N4a");
    expect(app.authMode).toBe("apikey");
    expect(app.password).toBe(PASSWORD);
  });

  it("pairing an existing record that follows Odoo takes the pairing's sync settings", async () => {
    await apps.add(record({ autoSync: true, pollIntervalMinutes: 5 }));
    client.claim.mockResolvedValue({
      ...response(),
      application: {
        ...response().application,
        autoSync: true,
        pollIntervalMinutes: 15,
        serverSync: { autoSync: true, pollIntervalMinutes: 15 },
      },
    });
    const returned = await service().claimQr(QR);
    const app = await stored();
    expect([app.autoSync, Number(app.pollIntervalMinutes), app.syncPrefsLocal]).toEqual([true, 15, false]);
    expect([app.serverAutoSync, app.serverPollIntervalMinutes]).toEqual([true, 15]);
    expect([returned.autoSync, returned.pollIntervalMinutes]).toEqual([true, 15]);
  });

  it("claim sends the device uuid of the single matching record", async () => {
    await apps.add(keyRecord({ url: `${URL}/`, username: "other@example.org" }));
    await service().claimQr(QR);
    expect(client.claim.mock.calls[0][1]).toMatchObject({ deviceUuid: DEVICE_UUID });
  });

  it("claim sends no device uuid when two records match", async () => {
    await apps.add(keyRecord({ username: "other@example.org" }));
    await apps.add(keyRecord({ username: "third@example.org",
      deviceUuid: "00000000-0000-4000-8000-000000000002" }));
    await service().claimQr(QR);
    expect(client.claim.mock.calls[0][1].deviceUuid).toBeUndefined();
  });

  it("claim over https asks no cleartext confirmation", async () => {
    const confirm = vi.fn(() => true);
    await service().claimQr(QR, { confirmCleartext: confirm });
    expect(confirm).not.toHaveBeenCalled();
    expect(client.claim).toHaveBeenCalledTimes(1);
  });

  it("claim over http refused by the app-wide option asks nothing and sends nothing", async () => {
    httpOption(false);
    const confirm = vi.fn(() => true);
    await expect(service().claimQr(HTTP_QR, { confirmCleartext: confirm })).rejects.toBeInstanceOf(InsecureHttpError);
    expect(confirm).not.toHaveBeenCalled();
    expect(client.claim).not.toHaveBeenCalled();
  });

  it("claim over an allowed http server sends the code only once the user confirms", async () => {
    httpOption(true);
    const refuse = vi.fn(async () => false);
    await expect(service().claimQr(HTTP_QR, { confirmCleartext: refuse }))
      .rejects.toBeInstanceOf(CleartextNotConfirmedError);
    expect(refuse).toHaveBeenCalledWith({ host: "odoo.example.org:8069", database: "demo_db", login: "", cleartext: true });
    await expect(service().claimQr(HTTP_QR)).rejects.toBeInstanceOf(CleartextNotConfirmedError);
    expect(client.claim).not.toHaveBeenCalled();
    expect(await apps.getApps()).toEqual([]);

    await service().claimQr(HTTP_QR, { confirmCleartext: () => true });
    expect(client.claim).toHaveBeenCalledWith(HTTP_URL, expect.objectContaining({ db: "demo_db" }));
  });

  it("login sends hardware_id, phone_model, app_version, device_name", async () => {
    const longName = "n".repeat(70);
    await service().loginPair({
      url: URL, db: "demo_db", login: LOGIN, password: PASSWORD, deviceName: longName,
    });
    expect(client.login.mock.calls[0][1]).toMatchObject({
      db: "demo_db",
      login: LOGIN,
      password: PASSWORD,
      hardwareId: "hw-example-1",
      phoneModel: "Example Phone",
      appVersion: "1.2.3",
      deviceName: "n".repeat(64),
    });
  });

  it("login asks the code like the renewal and resends it", async () => {
    client.login.mockImplementationOnce(async () => {
      throw new PairingError("totp_required", 401, { mfaType: "totp" });
    });
    prompts = fakePrompts(async () => "123456");
    await service().loginPair({ url: URL, db: "demo_db", login: LOGIN, password: PASSWORD });
    expect(prompts.ask).toHaveBeenCalledTimes(1);
    expect(prompts.ask.mock.calls[0][0]).toMatchObject({
      kind: "totp",
      sendCode: undefined,
      server: SERVER,
    });
    expect(client.login.mock.calls[1][1]).toMatchObject({ totpCode: "123456" });
    expect((await stored()).authMode).toBe("apikey");
  });

  it("login over http is refused while the app-wide option refuses http, confirmed or not", async () => {
    httpOption(false);
    const input = { url: HTTP_URL, db: "demo_db", login: LOGIN, password: PASSWORD };
    await expect(service().loginPair(input)).rejects.toBeInstanceOf(InsecureHttpError);
    await expect(service().loginPair({ ...input, cleartextConfirmed: true }))
      .rejects.toBeInstanceOf(InsecureHttpError);
    expect(client.login).not.toHaveBeenCalled();
    expect(client.info).not.toHaveBeenCalled();
    expect(pairingErrorText(new InsecureHttpError("refused"))).toBe(fr["pairing.cleartext.blocked"]);
    expect(await apps.getApps()).toEqual([]);
  });

  it("login over http sends nothing until the user confirms cleartext", async () => {
    httpOption(true);
    const input = { url: HTTP_URL, db: "demo_db", login: LOGIN, password: PASSWORD };
    await expect(service().loginPair(input)).rejects.toBeInstanceOf(CleartextNotConfirmedError);
    await expect(service().loginPair({ ...input, cleartextConfirmed: false }))
      .rejects.toBeInstanceOf(CleartextNotConfirmedError);
    expect(client.login).not.toHaveBeenCalled();
    expect(client.info).not.toHaveBeenCalled();
    expect(client.mailCode).not.toHaveBeenCalled();
    expect(await apps.getApps()).toEqual([]);
  });

  it("confirmed login over http carries the consent into the code prompt", async () => {
    httpOption(true);
    client.login.mockImplementationOnce(async () => {
      throw new PairingError("totp_required", 401, { mfaType: "totp" });
    });
    prompts = fakePrompts(async () => "123456");
    await service().loginPair({
      url: HTTP_URL, db: "demo_db", login: LOGIN, password: PASSWORD, cleartextConfirmed: true,
    });
    expect(client.login).toHaveBeenCalledTimes(2);
    expect(prompts.ask.mock.calls[0][0]).toMatchObject({
      server: { host: "odoo.example.org:8069", database: "demo_db", login: LOGIN, cleartext: true },
      cleartextConsented: true,
    });
  });

  it("login throws the TOTP demand when the code prompt is cancelled", async () => {
    const demand = new PairingError("totp_required", 401, { mfaType: "totp" });
    client.login.mockRejectedValue(demand);
    await expect(
      service().loginPair({ url: URL, db: "demo_db", login: LOGIN, password: PASSWORD })
    ).rejects.toBe(demand);
    expect(client.login).toHaveBeenCalledTimes(1);
    expect(await apps.findByUrlAndUser(URL, LOGIN)).toBeNull();
  });

  it("login gives up after 3 wrong codes", async () => {
    client.login
      .mockRejectedValueOnce(new PairingError("totp_required", 401, { mfaType: "totp" }))
      .mockRejectedValue(new PairingError("totp_invalid", 401));
    prompts = fakePrompts(async () => "123456");
    await expect(
      service().loginPair({ url: URL, db: "demo_db", login: LOGIN, password: PASSWORD })
    ).rejects.toMatchObject({ code: "totp_invalid" });
    expect(prompts.ask).toHaveBeenCalledTimes(3);
    expect(client.login).toHaveBeenCalledTimes(4);
  });

  it("login offers Send me a code for an email 2FA", async () => {
    client.info.mockResolvedValue({
      database: "demo_db",
      features: { qr: true, login: true, totpMail: true },
      keyLifetimeDays: 30,
      reconfirmDays: 90,
    });
    client.login.mockRejectedValueOnce(
      new PairingError("totp_required", 401, { mfaType: "totp_mail" })
    );
    prompts = fakePrompts(async (req) => {
      await req.sendCode!();
      return "123456";
    });
    await service().loginPair({ url: URL, db: "demo_db", login: LOGIN, password: PASSWORD });
    expect(client.info).toHaveBeenCalledWith(URL, "demo_db");
    expect(client.mailCode).toHaveBeenCalledWith(URL, {
      db: "demo_db",
      login: LOGIN,
      password: PASSWORD,
    });
  });

  it("switchToKey sends the record's device uuid and keeps its password", async () => {
    await apps.add(record({ deviceUuid: DEVICE_UUID }));
    await service().switchToKey(await stored());
    expect(client.login.mock.calls[0][1]).toMatchObject({
      login: LOGIN, password: PASSWORD, deviceUuid: DEVICE_UUID, hardwareId: "hw-example-1",
    });
    const app = await stored();
    expect(app.authMode).toBe("apikey");
    expect(app.password).toBe(PASSWORD);
  });

  it("storeChatPassword stores the password of the record", async () => {
    await service().claimQr(QR);
    await service().storeChatPassword({ url: URL, username: LOGIN }, PASSWORD);
    expect((await stored()).password).toBe(PASSWORD);
  });

  it("forgetPassword empties the password and drops the session", async () => {
    await apps.add(keyRecord());
    const sessionKey = syncSessionKey({ odooUrl: URL, username: LOGIN, password: "", database: "demo_db" });
    await SecureStoragePlugin.set({ key: sessionKey, value: "{\"sessionId\":\"s-example\"}" });

    await service().forgetPassword(await stored());

    expect((await stored()).password).toBe("");
    expect(SecureStoragePlugin._store.has(sessionKey)).toBe(false);
  });

  it("forgetPassword asks Odoo to end the session, and forgets it even when Odoo fails", async () => {
    await apps.add(keyRecord());
    const sessionKey = syncSessionKey({ odooUrl: URL, username: LOGIN, password: "", database: "demo_db" });
    const session = JSON.stringify({ sessionId: "s-example", odooMajorVersion: 18, createdAt: new Date().toISOString() });
    await SecureStoragePlugin.set({ key: sessionKey, value: session });
    const fetchMock = vi.fn(async () => {
      throw new Error("unreachable");
    });
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await service().forgetPassword(await stored());
    await new Promise((r) => setTimeout(r, 0));
    warn.mockRestore();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toBe(`${URL}/web/session/destroy`);
    expect(init.headers.Cookie).toBe("session_id=s-example");
    expect(SecureStoragePlugin._store.has(sessionKey)).toBe(false);
    expect((await stored()).password).toBe("");
  });

  it("forgetPassword refuses in password mode", async () => {
    await apps.add(record());
    await expect(service().forgetPassword(await stored())).rejects.toThrow();
    expect((await stored()).password).toBe(PASSWORD);
  });

  it("usePassword switches to password mode and keeps the key", async () => {
    await apps.add(keyRecord());
    await service().usePassword(await stored());
    const app = await stored();
    expect(app.authMode).toBe("password");
    expect(app.apiKey).toBe(KEY);
  });

  it("usePassword refuses without a stored password", async () => {
    await apps.add(keyRecord({ password: "" }));
    await expect(service().usePassword(await stored())).rejects.toThrow();
    expect((await stored()).authMode).toBe("apikey");
  });

  it("revealPassword refuses without a phone lock", async () => {
    await apps.add(keyRecord());
    (BiometricAuth as any)._setDeviceIsSecure(false);
    const out = await service().revealPassword(await stored());
    expect(out).toEqual({ refused: "no_lock" });
    expect(JSON.stringify(out)).not.toContain(PASSWORD);
  });

  it("revealPassword gives the password once the phone is unlocked", async () => {
    await apps.add(keyRecord());
    expect(await service().revealPassword(await stored())).toEqual({ password: PASSWORD });
  });

  it("useKeyAgain refuses an expired key", async () => {
    await apps.add(keyRecord({ authMode: "password", keyExpiry: "2020-01-01T00:00:00Z" }));
    expect(await service().useKeyAgain(await stored())).toBe(false);
    expect((await stored()).authMode).toBe("password");
  });

  it("useKeyAgain returns to a valid key", async () => {
    await apps.add(keyRecord({ authMode: "password" }));
    expect(await service().useKeyAgain(await stored())).toBe(true);
    expect((await stored()).authMode).toBe("apikey");
  });

  it("a record moved to another server cannot go back to its key", async () => {
    await apps.add(keyRecord());
    await service().usePassword(await stored());
    const moved = "https://other.example.net";
    await apps.edit({ url: URL, username: LOGIN }, { ...(await stored()), url: moved });

    const app = (await apps.findByUrlAndUser(moved, LOGIN))!;
    expect(app.apiKey).toBe("");
    expect(app.password).toBe(PASSWORD);
    expect(await service().useKeyAgain(app)).toBe(false);
    expect((await apps.findByUrlAndUser(moved, LOGIN))!.authMode).toBe("password");
  });

  it("supportsPairing asks info once per server and database", async () => {
    client.info.mockResolvedValue({ database: "demo_db" });
    const svc = service();
    expect(await svc.supportsPairing({ url: URL, database: "demo_db" })).toBe(true);
    expect(await svc.supportsPairing({ url: `${URL}/`, database: "demo_db" })).toBe(true);
    expect(client.info).toHaveBeenCalledTimes(1);

    client.info.mockRejectedValue(new ModuleAbsentError());
    expect(await svc.supportsPairing({ url: URL, database: "other_db" })).toBe(false);
  });

  it("supportsPairing asks again after an unreachable server", async () => {
    client.info.mockRejectedValueOnce(new ServerUnavailableError());
    client.info.mockResolvedValueOnce({ database: "demo_db" });
    const svc = service();
    expect(await svc.supportsPairing({ url: URL, database: "demo_db" })).toBe(false);
    expect(await svc.supportsPairing({ url: URL, database: "demo_db" })).toBe(true);
  });
});

describe("chat password after a scan", () => {
  let apps: AppService;
  let prompts: ReturnType<typeof fakePrompts>;
  let web: {
    login: ReturnType<typeof vi.fn>;
    completeTotp: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    (BiometricAuth as any)._reset();
    const db = new DatabaseService();
    await db.initialize();
    apps = new AppService(db);
    prompts = fakePrompts(async () => "123456");
    web = {
      login: vi.fn(async () => ({ kind: "ok" })),
      completeTotp: vi.fn(async () => "ok"),
    };
  });

  /** The service and the record a QR claim stored, without a password. */
  async function claimed(qr: string = QR): Promise<{ svc: PairingService; app: Application }> {
    const svc = new PairingService(
      fakeClient() as unknown as PairingClient,
      apps,
      prompts as unknown as PromptService,
      new SyncService(new DatabaseService()),
      async () => FACTS,
      web as unknown as WebPasswordCheck
    );
    const app = await svc.claimQr(qr, { confirmCleartext: () => true });
    expect(app.password).toBe("");
    return { svc, app };
  }

  async function password(): Promise<string> {
    return (await apps.findByUrlAndUser(URL, LOGIN))!.password;
  }

  it("accepted chat password is stored", async () => {
    const { svc, app } = await claimed();
    expect(await svc.checkAndStoreChatPassword(app, PASSWORD)).toBe("stored");
    expect(web.login).toHaveBeenCalledWith(URL, "demo_db", LOGIN, PASSWORD);
    expect(await password()).toBe(PASSWORD);
  });

  it("refused chat password is never stored", async () => {
    web.login.mockResolvedValue({ kind: "refused" });
    const { svc, app } = await claimed();
    expect(await svc.checkAndStoreChatPassword(app, PASSWORD)).toBe("refused");
    expect(prompts.ask).not.toHaveBeenCalled();
    expect(await password()).toBe("");
  });

  it("2FA: code asked, then stored", async () => {
    web.login.mockResolvedValue({ kind: "totp", preSessionId: "pre-example-1" });
    let release!: () => void;
    web.completeTotp.mockImplementation(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return "ok";
    });
    const { svc, app } = await claimed();
    const outcome = svc.checkAndStoreChatPassword(app, PASSWORD);
    await vi.waitFor(() => expect(web.completeTotp).toHaveBeenCalled());
    expect(await password()).toBe("");
    release();
    expect(await outcome).toBe("stored");
    expect(prompts.ask).toHaveBeenCalledTimes(1);
    expect(prompts.ask.mock.calls[0][0]).toMatchObject({
      kind: "totp",
      title: fr["pairing.chat_password.code_title"],
      message: fr["pairing.chat_password.code_message"],
      server: SERVER,
      error: undefined,
    });
    expect(web.completeTotp).toHaveBeenCalledWith(URL, "pre-example-1", "123456");
    expect(await password()).toBe(PASSWORD);
  });

  it("wrong code re-asked at most 3 times, nothing stored", async () => {
    web.login.mockResolvedValue({ kind: "totp", preSessionId: "pre-example-1" });
    web.completeTotp.mockResolvedValue("refused");
    const { svc, app } = await claimed();
    expect(await svc.checkAndStoreChatPassword(app, PASSWORD)).toBe("cancelled");
    expect(prompts.ask).toHaveBeenCalledTimes(3);
    expect(web.completeTotp).toHaveBeenCalledTimes(3);
    expect(prompts.ask.mock.calls[1][0].error).toBe(fr["pairing.chat_password.code_refused"]);
    expect(prompts.ask.mock.calls[2][0].error).toBe(fr["pairing.chat_password.code_refused"]);
    expect(await password()).toBe("");
  });

  it("expired pre-session restarts the login once", async () => {
    web.login
      .mockResolvedValueOnce({ kind: "totp", preSessionId: "pre-example-1" })
      .mockResolvedValueOnce({ kind: "totp", preSessionId: "pre-example-2" });
    web.completeTotp.mockResolvedValueOnce("expired").mockResolvedValueOnce("ok");
    const { svc, app } = await claimed();
    expect(await svc.checkAndStoreChatPassword(app, PASSWORD)).toBe("stored");
    expect(web.login).toHaveBeenCalledTimes(2);
    expect(web.completeTotp).toHaveBeenLastCalledWith(URL, "pre-example-2", "123456");
    expect(await password()).toBe(PASSWORD);
  });

  it("a second expiry gives up without storing", async () => {
    web.login.mockResolvedValue({ kind: "totp", preSessionId: "pre-example-1" });
    web.completeTotp.mockResolvedValue("expired");
    const { svc, app } = await claimed();
    expect(await svc.checkAndStoreChatPassword(app, PASSWORD)).toBe("cancelled");
    expect(web.login).toHaveBeenCalledTimes(2);
    expect(await password()).toBe("");
  });

  it("cancelled code prompt stores nothing", async () => {
    web.login.mockResolvedValue({ kind: "totp", preSessionId: "pre-example-1" });
    prompts.ask.mockResolvedValue(null);
    const { svc, app } = await claimed();
    expect(await svc.checkAndStoreChatPassword(app, PASSWORD)).toBe("cancelled");
    expect(web.completeTotp).not.toHaveBeenCalled();
    expect(await password()).toBe("");
  });

  it("an http server refused by the app-wide option gets no password, confirmed or not", async () => {
    httpOption(true);
    const { svc, app } = await claimed(HTTP_QR);
    // Paired while http was allowed, then the option turned off
    setHttpAllowed(false);
    await expect(svc.checkAndStoreChatPassword(app, PASSWORD, { cleartextConfirmed: true }))
      .rejects.toBeInstanceOf(InsecureHttpError);
    expect(web.login).not.toHaveBeenCalled();
    expect((await apps.findByUrlAndUser(HTTP_URL, LOGIN))!.password).toBe("");
  });

  it("an http server gets no password until the user confirms cleartext", async () => {
    httpOption(true);
    const { svc, app } = await claimed(HTTP_QR);
    expect(app.url).toBe(HTTP_URL);
    await expect(svc.checkAndStoreChatPassword(app, PASSWORD))
      .rejects.toBeInstanceOf(CleartextNotConfirmedError);
    await expect(svc.checkAndStoreChatPassword(app, PASSWORD, { cleartextConfirmed: false }))
      .rejects.toBeInstanceOf(CleartextNotConfirmedError);
    expect(web.login).not.toHaveBeenCalled();
    expect(web.completeTotp).not.toHaveBeenCalled();
    expect((await apps.findByUrlAndUser(HTTP_URL, LOGIN))!.password).toBe("");
  });

  it("a confirmed http check names the server in its code prompt", async () => {
    httpOption(true);
    web.login.mockResolvedValue({ kind: "totp", preSessionId: "pre-example-1" });
    const { svc, app } = await claimed(HTTP_QR);
    expect(await svc.checkAndStoreChatPassword(app, PASSWORD, { cleartextConfirmed: true }))
      .toBe("stored");
    expect(web.login).toHaveBeenCalledWith(HTTP_URL, "demo_db", LOGIN, PASSWORD);
    expect(prompts.ask.mock.calls[0][0]).toMatchObject({
      server: { host: "odoo.example.org:8069", database: "demo_db", login: LOGIN, cleartext: true },
      cleartextConsented: true,
    });
  });

  it("unreachable server stores nothing", async () => {
    web.login.mockRejectedValue(new ServerUnavailableError());
    const { svc, app } = await claimed();
    await expect(svc.checkAndStoreChatPassword(app, PASSWORD))
      .rejects.toBeInstanceOf(ServerUnavailableError);
    expect(await password()).toBe("");
  });
});

describe("pairingErrorText", () => {
  const CODES: PairingErrorCode[] = [
    "bad_request",
    "database_mismatch",
    "code_invalid",
    "credentials_invalid",
    "totp_required",
    "totp_invalid",
    "mfa_unsupported",
    "user_not_allowed",
    "hardware_blocked",
    "device_unknown",
    "device_revoked",
    "key_invalid",
    "reconfirm_required",
    "rate_limited",
    "mail_unavailable",
  ];
  const EXTRA = [
    "module_absent",
    "unreachable",
    "unexpected",
    "qr_scheme",
    "qr_version",
    "qr_url",
    "qr_db",
    "qr_code",
    "qr_exp",
  ];

  it("every error code has a text in both languages", () => {
    const missing: string[] = [];
    for (const name of [...CODES, ...EXTRA]) {
      const key = `pairing.error.${name}`;
      if (!fr[key]) missing.push(`${key} (fr)`);
      if (!en[key]) missing.push(`${key} (en)`);
    }
    expect(missing).toEqual([]);
  });

  it("maps each error to its key", () => {
    for (const code of CODES.filter((c) => c !== "rate_limited")) {
      expect(pairingErrorText(new PairingError(code, 400))).toBe(fr[`pairing.error.${code}`]);
    }
    expect(pairingErrorText(new PairingError("rate_limited", 429, { retryAfter: 61 })))
      .toBe(fr["pairing.error.rate_limited"].replace("{minutes}", "2"));
    expect(pairingErrorText(new ModuleAbsentError())).toBe(fr["pairing.error.module_absent"]);
    expect(pairingErrorText(new ServerUnavailableError())).toBe(fr["pairing.error.unreachable"]);
    expect(pairingErrorText(new InvalidPairingQrError("version")))
      .toBe(fr["pairing.error.qr_version"]);
    expect(pairingErrorText(new CleartextNotConfirmedError()))
      .toBe(fr["pairing.cleartext.not_confirmed"]);
    expect(pairingErrorText(new Error("boom"))).toBe(fr["pairing.error.unexpected"]);
  });
});
