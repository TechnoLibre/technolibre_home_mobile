import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
  isServerUnreachable, OdooRpcClient, OdooRpcError, RequestNotSentError, ServerUnreachableError, SessionExpiredError,
  SessionRequiredError,
  SyncCredentials, syncSessionKey,
} from "../services/odoo/odooRpcClient";
import { ALLOW_HTTP_KEY } from "../services/odoo/httpPolicy";

const CREDS: SyncCredentials = { odooUrl: "https://odoo.example.com", username: "u", password: "p", database: "db" };

type Call = { url: string; params: any };

/** fetch mock answering each call_kw through handler(params). */
function server(handler: (params: any) => object) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (url: string, opts: { body: string }) => {
    const params = JSON.parse(opts.body).params;
    calls.push({ url, params });
    const text = JSON.stringify(handler(params));
    return { ok: true, status: 200, text: async () => text, headers: { forEach: () => {} } } as unknown as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

async function storeSession(version: number) {
  await SecureStoragePlugin.set({
    key: syncSessionKey(CREDS),
    value: JSON.stringify({ sessionId: "sid", odooMajorVersion: version, createdAt: new Date().toISOString() }),
  });
}

const rpcError = (name: string, message = "nope") => ({ error: { code: 200, message: "Odoo Server Error", data: { name, message } } });

describe("OdooRpcClient authenticate over fetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    SecureStoragePlugin._store.clear();
  });

  it("keeps the new session when the old one's deletion comes after it", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const headers = new Headers();
      if (url.endsWith("/web/session/authenticate")) {
        headers.append("set-cookie", "session_id=NEWSESSION; Path=/; HttpOnly");
        headers.append("set-cookie", "session_id=OLDSESSION; Max-Age=0; Path=/");
      }
      const result = url.endsWith("/web/session/authenticate")
        ? { uid: 2, server_version_info: [17, 0, 0, "final", 0] }
        : { server_version_info: [17, 0, 0, "final", 0] };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200, headers });
    }));
    const session = await new OdooRpcClient().authenticate(CREDS);
    expect(session.sessionId).toBe("NEWSESSION");
  });
});

describe("OdooRpcClient authenticate on the device", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    __clearPluginMocks();
    SecureStoragePlugin._store.clear();
  });

  it("finds session_id after other cookies the server sets first", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    // RawHttp keeps one value per field in headers: only setCookies carries
    // the session when the server sets color_scheme and frontend_lang first.
    __setPluginMock("RawHttp", {
      post: vi.fn(async ({ url }: { url: string }) => {
        const authenticate = url.endsWith("/web/session/authenticate");
        const result = authenticate
          ? { uid: 2, server_version_info: [18, 0, 0, "final", 0] }
          : { server_version_info: [18, 0, 0, "final", 0] };
        return {
          status: 200,
          headers: authenticate ? { "set-cookie": "color_scheme=light; Path=/" } : {},
          setCookies: authenticate
            ? [
                "color_scheme=light; Path=/",
                "frontend_lang=fr_CA; Path=/",
                "session_id=NEWSESSION; Max-Age=604800; HttpOnly; Path=/",
              ]
            : [],
          data: JSON.stringify({ jsonrpc: "2.0", id: 1, result }),
        };
      }),
    });
    const session = await new OdooRpcClient().authenticate(CREDS);
    expect(session.sessionId).toBe("NEWSESSION");
  });

  it("still reads the headers of an APK that sends no setCookies", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    __setPluginMock("RawHttp", {
      post: vi.fn(async ({ url }: { url: string }) => {
        const authenticate = url.endsWith("/web/session/authenticate");
        const result = authenticate
          ? { uid: 2, server_version_info: [18, 0, 0, "final", 0] }
          : { server_version_info: [18, 0, 0, "final", 0] };
        return {
          status: 200,
          headers: authenticate ? { "set-cookie": "session_id=ONLYONE; Path=/" } : {},
          data: JSON.stringify({ jsonrpc: "2.0", id: 1, result }),
        };
      }),
    });
    const session = await new OdooRpcClient().authenticate(CREDS);
    expect(session.sessionId).toBe("ONLYONE");
  });
});

