import { normalizeOdooUrl } from "../../utils/odooUrl";
import { HttpRequest, HttpResponse, PairingHttp, sessionIdFrom } from "./pairingHttp";
import { ServerUnavailableError } from "./pairingTypes";

/** Answer of the web login: accepted, refused, or waiting for a TOTP code. */
export type WebLoginResult =
  | { kind: "ok" }
  | { kind: "refused" }
  | { kind: "totp"; preSessionId: string };

const TOTP_PATH = "/web/login/totp";

/**
 * Checks a password against Odoo's own web login, the one the chat uses,
 * before the app stores it. `login` posts `/web/session/authenticate`; for a
 * 2FA user Odoo answers `uid` null with a pre-session cookie, which
 * `completeTotp` brings to the `/web/login/totp` form. Nothing is kept: the
 * sessions opened here are dropped. Errors are built from the status only,
 * so they never carry the password, the code or a session id.
 */
export class WebPasswordCheck {
  constructor(private readonly http: PairingHttp) {}

  /**
   * `ok` when Odoo opens a session, `refused` on `AccessDenied`, `totp`
   * with the pre-session when a code is required. Throws
   * `ServerUnavailableError` on any other answer, and `Error("no
   * pre-session")` when a code is required but no session cookie came.
   */
  async login(url: string, db: string, login: string, password: string): Promise<WebLoginResult> {
    const resp = await this.send({
      method: "POST",
      url: `${normalizeOdooUrl(url)}/web/session/authenticate`,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "call", params: { db, login, password } }),
    });
    if (resp.status !== 200) throw unavailable(resp);
    const body = parseJson(resp);
    if (body.error) {
      if (/(^|\.)AccessDenied$/.test(String(body.error?.data?.name ?? ""))) {
        return { kind: "refused" };
      }
      throw unavailable(resp);
    }
    const uid = body.result?.uid;
    if (typeof uid === "number" && uid > 0) return { kind: "ok" };
    if (uid === null || uid === false) {
      const preSessionId = sessionIdFrom(resp.setCookies);
      if (!preSessionId) throw new Error("no pre-session");
      return { kind: "totp", preSessionId };
    }
    throw unavailable(resp);
  }

  /**
   * Fetches the TOTP form with the pre-session, then posts its CSRF token
   * and the code; redirects are never followed. A redirect of the form page
   * means the pre-session is gone (`expired`); after the post, a redirect is
   * `ok` and the form shown again (200) is `refused`. Throws
   * `ServerUnavailableError` on any other status or no connection, and
   * `Error("no csrf token")` when the form carries none.
   */
  async completeTotp(
    url: string,
    preSessionId: string,
    code: string
  ): Promise<"ok" | "refused" | "expired"> {
    const target = `${normalizeOdooUrl(url)}${TOTP_PATH}`;
    const cookie = { Cookie: `session_id=${preSessionId}` };
    const page = await this.send({
      method: "GET",
      url: target,
      headers: cookie,
      followRedirects: false,
    });
    if (isRedirect(page.status)) return "expired";
    if (page.status !== 200) throw unavailable(page);
    const token = csrfToken(page.data);
    if (!token) throw new Error("no csrf token");
    const resp = await this.send({
      method: "POST",
      url: target,
      headers: { ...cookie, "Content-Type": "application/x-www-form-urlencoded" },
      body: `csrf_token=${encodeURIComponent(token)}&totp_token=${encodeURIComponent(code)}`,
      followRedirects: false,
    });
    if (isRedirect(resp.status)) return "ok";
    if (resp.status === 200) return "refused";
    throw unavailable(resp);
  }

  /** A rejected request becomes `ServerUnavailableError`, its message dropped. */
  private async send(req: HttpRequest): Promise<HttpResponse> {
    try {
      return await this.http.request(req);
    } catch {
      throw new ServerUnavailableError("web login unreachable");
    }
  }
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

function unavailable(resp: HttpResponse): ServerUnavailableError {
  return new ServerUnavailableError(`web login answered ${resp.status}`);
}

/** The JSON-RPC body as an object; a non-JSON body is `ServerUnavailableError`. */
function parseJson(resp: HttpResponse): Record<string, any> {
  try {
    const parsed = JSON.parse(resp.data);
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    // not JSON: handled below
  }
  throw unavailable(resp);
}

/** The value of the `csrf_token` input, its attributes in any order; null when absent. */
function csrfToken(html: string): string | null {
  for (const tag of html.match(/<input\b[^>]*>/gi) ?? []) {
    if (!/\bname\s*=\s*["']csrf_token["']/i.test(tag)) continue;
    const value = tag.match(/\bvalue\s*=\s*["']([^"']+)["']/i);
    if (value) return value[1];
  }
  return null;
}
