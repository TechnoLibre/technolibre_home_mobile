import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from "vitest";
import {
  localTraceSettingsStore, localTraceStore, SyncTraceService, SYNC_LINK_MODEL, TRACE_BUFFER_MAX, TRACE_PENDING_KEY,
  TRACE_SETTINGS_KEY, TraceEntry, TraceSettings, TraceStore,
} from "../services/syncTrace";
import { TraceChanges } from "../services/traceChanges";
import { OdooRpcError, SyncCredentials } from "../services/odoo/odooRpcClient";
import type { OdooCall } from "../services/map/trackSync";

const CREDS: SyncCredentials = {
  odooUrl: "https://odoo.example.com",
  username: "admin",
  password: "secret",
  database: "mydb",
};
const KEY_CREDS: SyncCredentials = {
  odooUrl: "https://odoo.example.com",
  username: "admin",
  password: "",
  database: "mydb",
  authMode: "apikey",
  key: { uid: 2, key: "k", deviceUuid: "dev-1" },
};
const AT = "2026-12-15T10:00:00.000Z";
const TRACED = { exists: true, fields: { client_uuid: {} } };

/** A store kept in memory: saved holds what the service wrote last, null before any write. */
function memoryStore(initial: Record<string, unknown> = {}) {
  const store = {
    saved: null as Record<string, TraceEntry[]> | null,
    load: vi.fn(() => initial),
    save: vi.fn((pending: Record<string, TraceEntry[]>) => { store.saved = structuredClone(pending); }),
  };
  return store;
}

const CHANGES: TraceChanges = { fields: ["title"], added: 1, changed: 0, moved: 0, removed: 0 };
const T3 = { model: "project.task", resId: 3, clientUuid: "c-3" };
const T5 = { model: "project.task", resId: 5, clientUuid: "c-5" };

/** Settings kept in memory: saved holds what the service wrote last, null before any write. */
function settingsStore(initial: Record<string, unknown> = {}) {
  const store = {
    saved: null as Record<string, TraceSettings> | null,
    load: vi.fn(() => initial),
    save: vi.fn((s: Record<string, TraceSettings>) => { store.saved = structuredClone(s); }),
  };
  return store;
}

