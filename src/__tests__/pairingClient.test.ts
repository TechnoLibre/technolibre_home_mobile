import { describe, it, expect } from "vitest";
import { PairingClient } from "../services/pairing/pairingClient";
import { DEFAULT_AUTO_SYNC, DEFAULT_POLL_MINUTES } from "../models/application";
import {
  PairingError,
  ModuleAbsentError,
  ServerUnavailableError,
} from "../services/pairing/pairingTypes";
import type { HttpRequest, HttpResponse, PairingHttp } from "../services/pairing/pairingHttp";

const BASE = "https://odoo.example.org";
const PASSWORD = "pw-secret-example";
const KEY = "0123456789abcdef0123456789abcdef01234567";

const resp = (status: number, body: unknown, setCookies: string[] = []): HttpResponse => ({
  status,
  headers: {},
  setCookies,
  data: typeof body === "string" ? body : JSON.stringify(body),
});
const html404 = (): HttpResponse => resp(404, "<html>Not Found</html>");

class FakeHttp implements PairingHttp {
  requests: HttpRequest[] = [];
  constructor(private script: Array<HttpResponse | Error>) {}
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.requests.push(req);
    const next = this.script.shift();
    if (!next) throw new Error("script exhausted");
    if (next instanceof Error) throw next;
    return next;
  }
}

const success = {
  ok: true,
  application: {
    url: BASE,
    database: "demo_db",
    username: "pair_a@example.org",
    odoo_version: "18.0",
    device_uuid: "3f0c2a8e-6d1b-4c55-9a47-0b5e2d7c9f10",
    device_name: "Pixel test",
    auto_sync: true,
    poll_interval_minutes: 15,
    ntfy_url: "https://ntfy.example.org",
    ntfy_topic: "erplibre-abc",
    ntfy_token: "tk",
  },
  credentials: {
    uid: 7,
    key: KEY,
    key_expiry: "2027-01-03T12:00:00Z",
    reconfirm_deadline: "2027-03-04T12:00:00Z",
  },
};

const err = (error: string, extra: Record<string, unknown> = {}) => ({
  ok: false,
  error,
  message: "english text",
  ...extra,
});

async function caught(p: Promise<unknown>): Promise<any> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected a rejection");
}

