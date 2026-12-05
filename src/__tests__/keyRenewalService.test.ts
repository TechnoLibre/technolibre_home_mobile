import { describe, it, expect, vi, beforeEach } from "vitest";
import { Application, ApplicationID, ApplicationPairing } from "../models/application";
import type { AppService } from "../services/appService";
import type { SyncCredentials } from "../services/syncService";
import type { PairingClient } from "../services/pairing/pairingClient";
import type { PromptRequest, PromptService } from "../services/pairing/promptService";
import {
  PairCredentials,
  PairingError,
  ServerUnavailableError,
} from "../services/pairing/pairingTypes";
import { KeyRenewalService } from "../services/pairing/keyRenewalService";

const NOW = new Date("2027-01-01T12:00:00Z");
const URL = "https://odoo.example.org";

const NEW_CREDS: PairCredentials = {
  uid: 7,
  key: "new-key-4567",
  keyExpiry: "2027-01-31T12:00:00Z",
  reconfirmDeadline: "2027-04-01T12:00:00Z",
};

const FACTS = { phoneModel: "Example Phone", appVersion: "1.2.3", hardwareId: "hw-example" };

function keyApp(over: Partial<Application> = {}): Application {
  return {
    url: URL,
    username: "tester",
    password: "pw-example",
    database: "demo_db",
    odooVersion: "18.0",
    autoSync: false,
    pollIntervalMinutes: 5,
    ntfyUrl: "",
    ntfyTopic: "",
    ntfyToken: "",
    authMode: "apikey",
    uid: 7,
    apiKey: "old-key-0123",
    keyExpiry: "2027-01-10T12:00:00Z",
    reconfirmDeadline: "2027-03-04T12:00:00Z",
    deviceUuid: "00000000-0000-4000-8000-000000000001",
    deviceName: "Test phone",
    keyState: "",
    ...over,
  };
}

/** In-memory stand-in for AppService: one list of records, every write recorded. */
class MemoryApps {
  writes: Array<{ id: ApplicationID; p: ApplicationPairing }> = [];
  constructor(public apps: Application[]) {}
  async getApps(): Promise<Application[]> {
    return this.apps.map((a) => ({ ...a }));
  }
  async findByUrlAndUser(url: string, username: string): Promise<Application | null> {
    const found = this.apps.find((a) => a.url === url && a.username === username);
    return found ? { ...found } : null;
  }
  async setPairing(id: ApplicationID, p: ApplicationPairing): Promise<void> {
    this.writes.push({ id, p: { ...p } });
    const found = this.apps.find((a) => a.url === id.url && a.username === id.username);
    if (found) Object.assign(found, p);
  }
  get(): Application {
    return this.apps[0];
  }
}

function fakeClient() {
  return {
    renew: vi.fn(),
    info: vi.fn(),
    mailCode: vi.fn(async () => {}),
  };
}

function fakePrompts(answer: (req: PromptRequest) => Promise<string | null>) {
  return { ask: vi.fn(answer) };
}

function keyCreds(app: Application): SyncCredentials {
  return {
    odooUrl: app.url,
    username: app.username,
    password: app.password,
    database: app.database,
    authMode: "apikey",
    key: { uid: app.uid, key: app.apiKey, deviceUuid: app.deviceUuid },
  };
}

