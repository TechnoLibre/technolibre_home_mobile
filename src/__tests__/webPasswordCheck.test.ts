import { describe, it, expect } from "vitest";
import type { HttpRequest, HttpResponse, PairingHttp } from "../services/pairing/pairingHttp";
import { ServerUnavailableError } from "../services/pairing/pairingTypes";
import { WebPasswordCheck } from "../services/pairing/webPasswordCheck";

const BASE = "https://odoo.example.org";
const LOGIN = "pair_a@example.org";
const PASSWORD = "Pair-A-example-1";
const PRE = "pre-example-1";
const TOTP_URL = `${BASE}/web/login/totp`;
const FORM =
  '<form method="post"><input type="hidden" name="csrf_token" value="csrf-example-3"/>' +
  '<input name="totp_token"/></form>';

const resp = (status: number, data: unknown, setCookies: string[] = []): HttpResponse => ({
  status,
  headers: {},
  setCookies,
  data: typeof data === "string" ? data : JSON.stringify(data),
});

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

const accessDenied = {
  jsonrpc: "2.0",
  id: null,
  error: {
    code: 200,
    message: "Odoo Server Error",
    data: { name: "odoo.exceptions.AccessDenied", message: "Access Denied" },
  },
};

describe("WebPasswordCheck", () => {
  it("accepted password is ok", async () => {
    const http = new FakeHttp([resp(200, { jsonrpc: "2.0", id: null, result: { uid: 7 } })]);
    const out = await new WebPasswordCheck(http).login(`${BASE}/`, "demo_db", LOGIN, PASSWORD);
    expect(out).toEqual({ kind: "ok" });
    expect(http.requests).toHaveLength(1);
    const req = http.requests[0];
    expect(req.method).toBe("POST");
    expect(req.url).toBe(`${BASE}/web/session/authenticate`);
    expect(req.headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(req.body!).params).toEqual({
      db: "demo_db",
      login: LOGIN,
      password: PASSWORD,
    });
  });

  it("AccessDenied is refused", async () => {
    const http = new FakeHttp([resp(200, accessDenied)]);
    expect(await new WebPasswordCheck(http).login(BASE, "demo_db", LOGIN, PASSWORD))
      .toEqual({ kind: "refused" });
  });

  it("uid null is totp with the pre-session", async () => {
    const http = new FakeHttp([
      resp(200, { jsonrpc: "2.0", id: null, result: { uid: null } }, [
        `session_id=${PRE}; Path=/`,
      ]),
    ]);
    expect(await new WebPasswordCheck(http).login(BASE, "demo_db", LOGIN, PASSWORD))
      .toEqual({ kind: "totp", preSessionId: PRE });
  });

  it("uid false without a session cookie has no pre-session", async () => {
    const http = new FakeHttp([resp(200, { result: { uid: false } })]);
    await expect(new WebPasswordCheck(http).login(BASE, "demo_db", LOGIN, PASSWORD))
      .rejects.toThrow("no pre-session");
  });

  it("completeTotp posts the csrf token and the code", async () => {
    const http = new FakeHttp([resp(200, FORM), resp(303, "")]);
    expect(await new WebPasswordCheck(http).completeTotp(BASE, PRE, "123456")).toBe("ok");
    const [get, post] = http.requests;
    expect(get).toMatchObject({
      method: "GET",
      url: TOTP_URL,
      headers: { Cookie: `session_id=${PRE}` },
      followRedirects: false,
    });
    expect(post).toMatchObject({
      method: "POST",
      url: TOTP_URL,
      headers: {
        Cookie: `session_id=${PRE}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "csrf_token=csrf-example-3&totp_token=123456",
      followRedirects: false,
    });
  });

  it("completeTotp reads the token whatever the attribute order", async () => {
    const swapped = '<input value="csrf-example-4" type="hidden" name="csrf_token">';
    const http = new FakeHttp([resp(200, swapped), resp(303, "")]);
    await new WebPasswordCheck(http).completeTotp(BASE, PRE, "123456");
    expect(http.requests[1].body).toBe("csrf_token=csrf-example-4&totp_token=123456");
  });

  it("completeTotp is refused when the form comes back", async () => {
    const http = new FakeHttp([resp(200, FORM), resp(200, FORM)]);
    expect(await new WebPasswordCheck(http).completeTotp(BASE, PRE, "123456")).toBe("refused");
  });

  it("completeTotp is expired when the form page redirects", async () => {
    const http = new FakeHttp([resp(303, "")]);
    expect(await new WebPasswordCheck(http).completeTotp(BASE, PRE, "123456")).toBe("expired");
    expect(http.requests).toHaveLength(1);
  });

  it("completeTotp without a csrf token throws", async () => {
    const http = new FakeHttp([resp(200, "<form></form>")]);
    await expect(new WebPasswordCheck(http).completeTotp(BASE, PRE, "123456"))
      .rejects.toThrow("no csrf token");
  });

  it("an HTML 500 is ServerUnavailableError", async () => {
    const check = new WebPasswordCheck(new FakeHttp([resp(500, "<html>Internal</html>")]));
    await expect(check.login(BASE, "demo_db", LOGIN, PASSWORD))
      .rejects.toBeInstanceOf(ServerUnavailableError);
    const totp = new WebPasswordCheck(new FakeHttp([resp(200, FORM), resp(500, "<html/>")]));
    await expect(totp.completeTotp(BASE, PRE, "123456"))
      .rejects.toBeInstanceOf(ServerUnavailableError);
  });

  it("a non-JSON answer or no connection is ServerUnavailableError", async () => {
    const html = new WebPasswordCheck(new FakeHttp([resp(200, "<html>login</html>")]));
    await expect(html.login(BASE, "demo_db", LOGIN, PASSWORD))
      .rejects.toBeInstanceOf(ServerUnavailableError);
    const down = new WebPasswordCheck(new FakeHttp([new Error("connection refused")]));
    await expect(down.completeTotp(BASE, PRE, "123456"))
      .rejects.toBeInstanceOf(ServerUnavailableError);
  });

  it("errors never echo secrets", async () => {
    const errors: unknown[] = [];
    const scripts: Array<[Array<HttpResponse | Error>, (c: WebPasswordCheck) => Promise<unknown>]> = [
      [[resp(500, `<html>${PASSWORD}</html>`)], (c) => c.login(BASE, "demo_db", LOGIN, PASSWORD)],
      [[resp(200, { result: { uid: null } })], (c) => c.login(BASE, "demo_db", LOGIN, PASSWORD)],
      [[new Error(PASSWORD)], (c) => c.login(BASE, "demo_db", LOGIN, PASSWORD)],
      [[resp(200, `<p>${PRE}</p>`)], (c) => c.completeTotp(BASE, PRE, "123456")],
      [[resp(200, FORM), resp(502, "123456")], (c) => c.completeTotp(BASE, PRE, "123456")],
      [[new Error(`${PRE} 123456`)], (c) => c.completeTotp(BASE, PRE, "123456")],
    ];
    for (const [script, run] of scripts) {
      await run(new WebPasswordCheck(new FakeHttp(script))).catch((e) => errors.push(e));
    }
    expect(errors).toHaveLength(scripts.length);
    for (const e of errors) {
      const text = `${String(e)} ${(e as Error).stack ?? ""}`;
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain("123456");
      expect(text).not.toContain(PRE);
    }
  });
});
