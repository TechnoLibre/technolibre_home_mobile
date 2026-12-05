import { Capacitor } from "@capacitor/core";

import { RawHttp } from "../../plugins/rawHttpPlugin";
import { assertUrlAllowed } from "../odoo/httpPolicy";

/** One HTTP exchange of the pairing routes. `followRedirects` defaults to `true`. */
export interface HttpRequest {
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  body?: string;
  followRedirects?: boolean;
}

/**
 * Answer of a pairing exchange: `headers` keyed in lower case, `setCookies`
 * every `Set-Cookie` directive in the order received, `data` the raw body.
 */
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  setCookies: string[];
  data: string;
}

/** Transport of the pairing client, replaced by a stub in tests. */
export interface PairingHttp {
  request(req: HttpRequest): Promise<HttpResponse>;
}

/**
 * Refuses an http:// url while the app-wide option refuses http
 * (`assertUrlAllowed`, `InsecureHttpError` before any request), as the
 * Odoo RPC transport does. Sends through `RawHttp.request` on a native
 * platform, where the WebView would block a cross-origin `fetch` and hide
 * `Set-Cookie`. On the web it
 * falls back to `fetch`: `redirect: "manual"` when `followRedirects` is
 * `false`, and `setCookies` stays empty because a browser never exposes
 * `Set-Cookie` to scripts, so a database binding works on native only.
 */
export const nativePairingHttp: PairingHttp = {
  async request(req: HttpRequest): Promise<HttpResponse> {
    assertUrlAllowed(req.url);
    if (Capacitor.isNativePlatform()) {
      return RawHttp.request(req);
    }
    const resp = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      redirect: req.followRedirects === false ? "manual" : "follow",
    });
    const headers: Record<string, string> = {};
    resp.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: resp.status, headers, setCookies: [], data: await resp.text() };
  },
};

/**
 * Returns the `session_id` value of the last directive that does not delete
 * the cookie, or `null` when none sets one. A deletion carries `Max-Age=0` or
 * an `Expires` in 1970: Odoo rotates the session on login and sends the old
 * one as a deletion before the new one, so taking the first match would
 * return a dead session.
 */
export function sessionIdFrom(setCookies: string[]): string | null {
  let sessionId: string | null = null;
  for (const directive of setCookies) {
    const match = directive.match(/session_id=([^;,\s]+)/i);
    if (!match) continue;
    const isDeleting =
      /Max-Age\s*=\s*0/i.test(directive) ||
      /Expires\s*=\s*Thu,\s*01\s*Jan\s*1970/i.test(directive);
    if (!isDeleting) sessionId = match[1];
  }
  return sessionId;
}
