/**
 * The trace in Odoo of who syncs each record: on a server with the
 * erplibre_mobile_sync module, its erplibre.mobile.sync.link table keeps,
 * per record, note and user, the phone, the app version and the dates of
 * the exchanges.
 *
 * note() buffers, per server, one entry per exchange of a TRACED_MODELS
 * record with a client uuid: a record sent (created or written), received
 * (a pull that changed the note) or deleted. The newest TRACE_BUFFER_MAX
 * entries of a server are kept, the oldest dropped. flush() sends a
 * server's whole buffer in one mobile_trace call; SyncService calls it at
 * the end of each operation that exchanges records with that server (a
 * syncAll, a push or a pull of one note), after the module was detected
 * by the cached probe of CapabilityService (24 h when found, 1 h when
 * missing; a sync started by hand probes again,
 * SyncService.recheckOptionalModels): a server without it, or whose model
 * lacks client_uuid, has its buffer dropped without any call; one never
 * probed keeps it. A refusal Odoo names drops the entries sent (KeyError
 * or AttributeError, the module removed since the probe, also probes
 * again); any other failure puts them back for the next operation.
 *
 * The buffer is written to a TraceStore (localStorage by default, key
 * TRACE_PENDING_KEY) after each change and read back when the service is
 * built, so entries noted before the app was closed or killed go with the
 * next flush. Entries taken by a flush leave the store before the call: a
 * kill during the call loses that batch rather than sending it twice.
 *
 * The trace never raises and never adds a sync error: a failure is a
 * console warning naming the error class, the sync works the same without
 * it.
 */

import { ServerCapability } from "./databaseService";
import { CapabilityService } from "./odoo/capabilityService";
import { OdooRpcError, SyncCredentials } from "./odoo/odooRpcClient";
import { OdooCall } from "./map/trackSync";

/** The model of erplibre_mobile_sync holding the trace. */
export const SYNC_LINK_MODEL = "erplibre.mobile.sync.link";

/** The models whose exchanges are traced. */
export const TRACED_MODELS: readonly string[] = ["project.task", "crm.lead"];

/** Entries kept per server between two runs, the newest. */
export const TRACE_BUFFER_MAX = 500;

export type TraceEvent = "send" | "receive" | "delete";

/** One exchange of a record, at (ISO 8601 UTC) the time it was noted. */
export interface TraceEntry {
  model: string;
  resId: number;
  clientUuid: string;
  event: TraceEvent;
  at: string;
}

/** localStorage key of the entries waiting: a JSON object, one array of TraceEntry per config id. */
export const TRACE_PENDING_KEY = "sync.tracePending";

const TRACE_EVENTS: readonly string[] = ["send", "receive", "delete"];

/**
 * Where the entries waiting are kept between two runs of the app. load
 * gives the raw object stored ({} when none, or unreadable); save writes
 * the entries of every server, {} meaning none waits. Neither throws.
 */
export interface TraceStore {
  load(): Record<string, unknown>;
  save(pending: Record<string, TraceEntry[]>): void;
}

