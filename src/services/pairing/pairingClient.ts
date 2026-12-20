import { normalizeOdooUrl } from "../../utils/odooUrl";
import { DEFAULT_AUTO_SYNC, DEFAULT_POLL_MINUTES, POLL_INTERVALS } from "../../models/application";
import { HttpResponse, PairingHttp, sessionIdFrom } from "./pairingHttp";
import {
  DeviceFields,
  ModuleAbsentError,
  PairCredentials,
  PairInfo,
  PairingError,
  PairingErrorCode,
  PairingErrorExtra,
  PairingResponse,
  ServerUnavailableError,
} from "./pairingTypes";

const ROUTE = "/erplibre_mobile/pair/";

type Json = Record<string, any>;

/** Outcome of one exchange: a decoded JSON object, or a non-JSON 404. */
type Answer = { json: Json; status: number } | { json: null; status: number };

/**
 * Client of the five pairing routes. Camel-case arguments go out as the
 * snake-case fields of the contract. Each call follows the database binding:
 * it sends the `session_id` held for the server, and on a non-JSON 404 or a
 * `database_mismatch` it fetches `/web/login?db=...` without following the
 * redirect, keeps the cookie it sets and retries once. Secrets travel only in
 * the request body; errors are built from the code and status.
 */
export class PairingClient {
  /** `session_id` per base URL, kept in memory only. */
  private readonly jar = new Map<string, string>();

  constructor(private readonly http: PairingHttp) {}

  async info(url: string, db?: string): Promise<PairInfo> {
    const query = db ? `?db=${encodeURIComponent(db)}` : "";
    const body = await this.call(url, "GET", `info${query}`, undefined, db);
    return {
      database: body.database,
      features: {
        qr: !!body.features?.qr,
        login: !!body.features?.login,
        totpMail: !!body.features?.totp_mail,
      },
      keyLifetimeDays: body.key_lifetime_days,
      reconfirmDays: body.reconfirm_days,
    };
  }

  async claim(
    url: string,
    req: { db: string; code: string } & DeviceFields
  ): Promise<PairingResponse> {
    const body = await this.call(url, "POST", "claim", {
      db: req.db,
      code: req.code,
      ...deviceBody(req),
    }, req.db);
    return decodePairingResponse(body);
  }

  async login(
    url: string,
    req: { db: string; login: string; password: string; totpCode?: string } & DeviceFields
  ): Promise<PairingResponse> {
    const body = await this.call(url, "POST", "login", {
      db: req.db,
      login: req.login,
      password: req.password,
      totp_code: req.totpCode,
      ...deviceBody(req),
    }, req.db);
    return decodePairingResponse(body);
  }

  async renew(
    url: string,
    req:
      | { db: string; deviceUuid: string; key: string }
      | { db: string; deviceUuid: string; login: string; password: string; totpCode?: string },
    facts: { phoneModel?: string; appVersion?: string } = {}
  ): Promise<PairCredentials> {
    const secret =
      "key" in req
        ? { key: req.key }
        : { login: req.login, password: req.password, totp_code: req.totpCode };
    const body = await this.call(url, "POST", "renew", {
      db: req.db,
      device_uuid: req.deviceUuid,
      ...secret,
      phone_model: facts.phoneModel,
      app_version: facts.appVersion,
    }, req.db);
    return decodeCredentials(body.credentials);
  }

  async mailCode(
    url: string,
    req: { db: string; login: string; password: string }
  ): Promise<void> {
    await this.call(url, "POST", "mail_code", {
      db: req.db,
      login: req.login,
      password: req.password,
    }, req.db);
  }

  /**
   * Runs one route with the database binding. Returns the success body;
   * throws `PairingError`, `ModuleAbsentError` or `ServerUnavailableError`.
   */
  private async call(
    url: string,
    method: "GET" | "POST",
    path: string,
    payload: Json | undefined,
    db: string | undefined
  ): Promise<Json> {
    const base = normalizeOdooUrl(url);
    let answer = await this.exchange(base, method, path, payload);
    if (needsBinding(answer) && db) {
      await this.bind(base, db);
      answer = await this.exchange(base, method, path, payload);
    }
    if (answer.json === null) {
      if (answer.status === 404) throw new ModuleAbsentError();
      throw new ServerUnavailableError(`pairing server answered ${answer.status}`);
    }
    if (answer.json.ok !== true) throw decodeError(answer.json, answer.status);
    return answer.json;
  }

