import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import {
  CAPABILITY_ABSENT_MAX_AGE_MS,
  CAPABILITY_MAX_AGE_MS,
  CapabilityService,
  knownAbsent,
  unusableReason,
} from "../services/odoo/capabilityService";
import { OdooRpcClient, OdooRpcError, SyncCredentials, syncSessionKey } from "../services/odoo/odooRpcClient";
import { OPTIONAL_MODELS } from "../services/odoo/serverModules";

const CREDS: SyncCredentials = { odooUrl: "https://odoo.example.com", username: "u", password: "p", database: "db" };
const CONFIG = "https://odoo.example.com|u|db";

/** Stand-in for OdooRpcClient: fields per model, rights per operation. */
function fakeRpc(options: {
  fields?: Record<string, Record<string, any>>;
  fieldsError?: Error;
  access?: Record<string, boolean | null>;
} = {}) {
  const calls: string[] = [];
  return {
    calls,
    odooVersion: async () => 17,
    fieldsGet: async (_c: SyncCredentials, model: string) => {
      calls.push(`fields_get ${model}`);
      if (options.fieldsError) throw options.fieldsError;
      return options.fields?.[model] ?? {};
    },
    checkAccess: async (_c: SyncCredentials, _model: string, op: string) => {
      calls.push(`access ${op}`);
      return options.access?.[op] ?? true;
    },
  } as any;
}

