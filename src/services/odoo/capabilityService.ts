import { DatabaseService, ServerCapability } from "../databaseService";
import { syncConfigIdFor } from "../../models/syncConfig";
import { isServerUnreachable, OdooRpcClient, OdooRpcError, SyncCredentials } from "./odooRpcClient";

/** Age past which ensure() probes again, when online, a model the server has. */
export const CAPABILITY_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Age past which ensure() probes again, when online, a model the server
 * lacked: a module installed after that probe is seen within this delay.
 */
export const CAPABILITY_ABSENT_MAX_AGE_MS = 60 * 60 * 1000;

/**
 * How long cap stays fresh: CAPABILITY_MAX_AGE_MS when its model exists,
 * else CAPABILITY_ABSENT_MAX_AGE_MS.
 */
export function capabilityMaxAgeMs(cap: Pick<ServerCapability, "exists">): number {
  return cap.exists ? CAPABILITY_MAX_AGE_MS : CAPABILITY_ABSENT_MAX_AGE_MS;
}

/**
 * Whether cap says the server lacks its model, probed less than
 * CAPABILITY_ABSENT_MAX_AGE_MS before nowMs (epoch milliseconds). A
 * model never probed, found, or whose absence is older is not.
 */
export function knownAbsent(cap: ServerCapability | null, nowMs: number): boolean {
  return !!cap && !cap.exists && nowMs - new Date(cap.probedAt).getTime() < CAPABILITY_ABSENT_MAX_AGE_MS;
}

/**
 * Why recheck() asked no further, when it did not get every answer:
 * - unreachable: offline, or the server out of reach (isServerUnreachable);
 * - refused: the server answered with a failure tied to no one model — a
 *   login refused, an HTTP or server error — or with a server error on
 *   every model.
 */
export type RecheckStop = "unreachable" | "refused";

/** What recheck() found. */
export interface RecheckResult {
  /** At least one probe got the server's answer. */
  reached: boolean;
  /** Per model asked: the new probe, else the cache (null when none). */
  caps: Record<string, ServerCapability | null>;
  /** What ended the run, or null when each model got its answer or a server error of its own. */
  stopped: RecheckStop | null;
  /** The server's message when stopped is refused, else null. */
  error: string | null;
}

/** What ensureWithCause() found: the probe or the cache, and why no new probe came back. */
export interface EnsureResult {
  cap: ServerCapability | null;
  stopped: RecheckStop | null;
  /** The server's message when stopped is refused, else null. */
  error: string | null;
}

/**
 * How a failure ends recheck(): unreachable when isServerUnreachable(e),
 * else refused with e's message.
 */
function recheckEnd(e: unknown): Pick<RecheckResult, "stopped" | "error"> {
  if (isServerUnreachable(e)) return { stopped: "unreachable", error: null };
  return { stopped: "refused", error: e instanceof Error ? e.message : String(e) };
}

/** What an operation needs from a model. */
export type CapabilityNeed = "read" | "create" | "write" | "activities" | "chatter";

/**
 * Why a model cannot serve an operation on a server, or null when it can:
 * - unknown: never probed (offline on first use);
 * - missing_model: the model does not exist (module not installed);
 * - no_access: the user lacks the model-level right;
 * - no_activities / no_chatter: the model has no activity_ids / message_ids.
 * An access flag the server did not answer (null) does not block: the
 * server decides when the operation runs.
 */
export type UnusableReason = "unknown" | "missing_model" | "no_access" | "no_activities" | "no_chatter";

export function unusableReason(cap: ServerCapability | null, needs: CapabilityNeed[]): UnusableReason | null {
  if (!cap) return "unknown";
  if (!cap.exists) return "missing_model";
  for (const need of needs) {
    if (need === "read" && cap.canRead === false) return "no_access";
    if (need === "create" && cap.canCreate === false) return "no_access";
    if (need === "write" && cap.canWrite === false) return "no_access";
    if (need === "activities" && !cap.hasActivities) return "no_activities";
    if (need === "chatter" && !cap.hasChatter) return "no_chatter";
  }
  return null;
}

/**
 * Probes what a server allows on a model, through the standard API only,
 * and caches the answer per server in server_capabilities so it can be
 * checked offline. Never reads ir.model, which an ordinary internal user
 * cannot read on Odoo 17 and 18:
 * - existence and fields: fields_get, which answers KeyError on an
 *   unknown model;
 * - rights: OdooRpcClient.checkAccess for read, create and write;
 * - activities and chatter: activity_ids and message_ids among the fields.
 *
 * The cache can be stale (module uninstalled, rights changed): an
 * operation is validated again by the server when it runs.
 */
export class CapabilityService {
  constructor(
    private db: DatabaseService,
    private rpc: OdooRpcClient,
    private now: () => Date = () => new Date()
  ) {}

