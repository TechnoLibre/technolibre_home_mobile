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
 * An entry of a send or a receive may hold the summary of its changes
 * (traceChanges). It travels only when the server's
 * mobile_trace_settings() answers detail true: that answer is read when a
 * flush holds such an entry, once per probe of SYNC_LINK_MODEL (its
 * probedAt: 24 h found, 1 h missing, and any recheck), and kept in a
 * TraceSettingsStore. A refusal Odoo names (a module older than the
 * method) reads as off until the next probe; a transport failure sends
 * nothing and keeps the entries.
 *
 * The trace never raises and never adds a sync error: a failure is a
 * console warning naming the error class, the sync works the same without
 * it.
 */

import { ServerCapability } from "./databaseService";
import { CapabilityService } from "./odoo/capabilityService";
import { OdooRpcError, SyncCredentials } from "./odoo/odooRpcClient";
import { OdooCall } from "./map/trackSync";
import { isTraceChanges, TraceChanges } from "./traceChanges";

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
  /** The summary of a send or a receive, sent only when the server's detail is on; absent otherwise. */
  changes?: TraceChanges;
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

/** localStorage key of the detail setting read per server: a JSON object, one TraceSettings per config id. */
export const TRACE_SETTINGS_KEY = "sync.traceSettings";

/** The method of SYNC_LINK_MODEL answering whether the entries carry their changes. */
export const TRACE_SETTINGS_METHOD = "mobile_trace_settings";

/** The detail setting of a server, as read after the probe dated probedAt. */
export interface TraceSettings {
  probedAt: string;
  detail: boolean;
}

/**
 * Where the detail setting of each server is kept between two runs. load
 * gives the raw object stored ({} when none, or unreadable); save writes
 * the settings of every server. Neither throws.
 */
export interface TraceSettingsStore {
  load(): Record<string, unknown>;
  save(settings: Record<string, TraceSettings>): void;
}

/**
 * One localStorage value holding a JSON object: load gives {} when the key
 * is absent, does not parse or is not a plain object; save removes the key
 * when given {}. Neither throws: without storage the values live in memory
 * only.
 */
function localObjectStore<T>(key: string): { load(): Record<string, unknown>; save(value: Record<string, T>): void } {
  return {
    load() {
      try {
        const raw = localStorage.getItem(key);
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
      } catch {
        return {};
      }
    },
    save(value) {
      try {
        if (Object.keys(value).length === 0) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // no storage here: the values stay in memory only
      }
    },
  };
}

/** The TraceStore of the app: one localStorage value, removed when no entry waits. */
export const localTraceStore: TraceStore = localObjectStore<TraceEntry[]>(TRACE_PENDING_KEY);

/** The TraceSettingsStore of the app: one localStorage value, removed when no server has one. */
export const localTraceSettingsStore: TraceSettingsStore = localObjectStore<TraceSettings>(TRACE_SETTINGS_KEY);

/**
 * The TraceEntry value holds, as a store may hold anything: null when its
 * shape is not one. A changes that is not a TraceChanges is left out, the
 * entry kept; a valid one is copied.
 */
function readEntry(value: unknown): TraceEntry | null {
  const e = value as TraceEntry | null;
  if (!e || typeof e !== "object" || typeof e.model !== "string" || !Number.isInteger(e.resId)
    || typeof e.clientUuid !== "string" || e.clientUuid === "" || !TRACE_EVENTS.includes(e.event)
    || typeof e.at !== "string") return null;
  const entry: TraceEntry = { model: e.model, resId: e.resId, clientUuid: e.clientUuid, event: e.event, at: e.at };
  if (isTraceChanges(e.changes)) entry.changes = copyChanges(e.changes);
  return entry;
}

/** A copy of changes that shares nothing with it and holds only the keys of TraceChanges. */
function copyChanges(changes: TraceChanges): TraceChanges {
  const { fields, added, changed, moved, removed } = changes;
  return { fields: [...fields], added, changed, moved, removed };
}

