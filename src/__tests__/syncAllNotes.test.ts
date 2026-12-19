import { describe, expect, it } from "vitest";
import { DatabaseService } from "../services/databaseService";
import {
  SYNC_ALL_PREF, SYNC_ALL_SERVER_PREF, pinSyncAllTarget, readSyncAll, readSyncAllTarget, syncAllTarget, writeSyncAll,
} from "../services/syncAllNotes";

describe("syncAllTarget", () => {
  it("is null while the setting is off, whatever the servers", () => {
    expect(syncAllTarget({ on: false, configId: null }, ["a"])).toBeNull();
    expect(syncAllTarget({ on: false, configId: "b" }, ["a", "b"])).toBeNull();
  });

  it("is the only live server while no server was ever stored", () => {
    expect(syncAllTarget({ on: true, configId: null }, ["a"])).toBe("a");
    expect(syncAllTarget({ on: true, configId: null }, ["a", "b"])).toBeNull();
  });

  it("is the stored server while it is live, never another one in its place", () => {
    expect(syncAllTarget({ on: true, configId: "b" }, ["a", "b"])).toBe("b");
    expect(syncAllTarget({ on: true, configId: "a" }, ["a"])).toBe("a");
    expect(syncAllTarget({ on: true, configId: "b" }, ["a"])).toBeNull();
    expect(syncAllTarget({ on: true, configId: "gone" }, ["a", "b"])).toBeNull();
  });

  it("is null with no live server", () => {
    expect(syncAllTarget({ on: true, configId: "a" }, [])).toBeNull();
  });
});

describe("sync-all setting storage", () => {
  async function freshDb(): Promise<DatabaseService> {
    const db = new DatabaseService();
    await db.initialize();
    await db.createUserGraphicPrefsTable();
    return db;
  }

  it("reads off with no server before anything is stored", async () => {
    expect(await readSyncAll(await freshDb())).toEqual({ on: false, configId: null });
  });

  it("reads back what was written, in the key/value store", async () => {
    const db = await freshDb();
    await writeSyncAll(db, { on: true, configId: "https://x.example|u|d" });
    expect(await db.getUserGraphicPref(SYNC_ALL_PREF)).toBe("true");
    expect(await db.getUserGraphicPref(SYNC_ALL_SERVER_PREF)).toBe("https://x.example|u|d");
    expect(await readSyncAll(db)).toEqual({ on: true, configId: "https://x.example|u|d" });
    await writeSyncAll(db, { on: false, configId: null });
    expect(await readSyncAll(db)).toEqual({ on: false, configId: null });
  });

  it("reads off when the store cannot be read", async () => {
    const db = new DatabaseService();
    await db.initialize();
    const broken = Object.assign(Object.create(db), {
      getUserGraphicPref: async () => { throw new Error("no table"); },
    });
    expect(await readSyncAll(broken)).toEqual({ on: false, configId: null });
  });

  it("readSyncAllTarget applies syncAllTarget to the given live servers, and stores nothing", async () => {
    const db = await freshDb();
    await writeSyncAll(db, { on: true, configId: null });
    expect(await readSyncAllTarget(db, ["a"])).toBe("a");
    expect(await readSyncAll(db)).toEqual({ on: true, configId: null });
    expect(await readSyncAllTarget(db, ["a", "b"])).toBeNull();
  });

  it("pinSyncAllTarget stores the only server as the choice, so a second one added keeps it", async () => {
    const db = await freshDb();
    await writeSyncAll(db, { on: true, configId: null });
    expect(await pinSyncAllTarget(db, ["a"])).toBe("a");
    expect(await readSyncAll(db)).toEqual({ on: true, configId: "a" });
    expect(await readSyncAllTarget(db, ["a", "b"])).toBe("a");
  });

  it("pinSyncAllTarget never hands a removed server's notes to another one", async () => {
    const db = await freshDb();
    await writeSyncAll(db, { on: true, configId: "b" });
    expect(await pinSyncAllTarget(db, ["a"])).toBeNull();
    expect(await readSyncAll(db)).toEqual({ on: true, configId: "b" });
  });

  it("pinSyncAllTarget stores nothing while the setting is off or names no server", async () => {
    const db = await freshDb();
    await writeSyncAll(db, { on: false, configId: null });
    expect(await pinSyncAllTarget(db, ["a"])).toBeNull();
    expect(await readSyncAll(db)).toEqual({ on: false, configId: null });
    await writeSyncAll(db, { on: true, configId: null });
    expect(await pinSyncAllTarget(db, ["a", "b"])).toBeNull();
    expect(await readSyncAll(db)).toEqual({ on: true, configId: null });
  });
});