describe("SyncTraceService", () => {
  let capabilities: { ensure: ReturnType<typeof vi.fn>; probe: ReturnType<typeof vi.fn> };
  let call: Mock<OdooCall>;
  let t: SyncTraceService;

  beforeEach(() => {
    capabilities = { ensure: vi.fn(), probe: vi.fn() };
    call = vi.fn<OdooCall>();
    t = new SyncTraceService(capabilities as any, () => "", () => new Date(AT), memoryStore());
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("buffers only traced models with a client uuid", () => {
    t.note("cfg", { model: "account.move", resId: 1, clientUuid: "c-1" }, "send");
    t.note("cfg", { model: "project.task", resId: 2, clientUuid: null }, "send");
    t.note("cfg", { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
    expect(t.pending("cfg")).toEqual([
      { model: "project.task", resId: 3, clientUuid: "c-3", event: "send", at: AT },
    ]);
  });

  it("pending is a copy of the buffer", () => {
    t.note("cfg", { model: "crm.lead", resId: 3, clientUuid: "c-3" }, "receive");
    t.pending("cfg").length = 0;
    expect(t.hasPending("cfg")).toBe(true);
    expect(t.hasPending("other")).toBe(false);
  });

  it("keeps the newest TRACE_BUFFER_MAX entries per server", () => {
    t.note("other", { model: "crm.lead", resId: 9, clientUuid: "c-9" }, "send");
    for (let i = 0; i <= TRACE_BUFFER_MAX; i++) {
      t.note("cfg", { model: "project.task", resId: i, clientUuid: `c-${i}` }, "send");
    }
    const kept = t.pending("cfg");
    expect(kept).toHaveLength(TRACE_BUFFER_MAX);
    expect(kept[0].resId).toBe(1);
    expect(kept.at(-1)!.resId).toBe(TRACE_BUFFER_MAX);
    expect(t.pending("other")).toHaveLength(1);
  });

  it("flushes nothing and calls nothing when the buffer is empty", async () => {
    await t.flush(CREDS, "cfg", call);
    expect(capabilities.ensure).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  for (const [label, cap] of [
    ["without the model", { exists: false, fields: {} }],
    ["with a model lacking client_uuid", { exists: true, fields: { name: {} } }],
  ] as const) {
    it(`drops the buffer without a call on a server without the module (${label})`, async () => {
      capabilities.ensure.mockResolvedValue(cap);
      t.note("cfg", { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
      await t.flush(CREDS, "cfg", call);
      expect(capabilities.ensure).toHaveBeenCalledWith(CREDS, SYNC_LINK_MODEL, { online: true });
      expect(call).not.toHaveBeenCalled();
      expect(t.hasPending("cfg")).toBe(false);
    });
  }

  it("keeps the buffer when the module was never probed", async () => {
    capabilities.ensure.mockResolvedValue(null);
    t.note("cfg", { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
    await t.flush(CREDS, "cfg", call);
    expect(call).not.toHaveBeenCalled();
    expect(t.pending("cfg")).toHaveLength(1);
  });

  it("sends one mobile_trace call with the device uuid and app version", async () => {
    capabilities.ensure.mockResolvedValue(TRACED);
    t = new SyncTraceService(capabilities as any, () => "1.2.3", () => new Date(AT), memoryStore());
    t.note("cfg", { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
    t.note("cfg", { model: "crm.lead", resId: 4, clientUuid: "c-4" }, "receive");
    await t.flush(KEY_CREDS, "cfg", call);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(SYNC_LINK_MODEL, "mobile_trace", [[
      { model: "project.task", res_id: 3, client_uuid: "c-3", event: "send", at: AT },
      { model: "crm.lead", res_id: 4, client_uuid: "c-4", event: "receive", at: AT },
    ]], { device_uuid: "dev-1", app_version: "1.2.3" });
    expect(t.hasPending("cfg")).toBe(false);
  });

  it("sends no device uuid in password mode and no version when empty", async () => {
    capabilities.ensure.mockResolvedValue(TRACED);
    t.note("cfg", { model: "project.task", resId: 3, clientUuid: "c-3" }, "delete");
    await t.flush(CREDS, "cfg", call);
    expect(call).toHaveBeenCalledWith(SYNC_LINK_MODEL, "mobile_trace", [[
      { model: "project.task", res_id: 3, client_uuid: "c-3", event: "delete", at: AT },
    ]], {});
  });

  it("a KeyError probes again and drops the entries, never throws", async () => {
    capabilities.ensure.mockResolvedValue(TRACED);
    capabilities.probe.mockRejectedValue(new Error("offline"));
    call.mockRejectedValue(new OdooRpcError("missing", "builtins.KeyError"));
    t.note("cfg", { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
    await expect(t.flush(CREDS, "cfg", call)).resolves.toBeUndefined();
    expect(capabilities.probe).toHaveBeenCalledWith(CREDS, SYNC_LINK_MODEL);
    expect(t.hasPending("cfg")).toBe(false);
    expect(console.warn).toHaveBeenCalledWith("[sync] trace refused:", "builtins.KeyError");
  });

  it("another refusal by Odoo drops the entries without a probe", async () => {
    capabilities.ensure.mockResolvedValue(TRACED);
    call.mockRejectedValue(new OdooRpcError("denied", "odoo.exceptions.AccessError"));
    t.note("cfg", { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
    await expect(t.flush(CREDS, "cfg", call)).resolves.toBeUndefined();
    expect(capabilities.probe).not.toHaveBeenCalled();
    expect(t.hasPending("cfg")).toBe(false);
  });

  it("a transport failure keeps the entries for the next run", async () => {
    capabilities.ensure.mockResolvedValue(TRACED);
    call.mockRejectedValue(new Error("offline"));
    t.note("cfg", { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
    await expect(t.flush(CREDS, "cfg", call)).resolves.toBeUndefined();
    expect(t.pending("cfg")).toHaveLength(1);
    expect(capabilities.probe).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith("[sync] trace failed:", "Error");
  });

  it("entries put back go before those noted during the call, bounded", async () => {
    capabilities.ensure.mockResolvedValue(TRACED);
    t.note("cfg", { model: "project.task", resId: 1, clientUuid: "c-1" }, "send");
    call.mockImplementation(async () => {
      for (let i = 2; i <= TRACE_BUFFER_MAX + 1; i++) {
        t.note("cfg", { model: "project.task", resId: i, clientUuid: `c-${i}` }, "send");
      }
      throw new Error("offline");
    });
    await t.flush(CREDS, "cfg", call);
    const kept = t.pending("cfg");
    expect(kept).toHaveLength(TRACE_BUFFER_MAX);
    expect(kept[0].resId).toBe(2);
    expect(kept.at(-1)!.resId).toBe(TRACE_BUFFER_MAX + 1);
  });

  it("a failing capability check never throws and keeps the buffer", async () => {
    capabilities.ensure.mockRejectedValue(new Error("db"));
    t.note("cfg", { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
    await expect(t.flush(CREDS, "cfg", call)).resolves.toBeUndefined();
    expect(call).not.toHaveBeenCalled();
    expect(t.pending("cfg")).toHaveLength(1);
  });

  it("two flushes at once make one call", async () => {
    capabilities.ensure.mockResolvedValue(TRACED);
    t.note("cfg", { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
    await Promise.all([t.flush(CREDS, "cfg", call), t.flush(CREDS, "cfg", call)]);
    expect(call).toHaveBeenCalledTimes(1);
  });
});

describe("SyncTraceService — detailed trace", () => {
  let capabilities: { ensure: ReturnType<typeof vi.fn>; probe: ReturnType<typeof vi.fn> };
  let settings: ReturnType<typeof settingsStore>;
  let answer: unknown;
  let call: Mock<OdooCall>;
  let t: SyncTraceService;
  const settingsCalls = () => call.mock.calls.filter((c) => c[1] === "mobile_trace_settings");
  const traced = () => call.mock.calls.filter((c) => c[1] === "mobile_trace").map((c) => c[2][0]);

  beforeEach(() => {
    capabilities = { ensure: vi.fn().mockResolvedValue({ ...TRACED, probedAt: "P1" }), probe: vi.fn() };
    settings = settingsStore();
    answer = { detail: true };
    call = vi.fn<OdooCall>(async (_model: string, method: string) => (method === "mobile_trace_settings" ? answer : 1));
    t = new SyncTraceService(capabilities as any, () => "", () => new Date(AT), memoryStore(), settings);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("note keeps the changes of a send and a receive, never of a delete", () => {
    t.note("cfg", T3, "send", CHANGES);
    t.note("cfg", T3, "receive", CHANGES);
    t.note("cfg", T5, "delete", CHANGES);
    expect(t.pending("cfg").map((e) => e.changes)).toEqual([CHANGES, CHANGES, undefined]);
  });

  it("detail on: each entry carries its changes", async () => {
    t.note("cfg", T3, "send", CHANGES);
    t.note("cfg", T5, "delete");
    await t.flush(CREDS, "cfg", call);
    expect(call).toHaveBeenNthCalledWith(1, SYNC_LINK_MODEL, "mobile_trace_settings", [], {});
    expect(call).toHaveBeenNthCalledWith(2, SYNC_LINK_MODEL, "mobile_trace", [[
      { model: "project.task", res_id: 3, client_uuid: "c-3", event: "send", at: AT, changes: CHANGES },
      { model: "project.task", res_id: 5, client_uuid: "c-5", event: "delete", at: AT },
    ]], {});
    expect(settings.saved).toEqual({ cfg: { probedAt: "P1", detail: true } });
  });

  for (const off of [{ detail: false }, true, null, { detail: "yes" }, []]) {
    it(`detail off (${JSON.stringify(off)}): no entry carries changes`, async () => {
      answer = off;
      t.note("cfg", T3, "send", CHANGES);
      await t.flush(CREDS, "cfg", call);
      expect(traced()).toEqual([[{ model: "project.task", res_id: 3, client_uuid: "c-3", event: "send", at: AT }]]);
    });
  }

  it("no entry with changes: the settings are not read", async () => {
    t.note("cfg", T3, "send");
    await t.flush(CREDS, "cfg", call);
    expect(settingsCalls()).toHaveLength(0);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("the settings are read once per probe, again after a new probe", async () => {
    t.note("cfg", T3, "send", CHANGES);
    await t.flush(CREDS, "cfg", call);
    t.note("cfg", T3, "send", CHANGES);
    await t.flush(CREDS, "cfg", call);
    expect(settingsCalls()).toHaveLength(1);
    capabilities.ensure.mockResolvedValue({ ...TRACED, probedAt: "P2" });
    answer = { detail: false };
    t.note("cfg", T3, "send", CHANGES);
    await t.flush(CREDS, "cfg", call);
    expect(settingsCalls()).toHaveLength(2);
    expect(traced()[2][0]).not.toHaveProperty("changes");
  });

  it("the settings kept survive a restart", async () => {
    t.note("cfg", T3, "send", CHANGES);
    await t.flush(CREDS, "cfg", call);
    const restarted = new SyncTraceService(
      capabilities as any, () => "", () => new Date(AT), memoryStore(), settingsStore(settings.saved!),
    );
    restarted.note("cfg", T3, "send", CHANGES);
    await restarted.flush(CREDS, "cfg", call);
    expect(settingsCalls()).toHaveLength(1);
    expect(traced()[1][0].changes).toEqual(CHANGES);
  });

  it("malformed settings stored are ignored", async () => {
    t = new SyncTraceService(capabilities as any, () => "", () => new Date(AT), memoryStore(),
      settingsStore({ cfg: { probedAt: 1, detail: "yes" }, other: null }));
    t.note("cfg", T3, "send", CHANGES);
    await t.flush(CREDS, "cfg", call);
    expect(settingsCalls()).toHaveLength(1);
  });

  it("a module without the method reads as off: the entries go, no probe, not asked again before the next probe", async () => {
    call.mockImplementation(async (_m: string, method: string) => {
      if (method === "mobile_trace_settings") throw new OdooRpcError("no method", "builtins.AttributeError");
      return 1;
    });
    t.note("cfg", T3, "send", CHANGES);
    await expect(t.flush(CREDS, "cfg", call)).resolves.toBeUndefined();
    expect(traced()).toEqual([[{ model: "project.task", res_id: 3, client_uuid: "c-3", event: "send", at: AT }]]);
    expect(capabilities.probe).not.toHaveBeenCalled();
    expect(settings.saved).toEqual({ cfg: { probedAt: "P1", detail: false } });
    t.note("cfg", T3, "send", CHANGES);
    await t.flush(CREDS, "cfg", call);
    expect(settingsCalls()).toHaveLength(1);
  });

  it("a transport failure reading the settings sends nothing and keeps the entries", async () => {
    call.mockImplementation(async (_m: string, method: string) => {
      if (method === "mobile_trace_settings") throw new TypeError("Failed to fetch");
      return 1;
    });
    t.note("cfg", T3, "send", CHANGES);
    await expect(t.flush(CREDS, "cfg", call)).resolves.toBeUndefined();
    expect(traced()).toEqual([]);
    expect(t.pending("cfg").map((e) => e.changes)).toEqual([CHANGES]);
    expect(settings.saved).toBeNull();
    expect(console.warn).toHaveBeenCalledWith("[sync] trace failed:", "TypeError");
  });

  it("entries put back by a failed send keep their changes", async () => {
    call.mockImplementation(async (_m: string, method: string) => {
      if (method === "mobile_trace_settings") return { detail: true };
      throw new Error("offline");
    });
    t.note("cfg", T3, "send", CHANGES);
    await t.flush(CREDS, "cfg", call);
    expect(t.pending("cfg").map((e) => e.changes)).toEqual([CHANGES]);
  });
});

describe("SyncTraceService — entries kept on the device", () => {
  const entry = (resId: number, event = "send"): TraceEntry =>
    ({ model: "project.task", resId, clientUuid: `c-${resId}`, event: event as TraceEntry["event"], at: AT });
  let capabilities: { ensure: ReturnType<typeof vi.fn>; probe: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    capabilities = { ensure: vi.fn().mockResolvedValue(TRACED), probe: vi.fn() };
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("starts from the entries stored, malformed ones left out, the newest TRACE_BUFFER_MAX kept", () => {
    const many = Array.from({ length: TRACE_BUFFER_MAX + 1 }, (_, i) => entry(i));
    const store = memoryStore({
      cfg: [entry(1), { model: "project.task", resId: "x" }, null, entry(2, "bogus"), entry(3)],
      big: many,
      broken: "not a list",
    });
    const t = new SyncTraceService(capabilities as any, () => "", () => new Date(AT), store);
    expect(t.pending("cfg")).toEqual([entry(1), entry(3)]);
    expect(t.pending("big")).toHaveLength(TRACE_BUFFER_MAX);
    expect(t.pending("big")[0].resId).toBe(1);
    expect(t.hasPending("broken")).toBe(false);
  });

  it("an entry stored with malformed changes is kept without them", () => {
    const store = memoryStore({ cfg: [
      { ...entry(1), changes: { fields: ["text"], added: 1, changed: 0, moved: 0, removed: 0 } },
      { ...entry(2), changes: CHANGES },
    ] });
    const t = new SyncTraceService(capabilities as any, () => "", () => new Date(AT), store);
    const [first, second] = t.pending("cfg");
    expect(first).toEqual(entry(1));
    expect(first).not.toHaveProperty("changes");
    expect(second).toEqual({ ...entry(2), changes: CHANGES });
  });

  it("stores each entry noted, and what a flush leaves", async () => {
    const store = memoryStore();
    const t = new SyncTraceService(capabilities as any, () => "", () => new Date(AT), store);
    t.note("cfg", { model: "project.task", resId: 3, clientUuid: "c-3" }, "send");
    expect(store.saved).toEqual({ cfg: [entry(3)] });

    const call = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(1);
    await t.flush(CREDS, "cfg", call);
    expect(store.saved).toEqual({ cfg: [entry(3)] });
    await t.flush(CREDS, "cfg", call);
    expect(store.saved).toEqual({});
  });

  it("a server without the module has its stored entries dropped too", async () => {
    capabilities.ensure.mockResolvedValue({ exists: false, fields: {} });
    const store = memoryStore({ cfg: [entry(3)], other: [entry(4)] });
    const t = new SyncTraceService(capabilities as any, () => "", () => new Date(AT), store);
    await t.flush(CREDS, "cfg", vi.fn());
    expect(store.saved).toEqual({ other: [entry(4)] });
  });

  describe("localTraceStore", () => {
    let storage: Map<string, string>;
    beforeEach(() => {
      storage = new Map();
      vi.stubGlobal("localStorage", {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, String(v)); },
        removeItem: (k: string) => { storage.delete(k); },
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("writes the entries as JSON under TRACE_PENDING_KEY and removes the key when none wait", () => {
      localTraceStore.save({ cfg: [entry(3)] });
      expect(JSON.parse(storage.get(TRACE_PENDING_KEY)!)).toEqual({ cfg: [entry(3)] });
      expect(localTraceStore.load()).toEqual({ cfg: [entry(3)] });
      localTraceStore.save({});
      expect(storage.has(TRACE_PENDING_KEY)).toBe(false);
    });

    it("reads nothing from a value that does not parse or is not an object", () => {
      storage.set(TRACE_PENDING_KEY, "{oops");
      expect(localTraceStore.load()).toEqual({});
      storage.set(TRACE_PENDING_KEY, "[1]");
      expect(localTraceStore.load()).toEqual({});
    });

    it("never throws when the storage does", () => {
      const store: TraceStore = localTraceStore;
      vi.stubGlobal("localStorage", {
        getItem: () => { throw new Error("denied"); },
        setItem: () => { throw new Error("full"); },
        removeItem: () => { throw new Error("denied"); },
      });
      expect(store.load()).toEqual({});
      expect(() => store.save({ cfg: [entry(3)] })).not.toThrow();
    });
  });

  describe("localTraceSettingsStore", () => {
    let storage: Map<string, string>;
    beforeEach(() => {
      storage = new Map();
      vi.stubGlobal("localStorage", {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, String(v)); },
        removeItem: (k: string) => { storage.delete(k); },
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("writes the settings as JSON under TRACE_SETTINGS_KEY and removes the key when none", () => {
      localTraceSettingsStore.save({ cfg: { probedAt: "P1", detail: true } });
      expect(JSON.parse(storage.get(TRACE_SETTINGS_KEY)!)).toEqual({ cfg: { probedAt: "P1", detail: true } });
      expect(localTraceSettingsStore.load()).toEqual({ cfg: { probedAt: "P1", detail: true } });
      localTraceSettingsStore.save({});
      expect(storage.has(TRACE_SETTINGS_KEY)).toBe(false);
      storage.set(TRACE_SETTINGS_KEY, "{oops");
      expect(localTraceSettingsStore.load()).toEqual({});
    });
  });
});
