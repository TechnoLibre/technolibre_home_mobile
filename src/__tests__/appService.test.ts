import { describe, it, expect, beforeEach, vi } from "vitest";
import { AppService, editLeavesConfigId } from "../services/appService";
import { DatabaseService } from "../services/databaseService";
import { Application, ApplicationPairing, PASSWORD_MODE } from "../models/application";
import { NoAppMatchError } from "../js/errors";
import { ChatLifecycle } from "../services/chat/chatLifecycle";

const baseApp = (overrides: Partial<Application> = {}): Application => ({
  url: "https://erp.example.com",
  username: "admin",
  password: "secret",
  database: "",
  odooVersion: "",
  autoSync: false,
  pollIntervalMinutes: 5,
  ntfyUrl: "",
  ntfyTopic: "",
  ntfyToken: "",
  syncPrefsLocal: false,
  serverAutoSync: null,
  serverPollIntervalMinutes: null,
  ...PASSWORD_MODE,
  ...overrides,
});

describe("AppService — initialization", () => {
  it("should throw when constructed without a DatabaseService (regression: app.ts called new AppService() before db was initialized)", async () => {
    // Reproduces the bug in app.ts where AppService was instantiated
    // before DatabaseService, leaving this._db as undefined.
    const broken = new AppService(undefined as any);
    await expect(broken.add(baseApp())).rejects.toThrow(
      /Cannot read properties of undefined/
    );
  });

  it("should throw when constructed without a DatabaseService (getApps)", async () => {
    const broken = new AppService(undefined as any);
    await expect(broken.getApps()).rejects.toThrow(
      /Cannot read properties of undefined/
    );
  });
});