describe("CapabilityService", () => {
  let db: DatabaseService;
  let clock: Date;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await db.createServerCapabilitiesTable();
    clock = new Date("2026-10-23T10:00:00.000Z");
  });

  const service = (rpc: any) => new CapabilityService(db, rpc, () => clock);

  it("probes fields, rights, activities and chatter, and caches them per server", async () => {
    const rpc = fakeRpc({
      fields: { "crm.lead": { name: { type: "char" }, activity_ids: { type: "one2many" }, message_ids: { type: "one2many" } } },
      access: { write: false },
    });
    const cap = await service(rpc).probe(CREDS, "crm.lead");
    expect(cap).toMatchObject({
      configId: CONFIG, model: "crm.lead", exists: true,
      canRead: true, canCreate: true, canWrite: false,
      hasActivities: true, hasChatter: true, odooVersion: 17, error: null,
    });
    expect(await db.getServerCapability(CONFIG, "crm.lead")).toEqual(cap);
    expect(rpc.calls).toEqual(["fields_get crm.lead", "access read", "access create", "access write"]);
  });

  it("stores a model the server does not know as missing", async () => {
    const rpc = fakeRpc({ fieldsError: new OdooRpcError("RPC x.y.fields_get: KeyError", "builtins.KeyError") });
    const cap = await service(rpc).probe(CREDS, "x.y");
    expect(cap.exists).toBe(false);
    expect(cap.error).toContain("KeyError");
    expect(unusableReason(cap, ["create"])).toBe("missing_model");
    expect(rpc.calls).toEqual(["fields_get x.y"]);
  });

  it("stores a refused fields_get as an existing model without rights", async () => {
    const rpc = fakeRpc({ fieldsError: new OdooRpcError("denied", "odoo.exceptions.AccessError") });
    const cap = await service(rpc).probe(CREDS, "account.move");
    expect(cap).toMatchObject({ exists: true, canRead: false, canCreate: false, canWrite: false });
    expect(unusableReason(cap, ["read"])).toBe("no_access");
  });

  it("does not take another server error for a missing model", async () => {
    await service(fakeRpc({ fields: { "crm.lead": { name: {} } } })).probe(CREDS, "crm.lead");
    const failing = fakeRpc({ fieldsError: new OdooRpcError("boom", "odoo.exceptions.UserError") });
    await expect(service(failing).probe(CREDS, "crm.lead")).rejects.toThrow("boom");
    expect((await db.getServerCapability(CONFIG, "crm.lead"))!.exists).toBe(true);
  });

  it("keeps the cache when the server cannot be reached", async () => {
    await service(fakeRpc({ fields: { "crm.lead": { name: {} } } })).probe(CREDS, "crm.lead");
    const down = fakeRpc({ fieldsError: new TypeError("Failed to fetch") });
    await expect(service(down).probe(CREDS, "crm.lead")).rejects.toThrow("Failed to fetch");
    expect((await db.getServerCapability(CONFIG, "crm.lead"))!.exists).toBe(true);
  });

  it("ensure serves a fresh cache, probes a stale one online, keeps it offline", async () => {
    const rpc = fakeRpc({ fields: { "crm.lead": { name: {} } } });
    const svc = service(rpc);
    expect(await svc.ensure(CREDS, "crm.lead", { online: false })).toBeNull();
    await svc.ensure(CREDS, "crm.lead", { online: true });
    expect(rpc.calls.filter((c: string) => c.startsWith("fields_get"))).toHaveLength(1);

    await svc.ensure(CREDS, "crm.lead", { online: true });
    expect(rpc.calls.filter((c: string) => c.startsWith("fields_get"))).toHaveLength(1);

    clock = new Date(clock.getTime() + 25 * 3600 * 1000);
    expect(await svc.ensure(CREDS, "crm.lead", { online: false })).not.toBeNull();
    expect(rpc.calls.filter((c: string) => c.startsWith("fields_get"))).toHaveLength(1);
    await svc.ensure(CREDS, "crm.lead", { online: true });
    expect(rpc.calls.filter((c: string) => c.startsWith("fields_get"))).toHaveLength(2);
  });

  it("ensure falls back to the stale cache when the probe fails", async () => {
    await service(fakeRpc({ fields: { "crm.lead": { name: {} } } })).probe(CREDS, "crm.lead");
    clock = new Date(clock.getTime() + 25 * 3600 * 1000);
    const cap = await service(fakeRpc({ fieldsError: new TypeError("offline") })).ensure(CREDS, "crm.lead", { online: true });
    expect(cap!.exists).toBe(true);
  });

  it("ensure probes a missing model again after 1 h, a found one after 24 h", async () => {
    const rpc = fakeRpc();
    rpc.fieldsGet = async (_c: SyncCredentials, model: string) => {
      rpc.calls.push(`fields_get ${model}`);
      if (model === "geo.track") throw new OdooRpcError("KeyError: geo.track", "builtins.KeyError");
      return { name: {} };
    };
    const svc = service(rpc);
    const probes = (model: string) => rpc.calls.filter((c: string) => c === `fields_get ${model}`).length;
    const start = clock.getTime();
    await svc.ensure(CREDS, "geo.track", { online: true });
    await svc.ensure(CREDS, "crm.lead", { online: true });

    clock = new Date(start + CAPABILITY_ABSENT_MAX_AGE_MS - 1);
    await svc.ensure(CREDS, "geo.track", { online: true });
    expect(probes("geo.track")).toBe(1);

    clock = new Date(start + CAPABILITY_ABSENT_MAX_AGE_MS);
    await svc.ensure(CREDS, "geo.track", { online: true });
    await svc.ensure(CREDS, "crm.lead", { online: true });
    expect(probes("geo.track")).toBe(2);
    expect(probes("crm.lead")).toBe(1);

    clock = new Date(start + CAPABILITY_MAX_AGE_MS - 1);
    await svc.ensure(CREDS, "crm.lead", { online: true });
    expect(probes("crm.lead")).toBe(1);
    clock = new Date(start + CAPABILITY_MAX_AGE_MS);
    await svc.ensure(CREDS, "crm.lead", { online: true });
    expect(probes("crm.lead")).toBe(2);
  });

  it("ensureWithCause tells why a probe that failed did, recheck's way", async () => {
    const down = await service(fakeRpc({ fieldsError: new TypeError("Failed to fetch") }))
      .ensureWithCause(CREDS, "geo.track", { online: true });
    expect(down).toEqual({ cap: null, stopped: "unreachable", error: null });

    const refused = await service(fakeRpc({ fieldsError: new Error("Authentication failed — invalid credentials") }))
      .ensureWithCause(CREDS, "geo.track", { online: true });
    expect(refused).toEqual({ cap: null, stopped: "refused", error: "Authentication failed — invalid credentials" });

    const offline = await service(fakeRpc()).ensureWithCause(CREDS, "geo.track", { online: false });
    expect(offline).toEqual({ cap: null, stopped: "unreachable", error: null });
  });

  it("ensureWithCause has no stop when it has an answer, and keeps the stale cache beside the cause", async () => {
    const found = await service(fakeRpc({ fields: { "geo.track": { name: {} } } }))
      .ensureWithCause(CREDS, "geo.track", { online: true });
    expect(found.cap!.exists).toBe(true);
    expect(found).toMatchObject({ stopped: null, error: null });

    clock = new Date(clock.getTime() + 25 * 3600 * 1000);
    const stale = await service(fakeRpc({ fieldsError: new TypeError("Failed to fetch") }))
      .ensureWithCause(CREDS, "geo.track", { online: true });
    expect(stale.cap!.exists).toBe(true);
    expect(stale.stopped).toBe("unreachable");
  });

  it("ensure keeps a stale missing model offline", async () => {
    const svc = service(fakeRpc({ fieldsError: new OdooRpcError("KeyError", "builtins.KeyError") }));
    await svc.probe(CREDS, "geo.track");
    clock = new Date(clock.getTime() + 2 * CAPABILITY_ABSENT_MAX_AGE_MS);
    expect((await svc.ensure(CREDS, "geo.track", { online: false }))!.exists).toBe(false);
  });

  it("knownAbsent holds a missing model for CAPABILITY_ABSENT_MAX_AGE_MS only", async () => {
    const at = clock.getTime();
    const absent = await service(fakeRpc({ fieldsError: new OdooRpcError("KeyError", "builtins.KeyError") }))
      .probe(CREDS, "geo.track");
    expect(knownAbsent(absent, at + CAPABILITY_ABSENT_MAX_AGE_MS - 1)).toBe(true);
    expect(knownAbsent(absent, at + CAPABILITY_ABSENT_MAX_AGE_MS)).toBe(false);
    const found = await service(fakeRpc()).probe(CREDS, "crm.lead");
    expect(knownAbsent(found, at)).toBe(false);
    expect(knownAbsent(null, at)).toBe(false);
  });

  describe("recheck", () => {
    /** A server lacking the models of missing, answering the others; down throws a transport error. */
    function server(missing: string[], down = false) {
      const rpc = fakeRpc();
      rpc.fieldsGet = async (_c: SyncCredentials, model: string) => {
        rpc.calls.push(`fields_get ${model}`);
        if (down) throw new TypeError("Failed to fetch");
        if (missing.includes(model)) throw new OdooRpcError(`KeyError: ${model}`, "builtins.KeyError");
        return { name: {} };
      };
      return rpc;
    }
    const fieldsGets = (rpc: any) => rpc.calls.filter((c: string) => c.startsWith("fields_get"));

    it("probes every model again, however fresh its cache", async () => {
      await service(server(["geo.track"])).probe(CREDS, "geo.track");
      await service(server([])).probe(CREDS, "crm.lead");
      const rpc = server(["crm.lead"]);
      const result = await service(rpc).recheck(CREDS, ["geo.track", "crm.lead"], { online: true });
      expect(result.reached).toBe(true);
      expect(result.caps["geo.track"]!.exists).toBe(true);
      expect(result.caps["crm.lead"]!.exists).toBe(false);
      expect((await db.getServerCapability(CONFIG, "geo.track"))!.exists).toBe(true);
      expect(fieldsGets(rpc)).toEqual(["fields_get geo.track", "fields_get crm.lead"]);
    });

    it("offline sends nothing and serves the cache", async () => {
      await service(server(["geo.track"])).probe(CREDS, "geo.track");
      const rpc = server([]);
      const result = await service(rpc).recheck(CREDS, ["geo.track", "crm.lead"], { online: false });
      expect(rpc.calls).toEqual([]);
      expect(result.reached).toBe(false);
      expect(result.caps["geo.track"]!.exists).toBe(false);
      expect(result.caps["crm.lead"]).toBeNull();
    });

    it("an unreachable server stops at the first probe and keeps the cache", async () => {
      await service(server(["geo.track"])).probe(CREDS, "geo.track");
      await service(server([])).probe(CREDS, "mail.message");
      const rpc = server([], true);
      const result = await service(rpc).recheck(CREDS, ["geo.track", "crm.lead"], { online: true, clear: true });
      expect(result.reached).toBe(false);
      expect(fieldsGets(rpc)).toEqual(["fields_get geo.track"]);
      expect(result.caps["geo.track"]!.exists).toBe(false);
      expect((await db.getServerCapability(CONFIG, "geo.track"))!.exists).toBe(false);
      expect(await db.getServerCapability(CONFIG, "mail.message")).not.toBeNull();
    });

    it("a server error on one model keeps its cache and goes on", async () => {
      await service(server([])).probe(CREDS, "crm.lead");
      const rpc = server(["geo.track"]);
      const fieldsGet = rpc.fieldsGet;
      rpc.fieldsGet = async (c: SyncCredentials, model: string) => {
        if (model === "crm.lead") throw new OdooRpcError("boom", "odoo.exceptions.UserError");
        return fieldsGet(c, model);
      };
      const result = await service(rpc).recheck(CREDS, ["crm.lead", "geo.track"], { online: true });
      expect(result.reached).toBe(true);
      expect(result.caps["crm.lead"]!.exists).toBe(true);
      expect(result.caps["geo.track"]!.exists).toBe(false);
    });

    it("a failure tied to no model ends the run as refused, with its message", async () => {
      await service(server(["geo.track"])).probe(CREDS, "geo.track");
      const rpc = server([]);
      rpc.fieldsGet = async (_c: SyncCredentials, model: string) => {
        rpc.calls.push(`fields_get ${model}`);
        throw new Error("HTTP 500 Internal Server Error");
      };
      const result = await service(rpc).recheck(CREDS, ["crm.lead", "geo.track"], { online: true, clear: true });
      expect(fieldsGets(rpc)).toEqual(["fields_get crm.lead"]);
      expect(result).toMatchObject({ reached: false, stopped: "refused", error: "HTTP 500 Internal Server Error" });
      expect(result.caps["geo.track"]!.exists).toBe(false);
      expect((await db.getServerCapability(CONFIG, "geo.track"))!.exists).toBe(false);
    });

    it("a server error on every model reads as refused, with the last message", async () => {
      const rpc = server([]);
      rpc.fieldsGet = async (_c: SyncCredentials, model: string) => {
        throw new OdooRpcError(`boom ${model}`, "odoo.exceptions.UserError");
      };
      const result = await service(rpc).recheck(CREDS, ["crm.lead", "geo.track"], { online: true });
      expect(result).toMatchObject({ reached: false, stopped: "refused", error: "boom geo.track" });
    });

    it("a run that asked every model, or got an answer, has no stop", async () => {
      const result = await service(server(["geo.track"])).recheck(CREDS, ["crm.lead", "geo.track"], { online: true });
      expect(result).toMatchObject({ reached: true, stopped: null, error: null });
    });

    it("offline and out of reach both end the run as unreachable", async () => {
      expect(await service(server([])).recheck(CREDS, ["crm.lead"], { online: false }))
        .toMatchObject({ reached: false, stopped: "unreachable", error: null });
      expect(await service(server([], true)).recheck(CREDS, ["crm.lead"], { online: true }))
        .toMatchObject({ reached: false, stopped: "unreachable", error: null });
    });

    describe("against a server that refuses the login", () => {
      const ACCESS_DENIED = {
        jsonrpc: "2.0", id: 1,
        error: { code: 200, message: "Odoo Server Error", data: { name: "odoo.exceptions.AccessDenied", message: "Access Denied" } },
      };
      const SESSION_EXPIRED = {
        jsonrpc: "2.0", id: 1,
        error: { code: 100, message: "Odoo Session Expired", data: { name: "odoo.http.SessionExpiredException", message: "Session expired" } },
      };
      let paths: string[];

      beforeEach(() => {
        paths = [];
        vi.stubGlobal("fetch", vi.fn(async (url: string) => {
          const path = new URL(url).pathname;
          paths.push(path);
          const body = path === "/web/session/authenticate" ? ACCESS_DENIED : SESSION_EXPIRED;
          return new Response(JSON.stringify(body), { status: 200 });
        }));
      });
      afterEach(() => vi.unstubAllGlobals());

      const logins = () => paths.filter((p) => p === "/web/session/authenticate");

      it("without a session, it is asked to log in once for the whole run", async () => {
        await service(server(["geo.track"])).probe(CREDS, "geo.track");
        const result = await service(new OdooRpcClient()).recheck(CREDS, OPTIONAL_MODELS, { online: true, clear: true });
        expect(logins()).toHaveLength(1);
        expect(paths).toEqual(["/web/session/authenticate"]);
        expect(result).toMatchObject({ reached: false, stopped: "refused" });
        expect(result.error).toContain("Access Denied");
        expect(result.caps["geo.track"]!.exists).toBe(false);
        expect((await db.getServerCapability(CONFIG, "geo.track"))!.exists).toBe(false);
      });

      it("with an expired session, it is asked to log in once for the whole run", async () => {
        await SecureStoragePlugin.set({
          key: syncSessionKey(CREDS),
          value: JSON.stringify({ sessionId: "EXPIRED-1", odooMajorVersion: 17, createdAt: new Date().toISOString() }),
        });
        const result = await service(new OdooRpcClient()).recheck(CREDS, OPTIONAL_MODELS, { online: true });
        expect(logins()).toHaveLength(1);
        expect(result).toMatchObject({ reached: false, stopped: "refused" });
        expect(result.error).toContain("Access Denied");
      });
    });

    it("clear drops the server's other probes once it answered", async () => {
      await service(server([])).probe(CREDS, "mail.message");
      await service(server(["geo.track"])).probe(CREDS, "geo.track");
      const result = await service(server([])).recheck(CREDS, ["geo.track"], { online: true, clear: true });
      expect(result.reached).toBe(true);
      expect(await db.getServerCapability(CONFIG, "mail.message")).toBeNull();
      expect((await db.getServerCapability(CONFIG, "geo.track"))!.exists).toBe(true);
    });
  });

  it("forgets a server's probes", async () => {
    await service(fakeRpc()).probe(CREDS, "crm.lead");
    await db.deleteServerCapabilities(CONFIG);
    expect(await db.getServerCapability(CONFIG, "crm.lead")).toBeNull();
  });

  describe("unusableReason", () => {
    const cap = (over: Record<string, any>) => ({
      configId: CONFIG, model: "m", exists: true, canRead: true, canCreate: true, canWrite: true,
      hasActivities: true, hasChatter: true, fields: {}, odooVersion: 17, probedAt: "", error: null, ...over,
    });

    it("needs a probe", () => expect(unusableReason(null, ["read"])).toBe("unknown"));
    it("checks each need", () => {
      expect(unusableReason(cap({ canCreate: false }), ["create"])).toBe("no_access");
      expect(unusableReason(cap({ hasActivities: false }), ["activities"])).toBe("no_activities");
      expect(unusableReason(cap({ hasChatter: false }), ["chatter"])).toBe("no_chatter");
      expect(unusableReason(cap({ canWrite: false }), ["create"])).toBeNull();
    });
    it("does not block on a right the server did not answer", () => {
      expect(unusableReason(cap({ canCreate: null }), ["create"])).toBeNull();
    });
  });
});
