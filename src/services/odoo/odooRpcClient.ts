import { Capacitor, CapacitorCookies } from "@capacitor/core";
import { RAW_HTTP_UNSENT, RawHttp } from "../../plugins/rawHttpPlugin";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { StorageConstants } from "../../constants/storage";
import { assertUrlAllowed } from "./httpPolicy";
import { normalizeOdooUrl } from "../../utils/odooUrl";
import { odooNotifyOf, type OdooNotify } from "../../models/chat";
import type { Application, AuthMode, ServerSyncDefaults } from "../../models/application";
import { serverSyncDefaultsFrom } from "../../models/application";
import { t } from "../../i18n";

/** What a paired record signs its `/jsonrpc` calls with. */
export interface KeyCredentials {
  uid: number;
  key: string;
  deviceUuid: string;
}

/**
 * Credentials of one record. `authMode` "apikey" (key mode) sends every
 * model call to `/jsonrpc` with `key`; a web session, which only the
 * session routes need, is then opened with `password`, and refused when it
 * is empty. Any other value (or none) uses the password session for all.
 */
export interface SyncCredentials {
  odooUrl: string;
  username: string;
  password: string;
  database: string;
  authMode?: AuthMode;
  key?: KeyCredentials;
}

/** The server's answer to the activity ping, in the app's field names. */
export interface PingResult {
  state: "active" | "unknown";
  keyExpiry?: string;
  reconfirmDeadline?: string;
  /** The sync settings of Odoo, when the answer carries a `sync` object (erplibre_mobile_pairing 18.0.1.3.0). */
  sync?: ServerSyncDefaults;
}

/** Keeps the key of a paired record usable; OdooRpcClient asks it before each key-mode call. */
export interface KeyGuard {
  /** Usable key creds for creds' record, renewed first when due; null when the record must stop. */
  fresh(creds: SyncCredentials, opts: { refused?: boolean }): Promise<SyncCredentials | null>;
  noteServerState(creds: SyncCredentials, ping: PingResult): Promise<void>;
}

/** The server refused the key of a `/jsonrpc` call (Odoo AccessDenied). */
export class KeyRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KeyRefusedError";
  }
}

/** A key-mode record has no usable key: the guard is absent or says stop. */
export class KeyUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KeyUnavailableError";
  }
}

/**
 * A web session was needed (chat, bus, a `/mail/*` or `/web/session/*`
 * route) for a key-mode record that keeps no password. Raised before any
 * request; the message, translated, asks to sign in with a password.
 */
export class SessionRequiredError extends Error {
  constructor() {
    super(t("odoo.session_required"));
    this.name = "SessionRequiredError";
  }
}

/** Odoo version assumed in key mode, where no session reports the server's. */
export const KEY_MODE_ODOO_VERSION = 18;

const ACCESS_DENIED = "odoo.exceptions.AccessDenied";

/** Prefix of the key handles callWithRpc hands out in place of a session id. */
const KEY_HANDLE_PREFIX = "apikey:";

/** True for the credentials of a key-mode (paired) record. */
export function isKeyMode(creds: Pick<SyncCredentials, "authMode">): boolean {
  return creds.authMode === "apikey";
}

/**
 * The credentials of an application for one database. `key` is set only in
 * key mode, so password-mode credentials never carry the API key.
 */
export function credentialsOf(app: Application, database: string): SyncCredentials {
  const creds: SyncCredentials = {
    odooUrl: app.url,
    username: app.username,
    password: app.password,
    database,
    authMode: app.authMode,
  };
  if (app.authMode === "apikey") {
    creds.key = { uid: app.uid, key: app.apiKey, deviceUuid: app.deviceUuid };
  }
  return creds;
}

export interface StoredSession {
  sessionId: string;
  odooMajorVersion: number;
  /** ISO timestamp when the session was created — for local expiry enforcement. */
  createdAt?: string;
}

/** The notification type of the session user's partner row in a get_session_info answer. */
function notificationTypeOf(info: any): "email" | "inbox" | null {
  const rows: any[] = Array.isArray(info?.storeData?.["res.partner"]) ? info.storeData["res.partner"] : [];
  const pref = rows.find((r) => Number(r?.id) === Number(info?.partner_id))?.notification_preference;
  return pref === "email" || pref === "inbox" ? pref : null;
}

/** Who a session is (see OdooRpcClient.sessionInfo). */
export interface SessionInfo {
  uid: number;
  /** The companies the user may work in, the current one first. */
  companies: Array<{ id: number; name: string }>;
  currentCompany: number | null;
  /** The user's partner (0 when the server does not say). */
  partnerId: number;
  /** Member of the system administration group. */
  isSystem: boolean;
  /** Version the bus websocket handshake expects, null without the bus. */
  websocketWorkerVersion: string | null;
  /** Id of the internal-users group (`Store.internalUserGroupId`), null when the server does not say. */
  internalUserGroupId: number | null;
  /** End of the account-wide mute (`Store.settings.mute_until_dt`), null when not muted. */
  globalMuteUntil: string | null;
  /**
   * Odoo's general setting for the user's channels (`Store.settings.channel_notifications`,
   * false read as "mentions"); null when the session does not carry it.
   */
  channelNotifications: OdooNotify | null;
  /** The user is an internal user, not a portal one. */
  isInternalUser: boolean;
  /**
   * How Odoo notifies the user (`notification_preference` of the user's partner in
   * `storeData["res.partner"]`): by email or in the inbox; null when the server does not say.
   */
  notificationType: "email" | "inbox" | null;
  /**
   * Largest request body the server accepts, in bytes (`max_file_upload_size`:
   * the `web.max_file_upload_size` parameter, else 128 MiB). It bounds the
   * whole request, form fields included.
   */
  maxUploadSize: number;
  /**
   * The server's major version as it reports it (`server_version_info[0]`
   * of get_session_info) when that is a number, else null; null in key
   * mode, which reads no session info. Never StoredSession.odooMajorVersion,
   * whose 18 may be a default.
   */
  serverMajor: number | null;
}

/** `server_version_info[0]` when it is a number, else null. */
function serverMajorOf(info: any): number | null {
  const major = Array.isArray(info?.server_version_info) ? info.server_version_info[0] : null;
  return typeof major === "number" && Number.isInteger(major) ? major : null;
}