describe("AppService with SQLite", () => {
  let appService: AppService;
  let db: DatabaseService;

  beforeEach(async () => {
    db = new DatabaseService();
    await db.initialize();
    appService = new AppService(db);
  });

  describe("getApps", () => {
    it("should return an empty list initially", async () => {
      const apps = await appService.getApps();
      expect(apps).toEqual([]);
    });

    it("should return apps after adding one", async () => {
      const app = baseApp();
      await appService.add(app);
      const apps = await appService.getApps();
      expect(apps).toHaveLength(1);
      expect(apps[0]).toEqual(app);
    });
  });

  describe("add", () => {
    it("should add an app successfully", async () => {
      const result = await appService.add(baseApp());
      expect(result).toBe(true);
    });

    it("should throw if app already exists", async () => {
      const app = baseApp();
      await appService.add(app);
      await expect(appService.add(app)).rejects.toThrow();
    });
  });

  describe("delete", () => {
    it("should delete an existing app", async () => {
      const app = baseApp();
      await appService.add(app);
      const result = await appService.delete({
        url: app.url,
        username: app.username,
      });
      expect(result).toBe(true);
      const apps = await appService.getApps();
      expect(apps).toEqual([]);
    });

    it("should throw NoAppMatchError if no match found", async () => {
      await expect(
        appService.delete({ url: "https://nope.com", username: "nope" })
      ).rejects.toThrow(NoAppMatchError);
    });
  });

  describe("edit", () => {
    it("should edit an existing app", async () => {
      const app = baseApp();
      await appService.add(app);

      const updated = baseApp({ password: "newpass" });
      const result = await appService.edit(
        { url: app.url, username: app.username },
        updated
      );
      expect(result).toBe(true);

      const apps = await appService.getApps();
      expect(apps[0].password).toBe("newpass");
    });

    const linkOf = (configId: string) => ({
      id: "l1", noteId: "n1", configId, model: "project.task", resId: 7,
      kind: "create" as const, remoteState: "ok" as const, createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null,
    });

    it("moves sync links along when only the url's spelling changes", async () => {
      await db.createNoteLinksTable();
      await appService.add(baseApp({ database: "db" }));
      await db.addNoteLink(linkOf("https://erp.example.com|admin|db"));

      await appService.edit(
        { url: "https://erp.example.com", username: "admin" },
        baseApp({ url: "https://ERP.example.com/", database: "db" })
      );
      expect((await db.getNoteLinks("n1"))[0].configId).toBe("https://ERP.example.com/|admin|db");
    });

    it("leaves sync links behind when the database changes", async () => {
      await db.createNoteLinksTable();
      await appService.add(baseApp({ database: "db" }));
      await db.addNoteLink(linkOf("https://erp.example.com|admin|db"));

      await appService.edit(
        { url: "https://erp.example.com", username: "admin" },
        baseApp({ database: "otherdb" })
      );
      expect((await db.getNoteLinks("n1"))[0].configId).toBe("https://erp.example.com|admin|db");
    });

    it("leaves sync links behind when the url names another server", async () => {
      await db.createNoteLinksTable();
      await appService.add(baseApp({ database: "db" }));
      await db.addNoteLink(linkOf("https://erp.example.com|admin|db"));

      await appService.edit(
        { url: "https://erp.example.com", username: "admin" },
        baseApp({ url: "https://other.example.com", database: "db" })
      );
      expect((await db.getNoteLinks("n1"))[0].configId).toBe("https://erp.example.com|admin|db");
    });
  });

  describe("matches", () => {
    it("should find matching apps", async () => {
      const app = baseApp();
      await appService.add(app);

      const result = await appService.matches({
        url: app.url,
        username: app.username,
      });
      expect(result).toHaveLength(1);
      expect(result[0]).toEqual(app);
    });

    it("should return empty array if no match", async () => {
      const result = await appService.matches({
        url: "https://nope.com",
        username: "nope",
      });
      expect(result).toEqual([]);
    });
  });

  describe("onChanged", () => {
    it("tells each add, edit and delete with the config id after the change and the one before", async () => {
      const changes: any[] = [];
      appService.onChanged = async (c) => { changes.push(c); };
      const app = baseApp({ database: "db1" });
      await appService.add(app);
      await appService.edit({ url: app.url, username: app.username }, { ...app, database: "db2" });
      await appService.delete({ url: app.url, username: app.username });
      await appService.add(baseApp({ username: "nodb" }));
      expect(changes).toEqual([
        { kind: "add", configId: "https://erp.example.com|admin|db1", realtimeRelevant: true },
        { kind: "edit", configId: "https://erp.example.com|admin|db2", previousConfigId: "https://erp.example.com|admin|db1", previousLeft: true, realtimeRelevant: true },
        { kind: "delete", configId: "https://erp.example.com|admin|db2", realtimeRelevant: true },
        { kind: "add", configId: null, realtimeRelevant: false },
      ]);
    });

    it("an edit of autoSync, poll interval or ntfy is not relevant to realtime, one of the password is", async () => {
      const changes: any[] = [];
      const app = baseApp({ database: "db1" });
      await appService.add(app);
      appService.onChanged = async (c) => { changes.push(c); };
      const id = { url: app.url, username: app.username };
      await appService.edit(id, { ...app, autoSync: !app.autoSync, pollIntervalMinutes: 99, ntfyUrl: "https://ntfy.example.com", ntfyTopic: "t", ntfyToken: "k" });
      await appService.edit(id, { ...app, password: "other" });
      await appService.edit(id, { ...app, password: "other", odooVersion: "17.0" });
      expect(changes.map((c) => [c.configId, c.realtimeRelevant])).toEqual([
        ["https://erp.example.com|admin|db1", false],
        ["https://erp.example.com|admin|db1", true],
        ["https://erp.example.com|admin|db1", true],
      ]);
      expect(changes.every((c) => c.previousConfigId === undefined)).toBe(true);
    });

    it("beforeRename runs before the sync rows move to the new config id, only when the id changes", async () => {
      const app = baseApp({ database: "db1" });
      await appService.add(app);
      const seen: any[] = [];
      const rename = vi.spyOn(db, "renameSyncConfigId");
      appService.beforeRename = async (from, to) => { seen.push([from, to, rename.mock.calls.length]); };
      const id = { url: app.url, username: app.username };
      await appService.edit(id, { ...app, url: "https://erp.example.com/" });
      await appService.edit({ url: "https://erp.example.com/", username: app.username }, { ...app, url: "https://erp.example.com/", password: "x" });
      expect(seen).toEqual([["https://erp.example.com|admin|db1", "https://erp.example.com/|admin|db1", 0]]);
    });

    it("an edit that only respells the url is relevant to realtime: the bus moves to the new id", async () => {
      const app = baseApp({ database: "db1" });
      await appService.add(app);
      const changes: any[] = [];
      appService.onChanged = async (c) => { changes.push(c); };
      await appService.edit({ url: app.url, username: app.username }, { ...app, url: "https://ERP.example.com/" });
      expect(changes).toEqual([{
        kind: "edit",
        configId: "https://ERP.example.com/|admin|db1",
        previousConfigId: "https://erp.example.com|admin|db1",
        realtimeRelevant: true,
      }]);
    });

    it("a respelled url ends with the bus started under the new id", async () => {
      const app = baseApp({ database: "db1" });
      await appService.add(app);
      const chat = {
        push: { rekey: vi.fn().mockResolvedValue(undefined), forget: vi.fn() },
        stopSourceRealtime: vi.fn(),
        startSourceRealtime: vi.fn().mockResolvedValue(undefined),
        pauseUploads: vi.fn().mockResolvedValue(undefined),
        resumeUploads: vi.fn().mockResolvedValue(undefined),
        forgetSource: vi.fn().mockResolvedValue(undefined),
        needsPassword: vi.fn().mockResolvedValue(false),
      } as any;
      const lifecycle = new ChatLifecycle(chat);
      Object.assign(lifecycle, { native: true, active: true });
      lifecycle.followApplications(appService);
      await appService.edit({ url: app.url, username: app.username }, { ...app, url: "https://ERP.example.com/" });
      expect(chat.stopSourceRealtime).toHaveBeenCalledWith("https://erp.example.com|admin|db1");
      expect(chat.startSourceRealtime).toHaveBeenCalledWith("https://ERP.example.com/|admin|db1");
      expect(chat.startSourceRealtime).toHaveBeenCalledTimes(1);
      expect(chat.forgetSource).not.toHaveBeenCalled();
    });

    it("a failing beforeRename does not stop the rename", async () => {
      const app = baseApp({ database: "db1" });
      await appService.add(app);
      appService.beforeRename = async () => { throw new Error("hook"); };
      const rename = vi.spyOn(db, "renameSyncConfigId");
      await expect(appService.edit({ url: app.url, username: app.username }, { ...app, url: "https://erp.example.com/" })).resolves.toBe(true);
      expect(rename).toHaveBeenCalledTimes(1);
    });

    it("beforeDelete runs before the application row goes, in delete and in clear", async () => {
      const app = baseApp({ database: "db1" });
      const other = baseApp({ url: "https://bureau.exemple.test", database: "db2" });
      await appService.add(app);
      await appService.add(other);
      const seen: any[] = [];
      const remove = vi.spyOn(db, "deleteApplication");
      appService.beforeDelete = async (configId) => {
        seen.push([configId, remove.mock.calls.length, (await appService.getApps()).length]);
      };
      await appService.delete({ url: app.url, username: app.username });
      expect(seen).toEqual([["https://erp.example.com|admin|db1", 0, 2]]);
      await appService.clear();
      expect(seen[1]).toEqual(["https://bureau.exemple.test|admin|db2", 1, 1]);
      expect(await appService.getApps()).toEqual([]);
    });

    it("a failing beforeDelete is logged and the delete goes on; no hook for an app without a database", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const hook = vi.fn(async () => { throw new Error("hook"); });
      appService.beforeDelete = hook;
      await appService.add(baseApp({ database: "db1" }));
      await appService.add(baseApp({ url: "https://bureau.exemple.test", database: "" }));
      await expect(appService.delete({ url: baseApp().url, username: baseApp().username })).resolves.toBe(true);
      await appService.clear();
      expect(hook).toHaveBeenCalledTimes(1);
      expect(await appService.getApps()).toEqual([]);
    });

    it("afterRename runs once the sync rows moved, a failed move included, and its failure does not fail the edit", async () => {
      const app = baseApp({ database: "db1" });
      await appService.add(app);
      const seen: any[] = [];
      const rename = vi.spyOn(db, "renameSyncConfigId");
      appService.afterRename = async (from, to) => {
        seen.push([from, to, rename.mock.calls.length]);
        throw new Error("hook");
      };
      await expect(appService.edit({ url: app.url, username: app.username }, { ...app, url: "https://erp.example.com/" })).resolves.toBe(true);
      expect(seen).toEqual([["https://erp.example.com|admin|db1", "https://erp.example.com/|admin|db1", 1]]);
      rename.mockRejectedValueOnce(new Error("disk"));
      await expect(appService.edit({ url: "https://erp.example.com/", username: app.username }, { ...app, url: "https://erp.example.com" })).rejects.toThrow("disk");
      expect(seen).toHaveLength(2);
    });

    it("an edit to another login, database or server leaves its id behind, a respelled url does not", async () => {
      const app = baseApp({ database: "db1" });
      await appService.add(app);
      const changes: any[] = [];
      const forgotten: string[] = [];
      appService.onChanged = async (c) => { changes.push(c); };
      appService.beforeDelete = async (configId) => { forgotten.push(configId); };
      let id = { url: app.url, username: app.username };
      await appService.edit(id, { ...app, url: "https://ERP.example.com/" });
      id = { url: "https://ERP.example.com/", username: app.username };
      await appService.edit(id, { ...app, url: "https://ERP.example.com/", username: "bob" });
      id = { url: "https://ERP.example.com/", username: "bob" };
      await appService.edit(id, { ...app, url: "https://other.example.com", username: "bob" });
      await appService.edit({ url: "https://other.example.com", username: "bob" }, { ...app, url: "https://other.example.com", username: "bob", database: "" });
      expect(changes.map((c) => [c.previousConfigId, c.previousLeft])).toEqual([
        ["https://erp.example.com|admin|db1", undefined],
        ["https://ERP.example.com/|admin|db1", true],
        ["https://ERP.example.com/|bob|db1", true],
        ["https://other.example.com|bob|db1", true],
      ]);
      expect(forgotten).toEqual(["https://ERP.example.com/|admin|db1", "https://ERP.example.com/|bob|db1", "https://other.example.com|bob|db1"]);
    });

    it("an id another application still holds is not left behind", async () => {
      const app = baseApp({ database: "db1" });
      await appService.add(app);
      // Two applications never share an id through the screens; a second holder is simulated
      const holder = { ...app };
      const read = appService.getApps.bind(appService);
      vi.spyOn(appService, "getApps").mockImplementation(async () => [...(await read()), holder]);
      const real = (appService as any).matchesID.bind(appService);
      vi.spyOn(appService as any, "matchesID").mockImplementation((id: any, a: any) => a !== holder && real(id, a));
      const changes: any[] = [];
      const forgotten: string[] = [];
      appService.onChanged = async (c) => { changes.push(c); };
      appService.beforeDelete = async (configId) => { forgotten.push(configId); };
      expect(editLeavesConfigId(app, { ...app, database: "db2" })).toBe("https://erp.example.com|admin|db1");
      await appService.edit({ url: app.url, username: app.username }, { ...app, database: "db2" });
      expect(changes[0].previousConfigId).toBe("https://erp.example.com|admin|db1");
      expect(changes[0].previousLeft).toBeUndefined();
      expect(forgotten).toEqual([]);
    });

    it("a failing listener does not fail the change", async () => {
      appService.onChanged = async () => { throw new Error("listener"); };
      await expect(appService.add(baseApp())).resolves.toBe(true);
      expect(await appService.getApps()).toHaveLength(1);
    });
  });

  describe("clear", () => {
    it("should remove all apps", async () => {
      await appService.add(baseApp({ url: "https://erp1.com", username: "u1", password: "p1" }));
      await appService.add(baseApp({ url: "https://erp2.com", username: "u2", password: "p2" }));
      const result = await appService.clear();
      expect(result).toBe(true);
      const apps = await appService.getApps();
      expect(apps).toEqual([]);
    });
  });

  describe("pairing", () => {
    const keyApp = baseApp({ url: "https://odoo.example.org", username: "tester", password: "" });
    const pairing: ApplicationPairing = {
      authMode: "apikey",
      uid: 7,
      apiKey: "test-api-key-0123456789",
      keyExpiry: "2027-01-03T12:00:00Z",
      reconfirmDeadline: "2027-03-04T12:00:00Z",
      deviceUuid: "00000000-0000-4000-8000-000000000001",
      deviceName: "Test phone",
      keyState: "",
    };
    const keyAppID = { url: keyApp.url, username: keyApp.username };

    it("edit keeps the pairing fields the form does not carry", async () => {
      await appService.add(keyApp);
      await appService.setPairing(keyAppID, pairing);

      await appService.edit(keyAppID, {
        url: keyApp.url, username: keyApp.username, password: "",
        database: keyApp.database, odooVersion: keyApp.odooVersion,
        autoSync: true, pollIntervalMinutes: 15,
        ntfyUrl: "", ntfyTopic: "", ntfyToken: "",
      } as any, { ignorePassword: true });

      const app = await appService.getMatch(keyAppID);
      expect(app.authMode).toBe("apikey");
      expect(app.apiKey).toBe(pairing.apiKey);
      expect(app.autoSync).toBe(true);
    });

    it("setPassword is an edit relevant to realtime: chat follows the stored password", async () => {
      const app = { ...keyApp, database: "db1" };
      await appService.add(app);
      await appService.setPairing(keyAppID, pairing);
      const changes: any[] = [];
      appService.onChanged = async (c) => { changes.push(c); };

      await appService.setPassword(keyAppID, "example-password");

      expect((await appService.getMatch(keyAppID)).password).toBe("example-password");
      expect(changes).toEqual([
        { kind: "edit", configId: "https://odoo.example.org|tester|db1", realtimeRelevant: true },
      ]);
    });

    it("a new stored password clears needs_login, an empty one does not", async () => {
      await appService.add(keyApp);
      await appService.setPairing(keyAppID, { ...pairing, keyState: "needs_login" });

      await appService.setPassword(keyAppID, "");
      expect((await appService.getMatch(keyAppID)).keyState).toBe("needs_login");

      await appService.setPassword(keyAppID, "new-secret-example");
      const app = await appService.getMatch(keyAppID);
      expect(app.keyState).toBe("");
      expect(app.password).toBe("new-secret-example");
      expect(app.apiKey).toBe(pairing.apiKey);
    });

    it("setPassword leaves needs_code alone", async () => {
      await appService.add(keyApp);
      await appService.setPairing(keyAppID, { ...pairing, keyState: "needs_code" });
      await appService.setPassword(keyAppID, "new-secret-example");
      expect((await appService.getMatch(keyAppID)).keyState).toBe("needs_code");
    });

    it("an edit that changes the password clears needs_login", async () => {
      await appService.add({ ...keyApp, password: "old-secret-example" });
      await appService.setPairing(keyAppID, { ...pairing, keyState: "needs_login" });
      const form = {
        url: keyApp.url, username: keyApp.username, password: "old-secret-example",
        database: keyApp.database, odooVersion: "", autoSync: false, pollIntervalMinutes: 5,
        ntfyUrl: "", ntfyTopic: "", ntfyToken: "",
      } as any;

      await appService.edit(keyAppID, form);
      expect((await appService.getMatch(keyAppID)).keyState).toBe("needs_login");

      await appService.edit(keyAppID, { ...form, password: "new-secret-example" });
      expect((await appService.getMatch(keyAppID)).keyState).toBe("");
    });

    describe("a key never follows a changed server", () => {
      const form = (over: Partial<Application> = {}) => ({
        url: keyApp.url, username: keyApp.username, password: "kept-secret-example",
        database: "demo_db", odooVersion: "", autoSync: false, pollIntervalMinutes: 5,
        ntfyUrl: "", ntfyTopic: "", ntfyToken: "",
        ...over,
      }) as any;

      beforeEach(async () => {
        await appService.add({ ...keyApp, password: "kept-secret-example", database: "demo_db" });
        await appService.setPairing(keyAppID, { ...pairing, authMode: "password" });
      });

      it.each([
        ["url", { url: "https://other.example.net" }],
        ["username", { username: "someone-else" }],
        ["database", { database: "other_db" }],
      ])("editing the %s of a paired record leaves no key on it", async (_field, over) => {
        await appService.edit(keyAppID, form(over));

        const [app] = await appService.getApps();
        expect(app).toMatchObject({ ...PASSWORD_MODE, password: "kept-secret-example", ...over });
      });

      it("the same server spelled differently keeps the key", async () => {
        await appService.edit(keyAppID, form({ url: "odoo.example.org/" }));

        const [app] = await appService.getApps();
        expect(app.apiKey).toBe(pairing.apiKey);
        expect(app.deviceUuid).toBe(pairing.deviceUuid);
      });

      it("a new key brought by a pairing is kept with its new database", async () => {
        await appService.edit(keyAppID, form({
          ...pairing, apiKey: "new-api-key-example", database: "other_db",
        }));

        const app = await appService.getMatch(keyAppID);
        expect(app.apiKey).toBe("new-api-key-example");
        expect(app.database).toBe("other_db");
        expect(app.authMode).toBe("apikey");
      });
    });

    it("findByUrlAndUser matches a URL without scheme or with a trailing slash", async () => {
      await appService.add(keyApp);

      const found = await appService.findByUrlAndUser("odoo.example.org/", "tester");
      expect(found?.url).toBe("https://odoo.example.org");
      expect(await appService.findByUrlAndUser("odoo.example.org/", "other")).toBeNull();
    });
  });
});