describe("KeyRenewalService", () => {
  let client: ReturnType<typeof fakeClient>;
  let clock: Date;

  beforeEach(() => {
    client = fakeClient();
    clock = NOW;
  });

  function service(apps: MemoryApps, prompts: ReturnType<typeof fakePrompts> | null = null) {
    return new KeyRenewalService(
      client as unknown as PairingClient,
      apps as unknown as AppService,
      prompts as unknown as PromptService | null,
      async () => FACTS,
      () => clock
    );
  }

  it("valid key does nothing", async () => {
    const apps = new MemoryApps([keyApp()]);
    const out = await service(apps).renew(apps.get(), { interactive: false });
    expect(out).toBe("fresh");
    expect(client.renew).not.toHaveBeenCalled();
    expect(apps.writes).toEqual([]);
  });

  it("renew_due renews with the key and stores the new one", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z" })]);
    client.renew.mockResolvedValue(NEW_CREDS);

    const out = await service(apps).renew(apps.get(), { interactive: false });

    expect(out).toBe("renewed");
    expect(client.renew).toHaveBeenCalledTimes(1);
    expect(client.renew).toHaveBeenCalledWith(
      URL,
      { db: "demo_db", deviceUuid: "00000000-0000-4000-8000-000000000001", key: "old-key-0123" },
      { phoneModel: "Example Phone", appVersion: "1.2.3" }
    );
    const stored = apps.get();
    expect(stored.apiKey).toBe("new-key-4567");
    expect(stored.keyExpiry).toBe("2027-01-31T12:00:00Z");
    expect(stored.reconfirmDeadline).toBe("2027-04-01T12:00:00Z");
    expect(stored.keyState).toBe("");
  });

  it("reconfirm_required falls back to the stored password silently", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z" })]);
    const prompts = fakePrompts(async () => "123456");
    client.renew
      .mockRejectedValueOnce(new PairingError("reconfirm_required", 403))
      .mockResolvedValueOnce(NEW_CREDS);

    const out = await service(apps, prompts).renew(apps.get(), { interactive: true });

    expect(out).toBe("renewed");
    expect(client.renew).toHaveBeenCalledTimes(2);
    expect(client.renew.mock.calls[1][1]).toEqual({
      db: "demo_db",
      deviceUuid: "00000000-0000-4000-8000-000000000001",
      login: "tester",
      password: "pw-example",
      totpCode: undefined,
    });
    expect(prompts.ask).not.toHaveBeenCalled();
    expect(apps.get().apiKey).toBe("new-key-4567");
  });

  it("reconfirm_required without a password keeps the key", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z", password: "" })]);
    client.renew.mockRejectedValueOnce(new PairingError("reconfirm_required", 403));

    const out = await service(apps).renew(apps.get(), { interactive: false });

    expect(out).toBe("kept");
    expect(client.renew).toHaveBeenCalledTimes(1);
    expect(apps.writes).toEqual([]);
  });

  it("expired without a password marks needs_login", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-01T00:00:00Z", password: "" })]);

    const out = await service(apps).renew(apps.get(), { interactive: true });

    expect(out).toBe("needs_login");
    expect(client.renew).not.toHaveBeenCalled();
    expect(apps.get().keyState).toBe("needs_login");
  });

  it("2FA in the background marks needs_code", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-01T00:00:00Z" })]);
    const prompts = fakePrompts(async () => "123456");
    client.renew.mockRejectedValue(new PairingError("totp_required", 401, { mfaType: "totp" }));

    const out = await service(apps, prompts).renew(apps.get(), { interactive: false });

    expect(out).toBe("needs_code");
    expect(prompts.ask).not.toHaveBeenCalled();
    expect(client.renew).toHaveBeenCalledTimes(1);
    expect(apps.get().keyState).toBe("needs_code");
  });

  it("2FA interactive asks the code and retries", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-01T00:00:00Z" })]);
    const prompts = fakePrompts(async () => "123456");
    client.renew
      .mockRejectedValueOnce(new PairingError("totp_required", 401, { mfaType: "totp" }))
      .mockResolvedValueOnce(NEW_CREDS);

    const out = await service(apps, prompts).renew(apps.get(), { interactive: true });

    expect(out).toBe("renewed");
    expect(prompts.ask).toHaveBeenCalledTimes(1);
    const req = prompts.ask.mock.calls[0][0];
    expect(req.kind).toBe("totp");
    expect(req.sendCode).toBeUndefined();
    expect(req.server).toEqual({
      host: "odoo.example.org",
      database: "demo_db",
      login: "tester",
      cleartext: false,
    });
    expect(req.cleartextConsented).toBeUndefined();
    expect(client.renew.mock.calls[1][1].totpCode).toBe("123456");
    expect(apps.get().keyState).toBe("");
  });

  it("totp_invalid re-asks at most 3 times", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-01T00:00:00Z" })]);
    const prompts = fakePrompts(async () => "123456");
    client.renew
      .mockRejectedValueOnce(new PairingError("totp_required", 401, { mfaType: "totp" }))
      .mockRejectedValue(new PairingError("totp_invalid", 401));

    const out = await service(apps, prompts).renew(apps.get(), { interactive: true });

    expect(out).toBe("needs_code");
    expect(prompts.ask).toHaveBeenCalledTimes(3);
    expect(client.renew).toHaveBeenCalledTimes(4);
    expect(prompts.ask.mock.calls[0][0].error).toBeUndefined();
    expect(prompts.ask.mock.calls[1][0].error).toBeTruthy();
    expect(apps.get().keyState).toBe("needs_code");
  });

  it("a cancelled code prompt marks needs_code", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-01T00:00:00Z" })]);
    const prompts = fakePrompts(async () => null);
    client.renew.mockRejectedValue(new PairingError("totp_required", 401, { mfaType: "totp" }));

    const out = await service(apps, prompts).renew(apps.get(), { interactive: true });

    expect(out).toBe("needs_code");
    expect(client.renew).toHaveBeenCalledTimes(1);
    expect(apps.get().keyState).toBe("needs_code");
  });

  it("email 2FA offers Send me a code", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-01T00:00:00Z" })]);
    client.info.mockResolvedValue({
      database: "demo_db",
      features: { qr: true, login: true, totpMail: true },
      keyLifetimeDays: 30,
      reconfirmDays: 90,
    });
    const prompts = fakePrompts(async (req) => {
      await req.sendCode!();
      return "123456";
    });
    client.renew
      .mockRejectedValueOnce(new PairingError("totp_required", 401, { mfaType: "totp_mail" }))
      .mockResolvedValueOnce(NEW_CREDS);

    const out = await service(apps, prompts).renew(apps.get(), { interactive: true });

    expect(out).toBe("renewed");
    expect(client.info).toHaveBeenCalledWith(URL, "demo_db");
    expect(prompts.ask.mock.calls[0][0].sendCode).toBeTypeOf("function");
    expect(client.mailCode).toHaveBeenCalledWith(URL, {
      db: "demo_db",
      login: "tester",
      password: "pw-example",
    });
  });

  it("revoked is final without a new pairing", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z" })]);
    client.renew.mockRejectedValue(new PairingError("device_revoked", 403));
    const svc = service(apps);

    expect(await svc.renew(apps.get(), { interactive: false })).toBe("revoked");
    expect(apps.get().keyState).toBe("revoked");

    expect(await svc.renew(apps.get(), { interactive: true, force: true })).toBe("revoked");
    expect(await svc.fresh(keyCreds(apps.get()), {})).toBeNull();
    expect(await svc.fresh(keyCreds(apps.get()), { refused: true })).toBeNull();
    expect(client.renew).toHaveBeenCalledTimes(1);
  });

  it("rate_limited blocks until retry_after", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z" })]);
    client.renew.mockRejectedValue(new PairingError("rate_limited", 429, { retryAfter: 120 }));
    const svc = service(apps);

    expect(await svc.renew(apps.get(), { interactive: false })).toBe("rate_limited");
    clock = new Date(NOW.getTime() + 119_000);
    expect(await svc.renew(apps.get(), { interactive: false })).toBe("rate_limited");
    expect(client.renew).toHaveBeenCalledTimes(1);

    clock = new Date(NOW.getTime() + 121_000);
    client.renew.mockResolvedValue(NEW_CREDS);
    expect(await svc.renew(apps.get(), { interactive: false })).toBe("renewed");
    expect(client.renew).toHaveBeenCalledTimes(2);
  });

  it("concurrent renew calls send one request", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z" })]);
    let release!: (c: PairCredentials) => void;
    client.renew.mockReturnValue(new Promise<PairCredentials>((r) => (release = r)));
    const svc = service(apps);

    const first = svc.renew(apps.get(), { interactive: false });
    const second = svc.renew(apps.get(), { interactive: false });
    await vi.waitFor(() => expect(client.renew).toHaveBeenCalled());
    release(NEW_CREDS);

    expect(await first).toBe("renewed");
    expect(await second).toBe("renewed");
    expect(client.renew).toHaveBeenCalledTimes(1);
  });

  it("an unreachable server changes nothing", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z" })]);
    client.renew.mockRejectedValue(new ServerUnavailableError());

    expect(await service(apps).renew(apps.get(), { interactive: false })).toBe("unreachable");
    expect(apps.writes).toEqual([]);
  });

  it("refused key forces a renewal", async () => {
    const apps = new MemoryApps([keyApp()]);
    client.renew.mockResolvedValue(NEW_CREDS);

    const creds = await service(apps).fresh(keyCreds(apps.get()), { refused: true });

    expect(client.renew).toHaveBeenCalledTimes(1);
    expect(client.renew.mock.calls[0][1]).toEqual({
      db: "demo_db",
      deviceUuid: "00000000-0000-4000-8000-000000000001",
      key: "old-key-0123",
    });
    expect(creds?.key).toEqual({
      uid: 7,
      key: "new-key-4567",
      deviceUuid: "00000000-0000-4000-8000-000000000001",
    });
  });

  it("fresh keeps serving an unexpired key that needs a code, sending nothing", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z", keyState: "needs_code" })]);
    client.renew.mockRejectedValue(new PairingError("totp_required", 401, { mfaType: "totp" }));

    const creds = await service(apps).fresh(keyCreds(apps.get()), {});

    expect(creds?.key?.key).toBe("old-key-0123");
    expect(apps.get().keyState).toBe("needs_code");
    expect(client.renew).not.toHaveBeenCalled();
  });

  it("needs_login with a stored password sends nothing in the background", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-01T00:00:00Z" })]);
    client.renew.mockRejectedValue(new PairingError("credentials_invalid", 401));
    const svc = service(apps, fakePrompts(async () => "123456"));

    expect(await svc.renew(apps.get(), { interactive: false })).toBe("needs_login");
    expect(client.renew).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 5; i++) {
      expect(await svc.renew(apps.get(), { interactive: false })).toBe("needs_login");
      expect(await svc.fresh(keyCreds(apps.get()), {})).toBeNull();
      expect(await svc.fresh(keyCreds(apps.get()), { refused: true })).toBeNull();
    }
    expect(await svc.renew(apps.get(), { interactive: true })).toBe("needs_login");
    expect(await svc.checkAll({ interactive: true })).toEqual(new Map([[`${URL}|tester`, "needs_login"]]));
    expect(client.renew).toHaveBeenCalledTimes(1);
  });

  it("needs_login is tried again by an interactive forced run", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-01T00:00:00Z", keyState: "needs_login" })]);
    client.renew.mockResolvedValue(NEW_CREDS);

    const out = await service(apps).renew(apps.get(), { interactive: true, force: true });

    expect(out).toBe("renewed");
    expect(client.renew.mock.calls[0][1]).toMatchObject({ login: "tester", password: "pw-example" });
    expect(apps.get().keyState).toBe("");
  });

  it("needs_login cleared by a new password is tried again once", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-01T00:00:00Z", keyState: "needs_login" })]);
    client.renew.mockResolvedValue(NEW_CREDS);
    const svc = service(apps);

    expect(await svc.renew(apps.get(), { interactive: false })).toBe("needs_login");
    expect(client.renew).not.toHaveBeenCalled();
    apps.get().keyState = "";
    expect(await svc.renew(apps.get(), { interactive: false })).toBe("renewed");
    expect(client.renew).toHaveBeenCalledTimes(1);
  });

  it("needs_code is tried again by an interactive run only", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-01T00:00:00Z", keyState: "needs_code" })]);
    const prompts = fakePrompts(async () => "123456");
    client.renew
      .mockRejectedValueOnce(new PairingError("totp_required", 401, { mfaType: "totp" }))
      .mockResolvedValueOnce(NEW_CREDS);
    const svc = service(apps, prompts);

    expect(await svc.renew(apps.get(), { interactive: false })).toBe("needs_code");
    expect(await svc.renew(apps.get(), { interactive: false, force: true })).toBe("needs_code");
    expect(client.renew).not.toHaveBeenCalled();

    expect(await svc.renew(apps.get(), { interactive: true })).toBe("renewed");
    expect(prompts.ask).toHaveBeenCalledTimes(1);
    expect(client.renew).toHaveBeenCalledTimes(2);
  });

  it("user_not_allowed marks needs_login and stops the background", async () => {
    const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z" })]);
    client.renew.mockRejectedValue(new PairingError("user_not_allowed", 403));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const svc = service(apps);

    expect(await svc.renew(apps.get(), { interactive: false })).toBe("needs_login");
    expect(apps.get().keyState).toBe("needs_login");
    expect(await svc.renew(apps.get(), { interactive: false })).toBe("needs_login");
    expect(client.renew).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("checkAll reports each record by url|username", async () => {
    const apps = new MemoryApps([
      keyApp(),
      keyApp({ username: "other", authMode: "password" }),
    ]);

    const out = await service(apps).checkAll({ interactive: false });

    expect([...out.entries()]).toEqual([
      [`${URL}|tester`, "fresh"],
      [`${URL}|other`, "fresh"],
    ]);
  });

  it("an active ping stores the returned dates", async () => {
    const apps = new MemoryApps([keyApp()]);

    await service(apps).noteServerState(keyCreds(apps.get()), {
      state: "active",
      keyExpiry: "2027-01-20T12:00:00Z",
      reconfirmDeadline: "2027-03-20T12:00:00Z",
    });

    expect(apps.get().keyExpiry).toBe("2027-01-20T12:00:00Z");
    expect(apps.get().reconfirmDeadline).toBe("2027-03-20T12:00:00Z");
    expect(apps.get().apiKey).toBe("old-key-0123");
  });
});