/** Odoo's request size limit when the server sends none (`DEFAULT_MAX_CONTENT_LENGTH`). */
export const DEFAULT_MAX_UPLOAD_SIZE = 128 * 1024 * 1024;

/** One field of fields_get, with the attributes the app asks for. */
export interface OdooFieldInfo {
  type: string;
  string?: string;
  required?: boolean;
  readonly?: boolean;
  relation?: string;
  selection?: Array<[string, string]>;
  /** Fields a computed or related field is derived from; empty or absent for a plain one. */
  depends?: string[];
}

/** Maximum session age in milliseconds (default: 24 hours). */
const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Field attributes fieldsGet asks for when the caller names none. */
const DEFAULT_FIELD_ATTRIBUTES = ["type", "string", "required", "readonly", "relation", "selection", "depends"];

/**
 * Raised when Odoo reports the session as no longer valid: JSON-RPC error
 * code 100, which Odoo sends only for SessionExpiredException. callWithAuth
 * re-authenticates on this error and on HTTP 401, never on message text.
 */
export class SessionExpiredError extends Error {}

/** A JSON-RPC error, with the Odoo exception class name when sent. */
export class OdooRpcError extends Error {
  constructor(message: string, readonly odooName: string | null) {
    super(message);
  }
}

/**
 * A request that provably never reached the server: the connection itself
 * failed (RawHttp's UNSENT). A caller may retry it at once; nothing of it
 * can have run there. callWithAuth passes it through unwrapped.
 */
export class RequestNotSentError extends Error {}

/**
 * The server did not answer: a read timeout, or a gateway in front of it
 * answering HTTP 502, 503 or 504. Unlike RequestNotSentError, the request
 * may have reached the server. A redirect (3xx) and a page that is not
 * Odoo's JSON are configuration errors and stay plain Errors.
 * callWithAuth passes it through unwrapped.
 */
export class ServerUnreachableError extends Error {}

/**
 * The messages of the TypeError fetch() raises when no answer came, one per
 * engine: Chromium ("Failed to fetch"), Firefox ("NetworkError when
 * attempting to fetch resource."), WebKit ("Load failed") and the fetch
 * polyfills ("Network request failed"). Anchored so that a programming
 * TypeError naming a fetch or network property does not match.
 */
const FETCH_FAILED_MESSAGE = /^Failed to fetch$|NetworkError|Load failed|Network request failed/;

/**
 * Whether e is the TypeError fetch() raises on the web path when no answer
 * came (FETCH_FAILED_MESSAGE): the request never reached the server.
 */
function isFetchFailure(e: unknown): boolean {
  return e instanceof TypeError && FETCH_FAILED_MESSAGE.test(e.message);
}

/**
 * Whether e says the server could not be reached, as opposed to a refusal:
 * a RequestNotSentError, a ServerUnreachableError, or a fetch failure
 * (isFetchFailure). Every other error — HTTP 3xx, 4xx or 500, a body that
 * is not JSON, an Odoo error, an auth refusal, any other TypeError — is a
 * refusal the user must see.
 */
export function isServerUnreachable(e: unknown): boolean {
  if (e instanceof RequestNotSentError || e instanceof ServerUnreachableError) return true;
  return isFetchFailure(e);
}

/**
 * The task a note is linked to on this server was deleted there. Raised by
 * pushNote instead of creating a new task: a record deleted on the server
 * is recreated only on explicit request (pushNote's recreateDeleted).
 * callWithAuth passes it through unwrapped.
 */
export class RemoteRecordDeletedError extends Error {}

/** An error of a subclass of Error, as opposed to a plain Error. */
function isTypedError(e: unknown): e is Error {
  return e instanceof Error && Object.getPrototypeOf(e) !== Error.prototype;
}

/**
 * SecureStorage key of the session for one url, user AND database: two
 * databases on the same url never share a session. Base64 of the UTF-8
 * bytes, since btoa() rejects characters above U+00FF.
 */
export function syncSessionKey(creds: SyncCredentials): string {
  const bytes = new TextEncoder().encode(`${creds.odooUrl}|${creds.username}|${creds.database}`);
  return StorageConstants.SYNC_SESSION_PREFIX + btoa(String.fromCharCode(...bytes));
}

/**
 * JSON-RPC transport to Odoo 16 to 18 through the standard routes only:
 * /web/session/authenticate, /web/dataset/call_kw, /jsonrpc and the public
 * database and version routes. Keeps one session per url, user and
 * database in SecureStorage and re-authenticates once when the server
 * reports it expired.
 *
 * A key-mode record (isKeyMode) makes its model calls on /jsonrpc with its
 * API key and never through a session: callWithRpc, callKw and the typed
 * helpers, sessionInfo without a stored password, userCompanies. A web
 * session is opened only by what needs one (callWithAuth, jsonRoute,
 * getSession, authenticate), with the record's stored password; without
 * one they throw SessionRequiredError before any request.
 *
 * The typed helpers (searchRead, nameSearch, fieldsGet, defaultGet,
 * checkAccess, messagePost) each run in their own authenticated call; a
 * caller chaining several model calls uses callWithRpc and jsonRpc
 * directly, and one that needs the session itself callWithAuth.
 */
export class OdooRpcClient {
  /** Diagnostic trail of the last authenticate() call — shown in retry errors. */
  private _lastAuthDiag: string = "";