/** Whether value is a TraceSettings, as a store may hold anything. */
function isTraceSettings(value: unknown): value is TraceSettings {
  const v = value as TraceSettings | null;
  return !!v && typeof v === "object" && typeof v.probedAt === "string" && typeof v.detail === "boolean";
}

/** Odoo errors that say the model or its method is gone: the probe is refreshed. */
const MODULE_GONE_ERRORS = new Set(["builtins.KeyError", "builtins.AttributeError"]);

export class SyncTraceService {
  /** The entries waiting per server (config id), oldest first. */
  private buffers = new Map<string, TraceEntry[]>();

  /** The detail setting read per server (config id), with the probe it belongs to. */
  private settings = new Map<string, TraceSettings>();

  /**
   * store is read once here: its well-formed entries, the newest
   * TRACE_BUFFER_MAX per server, start the buffer. settingsStore too: its
   * well-formed settings start the memo of each server's detail.
   */
  constructor(
    private capabilities: Pick<CapabilityService, "ensure" | "probe">,
    private appVersion: () => string,
    private now: () => Date = () => new Date(),
    private store: TraceStore = localTraceStore,
    private settingsStore: TraceSettingsStore = localTraceSettingsStore,
  ) {
    for (const [configId, entries] of Object.entries(store.load())) {
      const kept = Array.isArray(entries)
        ? entries.map(readEntry).filter((e): e is TraceEntry => e !== null).slice(-TRACE_BUFFER_MAX)
        : [];
      if (kept.length > 0) this.buffers.set(configId, kept);
    }
    for (const [configId, value] of Object.entries(settingsStore.load())) {
      if (isTraceSettings(value)) this.settings.set(configId, { probedAt: value.probedAt, detail: value.detail });
    }
  }

  /**
   * Buffers an exchange of link's record on the server configId; ignored
   * when the model is not traced or the link has no client uuid. changes,
   * a copy, goes with a send or a receive; a delete never keeps any.
   */
  note(
    configId: string,
    link: { model: string; resId: number; clientUuid?: string | null },
    event: TraceEvent,
    changes?: TraceChanges,
  ): void {
    if (!TRACED_MODELS.includes(link.model) || !link.clientUuid) return;
    const entry: TraceEntry = {
      model: link.model, resId: link.resId, clientUuid: link.clientUuid, event, at: this.now().toISOString(),
    };
    if (changes && event !== "delete") entry.changes = copyChanges(changes);
    this.keep(configId, [entry]);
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
    let detail = false;
    if (this.buffers.get(configId)?.some((e) => e.changes)) {
      const read = await this.detail(configId, cap.probedAt ?? "", call);
      if (read === null) return;
      detail = read;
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
        ...(detail && e.changes ? { changes: e.changes } : {}),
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

  /**
   * Whether the entries of configId carry their changes: the memo when it
   * belongs to the probe dated probedAt, otherwise TRACE_SETTINGS_METHOD
   * read through call, true only on an object answering detail true. A
   * refusal Odoo names (an AttributeError from a module older than the
   * method) reads false, with no probe; either answer is memoized with
   * probedAt and stored. Any other failure is a warning and null, nothing
   * memoized: the caller sends nothing.
   */
  private async detail(configId: string, probedAt: string, call: OdooCall): Promise<boolean | null> {
    const memo = this.settings.get(configId);
    if (memo && memo.probedAt === probedAt) return memo.detail;
    let detail: boolean;
    try {
      const answer: unknown = await call(SYNC_LINK_MODEL, TRACE_SETTINGS_METHOD, [], {});
      detail = !!answer && typeof answer === "object" && !Array.isArray(answer)
        && (answer as { detail?: unknown }).detail === true;
    } catch (e: unknown) {
      if (!(e instanceof OdooRpcError && e.odooName)) {
        console.warn("[sync] trace failed:", e instanceof Error ? e.name : typeof e);
        return null;
      }
      detail = false;
    }
    this.settings.set(configId, { probedAt, detail });
    this.settingsStore.save(Object.fromEntries(this.settings));
    return detail;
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