describe("OdooRpcClient session hooks", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    SecureStoragePlugin._store.clear();
  });

  it("onSessionStored gets the credentials and the session once SecureStorage holds it", async () => {
    server(() => ({ result: { uid: 2, session_id: "sid-new", server_version_info: [18, 0, 0, "final", 0] } }));
    const rpc = new OdooRpcClient();
    const seen: any[] = [];
    rpc.onSessionStored = (creds, stored) => {
      seen.push([creds, stored.sessionId, stored.odooMajorVersion, SecureStoragePlugin._store.has(syncSessionKey(creds))]);
    };
    await rpc.authenticate(CREDS);
    expect(seen).toEqual([[CREDS, "sid-new", 18, true]]);
  });

  it("storedSession reads the stored session without logging in, null when absent, stale or expired", async () => {
    const calls = server(() => ({ result: { uid: 2, session_id: "sid-new", server_version_info: [18, 0, 0, "final", 0] } }));
    // A client per value: one keeps what it read, and the store is written here behind its back
    expect(await new OdooRpcClient().storedSession(CREDS)).toBeNull();
    await storeSession(18);
    expect(await new OdooRpcClient().storedSession(CREDS)).toMatchObject({ sessionId: "sid", odooMajorVersion: 18 });
    await SecureStoragePlugin.set({ key: syncSessionKey(CREDS), value: "plain-sid" });
    expect(await new OdooRpcClient().storedSession(CREDS)).toBeNull();
    await SecureStoragePlugin.set({
      key: syncSessionKey(CREDS),
      value: JSON.stringify({ sessionId: "sid", odooMajorVersion: 18, createdAt: new Date(Date.now() - 25 * 3600 * 1000).toISOString() }),
    });
    expect(await new OdooRpcClient().storedSession(CREDS)).toBeNull();
    expect(calls).toEqual([]);
  });

  it("getSession refuses a key-mode record without a password, even with a session stored", async () => {
    const calls = server(() => ({ result: { uid: 2, session_id: "sid-new", server_version_info: [18, 0, 0, "final", 0] } }));
    const rpc = new OdooRpcClient();
    await storeSession(18);
    const keyed: SyncCredentials = { ...CREDS, password: "", authMode: "apikey", key: { uid: 2, key: "k-example", deviceUuid: "d-example" } };
    await expect(rpc.getSession(keyed)).rejects.toBeInstanceOf(SessionRequiredError);
    expect(calls).toEqual([]);
    expect(await rpc.getSession({ ...keyed, password: "p" })).toMatchObject({ sessionId: "sid" });
  });
});

