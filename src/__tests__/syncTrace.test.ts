import { describe, it, expect, beforeEach, vi } from "vitest";
import { SyncTraceService, SYNC_LINK_MODEL, TRACE_BUFFER_MAX } from "../services/syncTrace";
import { OdooRpcError, SyncCredentials } from "../services/odoo/odooRpcClient";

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

describe("SyncTraceService", () => {
  let capabilities: { ensure: ReturnType<typeof vi.fn>; probe: ReturnType<typeof vi.fn> };
  let call: ReturnType<typeof vi.fn>;
  let t: SyncTraceService;

  beforeEach(() => {
    capabilities = { ensure: vi.fn(), probe: vi.fn() };
    call = vi.fn();
    t = new SyncTraceService(capabilities as any, () => "", () => new Date(AT));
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
    t = new SyncTraceService(capabilities as any, () => "1.2.3", () => new Date(AT));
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
});