  /**
   * Authenticates with an Odoo instance and stores the session ID in
   * SecureStorage. Returns the session ID.
   */
  async authenticate(creds: SyncCredentials): Promise<StoredSession> {
    if (isKeyMode(creds) && !creds.password) throw new SessionRequiredError();
    const baseUrl = this.normalizeUrl(creds.odooUrl);
    const endpoint = `${baseUrl}/web/session/authenticate`;
    const diag: string[] = [`→ POST ${endpoint}`];

    const resp = await this.rawPost(endpoint, { "Content-Type": "application/json" }, {
      jsonrpc: "2.0", method: "call", id: 1,
      params: { db: creds.database, login: creds.username, password: creds.password },
    });

    diag.push(`← HTTP ${resp.status}`);
    const headerKeys = Object.keys(resp.headers as object);
    diag.push(`  En-têtes: [${headerKeys.join(", ") || "aucun"}]`);

    const json = this.parseNativeResponse(resp, endpoint);
    if (json.error) throw new Error(`Odoo auth error: ${json.error.data?.message ?? json.error.message}`);

    const uid = json.result?.uid;
    if (!uid) throw new Error("Authentication failed — invalid credentials");
    diag.push(`  uid: ${uid}`);

    // Try 1: Set-Cookie header — Odoo 17+ rotates the session after login and
    // sends TWO Set-Cookie directives: first the old session with Max-Age=0
    // (deletion), then the new session. We must process each directive
    // separately and skip any that are being deleted (Max-Age=0 or past Expires).
    // Joining all directives with "; " and taking the first match would give the
    // OLD (already deleted) session_id.
    let sessionId: string = "";
    const headers = resp.headers as Record<string, string | string[]>;
    for (const [key, val] of Object.entries(headers)) {
      if (key.toLowerCase() === "set-cookie") {
        const directives = Array.isArray(val) ? val : [String(val)];
        diag.push(`  [1] Set-Cookie directives (${directives.length}):`);
        for (const directive of directives) {
          const match = directive.match(/session_id=([^;,\s]+)/i);
          if (!match) continue;
          const candidate = match[1];
          const isDeleting =
            /Max-Age\s*=\s*0/i.test(directive) ||
            /Expires\s*=\s*Thu,\s*01\s*Jan\s*1970/i.test(directive);
          if (isDeleting) {
            diag.push(`    - ${candidate.slice(0, 8)}… (Max-Age=0, ignoré)`);
          } else {
            sessionId = candidate;
            diag.push(`    - ${candidate.slice(0, 8)}… ✓ (valide)`);
          }
        }
        break;
      }
    }
    if (!sessionId) diag.push(`  [1] Set-Cookie: absent ou aucun session_id valide`);

    // Try 2: Android CookieManager store — for plain HTTP requests Android may
    // consume the Set-Cookie header internally, making it invisible in resp.headers.
    // CapacitorCookies.getCookies() reads directly from the WebView cookie store.
    if (!sessionId) {
      try {
        const cookies = await CapacitorCookies.getCookies({ url: baseUrl });
        const cookieKeys = Object.keys(cookies as object);
        diag.push(`  [2] CapacitorCookies: [${cookieKeys.join(", ") || "aucun"}]`);
        const fromCookies = (cookies as Record<string, string>)["session_id"] || "";
        if (fromCookies) {
          sessionId = fromCookies;
          diag.push(`  [2] session_id via CookieStore: ${sessionId.slice(0, 8)}…`);
        }
      } catch (e) {
        diag.push(`  [2] CapacitorCookies erreur: ${e}`);
      }
    }

    // Try 3: session_id in JSON body (Odoo 16, or when neither header path worked)
    if (!sessionId) {
      const fromJson = json.result?.session_id || "";
      diag.push(`  [3] JSON result.session_id: ${fromJson ? fromJson.slice(0, 8) + "…" : "absent"}`);
      sessionId = fromJson;
    }

    if (!sessionId) {
      const resultKeys = Object.keys(json.result || {}).slice(0, 20).join(", ");
      diag.push(`  Champs result: [${resultKeys}]`);
      const msg = diag.join("\n");
      console.warn("[sync] authenticate failed:\n" + msg);
      throw new Error(`session_id introuvable\n${msg}`);
    }

    // Persist in WebKit store (port-stripped URL — WebKit ignores port for cookies).
    const cookieUrl = this.cookieUrl(baseUrl);
    try {
      await CapacitorCookies.setCookie({ url: cookieUrl, key: "session_id", value: sessionId });
      const verify = await CapacitorCookies.getCookies({ url: cookieUrl });
      const stored2 = (verify as Record<string, string>)["session_id"] || "";
      diag.push(`  [cookie-store] cookieUrl=${cookieUrl} stored=${stored2 ? stored2.slice(0, 8) + "…" : "(vide)"}`);
    } catch (e) {
      diag.push(`  [cookie-store] err: ${e}`);
    }

    // Verify the session is immediately usable by Odoo via a lightweight call.
    // This tells us whether the Cookie header we send reaches Odoo correctly.
    try {
      const infoResp = await this.rawPost(
        `${baseUrl}/web/session/get_session_info`,
        { "Content-Type": "application/json", Cookie: `session_id=${sessionId}` },
        { jsonrpc: "2.0", method: "call", id: 99, params: {} }
      );
      const infoJson = this.parseNativeResponse(infoResp, "/web/session/get_session_info");
      if (infoJson.error) {
        diag.push(`  [verify] get_session_info ÉCHEC: code=${infoJson.error.code} msg=${infoJson.error.data?.message ?? infoJson.error.message}`);
      } else {
        diag.push(`  [verify] get_session_info OK: uid=${infoJson.result?.uid} session=${String(infoJson.result?.session_id ?? "").slice(0, 8)}…`);
      }
    } catch (e) {
      diag.push(`  [verify] get_session_info ERREUR: ${e}`);
    }

    this._lastAuthDiag = diag.join("\n");
    const odooMajorVersion: number = json.result?.server_version_info?.[0] ?? 18;
    const stored: StoredSession = { sessionId, odooMajorVersion, createdAt: new Date().toISOString() };
    await this.writeStored(syncSessionKey(creds), JSON.stringify(stored));
    try {
      this.onSessionStored?.(creds, stored);
    } catch (e) {
      console.warn("[sync] session listener failed:", e instanceof Error ? e.message : e);
    }
    const legacyKey = this.legacySessionKey(creds);
    if (legacyKey) await SecureStoragePlugin.remove({ key: legacyKey }).catch(() => {});
    return stored;
  }

  /**
   * Removes the session stored for creds' url, user and database, and the
   * sessionInfo answer read through it, so the next session call logs in
   * again. A missing session is no error. Odoo is asked to end the session
   * (/web/session/destroy) without waiting for its answer: a failure, an
   * unreachable server or http refused leaves the local removal as it is.
   */
  async forgetSession(creds: Pick<SyncCredentials, "odooUrl" | "username" | "database">): Promise<void> {
    const stored = await this.storedSession({ ...creds, password: "" });
    if (stored) {
      this.jsonRoute(creds.odooUrl, stored.sessionId, "/web/session/destroy", {}).catch((e) =>
        console.warn("[sync] session not ended on the server:", e instanceof Error ? e.name : e));
    }
    await this.removeStored(syncSessionKey({ ...creds, password: "" }));
    this._sessions.delete(`${creds.odooUrl}|${creds.username}|${creds.database}`);
  }