describe("PairingClient", () => {
  it("claim posts the contract body", async () => {
    const http = new FakeHttp([resp(200, success)]);
    const out = await new PairingClient(http).claim(BASE + "/", {
      db: "demo_db",
      code: "C".repeat(32),
      deviceName: "Pixel test",
      phoneModel: "Pixel 9",
      appVersion: "1.2.3",
      hardwareId: "hw-example-1",
      deviceUuid: "",
    });
    const req = http.requests[0];
    expect(req.method).toBe("POST");
    expect(req.url).toBe(`${BASE}/erplibre_mobile/pair/claim`);
    expect(req.headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(req.body!)).toEqual({
      db: "demo_db",
      code: "C".repeat(32),
      device_name: "Pixel test",
      phone_model: "Pixel 9",
      app_version: "1.2.3",
      hardware_id: "hw-example-1",
    });
    expect(out.application.deviceUuid).toBe(success.application.device_uuid);
    expect(out.application.pollIntervalMinutes).toBe(15);
    expect(out.application.autoSync).toBe(true);
    expect(out.application.odooVersion).toBe("18.0");
    expect(out.application.ntfyTopic).toBe("erplibre-abc");
    expect(out.credentials).toEqual({
      uid: 7,
      key: KEY,
      keyExpiry: "2027-01-03T12:00:00Z",
      reconfirmDeadline: "2027-03-04T12:00:00Z",
    });
  });

  it("a pairing answer without sync settings takes the app's defaults, on every 5 minutes", async () => {
    const { auto_sync: _a, poll_interval_minutes: _p, ...application } = success.application;
    const http = new FakeHttp([resp(200, { ...success, application })]);
    const out = await new PairingClient(http).claim(BASE, {
      db: "demo_db", code: "C".repeat(32), deviceName: "Pixel test", phoneModel: "Pixel 9",
      appVersion: "1.2.3", hardwareId: "hw-example-1", deviceUuid: "",
    });
    expect(out.application.autoSync).toBe(DEFAULT_AUTO_SYNC);
    expect(out.application.pollIntervalMinutes).toBe(DEFAULT_POLL_MINUTES);
    expect([DEFAULT_AUTO_SYNC, DEFAULT_POLL_MINUTES]).toEqual([true, 5]);
  });

  it("a pairing keeps the server's off and an interval the app offers; another interval takes the default", async () => {
    const claim = async (sync: Record<string, unknown>) => {
      const http = new FakeHttp([resp(200, { ...success, application: { ...success.application, ...sync } })]);
      return (await new PairingClient(http).claim(BASE, {
        db: "demo_db", code: "C".repeat(32), deviceName: "Pixel test", phoneModel: "Pixel 9",
        appVersion: "1.2.3", hardwareId: "hw-example-1", deviceUuid: "",
      })).application;
    };
    const off = await claim({ auto_sync: false, poll_interval_minutes: 30 });
    expect([off.autoSync, off.pollIntervalMinutes]).toEqual([false, 30]);
    const odd = await claim({ auto_sync: "False", poll_interval_minutes: 7 });
    expect([odd.autoSync, odd.pollIntervalMinutes]).toEqual([DEFAULT_AUTO_SYNC, DEFAULT_POLL_MINUTES]);
  });

  it("binding retries once with the /web/login session", async () => {
    const http = new FakeHttp([
      html404(),
      resp(303, "", ["session_id=bind1; Path=/"]),
      resp(200, success),
    ]);
    await new PairingClient(http).claim(BASE, { db: "demo_db", code: "C".repeat(32) });
    expect(http.requests).toHaveLength(3);
    expect(http.requests[1].method).toBe("GET");
    expect(http.requests[1].url).toBe(`${BASE}/web/login?db=demo_db`);
    expect(http.requests[1].followRedirects).toBe(false);
    expect(http.requests[2].headers["Cookie"]).toBe("session_id=bind1");
  });

  it("reuses the held session on a later call", async () => {
    const http = new FakeHttp([
      html404(),
      resp(303, "", ["session_id=bind1; Path=/"]),
      resp(200, success),
      resp(200, { ok: true }),
    ]);
    const client = new PairingClient(http);
    await client.claim(BASE, { db: "demo_db", code: "C".repeat(32) });
    await client.mailCode(BASE, { db: "demo_db", login: "a", password: PASSWORD });
    expect(http.requests[3].headers["Cookie"]).toBe("session_id=bind1");
  });

  it("module absent after the retry", async () => {
    const http = new FakeHttp([html404(), resp(303, "", ["session_id=b; Path=/"]), html404()]);
    const e = await caught(new PairingClient(http).info(BASE, "demo_db"));
    expect(e).toBeInstanceOf(ModuleAbsentError);
  });

  it("database_mismatch twice surfaces the error", async () => {
    const mismatch = resp(409, err("database_mismatch", { database: "other_db" }));
    const http = new FakeHttp([mismatch, resp(303, "", ["session_id=b; Path=/"]), mismatch]);
    const e = await caught(
      new PairingClient(http).claim(BASE, { db: "demo_db", code: "C".repeat(32) })
    );
    expect(e).toBeInstanceOf(PairingError);
    expect(e.code).toBe("database_mismatch");
    expect(e.status).toBe(409);
    expect(e.extra.database).toBe("other_db");
    expect(http.requests).toHaveLength(3);
  });

  it("info sends db as a query parameter and decodes the answer", async () => {
    const http = new FakeHttp([
      resp(200, {
        ok: true,
        module: "erplibre_mobile_pairing",
        api_version: 1,
        odoo_version: "18.0",
        database: "demo_db",
        features: { qr: true, login: true, totp_mail: true },
        key_lifetime_days: 30,
        reconfirm_days: 90,
      }),
    ]);
    const info = await new PairingClient(http).info(BASE, "demo db");
    expect(http.requests[0].method).toBe("GET");
    expect(http.requests[0].url).toBe(`${BASE}/erplibre_mobile/pair/info?db=demo%20db`);
    expect(info).toEqual({
      database: "demo_db",
      features: { qr: true, login: true, totpMail: true },
      keyLifetimeDays: 30,
      reconfirmDays: 90,
    });
  });

  it("decodes every error code with its extra fields", async () => {
    const cases: Array<[number, any, (e: any) => void]> = [
      [429, err("rate_limited", { retry_after: 120 }), (e) => expect(e.extra.retryAfter).toBe(120)],
      [401, err("totp_required", { mfa_type: "totp_mail" }), (e) => expect(e.extra.mfaType).toBe("totp_mail")],
      [
        403,
        err("reconfirm_required", { reconfirm_deadline: "2027-03-04T12:00:00Z" }),
        (e) => expect(e.extra.reconfirmDeadline).toBe("2027-03-04T12:00:00Z"),
      ],
      [400, err("bad_request", { field: "code" }), (e) => expect(e.extra.field).toBe("code")],
      [403, err("device_revoked"), (e) => expect(e.extra).toEqual({})],
    ];
    for (const [status, body, check] of cases) {
      const http = new FakeHttp([resp(status, body)]);
      const e = await caught(
        new PairingClient(http).login(BASE, { db: "demo_db", login: "a", password: PASSWORD })
      );
      expect(e).toBeInstanceOf(PairingError);
      expect(e.code).toBe(body.error);
      expect(e.status).toBe(status);
      check(e);
    }
  });

  it("a 500 HTML page is ServerUnavailableError, and a rejected request too", async () => {
    const page = new FakeHttp([resp(500, "<html>boom</html>")]);
    expect(await caught(new PairingClient(page).info(BASE))).toBeInstanceOf(ServerUnavailableError);
    const down = new FakeHttp([new Error("no route to host")]);
    expect(await caught(new PairingClient(down).info(BASE))).toBeInstanceOf(ServerUnavailableError);
  });

  it("login sends totp_code in snake case", async () => {
    const http = new FakeHttp([resp(200, success)]);
    await new PairingClient(http).login(BASE, {
      db: "demo_db",
      login: "a",
      password: PASSWORD,
      totpCode: "123456",
      deviceUuid: "3f0c2a8e-6d1b-4c55-9a47-0b5e2d7c9f10",
    });
    expect(http.requests[0].url).toBe(`${BASE}/erplibre_mobile/pair/login`);
    expect(JSON.parse(http.requests[0].body!)).toEqual({
      db: "demo_db",
      login: "a",
      password: PASSWORD,
      totp_code: "123456",
      device_uuid: "3f0c2a8e-6d1b-4c55-9a47-0b5e2d7c9f10",
    });
  });

  it("renew key mode sends no password", async () => {
    const http = new FakeHttp([resp(200, { ok: true, credentials: success.credentials })]);
    const out = await new PairingClient(http).renew(
      BASE,
      { db: "demo_db", deviceUuid: "u-1", key: KEY },
      { appVersion: "1.2.3" }
    );
    expect(http.requests[0].url).toBe(`${BASE}/erplibre_mobile/pair/renew`);
    const body = JSON.parse(http.requests[0].body!);
    expect(body).toEqual({ db: "demo_db", device_uuid: "u-1", key: KEY, app_version: "1.2.3" });
    expect(body).not.toHaveProperty("password");
    expect(out.key).toBe(KEY);
    expect(out.keyExpiry).toBe("2027-01-03T12:00:00Z");
  });

  it("renew password mode sends no key", async () => {
    const http = new FakeHttp([resp(200, { ok: true, credentials: success.credentials })]);
    await new PairingClient(http).renew(BASE, {
      db: "demo_db",
      deviceUuid: "u-1",
      login: "a",
      password: PASSWORD,
      totpCode: "123456",
    });
    const body = JSON.parse(http.requests[0].body!);
    expect(body).toEqual({
      db: "demo_db",
      device_uuid: "u-1",
      login: "a",
      password: PASSWORD,
      totp_code: "123456",
    });
    expect(body).not.toHaveProperty("key");
  });

  it("mailCode posts the credentials and resolves", async () => {
    const http = new FakeHttp([resp(200, { ok: true })]);
    await expect(
      new PairingClient(http).mailCode(BASE, { db: "demo_db", login: "a", password: PASSWORD })
    ).resolves.toBeUndefined();
    expect(http.requests[0].url).toBe(`${BASE}/erplibre_mobile/pair/mail_code`);
  });

  it("errors never echo secrets", async () => {
    const login = await caught(
      new PairingClient(new FakeHttp([resp(401, err("credentials_invalid"))])).login(BASE, {
        db: "demo_db",
        login: "a",
        password: PASSWORD,
        totpCode: "123456",
      })
    );
    const renew = await caught(
      new PairingClient(new FakeHttp([resp(401, err("key_invalid"))])).renew(BASE, {
        db: "demo_db",
        deviceUuid: "u-1",
        key: KEY,
      })
    );
    expect(login.message).toBe("pairing failed: credentials_invalid (401)");
    for (const e of [login, renew]) {
      for (const text of [String(e), e.message]) {
        for (const secret of [PASSWORD, KEY, "123456"]) expect(text).not.toContain(secret);
      }
    }
  });
});
