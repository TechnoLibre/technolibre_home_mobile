/**
 * The trace in Odoo of who syncs each record: on a server with the
 * erplibre_mobile_sync module, its erplibre.mobile.sync.link table keeps,
 * per record, note and user, the phone, the app version and the dates of
 * the exchanges.
 *
 * note() buffers in memory, per server, one entry per exchange of a
 * TRACED_MODELS record with a client uuid: a record sent (created or
 * written), received (a pull that changed the note) or deleted. The
 * newest TRACE_BUFFER_MAX entries of a server are kept, the oldest
 * dropped. flush() sends a server's whole buffer in one mobile_trace call,
 * once per sync run, after the module was detected by the cached probe of
 * CapabilityService (24 h when found, 1 h when missing; a sync started by
 * hand probes again, SyncService.recheckOptionalModels): a server without
 * it, or whose model lacks client_uuid, has its buffer dropped without
 * any call; one never probed keeps it. A refusal Odoo names drops the entries sent (KeyError or
 * AttributeError, the module removed since the probe, also probes again);
 * any other failure puts them back for the next run. The buffer lives in
 * memory: a restart of the app loses it, which only shortens the trace.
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

/** Odoo errors that say the model or its method is gone: the probe is refreshed. */
const MODULE_GONE_ERRORS = new Set(["builtins.KeyError", "builtins.AttributeError"]);

export class SyncTraceService {
  /** The entries waiting per server (config id), oldest first. */
  private buffers = new Map<string, TraceEntry[]>();

  constructor(
    private capabilities: Pick<CapabilityService, "ensure" | "probe">,
    private appVersion: () => string,
    private now: () => Date = () => new Date(),
  ) {}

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
      this.buffers.delete(configId);
      return;
    }
    const entries = this.buffers.get(configId) ?? [];
    this.buffers.delete(configId);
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

  /** Adds entries after (or, front, before) the buffer of configId, keeping the newest TRACE_BUFFER_MAX. */
  private keep(configId: string, entries: TraceEntry[], front = false): void {
    const current = this.buffers.get(configId) ?? [];
    const merged = front ? [...entries, ...current] : [...current, ...entries];
    this.buffers.set(configId, merged.slice(-TRACE_BUFFER_MAX));
  }
}