  /**
   * Called by authenticate once the new session is in SecureStorage, with
   * the credentials it was opened for; the native chat push copies it from
   * there. Synchronous: a listener with work to do queues it.
   */
  onSessionStored: ((creds: SyncCredentials, stored: StoredSession) => void) | null = null;

  /**
   * The session SecureStorage holds for the credentials, without logging
   * in: null when there is none, it is in the old plain-string format, or
   * it is older than SESSION_MAX_AGE_MS (then it is removed).
   */
  async storedSession(creds: SyncCredentials): Promise<StoredSession | null> {
    let parsed: any;
    try {
      const value = await this.readStored(syncSessionKey(creds));
      if (value === null) return null;
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
    if (!parsed?.sessionId || !parsed?.odooMajorVersion) return null;
    if (parsed.createdAt && Date.now() - new Date(parsed.createdAt).getTime() > SESSION_MAX_AGE_MS) {
      await this.removeStored(syncSessionKey(creds));
      return null;
    }
    return parsed as StoredSession;
  }

  /**
   * Returns the stored session (storedSession). If missing, expired or in
   * the old plain-string format, re-authenticates so the Odoo version is
   * also captured. A key-mode record without a stored password throws
   * SessionRequiredError, even with a session still stored.
   */
  async getSession(creds: SyncCredentials): Promise<StoredSession> {
    if (isKeyMode(creds) && !creds.password) throw new SessionRequiredError();
    return (await this.storedSession(creds)) ?? this.authenticate(creds);
  }

  /**
   * Wraps a JSON-RPC call with automatic re-auth on session expiry.
   * Passes both the session ID and the detected Odoo major version to fn.
   * Retries once after re-authenticating.
   *
   * Errors of a dedicated class (OdooRpcError, RemoteRecordDeletedError…)
   * reach the caller unwrapped, so it can still test their type; a plain
   * Error (HTTP status, unreadable answer) is wrapped with the session
   * diagnostic.
   *
   * Always a web session: a key-mode record gets the one its stored
   * password opens, and SessionRequiredError when it keeps none.
   */
  async callWithAuth<T>(
    creds: SyncCredentials,
    fn: (sessionId: string, odooVersion: number) => Promise<T>
  ): Promise<T> {
    if (isKeyMode(creds) && !creds.password) throw new SessionRequiredError();
    const session = await this.getSession(creds);
    const sid = session.sessionId.slice(0, 8);
    try {
      return await fn(session.sessionId, session.odooMajorVersion);
    } catch (e: unknown) {
      if (isTypedError(e) && !(e instanceof SessionExpiredError)) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof SessionExpiredError || /^HTTP 401\b/.test(msg)) {
        // Invalidate stale cached session before re-authenticating
        await this.removeStored(syncSessionKey(creds));
        let renewed: StoredSession;
        try {
          renewed = await this.authenticate(creds);
        } catch (authErr: unknown) {
          const authMsg = authErr instanceof Error ? authErr.message : String(authErr);
          throw new Error(`session expirée (${sid}…) puis re-auth échouée:\n${authMsg}`);
        }
        try {
          return await fn(renewed.sessionId, renewed.odooMajorVersion);
        } catch (retryErr: unknown) {
          if (isTypedError(retryErr) && !(retryErr instanceof SessionExpiredError)) throw retryErr;
          const retryMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
          throw new Error(
            `re-auth OK (${renewed.sessionId.slice(0, 8)}…) mais appel échoué:\n${retryMsg}\n\n` +
            `Diag auth:\n${this._lastAuthDiag}`
          );
        }
      }
      throw new Error(`erreur (session ${sid}…): ${msg}`);
    }
  }

  /**
   * The value SecureStorage holds under each session key, as this client
   * last read or wrote it, so a run of calls decrypts the key once: every
   * write and removal of these keys goes through writeStored and
   * removeStored, which keep it in step. Calls made together share one
   * read. A key read as absent or unreadable is not kept, so a session
   * stored later is read.
   */
  private _storedValues = new Map<string, Promise<string | null>>();

  /** The value under `key`, from the cache or else read once from SecureStorage; null when there is none. */
  private readStored(key: string): Promise<string | null> {
    const known = this._storedValues.get(key);
    if (known) return known;
    const read = SecureStoragePlugin.get({ key }).then((r) => r.value, () => null);
    this._storedValues.set(key, read);
    void read.then((value) => {
      if (value === null && this._storedValues.get(key) === read) this._storedValues.delete(key);
    });
    return read;
  }

  /** How many removals each key has seen, so a write that a removal overtakes does not cache what the store no longer holds. */
  private _removals = new Map<string, number>();

  /**
   * Writes `value` under `key` in SecureStorage, then in the cache; a failed
   * write leaves the cache as it was. The native calls run in order, so a
   * removal made while the write is in flight leaves the store empty: the
   * value is then not cached either.
   */
  private async writeStored(key: string, value: string): Promise<void> {
    const removals = this._removals.get(key) ?? 0;
    await SecureStoragePlugin.set({ key, value });
    if ((this._removals.get(key) ?? 0) === removals) this._storedValues.set(key, Promise.resolve(value));
  }

  /** Removes `key` from the cache and from SecureStorage; a key already absent is no error. */
  private async removeStored(key: string): Promise<void> {
    this._removals.set(key, (this._removals.get(key) ?? 0) + 1);
    this._storedValues.delete(key);
    await SecureStoragePlugin.remove({ key }).catch(() => {});
  }

  /** Sets the guard that key-mode calls ask for a usable key; null makes them fail. */
  setKeyGuard(guard: KeyGuard | null): void {
    this.keyGuard = guard;
  }

  private keyGuard: KeyGuard | null = null;

  /** The key-mode creds each key handle stands for, by handle. */
  private _keyHandles = new Map<string, SyncCredentials>();