describe("OdooRpcClient helpers", () => {
  let rpc: OdooRpcClient;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    rpc = new OdooRpcClient();
    await storeSession(17);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends model, method, args and kwargs through call_kw with the session cookie", async () => {
    const calls = server(() => ({ result: 3 }));
    expect(await rpc.callKw(CREDS, "res.partner", "search_count", [[]], { context: { lang: "fr_FR" } })).toBe(3);
    expect(calls[0].url).toBe("https://odoo.example.com/web/dataset/call_kw");
    expect(calls[0].params).toEqual({
      model: "res.partner", method: "search_count", args: [[]], kwargs: { context: { lang: "fr_FR" } },
    });
  });

  it("searchRead passes domain, fields and options", async () => {
    const calls = server(() => ({ result: [{ id: 1 }] }));
    await rpc.searchRead(CREDS, "project.project", [["active", "=", true]], ["name"], { limit: 5, order: "name" });
    expect(calls[0].params.kwargs).toEqual({ domain: [["active", "=", true]], fields: ["name"], limit: 5, order: "name" });
  });

  it("nameSearch maps [id, name] pairs", async () => {
    const calls = server(() => ({ result: [[4, "Acme"], [9, "Acme Inc"]] }));
    expect(await rpc.nameSearch(CREDS, "res.partner", "acme", { limit: 2 })).toEqual([
      { id: 4, name: "Acme" }, { id: 9, name: "Acme Inc" },
    ]);
    expect(calls[0].params.method).toBe("name_search");
    expect(calls[0].params.kwargs).toEqual({ name: "acme", args: [], operator: "ilike", limit: 2 });
  });

  it("fieldsGet asks the default attributes, optionally for some fields", async () => {
    const calls = server(() => ({ result: { name: { type: "char", required: true } } }));
    await rpc.fieldsGet(CREDS, "crm.lead");
    await rpc.fieldsGet(CREDS, "crm.lead", ["type"], ["name"]);
    expect(calls[0].params.args).toEqual([]);
    expect(calls[0].params.kwargs.attributes).toEqual(["type", "string", "required", "readonly", "relation", "selection", "depends"]);
    expect(calls[1].params.args).toEqual([["name"]]);
    expect(calls[1].params.kwargs.attributes).toEqual(["type"]);
  });

  it("an unknown model reaches the caller as an OdooRpcError, not a wrapped Error", async () => {
    server(() => rpcError("builtins.KeyError", "x.y"));
    const err = await rpc.fieldsGet(CREDS, "x.y").catch((e) => e);
    expect(err).toBeInstanceOf(OdooRpcError);
    expect(err.odooName).toBe("builtins.KeyError");
  });

  it("defaultGet sends the fields and the context", async () => {
    const calls = server(() => ({ result: { type: "opportunity" } }));
    expect(await rpc.defaultGet(CREDS, "crm.lead", ["type"], { default_type: "opportunity" })).toEqual({ type: "opportunity" });
    expect(calls[0].params.args).toEqual([["type"]]);
    expect(calls[0].params.kwargs).toEqual({ context: { default_type: "opportunity" } });
  });

  it("checkAccess uses check_access_rights without raising on Odoo 17", async () => {
    const calls = server(() => ({ result: false }));
    expect(await rpc.checkAccess(CREDS, "crm.lead", "create")).toBe(false);
    expect(calls.map((c) => c.params.method)).toEqual(["check_access_rights"]);
    expect(calls[0].params.args).toEqual(["create"]);
    expect(calls[0].params.kwargs).toEqual({ raise_exception: false });
  });

  it("checkAccess uses has_access on Odoo 18, then check_access_rights if refused", async () => {
    await storeSession(18);
    let calls = server(() => ({ result: true }));
    expect(await rpc.checkAccess(CREDS, "crm.lead", "write")).toBe(true);
    expect(calls.map((c) => [c.params.method, c.params.args])).toEqual([["has_access", [[], "write"]]]);

    calls = server((p) => (p.method === "has_access" ? rpcError("odoo.exceptions.AccessError") : { result: true }));
    expect(await rpc.checkAccess(CREDS, "crm.lead", "write")).toBe(true);
    expect(calls.map((c) => c.params.method)).toEqual(["has_access", "check_access_rights"]);
  });

  it("checkAccess answers null when no probe is accepted", async () => {
    server(() => rpcError("odoo.exceptions.AccessError"));
    expect(await rpc.checkAccess(CREDS, "crm.lead", "read")).toBeNull();
  });

  it("checkAccess lets a transport failure through", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(rpc.checkAccess(CREDS, "crm.lead", "read")).rejects.toThrow("Failed to fetch");
  });

  it("messagePost posts an internal HTML note on Odoo 17+, with optional attachments", async () => {
    const calls = server(() => ({ result: 321 }));
    expect(await rpc.messagePost(CREDS, "account.move", 8, "<p>hi</p>", { attachmentIds: [2] })).toBe(321);
    expect(calls[0].params.args).toEqual([[8]]);
    expect(calls[0].params.kwargs).toEqual({
      body: "<p>hi</p>", body_is_html: true, message_type: "comment",
      subtype_xmlid: "mail.mt_note", attachment_ids: [2],
    });
  });

  it("messagePost sends no body_is_html to Odoo 16, which has no such parameter", async () => {
    await storeSession(16);
    const calls = server(() => ({ result: 1 }));
    await rpc.messagePost(CREDS, "account.move", 8, "<p>hi</p>");
    expect(calls[0].params.kwargs).not.toHaveProperty("body_is_html");
  });

  it("sessionInfo returns partner id, system flag and websocket version", async () => {
    const calls = server(() => ({
      result: {
        uid: 7, partner_id: 42, is_system: true, websocket_worker_version: "18.0-7",
        user_companies: { allowed_companies: { 1: { id: 1, name: "Main" } }, current_company: 1 },
      },
    }));
    expect(await rpc.sessionInfo(CREDS)).toEqual({
      uid: 7, companies: [{ id: 1, name: "Main" }], currentCompany: 1,
      partnerId: 42, isSystem: true, websocketWorkerVersion: "18.0-7",
      internalUserGroupId: null, globalMuteUntil: null, channelNotifications: null, isInternalUser: false, notificationType: null,
      maxUploadSize: 134217728, serverMajor: null,
    });
    await rpc.sessionInfo(CREDS);
    expect(calls).toHaveLength(1);
  });

  it("sessionInfo reads the internal group, the global mute and the internal-user flag", async () => {
    server(() => ({
      result: {
        uid: 7, is_internal_user: true,
        storeData: { Store: { internalUserGroupId: 11, settings: { mute_until_dt: "2026-02-01 10:00:00" } } },
      },
    }));
    expect(await rpc.sessionInfo(CREDS)).toMatchObject({
      internalUserGroupId: 11, globalMuteUntil: "2026-02-01 10:00:00", isInternalUser: true,
    });
  });

  it("sessionInfo reads notification_preference", async () => {
    let pref: string = "email";
    const calls = server(() => ({
      result: {
        uid: 7, partner_id: 42,
        storeData: { "res.partner": [{ id: 9, notification_preference: "inbox" }, { id: 42, notification_preference: pref }] },
      },
    }));
    expect((await rpc.sessionInfo(CREDS)).notificationType).toBe("email");
    pref = "inbox";
    // The cached answer holds until a fresh read, which renews it with the mute and the limit
    expect((await rpc.sessionInfo(CREDS)).notificationType).toBe("email");
    expect((await rpc.sessionInfo(CREDS, { fresh: true })).notificationType).toBe("inbox");
    expect((await rpc.sessionInfo(CREDS)).notificationType).toBe("inbox");
    expect(calls).toHaveLength(2);
  });

  it("sessionInfo leaves the notification type unknown when the row or the value is missing", async () => {
    server(() => ({ result: { uid: 7, partner_id: 42, storeData: { "res.partner": [{ id: 42, notification_preference: "sms" }] } } }));
    expect((await rpc.sessionInfo(CREDS)).notificationType).toBeNull();
  });

  it("sessionInfo fresh renews only the global mute", async () => {
    let mute: string | false = false;
    const calls = server(() => ({
      result: { uid: 7, partner_id: 42, storeData: { Store: { internalUserGroupId: 11, settings: { mute_until_dt: mute } } } },
    }));
    expect((await rpc.sessionInfo(CREDS)).globalMuteUntil).toBeNull();
    mute = "2026-02-01 10:00:00";
    expect((await rpc.sessionInfo(CREDS)).globalMuteUntil).toBeNull();
    expect(await rpc.sessionInfo(CREDS, { fresh: true })).toMatchObject({ globalMuteUntil: mute, partnerId: 42 });
    expect((await rpc.sessionInfo(CREDS)).globalMuteUntil).toBe(mute);
    expect(calls).toHaveLength(2);
  });

  it("sessionInfo reads max_file_upload_size, else Odoo's 128 MiB default", async () => {
    server(() => ({ result: { uid: 7, max_file_upload_size: 26214400 } }));
    expect((await rpc.sessionInfo(CREDS)).maxUploadSize).toBe(26214400);
    const other = new OdooRpcClient();
    server(() => ({ result: { uid: 7, max_file_upload_size: "junk" } }));
    expect((await other.sessionInfo(CREDS)).maxUploadSize).toBe(134217728);
  });

  it("sessionInfo fresh renews the upload limit with the global mute", async () => {
    let limit = 26214400;
    server(() => ({ result: { uid: 7, partner_id: 42, max_file_upload_size: limit } }));
    expect((await rpc.sessionInfo(CREDS)).maxUploadSize).toBe(26214400);
    limit = 10485760;
    expect((await rpc.sessionInfo(CREDS)).maxUploadSize).toBe(26214400);
    expect((await rpc.sessionInfo(CREDS, { fresh: true })).maxUploadSize).toBe(10485760);
    expect((await rpc.sessionInfo(CREDS)).maxUploadSize).toBe(10485760);
  });

  it("sessionInfo falls back when the server omits the new keys", async () => {
    server(() => ({ result: { uid: 7 } }));
    expect(await rpc.sessionInfo(CREDS)).toMatchObject({
      partnerId: 0, isSystem: false, websocketWorkerVersion: null,
      internalUserGroupId: null, globalMuteUntil: null, channelNotifications: null, isInternalUser: false,
    });
  });

  it("sessionInfo reads the server major from server_version_info, null unless it is a number", async () => {
    server(() => ({ result: { uid: 7, server_version_info: [18, 0, 0, "final", 0, ""] } }));
    expect((await rpc.sessionInfo(CREDS)).serverMajor).toBe(18);
    server(() => ({ result: { uid: 7 } }));
    expect((await new OdooRpcClient().sessionInfo(CREDS)).serverMajor).toBeNull();
    server(() => ({ result: { uid: 7, server_version_info: ["18"] } }));
    expect((await new OdooRpcClient().sessionInfo(CREDS)).serverMajor).toBeNull();
  });

  it("sessionInfo never takes the stored session's major for the server's", async () => {
    await storeSession(18);
    server(() => ({ result: { uid: 7 } }));
    expect((await rpc.sessionInfo(CREDS)).serverMajor).toBeNull();
  });

  it("sessionInfo fresh keeps the cached server major", async () => {
    let info: unknown = [18, 0, 0, "final", 0, ""];
    server(() => ({ result: { uid: 7, server_version_info: info } }));
    expect((await rpc.sessionInfo(CREDS)).serverMajor).toBe(18);
    info = undefined;
    expect((await rpc.sessionInfo(CREDS, { fresh: true })).serverMajor).toBe(18);
  });

  it("a key-mode record without a password has no server major", async () => {
    const keyed: SyncCredentials = { ...CREDS, password: "", authMode: "apikey", key: { uid: 2, key: "k-example", deviceUuid: "d-example" } };
    const kw = vi.spyOn(rpc, "callKw").mockImplementation(async (_c, model) =>
      model === "res.users" ? [{ id: 2, partner_id: [11, "Demo"], company_id: [1, "One"], company_ids: [1] }] : [{ id: 1, name: "One" }]);
    const calls = server(() => ({ result: { uid: 2, server_version_info: [18, 0, 0, "final", 0, ""] } }));
    const info = await rpc.sessionInfo(keyed);
    expect(info).toMatchObject({ uid: 2, partnerId: 11, serverMajor: null });
    expect(kw).toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("odooVersion reads the stored session", async () => {
    await storeSession(16);
    expect(await rpc.odooVersion(CREDS)).toBe(16);
  });
});