  /** Sends one request carrying the held session, and classifies the answer. */
  private async exchange(
    base: string,
    method: "GET" | "POST",
    path: string,
    payload: Json | undefined
  ): Promise<Answer> {
    const headers: Record<string, string> = {};
    const held = this.jar.get(base);
    if (held) headers["Cookie"] = `session_id=${held}`;
    if (payload !== undefined) headers["Content-Type"] = "application/json";
    const resp = await this.send({
      method,
      url: `${base}${ROUTE}${path}`,
      headers,
      body: payload === undefined ? undefined : JSON.stringify(dropEmpty(payload)),
    });
    return { json: parseJsonAnswer(resp), status: resp.status };
  }

  /** Visits the login page for `db` and keeps the session cookie it sets. */
  private async bind(base: string, db: string): Promise<void> {
    const resp = await this.send({
      method: "GET",
      url: `${base}/web/login?db=${encodeURIComponent(db)}`,
      headers: {},
      followRedirects: false,
    });
    const sessionId = sessionIdFrom(resp.setCookies);
    if (sessionId) this.jar.set(base, sessionId);
  }

  private async send(req: Parameters<PairingHttp["request"]>[0]): Promise<HttpResponse> {
    try {
      return await this.http.request(req);
    } catch {
      throw new ServerUnavailableError("pairing server unreachable");
    }
  }
}

/** A non-JSON 404 or a `database_mismatch` asks for the binding retry. */
function needsBinding(answer: Answer): boolean {
  if (answer.json === null) return answer.status === 404;
  return answer.json.ok === false && answer.json.error === "database_mismatch";
}

/** The body as an object when it is JSON with an `ok` key, else `null`. */
function parseJsonAnswer(resp: HttpResponse): Json | null {
  try {
    const parsed = JSON.parse(resp.data);
    if (parsed && typeof parsed === "object" && "ok" in parsed) return parsed;
  } catch {
    // not JSON: handled as a non-contract answer
  }
  return null;
}

/** Drops undefined and empty-string fields: the contract reads them as absent. */
function dropEmpty(payload: Json): Json {
  const out: Json = {};
  for (const [key, value] of Object.entries(payload)) {
    if (value !== undefined && value !== null && value !== "") out[key] = value;
  }
  return out;
}

function deviceBody(req: DeviceFields): Json {
  return {
    device_name: req.deviceName,
    phone_model: req.phoneModel,
    app_version: req.appVersion,
    hardware_id: req.hardwareId,
    device_uuid: req.deviceUuid,
  };
}

function decodeError(body: Json, status: number): PairingError {
  const extra: PairingErrorExtra = {};
  if (typeof body.field === "string") extra.field = body.field;
  if (typeof body.database === "string") extra.database = body.database;
  if (typeof body.mfa_type === "string") extra.mfaType = body.mfa_type;
  if (typeof body.reconfirm_deadline === "string") extra.reconfirmDeadline = body.reconfirm_deadline;
  if (typeof body.retry_after === "number") extra.retryAfter = body.retry_after;
  return new PairingError(String(body.error) as PairingErrorCode, status, extra);
}

function decodeCredentials(c: Json): PairCredentials {
  return {
    uid: c.uid,
    key: c.key,
    keyExpiry: c.key_expiry,
    reconfirmDeadline: c.reconfirm_deadline,
  };
}

/**
 * The pairing answer as the app stores it. An auto_sync that is not a
 * boolean, or a poll interval outside POLL_INTERVALS, takes the app's
 * default (DEFAULT_AUTO_SYNC, DEFAULT_POLL_MINUTES).
 */
function decodePairingResponse(body: Json): PairingResponse {
  const a = body.application;
  return {
    application: {
      url: a.url,
      database: a.database,
      username: a.username,
      odooVersion: a.odoo_version,
      deviceUuid: a.device_uuid,
      deviceName: a.device_name,
      autoSync: typeof a.auto_sync === "boolean" ? a.auto_sync : DEFAULT_AUTO_SYNC,
      pollIntervalMinutes: POLL_INTERVALS.includes(a.poll_interval_minutes) ? a.poll_interval_minutes : DEFAULT_POLL_MINUTES,
      ntfyUrl: a.ntfy_url ?? "",
      ntfyTopic: a.ntfy_topic ?? "",
      ntfyToken: a.ntfy_token ?? "",
    },
    credentials: decodeCredentials(body.credentials),
  };
}