  /**
   * Runs fn with a call token for model calls through jsonRpc.
   *
   * Password mode: the session id of callWithAuth, with its re-auth retry.
   * Key mode: a key handle, one per record, that jsonRpc sends to
   * `/jsonrpc` with the key the guard hands out, never through a session.
   * The handle is no cookie: fn passes it to jsonRpc and jsonRoute only
   * (jsonRoute then runs on the password session, see there). No guard, or
   * a guard answering null, throws KeyUnavailableError. A key the server
   * refuses asks the guard once with `{ refused: true }` and reruns fn with
   * the renewed key; a null answer there is KeyUnavailableError too. In key
   * mode fn receives KEY_MODE_ODOO_VERSION as the Odoo version.
   */
  async callWithRpc<T>(
    creds: SyncCredentials,
    fn: (token: string, odooVersion: number) => Promise<T>
  ): Promise<T> {
    if (!isKeyMode(creds)) return this.callWithAuth(creds, fn);
    const handle = KEY_HANDLE_PREFIX + `${creds.odooUrl}|${creds.username}|${creds.database}`;
    this._keyHandles.set(handle, await this.freshKeyCreds(creds, {}));
    try {
      return await fn(handle, KEY_MODE_ODOO_VERSION);
    } catch (e: unknown) {
      if (!(e instanceof KeyRefusedError)) throw e;
      this._keyHandles.set(handle, await this.freshKeyCreds(creds, { refused: true }));
      return fn(handle, KEY_MODE_ODOO_VERSION);
    }
  }

  /** The guard's creds for a key-mode call; KeyUnavailableError when it has none. */
  private async freshKeyCreds(
    creds: SyncCredentials,
    opts: { refused?: boolean }
  ): Promise<SyncCredentials> {
    const fresh = this.keyGuard ? await this.keyGuard.fresh(creds, opts) : null;
    if (!fresh?.key) {
      throw new KeyUnavailableError("API key unavailable: this record's calls are stopped");
    }
    return fresh;
  }

  /** Sends the activity ping of a key-mode record and hands the decoded answer to the guard. */
  async ping(creds: SyncCredentials, appVersion: string): Promise<void> {
    const kwargs = appVersion ? { app_version: appVersion } : {};
    const raw = await this.callKw(creds, "erplibre.mobile.device", "mobile_ping", [creds.key?.deviceUuid], kwargs);
    const ping: PingResult = { state: raw?.state === "active" ? "active" : "unknown" };
    if (typeof raw?.key_expiry === "string") ping.keyExpiry = raw.key_expiry;
    if (typeof raw?.reconfirm_deadline === "string") ping.reconfirmDeadline = raw.reconfirm_deadline;
    if (raw?.sync && typeof raw.sync === "object") ping.sync = serverSyncDefaultsFrom(raw.sync);
    await this.keyGuard?.noteServerState(creds, ping);
  }

  /**
   * Calls `object.execute_kw` on `{url}/jsonrpc` with creds.key. An error whose
   * `data.name` is Odoo's AccessDenied throws KeyRefusedError; every other
   * failure throws an Error whose message has the key masked, since a server
   * or proxy may echo the request back. A request that never left
   * (RequestNotSentError) keeps its class; a ServerUnreachableError keeps
   * its class too, with the key masked, since its message carries the start
   * of an answer that may echo the request.
   */
  private async keyRpc(
    creds: SyncCredentials,
    model: string,
    method: string,
    args: any[],
    kwargs: Record<string, any> = {}
  ): Promise<any> {
    const { uid, key } = creds.key!;
    const endpoint = `${this.normalizeUrl(creds.odooUrl)}/jsonrpc`;
    const mask = (text: string) => (key ? text.split(key).join("***") : text);

    let status: number;
    let json: any;
    try {
      const resp = await this.rawPost(
        endpoint,
        { "Content-Type": "application/json" },
        {
          jsonrpc: "2.0", method: "call", id: Date.now(),
          params: {
            service: "object", method: "execute_kw",
            args: [creds.database, uid, key, model, method, args, kwargs],
          },
        }
      );
      status = resp.status;
      json = this.parseNativeResponse(resp, endpoint);
    } catch (e: unknown) {
      if (e instanceof ServerUnreachableError) throw new ServerUnreachableError(mask(e.message));
      if (isTypedError(e)) throw e;
      throw new Error(mask(e instanceof Error ? e.message : String(e)));
    }

    if (json.error) {
      if (json.error.data?.name === ACCESS_DENIED) {
        throw new KeyRefusedError(`RPC ${model}.${method}: API key refused`);
      }
      const errMsg = json.error.data?.message ?? json.error.message ?? "Unknown RPC error";
      const errCode = json.error.code ?? "?";
      throw new OdooRpcError(
        mask(`RPC ${model}.${method} (HTTP ${status}, code ${errCode}): ${errMsg}`),
        json.error.data?.name ?? null
      );
    }
    return json.result;
  }

  /**
   * model.method on the server. `sessionId` is a session id or a key handle
   * of callWithRpc; a handle sends the call to `/jsonrpc` with the key.
   */
  async jsonRpc(
    odooUrl: string,
    sessionId: string,
    model: string,
    method: string,
    args: any[],
    kwargs: Record<string, any> = {}
  ): Promise<any> {
    const keyed = this._keyHandles.get(sessionId);
    if (keyed) return this.keyRpc(keyed, model, method, args, kwargs);
    const baseUrl = this.normalizeUrl(odooUrl);
    const endpoint = `${baseUrl}/web/dataset/call_kw`;

    // RawHttp bypasses Android's CookieHandler so the Cookie header reaches Odoo.
    const resp = await this.rawPost(
      endpoint,
      { "Content-Type": "application/json", Cookie: `session_id=${sessionId}` },
      { jsonrpc: "2.0", method: "call", id: Date.now(), params: { model, method, args, kwargs } }
    );

    const json = this.parseNativeResponse(resp, endpoint);
    if (json.error) {
      const errMsg = json.error.data?.message ?? json.error.message ?? "Unknown RPC error";
      const errCode = json.error.code ?? "?";
      if (json.error.code === 100) throw new SessionExpiredError(`session_expired (code ${errCode}): ${errMsg}`);
      throw new OdooRpcError(
        `RPC ${model}.${method} (HTTP ${resp.status}, code ${errCode}): ${errMsg}`,
        json.error.data?.name ?? null
      );
    }
    return json.result;
  }