describe("OdooRpcClient over the native RawHttp", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    __clearPluginMocks();
  });

  const nativeRejecting = (error: unknown) => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    __setPluginMock("RawHttp", { post: vi.fn(async () => { throw error; }) });
  };

  it("a connection that never opened is a RequestNotSentError, through callWithAuth too", async () => {
    nativeRejecting(Object.assign(new Error("RawHttp error: Connection refused"), { code: "UNSENT" }));
    await storeSession(18);
    const rpc = new OdooRpcClient();
    await expect(rpc.callWithAuth(CREDS, (sid) => rpc.jsonRoute(CREDS.odooUrl, sid, "/mail/message/post", {})))
      .rejects.toBeInstanceOf(RequestNotSentError);
  });

  it("any other failure, a read timeout among them, is not", async () => {
    nativeRejecting(new Error("RawHttp error: Read timed out"));
    await storeSession(18);
    const rpc = new OdooRpcClient();
    const failure = rpc.callWithAuth(CREDS, (sid) => rpc.jsonRoute(CREDS.odooUrl, sid, "/mail/message/post", {}));
    await expect(failure).rejects.toThrow("Read timed out");
    await expect(failure).rejects.not.toBeInstanceOf(RequestNotSentError);
  });

  /** RawHttp answering every request with this status and body. */
  const nativeAnswering = (status: number, data: unknown) => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    __setPluginMock("RawHttp", { post: vi.fn(async () => ({ status, headers: {}, data })) });
  };

  /** The rejection of a promise that must reject. */
  const rejectionOf = async (p: Promise<unknown>): Promise<any> => {
    try {
      await p;
    } catch (e: unknown) {
      return e;
    }
    throw new Error("expected a rejection");
  };

  it("a read timeout is a ServerUnreachableError, not a RequestNotSentError", async () => {
    nativeRejecting(new Error("RawHttp error: Read timed out"));
    await storeSession(18);
    const rpc = new OdooRpcClient();
    const failure = rpc.callWithAuth(CREDS, (sid) => rpc.jsonRoute(CREDS.odooUrl, sid, "/mail/message/post", {}));
    await expect(failure).rejects.toBeInstanceOf(ServerUnreachableError);
    await expect(failure).rejects.not.toBeInstanceOf(RequestNotSentError);
  });

  it.each([502, 503, 504])("HTTP %i is a ServerUnreachableError", async (status) => {
    nativeAnswering(status, "<html>Bad gateway</html>");
    await storeSession(18);
    const rpc = new OdooRpcClient();
    await expect(rpc.callWithAuth(CREDS, (sid) => rpc.jsonRoute(CREDS.odooUrl, sid, "/mail/message/post", {})))
      .rejects.toBeInstanceOf(ServerUnreachableError);
  });

  it.each([
    ["https://odoo.example.com", 301, "<html>Moved</html>", "Moved"],
    ["https://odoo.example.com", 200, "<html>site</html>", "site"],
    ["http://odoo.example.com", 301, "<html>Moved</html>", "Moved"],
    ["http://odoo.example.com", 200, "<html>site</html>", "site"],
  ])("HTTP 301 and a 200 HTML page stay refusals, over https and http (%s, HTTP %i)", async (url, status, body, preview) => {
    nativeAnswering(status, body);
    // http:// is contacted only with the user's option on
    vi.stubGlobal("localStorage", { getItem: (k: string) => (k === ALLOW_HTTP_KEY ? "true" : null) });
    await storeSession(18);
    const creds = { ...CREDS, odooUrl: url };
    const rpc = new OdooRpcClient();
    const err = await rejectionOf(rpc.callWithAuth(creds, (sid) => rpc.jsonRoute(creds.odooUrl, sid, "/mail/message/post", {})));
    expect(Object.getPrototypeOf(err)).toBe(Error.prototype);
    expect(err.message).toContain(preview);
    expect(isServerUnreachable(err)).toBe(false);
  });

  it.each([500, 404])("HTTP 500 and 404 stay plain errors (HTTP %i)", async (status) => {
    nativeAnswering(status, "x");
    await storeSession(18);
    const rpc = new OdooRpcClient();
    const err = await rejectionOf(rpc.callWithAuth(CREDS, (sid) => rpc.jsonRoute(CREDS.odooUrl, sid, "/mail/message/post", {})));
    expect(err.message).toContain(`HTTP ${status}`);
    expect(Object.getPrototypeOf(err)).toBe(Error.prototype);
  });

  it("key mode: a 502 that echoes the key is a ServerUnreachableError with the key masked", async () => {
    const keyed: SyncCredentials = { ...CREDS, password: "", authMode: "apikey", key: { uid: 2, key: "k-example", deviceUuid: "d-example" } };
    const rpc = new OdooRpcClient();
    rpc.setKeyGuard({ fresh: async () => keyed, noteServerState: async () => {} });
    nativeAnswering(502, '<html>Bad gateway {"args":["db",2,"k-example","res.partner"]}</html>');
    const err = await rejectionOf(rpc.callWithRpc(keyed, (h) => rpc.jsonRpc(keyed.odooUrl, h, "res.partner", "read", [[1]])));
    expect(err).toBeInstanceOf(ServerUnreachableError);
    expect(err.message).not.toContain("k-example");
    expect(err.message).toContain("***");
  });
});