  /**
   * Probes model on the server and stores the result. A model the server
   * does not know (call_kw answers KeyError) is stored as exists=false
   * with the server's message; a fields_get refused with AccessError as an
   * existing model with no right. Any other failure — network, HTTP, a
   * server error raised for another reason — is thrown and leaves the
   * cache as it was.
   */
  async probe(creds: SyncCredentials, model: string): Promise<ServerCapability> {
    const configId = syncConfigIdFor(creds.odooUrl, creds.username, creds.database);
    const odooVersion = await this.rpc.odooVersion(creds);
    const base: ServerCapability = {
      configId, model, exists: false,
      canRead: null, canCreate: null, canWrite: null,
      hasActivities: false, hasChatter: false,
      fields: {}, odooVersion, probedAt: this.now().toISOString(), error: null,
    };
    let fields: Record<string, any>;
    try {
      fields = await this.rpc.fieldsGet(creds, model);
    } catch (e: unknown) {
      if (!(e instanceof OdooRpcError)) throw e;
      const denied = e.odooName === "odoo.exceptions.AccessError";
      if (!denied && e.odooName !== "builtins.KeyError") throw e;
      const cap: ServerCapability = denied
        ? { ...base, exists: true, canRead: false, canCreate: false, canWrite: false, error: e.message }
        : { ...base, error: e.message };
      await this.db.setServerCapability(cap);
      return cap;
    }
    const cap: ServerCapability = {
      ...base,
      exists: true,
      canRead: await this.rpc.checkAccess(creds, model, "read"),
      canCreate: await this.rpc.checkAccess(creds, model, "create"),
      canWrite: await this.rpc.checkAccess(creds, model, "write"),
      hasActivities: "activity_ids" in (fields ?? {}),
      hasChatter: "message_ids" in (fields ?? {}),
      fields: fields ?? {},
    };
    await this.db.setServerCapability(cap);
    return cap;
  }

  /** The cached probe, however old, or null. */
  async cached(configId: string, model: string): Promise<ServerCapability | null> {
    return this.db.getServerCapability(configId, model);
  }

  /**
   * The cached probe while younger than maxAgeMs, by default
   * capabilityMaxAgeMs of the cache (24 h found, 1 h missing); otherwise
   * a new probe when online, or the stale cache (null if none) when
   * offline or when the probe cannot reach the server.
   */
  async ensure(
    creds: SyncCredentials,
    model: string,
    options: { online: boolean; maxAgeMs?: number }
  ): Promise<ServerCapability | null> {
    return (await this.ensureWithCause(creds, model, options)).cap;
  }

  /**
   * ensure(), told with why no new probe came back: stopped and error
   * read as recheck() tells them (RecheckStop) — unreachable when offline
   * or when the probe could not reach the server, refused with the
   * server's message for any other failure (a login refused, an HTTP or
   * server error) — and are null when the cache was fresh or the probe
   * answered. cap is what ensure() serves: the stale cache, or null,
   * beside a stop.
   */
  async ensureWithCause(
    creds: SyncCredentials,
    model: string,
    options: { online: boolean; maxAgeMs?: number }
  ): Promise<EnsureResult> {
    const configId = syncConfigIdFor(creds.odooUrl, creds.username, creds.database);
    const cached = await this.cached(configId, model);
    const fresh = cached
      && this.now().getTime() - new Date(cached.probedAt).getTime() < (options.maxAgeMs ?? capabilityMaxAgeMs(cached));
    if (fresh) return { cap: cached, stopped: null, error: null };
    if (!options.online) return { cap: cached, stopped: "unreachable", error: null };
    try {
      return { cap: await this.probe(creds, model), stopped: null, error: null };
    } catch (e: unknown) {
      return { cap: cached, ...recheckEnd(e) };
    }
  }

  /**
   * Probes each of models again, in order, whatever the age of its cache;
   * a server failure never throws, a local database one does. Offline,
   * nothing is sent and the cache is served. The session is opened once,
   * before the first probe (OdooRpcClient.odooVersion), so a refused login
   * costs one request to /web/session/authenticate and not one per model:
   * Odoo counts failed logins per address and blocks the next ones
   * (base.login_cooldown_after, 5 by default). A probe that fails keeps
   * that model's cache; only an OdooRpcError, raised for that model, goes
   * on with the next one. Any other failure — the login, an expired
   * session that cannot be renewed, HTTP, the network — ends the run and
   * is told in stopped (RecheckStop) and error. With clear, once the
   * server answered one probe, every other probe cached for this server
   * (models not in models included) is dropped, so the next ensure() of
   * each asks the server again, and the models not probed read null.
   */
  async recheck(
    creds: SyncCredentials,
    models: readonly string[],
    options: { online: boolean; clear?: boolean }
  ): Promise<RecheckResult> {
    const configId = syncConfigIdFor(creds.odooUrl, creds.username, creds.database);
    const caps: Record<string, ServerCapability | null> = {};
    const fresh: ServerCapability[] = [];
    let end: Pick<RecheckResult, "stopped" | "error"> | null = options.online
      ? null
      : { stopped: "unreachable", error: null };
    let modelError: string | null = null;
    if (!end) {
      try {
        await this.rpc.odooVersion(creds);
      } catch (e: unknown) {
        end = recheckEnd(e);
      }
    }
    for (const model of models) {
      if (!end) {
        try {
          const cap = await this.probe(creds, model);
          fresh.push(cap);
          caps[model] = cap;
          continue;
        } catch (e: unknown) {
          if (e instanceof OdooRpcError) modelError = e.message;
          else end = recheckEnd(e);
        }
      }
      caps[model] = await this.cached(configId, model);
    }
    if (!end && fresh.length === 0 && modelError !== null) end = { stopped: "refused", error: modelError };
    if (options.clear && fresh.length > 0) {
      await this.db.deleteServerCapabilities(configId);
      for (const cap of fresh) await this.db.setServerCapability(cap);
      for (const model of models) if (!fresh.some((c) => c.model === model)) caps[model] = null;
    }
    return { reached: fresh.length > 0, caps, stopped: end?.stopped ?? null, error: end?.error ?? null };
  }
}