  /**
   * The id of the user the credentials log in as, from the session
   * (/web/session/get_session_info, an authenticated route), read once per
   * server and database for the app's lifetime.
   */
  async currentUid(creds: SyncCredentials): Promise<number> {
    if (isKeyMode(creds) && creds.key?.uid) return creds.key.uid;
    return (await this.sessionInfo(creds)).uid;
  }

  /**
   * The companies the user may work in, the current one first. A key-mode
   * record reads them with its key (keySessionInfo), never through a
   * session; any other through sessionInfo.
   */
  async userCompanies(creds: SyncCredentials): Promise<Array<{ id: number; name: string }>> {
    if (isKeyMode(creds)) return (await this.keySessionInfo(creds)).companies;
    return (await this.sessionInfo(creds)).companies;
  }

  /**
   * sessionInfo's answer read with the key of a key-mode record: the user
   * (`res.users`) gives the uid, the partner and the companies, named from
   * `res.company`. What only a session reports keeps its default: no bus
   * version, not system, the server's default upload limit, no server major.
   */
  private async keySessionInfo(creds: SyncCredentials): Promise<SessionInfo> {
    const key = `${creds.odooUrl}|${creds.username}|${creds.database}|key`;
    const known = this._sessions.get(key);
    if (known) return known;
    const uid = Number(creds.key?.uid);
    const [user] = await this.callKw(creds, "res.users", "read", [[uid], ["partner_id", "company_id", "company_ids"]]);
    if (!user) throw new Error(`Utilisateur inconnu sur ${creds.odooUrl}.`);
    const ids: number[] = Array.isArray(user.company_ids) ? user.company_ids.map(Number) : [];
    const current = Array.isArray(user.company_id) ? Number(user.company_id[0]) || null : null;
    const rows: Array<{ id: number; name: string }> = ids.length === 0 ? [] : await this.callKw(
      creds, "res.company", "search_read", [], { domain: [["id", "in", ids]], fields: ["name"] });
    const companies = rows
      .map((c) => ({ id: Number(c.id), name: String(c.name ?? `#${c.id}`) }))
      .sort((a, b) => Number(b.id === current) - Number(a.id === current));
    const result: SessionInfo = {
      uid,
      companies,
      currentCompany: current,
      partnerId: Array.isArray(user.partner_id) ? Number(user.partner_id[0]) || 0 : 0,
      isSystem: false,
      websocketWorkerVersion: null,
      internalUserGroupId: null,
      globalMuteUntil: null,
      channelNotifications: null,
      isInternalUser: false,
      notificationType: null,
      maxUploadSize: DEFAULT_MAX_UPLOAD_SIZE,
      serverMajor: null,
    };
    this._sessions.set(key, result);
    return result;
  }

  /**
   * The user the credentials log in as and the companies they may work in
   * (user_companies of /web/session/get_session_info, an authenticated
   * route; current first), read once per server and database for the
   * app's lifetime. A key-mode record without a stored password, which
   * opens no session, gets keySessionInfo's answer.
   */
  async sessionInfo(creds: SyncCredentials, opts: { fresh?: boolean } = {}): Promise<SessionInfo> {
    if (isKeyMode(creds) && !creds.password) return this.keySessionInfo(creds);
    const key = `${creds.odooUrl}|${creds.username}|${creds.database}`;
    const known = this._sessions.get(key);
    if (known && !opts.fresh) return known;
    const info = await this.callWithAuth(creds, (sessionId) =>
      this.jsonRoute(creds.odooUrl, sessionId, "/web/session/get_session_info", {}));
    const uid = Number(info?.uid);
    if (!Number.isInteger(uid) || uid <= 0) throw new Error(`Utilisateur inconnu sur ${creds.odooUrl}.`);
    const allowed = Object.values(info?.user_companies?.allowed_companies ?? {}) as Array<{ id: number; name: string }>;
    const current = Number(info?.user_companies?.current_company) || null;
    const companies = allowed
      .map((c) => ({ id: Number(c.id), name: String(c.name ?? `#${c.id}`) }))
      .sort((a, b) => Number(b.id === current) - Number(a.id === current));
    const store = info?.storeData?.Store;
    const result: SessionInfo = {
      uid,
      companies,
      currentCompany: current,
      partnerId: Number(info?.partner_id) || 0,
      isSystem: info?.is_system === true,
      websocketWorkerVersion: typeof info?.websocket_worker_version === "string" ? info.websocket_worker_version : null,
      internalUserGroupId: Number(store?.internalUserGroupId) || null,
      globalMuteUntil: store?.settings?.mute_until_dt || null,
      channelNotifications: odooNotifyOf(store?.settings?.channel_notifications),
      isInternalUser: info?.is_internal_user === true,
      notificationType: notificationTypeOf(info),
      maxUploadSize: Number(info?.max_file_upload_size) > 0 ? Number(info.max_file_upload_size) : DEFAULT_MAX_UPLOAD_SIZE,
      serverMajor: serverMajorOf(info),
    };
    // A fresh read renews only what an administrator or the user changes during a session (the account-wide
    // mute, the general channel setting, the notification type, the upload limit); the rest, the server
    // major among it, stays as cached
    const kept = known && opts.fresh
      ? {
        ...known,
        globalMuteUntil: result.globalMuteUntil,
        channelNotifications: result.channelNotifications,
        notificationType: result.notificationType,
        maxUploadSize: result.maxUploadSize,
      }
      : result;
    this._sessions.set(key, kept);
    return kept;
  }

  /** sessionInfo's answers, per "url|username|database". */
  private _sessions = new Map<string, SessionInfo>();

