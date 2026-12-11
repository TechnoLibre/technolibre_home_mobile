import { normalizeOdooUrl } from "../../utils/odooUrl";
import { assertUrlAllowed } from "../odoo/httpPolicy";

/** What a screen shows of the server a password or a code is sent to. */
export interface ServerIdentity {
  /**
   * Host and port as the URL parser gives them, so an internationalized
   * name reads in punycode and a look-alike character cannot pass for
   * another; the raw string never reaches the screen.
   */
  host: string;
  database: string;
  login: string;
  /** Reached over http://: what is sent travels unencrypted. */
  cleartext: boolean;
}

/**
 * The identity of the server `url` designates, after the normalization the
 * pairing client applies (https:// added when no scheme is given). A URL
 * that does not parse keeps its normalized string as host.
 */
export function serverIdentity(url: string, database: string, login: string): ServerIdentity {
  const normalized = normalizeOdooUrl(url);
  try {
    const parsed = new URL(normalized);
    return { host: parsed.host, database, login, cleartext: parsed.protocol === "http:" };
  } catch {
    return { host: normalized, database, login, cleartext: /^http:/i.test(normalized) };
  }
}

/**
 * True when nothing stands in the way of sending a secret to `server`: it
 * is reached over https, or the user confirmed cleartext for this very
 * host (`confirmedHost`), so a confirmation does not carry over to another
 * address typed afterwards.
 */
export function cleartextConsented(server: ServerIdentity | null, confirmedHost: string): boolean {
  return !server || !server.cleartext || confirmedHost === server.host;
}

/** A password or a code was about to go to an http:// server without the user's confirmation. */
export class CleartextNotConfirmedError extends Error {
  constructor() {
    super("cleartext sending not confirmed");
    this.name = "CleartextNotConfirmedError";
  }
}

/**
 * Throws, before any request, for an http:// `url`: `InsecureHttpError` while
 * the app-wide option refuses http (assertUrlAllowed), which comes first;
 * else `CleartextNotConfirmedError` unless `confirmed`.
 */
export function requireCleartextConsent(url: string, confirmed: boolean | undefined): void {
  assertUrlAllowed(normalizeOdooUrl(url));
  if (serverIdentity(url, "", "").cleartext && !confirmed) throw new CleartextNotConfirmedError();
}