describe("isServerUnreachable", () => {
  it("is true for a request never sent, a server that did not answer and a failed fetch", () => {
    expect(isServerUnreachable(new RequestNotSentError("x"))).toBe(true);
    expect(isServerUnreachable(new ServerUnreachableError("x"))).toBe(true);
    expect(isServerUnreachable(new TypeError("Failed to fetch"))).toBe(true);
  });

  it("is false for HTTP 500, an Odoo error and an auth refusal", () => {
    expect(isServerUnreachable(new Error("HTTP 500 depuis /x — y"))).toBe(false);
    expect(isServerUnreachable(new OdooRpcError("denied", "odoo.exceptions.AccessError"))).toBe(false);
    expect(isServerUnreachable(new Error("Authentication failed — invalid credentials"))).toBe(false);
    expect(isServerUnreachable(new TypeError("x is not a function"))).toBe(false);
  });

  it("is true for the TypeError each WebView's fetch raises when no answer came", () => {
    for (const m of ["Failed to fetch", "NetworkError when attempting to fetch resource.",
      "Load failed", "Network request failed"]) {
      expect(isServerUnreachable(new TypeError(m))).toBe(true);
    }
  });

  it("is false for a programming TypeError that names a fetch or network property", () => {
    expect(isServerUnreachable(new TypeError("this.fetchTasks is not a function"))).toBe(false);
    expect(isServerUnreachable(new TypeError("Cannot read properties of undefined (reading 'network')"))).toBe(false);
  });
});