  /**
   * Calls a JSON route of the web client (type="json"), such as
   * /mail/message/update_content, with the session cookie. Errors are
   * raised as jsonRpc raises them; a route answering NotFound (record gone,
   * or not the user's to change) gives odooName
   * "werkzeug.exceptions.NotFound". A key handle of callWithRpc in place of
   * the session runs the route on the record's password session
   * (callWithAuth), and throws SessionRequiredError when it keeps none.
   */
  async jsonRoute(
    odooUrl: string,
    sessionId: string,
    path: string,
    params: Record<string, any>
  ): Promise<any> {
    const keyed = this._keyHandles.get(sessionId);
    if (keyed) return this.callWithAuth(keyed, (sid) => this.jsonRoute(odooUrl, sid, path, params));
    const endpoint = `${this.normalizeUrl(odooUrl)}${path}`;
    const resp = await this.rawPost(
      endpoint,
      { "Content-Type": "application/json", Cookie: `session_id=${sessionId}` },
      { jsonrpc: "2.0", method: "call", id: Date.now(), params }
    );
    const json = this.parseNativeResponse(resp, endpoint);
    if (json.error) {
      const errMsg = json.error.data?.message ?? json.error.message ?? "Unknown RPC error";
      const errCode = json.error.code ?? "?";
      if (json.error.code === 100) throw new SessionExpiredError(`session_expired (code ${errCode}): ${errMsg}`);
      throw new OdooRpcError(`RPC ${path} (HTTP ${resp.status}, code ${errCode}): ${errMsg}`, json.error.data?.name ?? null);
    }
    return json.result;
  }

  // ─── Public routes ────────────────────────────────────────────────────────

  /**
   * Fetches the list of available databases from a public Odoo endpoint.
   * Returns an empty array if the server does not expose the list.
   */
  async listDatabases(url: string): Promise<string[]> {
    const baseUrl = this.normalizeUrl(url);
    const endpoint = `${baseUrl}/web/database/list`;
    const resp = await this.rawPost(endpoint, { "Content-Type": "application/json" },
      { jsonrpc: "2.0", method: "call", id: 1, params: {} });
    const json = this.parseNativeResponse(resp, endpoint);
    if (json.error) throw new Error(json.error.data?.message ?? json.error.message ?? "Unknown error");
    if (!Array.isArray(json.result)) return [];
    return json.result as string[];
  }

  /**
   * Returns the Odoo server version string (e.g. "17.0+e") from the public
   * /web/webclient/version_info endpoint. Returns null if unavailable.
   */
  async getServerVersion(url: string): Promise<string | null> {
    const baseUrl = this.normalizeUrl(url);
    const endpoint = `${baseUrl}/web/webclient/version_info`;
    try {
      const resp = await this.rawPost(endpoint, { "Content-Type": "application/json" },
        { jsonrpc: "2.0", method: "call", id: 1, params: {} });
      const json = this.parseNativeResponse(resp, endpoint);
      if (json.error || !json.result) return null;
      return (json.result.server_version as string) ?? null;
    } catch {
      return null;
    }
  }

  // ─── Typed helpers ────────────────────────────────────────────────────────

  /**
   * Major version of the server, from the stored session (logs in if none);
   * KEY_MODE_ODOO_VERSION for a key-mode record, which opens no session.
   */
  async odooVersion(creds: SyncCredentials): Promise<number> {
    if (isKeyMode(creds)) return KEY_MODE_ODOO_VERSION;
    return (await this.getSession(creds)).odooMajorVersion;
  }

  /** model.method(*args, **kwargs), authenticated: call_kw, or `/jsonrpc` in key mode (callWithRpc). */
  async callKw<T = any>(
    creds: SyncCredentials,
    model: string,
    method: string,
    args: any[] = [],
    kwargs: Record<string, any> = {}
  ): Promise<T> {
    return this.callWithRpc(creds, (sessionId) =>
      this.jsonRpc(creds.odooUrl, sessionId, model, method, args, kwargs)
    );
  }

  async searchRead<T = Record<string, any>>(
    creds: SyncCredentials,
    model: string,
    domain: any[],
    fields: string[],
    options: { limit?: number; offset?: number; order?: string; context?: Record<string, any> } = {}
  ): Promise<T[]> {
    return this.callKw(creds, model, "search_read", [], { domain, fields, ...options });
  }

  /**
   * Records whose display name matches name, as {id, name}. name_search
   * answers [[id, display_name], …] on every supported version.
   */
  async nameSearch(
    creds: SyncCredentials,
    model: string,
    name: string,
    options: { domain?: any[]; limit?: number; context?: Record<string, any> } = {}
  ): Promise<Array<{ id: number; name: string }>> {
    const rows: Array<[number, string]> = await this.callKw(creds, model, "name_search", [], {
      name,
      args: options.domain ?? [],
      operator: "ilike",
      limit: options.limit ?? 20,
      ...(options.context ? { context: options.context } : {}),
    });
    return (rows ?? []).map(([id, label]) => ({ id, name: label }));
  }

  /**
   * Field definitions of a model. An unknown model answers an OdooRpcError,
   * which makes this the existence test that needs no access to ir.model.
   */
  async fieldsGet(
    creds: SyncCredentials,
    model: string,
    attributes: string[] = DEFAULT_FIELD_ATTRIBUTES,
    fieldNames: string[] | null = null
  ): Promise<Record<string, OdooFieldInfo>> {
    return this.callKw(creds, model, "fields_get", fieldNames ? [fieldNames] : [], { attributes });
  }

  /** Server defaults of a new record of model for the given fields. */
  async defaultGet(
    creds: SyncCredentials,
    model: string,
    fields: string[],
    context: Record<string, any> = {}
  ): Promise<Record<string, any>> {
    return this.callKw(creds, model, "default_get", [fields], { context });
  }

  /**
   * Whether the user holds the model-level right for operation, or null
   * when the server answers none of the probes. Odoo 18 has has_access()
   * and keeps check_access_rights() deprecated; 16 and 17 have only
   * check_access_rights(). Record rules are not evaluated: a write can
   * still be refused on one record.
   */
  async checkAccess(
    creds: SyncCredentials,
    model: string,
    operation: "read" | "create" | "write" | "unlink"
  ): Promise<boolean | null> {
    const version = await this.odooVersion(creds);
    const probes: Array<() => Promise<unknown>> = [
      ...(version >= 18 ? [() => this.callKw(creds, model, "has_access", [[], operation])] : []),
      () => this.callKw(creds, model, "check_access_rights", [operation], { raise_exception: false }),
    ];
    for (const probe of probes) {
      try {
        return Boolean(await probe());
      } catch (e: unknown) {
        if (!(e instanceof OdooRpcError)) throw e;
      }
    }
    return null;
  }