/** The TraceStore of the app: one localStorage value, removed when no entry waits. */
export const localTraceStore: TraceStore = {
  load() {
    try {
      const raw = localStorage.getItem(TRACE_PENDING_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  },
  save(pending) {
    try {
      if (Object.keys(pending).length === 0) localStorage.removeItem(TRACE_PENDING_KEY);
      else localStorage.setItem(TRACE_PENDING_KEY, JSON.stringify(pending));
    } catch {
      // no storage here: the entries stay in memory only
    }
  },
};

/** Whether value has the shape of a TraceEntry, as a store may hold anything. */
function isTraceEntry(value: unknown): value is TraceEntry {
  const e = value as TraceEntry | null;
  return !!e && typeof e === "object" && typeof e.model === "string" && Number.isInteger(e.resId)
    && typeof e.clientUuid === "string" && e.clientUuid !== "" && TRACE_EVENTS.includes(e.event)
    && typeof e.at === "string";
}

/** Odoo errors that say the model or its method is gone: the probe is refreshed. */
const MODULE_GONE_ERRORS = new Set(["builtins.KeyError", "builtins.AttributeError"]);

export class SyncTraceService {
  /** The entries waiting per server (config id), oldest first. */
  private buffers = new Map<string, TraceEntry[]>();

  /** store is read once here: its well-formed entries, the newest TRACE_BUFFER_MAX per server, start the buffer. */
  constructor(
    private capabilities: Pick<CapabilityService, "ensure" | "probe">,
    private appVersion: () => string,
    private now: () => Date = () => new Date(),
    private store: TraceStore = localTraceStore,
  ) {
    for (const [configId, entries] of Object.entries(store.load())) {
      const kept = Array.isArray(entries) ? entries.filter(isTraceEntry).slice(-TRACE_BUFFER_MAX) : [];
      if (kept.length > 0) this.buffers.set(configId, kept);
    }
  }

  /**
   * Buffers an exchange of link's record on the server configId; ignored
   * when the model is not traced or the link has no client uuid.
   */
  note(
    configId: string,
    link: { model: string; resId: number; clientUuid?: string | null },
    event: TraceEvent,
  ): void {
    if (!TRACED_MODELS.includes(link.model) || !link.clientUuid) return;
    this.keep(configId, [{
      model: link.model, resId: link.resId, clientUuid: link.clientUuid, event, at: this.now().toISOString(),
    }]);
  }

  /** Whether entries wait for the server configId. */
  hasPending(configId: string): boolean {
    return (this.buffers.get(configId)?.length ?? 0) > 0;
  }

  /** A copy of the entries waiting for the server configId, oldest first. */
  pending(configId: string): TraceEntry[] {
    return [...(this.buffers.get(configId) ?? [])];
  }

  /**
   * Sends the entries waiting for configId in one mobile_trace call
   * through call, with the phone's device uuid (key mode) and the app
   * version when known. Never throws; see the module comment for what is
   * dropped and what is kept.
   */
  async flush(creds: SyncCredentials, configId: string, call: OdooCall): Promise<void> {
    if (!this.hasPending(configId)) return;
    let cap: ServerCapability | null;
    try {
      cap = await this.capabilities.ensure(creds, SYNC_LINK_MODEL, { online: true });
    } catch (e: unknown) {
      console.warn("[sync] trace failed:", e instanceof Error ? e.name : typeof e);
      return;
    }
    if (cap === null) return;
    if (cap.exists !== true || !("client_uuid" in (cap.fields ?? {}))) {
      this.drop(configId);
      return;
    }
    // A flush running beside this one may have taken them during the probe
    const entries = this.buffers.get(configId) ?? [];
    if (entries.length === 0) return;
    this.drop(configId);
    const kwargs: Record<string, string> = {};
    const deviceUuid = creds.key?.deviceUuid;
    if (deviceUuid) kwargs.device_uuid = deviceUuid;
    const version = this.appVersion();
    if (version) kwargs.app_version = version;
    try {
      await call(SYNC_LINK_MODEL, "mobile_trace", [entries.map((e) => ({
        model: e.model, res_id: e.resId, client_uuid: e.clientUuid, event: e.event, at: e.at,
      }))], kwargs);
    } catch (e: unknown) {
      if (e instanceof OdooRpcError && e.odooName) {
        console.warn("[sync] trace refused:", e.odooName);
        if (MODULE_GONE_ERRORS.has(e.odooName)) {
          await this.capabilities.probe(creds, SYNC_LINK_MODEL).catch(() => {});
        }
        return;
      }
      console.warn("[sync] trace failed:", e instanceof Error ? e.name : typeof e);
      // Back in front of what was noted during the call, the newest kept
      this.keep(configId, entries, true);
    }
  }

  /** Adds entries after (or, front, before) the buffer of configId, keeping the newest TRACE_BUFFER_MAX, then stores it. */
  private keep(configId: string, entries: TraceEntry[], front = false): void {
    const current = this.buffers.get(configId) ?? [];
    const merged = front ? [...entries, ...current] : [...current, ...entries];
    this.buffers.set(configId, merged.slice(-TRACE_BUFFER_MAX));
    this.save();
  }

  /** Empties the buffer of configId, in memory and in the store. */
  private drop(configId: string): void {
    this.buffers.delete(configId);
    this.save();
  }

  /** Writes every buffer to the store. */
  private save(): void {
    this.store.save(Object.fromEntries(this.buffers));
  }
}