describe("OdooRpcClient session cache", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    SecureStoragePlugin._store.clear();
  });

  /** Counts the secure-storage reads of the session key of CREDS. */
  function sessionGets() {
    const get = vi.spyOn(SecureStoragePlugin, "get");
    return () => get.mock.calls.filter(([arg]) => arg.key === syncSessionKey(CREDS)).length;
  }

  /** fetch answering /web/session/authenticate with the session id `sid`. */
  function authServer(sid: string) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const headers = new Headers();
      if (url.endsWith("/web/session/authenticate")) headers.append("set-cookie", `session_id=${sid}; Path=/`);
      const result = { uid: 2, server_version_info: [17, 0, 0, "final", 0] };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200, headers });
    }));
  }

  it("reads the stored session once for many calls", async () => {
    await storeSession(17);
    const gets = sessionGets();
    const client = new OdooRpcClient();
    const seen: string[] = [];
    for (let i = 0; i < 20; i++) await client.callWithAuth(CREDS, async (sid) => { seen.push(sid); });
    await client.getSession(CREDS);
    expect(gets()).toBe(1);
    expect(new Set(seen)).toEqual(new Set(["sid"]));
  });

  it("reads it once for calls made at the same time", async () => {
    await storeSession(17);
    const gets = sessionGets();
    const client = new OdooRpcClient();
    await Promise.all(Array.from({ length: 5 }, () => client.getSession(CREDS)));
    expect(gets()).toBe(1);
  });

  it("serves the session authenticate stored without reading it back", async () => {
    authServer("NEW");
    const client = new OdooRpcClient();
    await client.authenticate(CREDS);
    const gets = sessionGets();
    expect((await client.getSession(CREDS)).sessionId).toBe("NEW");
    expect(gets()).toBe(0);
  });

  it("reads the store again after forgetSession", async () => {
    await storeSession(17);
    const client = new OdooRpcClient();
    await client.getSession(CREDS);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    await client.forgetSession(CREDS);
    SecureStoragePlugin._store.set(syncSessionKey(CREDS), JSON.stringify({
      sessionId: "OTHER", odooMajorVersion: 17, createdAt: new Date().toISOString(),
    }));
    expect((await client.storedSession(CREDS))?.sessionId).toBe("OTHER");
  });

  it("drops the cached session the server refused and keeps the renewed one", async () => {
    await storeSession(17);
    authServer("RENEWED");
    const client = new OdooRpcClient();
    const seen: string[] = [];
    await client.callWithAuth(CREDS, async (sid) => {
      seen.push(sid);
      if (sid === "sid") throw new SessionExpiredError("expired");
    });
    const gets = sessionGets();
    await client.callWithAuth(CREDS, async (sid) => { seen.push(sid); });
    expect(seen).toEqual(["sid", "RENEWED", "RENEWED"]);
    expect(gets()).toBe(0);
  });

  it("does not cache a session whose write a forgetSession overtook", async () => {
    authServer("NEW");
    const realSet = SecureStoragePlugin.set.bind(SecureStoragePlugin);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(SecureStoragePlugin, "set").mockImplementation(async (arg) => {
      const done = await realSet(arg);
      if (arg.key === syncSessionKey(CREDS)) await held;
      return done;
    });
    const client = new OdooRpcClient();
    const auth = client.authenticate(CREDS);
    await vi.waitFor(() => expect(SecureStoragePlugin._store.has(syncSessionKey(CREDS))).toBe(true));
    await client.forgetSession(CREDS);
    release();
    await auth;
    expect(SecureStoragePlugin._store.has(syncSessionKey(CREDS))).toBe(false);
    expect(await client.storedSession(CREDS)).toBeNull();
  });

  it("does not keep a missing session, so one stored later is read", async () => {
    const client = new OdooRpcClient();
    expect(await client.storedSession(CREDS)).toBeNull();
    await storeSession(17);
    expect((await client.storedSession(CREDS))?.sessionId).toBe("sid");
  });

  it("drops a session past its age from the cache with the store", async () => {
    SecureStoragePlugin._store.set(syncSessionKey(CREDS), JSON.stringify({
      sessionId: "OLD", odooMajorVersion: 17, createdAt: new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
    }));
    const client = new OdooRpcClient();
    expect(await client.storedSession(CREDS)).toBeNull();
    expect(SecureStoragePlugin._store.has(syncSessionKey(CREDS))).toBe(false);
    await storeSession(17);
    expect((await client.storedSession(CREDS))?.sessionId).toBe("sid");
  });
});