  /**
   * Posts body (HTML) as a note in the record's chatter and returns the
   * mail.message id. Needs only read access on models whose
   * _mail_post_access is "read", such as account.move.
   *
   * Odoo 17 and 18 escape a body that arrives as a plain string (JSON-RPC
   * never sends Markup) unless body_is_html is set, and keep it HTML only
   * for an internal user; Odoo 16 has no such parameter and sanitizes the
   * string as HTML.
   */
  async messagePost(
    creds: SyncCredentials,
    model: string,
    resId: number,
    body: string,
    options: { subject?: string; attachmentIds?: number[] } = {}
  ): Promise<number> {
    const version = await this.odooVersion(creds);
    return this.callKw(creds, model, "message_post", [[resId]], {
      body,
      ...(version >= 17 ? { body_is_html: true } : {}),
      message_type: "comment",
      subtype_xmlid: "mail.mt_note",
      ...(options.subject ? { subject: options.subject } : {}),
      ...(options.attachmentIds?.length ? { attachment_ids: options.attachmentIds } : {}),
    });
  }

  // ─── Transport ────────────────────────────────────────────────────────────

  /**
   * Makes a POST request.
   *
   * On Android native: uses the RawHttp plugin, which bypasses Android's
   * CookieHandler so manually-set Cookie headers are preserved on plain HTTP
   * connections to IP addresses. If the plugin is absent (old APK), throws a
   * clear error — fetch() cannot be used as a fallback on Android because the
   * WebView blocks cross-origin requests (CORS) to Odoo servers.
   *
   * On web (dev mode): uses fetch() directly.
   *
   * An http:// url is refused (InsecureHttpError) unless the user allowed
   * unencrypted http in the options (see httpPolicy).
   */
  private async rawPost(
    url: string,
    headers: Record<string, string>,
    body: object
  ): Promise<{ status: number; headers: Record<string, string | string[]>; data: any }> {
    assertUrlAllowed(url);
    if (Capacitor.isNativePlatform()) {
      try {
        const resp = await RawHttp.post({ url, headers, body: JSON.stringify(body) });
        // headers holds one value per field; setCookies holds every
        // Set-Cookie, so a session_id that follows another cookie is kept
        const respHeaders: Record<string, string | string[]> = { ...resp.headers };
        if (resp.setCookies?.length) {
          for (const key of Object.keys(respHeaders)) {
            if (key.toLowerCase() === "set-cookie") delete respHeaders[key];
          }
          respHeaders["set-cookie"] = resp.setCookies;
        }
        return { status: resp.status, headers: respHeaders, data: resp.data };
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        if ((e as { code?: unknown } | null)?.code === RAW_HTTP_UNSENT) throw new RequestNotSentError(msg);
        // Sent, but no answer came before the read timeout
        if (/time(d)? ?out/i.test(msg)) throw new ServerUnreachableError(msg);
        if (msg.toLowerCase().includes("not implement")) {
          throw new Error(
            "Le plugin HTTP natif (RawHttp) n'est pas disponible. " +
            "Reconstruisez l'APK pour activer la synchronisation."
          );
        }
        throw e;
      }
    }
    // Web/dev path — fetch() works here (no Android WebView CORS restriction).
    // A request that gets no answer rejects with a TypeError, which
    // isServerUnreachable reads as an unreachable server.
    const resp = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const text = await resp.text();
    const respHeaders: Record<string, string | string[]> = {};
    // Optional chaining: test mocks may omit headers; real fetch() always has it.
    resp.headers?.forEach?.((val: string, key: string) => { respHeaders[key] = val; });
    // forEach gives each Set-Cookie on its own, the last overwriting the others:
    // all of them, as the native path gives them (an old session deleted after
    // the new one would otherwise hide it)
    const setCookies = (resp.headers as any)?.getSetCookie?.() as string[] | undefined;
    if (setCookies?.length) respHeaders["set-cookie"] = setCookies;
    return { status: resp.status, headers: respHeaders, data: text };
  }

  /** Ensures the URL has an http(s) scheme; defaults to https. */
  normalizeUrl(url: string): string {
    return normalizeOdooUrl(url);
  }

  /**
   * Returns the URL without a port suffix, for use with Android's WebKit
   * CookieManager. WebKit stores cookies by domain (ignoring port), so
   * setCookie/getCookies for http://host:8069 must use http://host to work.
   */
  private cookieUrl(url: string): string {
    return this.normalizeUrl(url).replace(/:\d+$/, "");
  }

  /**
   * Validates a CapacitorHttp response and returns its parsed JSON data.
   * Throws "HTTP <status> depuis <url> — <preview>" for a non-2xx status:
   * a ServerUnreachableError for 502, 503 and 504 (a gateway whose server
   * did not answer), a plain Error for every other one, 3xx included (the
   * re-auth on /^HTTP 401\b/ and the chat's /^HTTP 404\b/ read that
   * message). Data that is not a JSON object throws a plain Error too.
   */
  private parseNativeResponse(resp: { status: number; data: any }, url: string): any {
    const ok = resp.status >= 200 && resp.status < 300;
    if (!ok) {
      const preview = (typeof resp.data === "string" ? resp.data : JSON.stringify(resp.data))
        .slice(0, 200).replace(/\s+/g, " ");
      const message = `HTTP ${resp.status} depuis ${url} — ${preview}`;
      if (resp.status >= 502 && resp.status <= 504) throw new ServerUnreachableError(message);
      throw new Error(message);
    }
    // CapacitorHttp may return data as a string even with responseType:'json' in some
    // Android configurations. Attempt to parse if so.
    let data = resp.data;
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch {
        throw new Error(`Réponse non-JSON (HTTP ${resp.status}) de ${url} : ${data.slice(0, 200)}`);
      }
    }
    if (typeof data !== "object" || data === null) {
      throw new Error(`Réponse non-JSON (HTTP ${resp.status}) de ${url} : ${String(data).slice(0, 200)}`);
    }
    return data;
  }

  /** Session key of the older format, without the database; purged on login. */
  private legacySessionKey(creds: SyncCredentials): string | null {
    try {
      return StorageConstants.SYNC_SESSION_PREFIX + btoa(`${creds.odooUrl}|${creds.username}`);
    } catch {
      return null;
    }
  }
}
