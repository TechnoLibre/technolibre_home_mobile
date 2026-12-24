import { describe, it, expect, beforeEach, vi } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { getSchemaVersion, setSchemaVersion, runMigrations, versionToDisplay } from "../services/migrationService";
import type { MigrationHistoryEntry } from "../services/migrationService";
import { APP_MIGRATIONS } from "../services/migrations";

/** Key of the secure store that held the history before it moved to the database. */
const LEGACY_KEY = "migration_history";

describe("MigrationService — versionToDisplay", () => {
  it("shows YYYY.MM.DD.NN format", () => {
    expect(versionToDisplay(2026031801)).toBe("2026.03.18.01");
    expect(versionToDisplay(2026031802)).toBe("2026.03.18.02");
    expect(versionToDisplay(2026031899)).toBe("2026.03.18.99");
  });

  it("handles legacy 8-digit YYYYMMDD format", () => {
    expect(versionToDisplay(20260318)).toBe("2026.03.18");
  });

  it("handles version 0 (initial state) gracefully", () => {
    expect(versionToDisplay(0)).toBe("0000.00.00");
  });
});

describe("MigrationService — legacy version upgrade", () => {
  beforeEach(() => {
    SecureStoragePlugin._store.clear();
  });

  it("auto-upgrades 8-digit stored version to 10-digit on read", async () => {
    await SecureStoragePlugin.set({ key: "schema_version", value: "20260318" });
    const version = await getSchemaVersion();
    expect(version).toBe(2026031801);
  });

  it("persists the upgraded version so subsequent reads return the new format", async () => {
    await SecureStoragePlugin.set({ key: "schema_version", value: "20260318" });
    await getSchemaVersion();
    const stored = (await SecureStoragePlugin.get({ key: "schema_version" })).value;
    expect(stored).toBe("2026031801");
  });

  it("does not re-run migration after upgrade if version matches", async () => {
    await SecureStoragePlugin.set({ key: "schema_version", value: "20260318" });
    const db = new DatabaseService();
    await db.initialize();
    const calls: number[] = [];
    await runMigrations(db, [{ version: 2026031801, run: async () => { calls.push(1); } }]);
    expect(calls).toEqual([]);
  });
});

describe("MigrationService — version storage", () => {
  beforeEach(() => {
    SecureStoragePlugin._store.clear();
  });

  it("should return 0 when no version has been stored", async () => {
    const version = await getSchemaVersion();
    expect(version).toBe(0);
  });

  it("should return the version after it has been set", async () => {
    await setSchemaVersion(2);
    const version = await getSchemaVersion();
    expect(version).toBe(2);
  });

  it("should overwrite the version when set again", async () => {
    await setSchemaVersion(1);
    await setSchemaVersion(3);
    const version = await getSchemaVersion();
    expect(version).toBe(3);
  });
});

describe("MigrationService — migration runner", () => {
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
  });

  it("should run all migrations when starting from version 0", async () => {
    const calls: number[] = [];
    const migrations = [
      { version: 1, run: async () => { calls.push(1); } },
      { version: 2, run: async () => { calls.push(2); } },
    ];
    await runMigrations(db, migrations);
    expect(calls).toEqual([1, 2]);
    expect(await getSchemaVersion()).toBe(2);
  });

  it("should only run missing migrations when already at version 1", async () => {
    await setSchemaVersion(1);
    const calls: number[] = [];
    const migrations = [
      { version: 1, run: async () => { calls.push(1); } },
      { version: 2, run: async () => { calls.push(2); } },
    ];
    await runMigrations(db, migrations);
    expect(calls).toEqual([2]);
    expect(await getSchemaVersion()).toBe(2);
  });

  it("should do nothing when already up to date", async () => {
    await setSchemaVersion(2);
    const calls: number[] = [];
    const migrations = [
      { version: 1, run: async () => { calls.push(1); } },
      { version: 2, run: async () => { calls.push(2); } },
    ];
    await runMigrations(db, migrations);
    expect(calls).toEqual([]);
    expect(await getSchemaVersion()).toBe(2);
  });

  it("should run migrations in order even if defined out of order", async () => {
    const calls: number[] = [];
    const migrations = [
      { version: 3, run: async () => { calls.push(3); } },
      { version: 1, run: async () => { calls.push(1); } },
      { version: 2, run: async () => { calls.push(2); } },
    ];
    await runMigrations(db, migrations);
    expect(calls).toEqual([1, 2, 3]);
  });

  it("writes a migration's version once it has run, so one stopped midway runs again", async () => {
    const versions: number[] = [];
    const migrations = [
      { version: 1, run: async () => { versions.push(await getSchemaVersion()); } },
      { version: 2, run: async () => { versions.push(await getSchemaVersion()); } },
    ];
    await runMigrations(db, migrations);
    // While each runs, the stored version is still the one before it: a kill there leaves it pending
    expect(versions).toEqual([0, 1]);
    expect(await getSchemaVersion()).toBe(2);
  });

  it("a migration marked versionFirst has its version written before it runs", async () => {
    const versions: number[] = [];
    const migrations = [
      { version: 1, run: async () => { versions.push(await getSchemaVersion()); } },
      { version: 2, versionFirst: true, run: async () => { versions.push(await getSchemaVersion()); } },
    ];
    await runMigrations(db, migrations);
    expect(versions).toEqual([0, 2]);
    expect(await getSchemaVersion()).toBe(2);
  });

  it("a migration that fails leaves the version before it", async () => {
    const migrations = [
      { version: 1, run: async () => {} },
      { version: 2, run: async () => { throw new Error("disk full"); } },
      { version: 3, versionFirst: true, run: async () => {} },
    ];
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runMigrations(db, migrations)).rejects.toThrow("disk full");
    error.mockRestore();
    expect(await getSchemaVersion()).toBe(1);
  });

  it("every app migration but the two data rewrites runs again after a stop", () => {
    // A re-run of these would write a second copy (addTagsTable) or skip a step (addNoteLinksTable): see their entries
    expect(APP_MIGRATIONS.filter((m) => m.versionFirst).map((m) => m.version)).toEqual([2026041201, 2026102201]);
  });
});

describe("MigrationService — history in the database", () => {
  let db: DatabaseService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
  });

  /**
   * Counts get/set/remove calls per key on the secure-storage mock until
   * `restore` is called; `removedValues` holds the value each removed key
   * had at the moment of its removal.
   */
  function countCalls() {
    const gets = new Map<string, number>();
    const sets = new Map<string, number>();
    const removes = new Map<string, number>();
    const removedValues: string[] = [];
    const bump = (m: Map<string, number>, key: string) => m.set(key, (m.get(key) ?? 0) + 1);
    const getSpy = vi.spyOn(SecureStoragePlugin, "get").mockImplementation(async (arg: { key: string }) => {
      bump(gets, arg.key);
      if (!SecureStoragePlugin._store.has(arg.key)) throw new Error(`Key "${arg.key}" not found`);
      return { value: SecureStoragePlugin._store.get(arg.key)! };
    });
    const setSpy = vi.spyOn(SecureStoragePlugin, "set").mockImplementation(async (arg: { key: string; value: string }) => {
      bump(sets, arg.key);
      SecureStoragePlugin._store.set(arg.key, arg.value);
      return { value: true };
    });
    const removeSpy = vi.spyOn(SecureStoragePlugin, "remove").mockImplementation(async (arg: { key: string }) => {
      bump(removes, arg.key);
      removedValues.push(SecureStoragePlugin._store.get(arg.key) ?? "");
      SecureStoragePlugin._store.delete(arg.key);
      return { value: true };
    });
    return {
      gets,
      sets,
      removes,
      removedValues,
      restore: () => { getSpy.mockRestore(); setSpy.mockRestore(); removeSpy.mockRestore(); },
    };
  }

  function makeMigrations(n: number, failAt?: number) {
    return Array.from({ length: n }, (_, i) => ({
      version: i + 1,
      description: `step ${i + 1}`,
      run: async () => { if (i + 1 === failAt) throw new Error("boom"); },
    }));
  }

  /** A history as the secure store held it, one entry per version, about 190 bytes each. */
  function legacyHistory(versions: number[]): MigrationHistoryEntry[] {
    return versions.map((v) => ({
      version: v,
      description: `legacy step ${v}`,
      executedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, v)).toISOString(),
      durationMs: 3,
      fromVersion: v - 1,
      counts: { notes: { migrated: 2, skipped: 1 } },
    }));
  }

  it("a fresh install never touches the history key and keeps one row per migration", async () => {
    const calls = countCalls();
    await runMigrations(db, makeMigrations(56));
    calls.restore();
    expect(calls.gets.get(LEGACY_KEY) ?? 0).toBe(0);
    expect(calls.sets.get(LEGACY_KEY) ?? 0).toBe(0);
    expect(calls.removes.get(LEGACY_KEY) ?? 0).toBe(0);
    expect(calls.gets.get("schema_version")).toBe(1);
    expect(calls.sets.get("schema_version")).toBe(56);
    const rows = await db.getMigrationHistory();
    expect(rows.map((e) => e.version)).toEqual(Array.from({ length: 56 }, (_, i) => i + 1));
    expect(rows.map((e) => e.fromVersion)).toEqual(Array.from({ length: 56 }, (_, i) => i));
    expect(rows[0].description).toBe("step 1");
    expect(await getSchemaVersion()).toBe(56);
  });

  it("keeps each migration's counts", async () => {
    await runMigrations(db, [{
      version: 1,
      run: async () => ({ counts: { notes: { migrated: 4, skipped: 1 } } }),
    }]);
    expect((await db.getMigrationHistory())[0].counts).toEqual({ notes: { migrated: 4, skipped: 1 } });
  });

  it("appends to the rows of earlier runs", async () => {
    await runMigrations(db, makeMigrations(3));
    await runMigrations(db, makeMigrations(5));
    expect((await db.getMigrationHistory()).map((e) => e.version)).toEqual([1, 2, 3, 4, 5]);
  });

  it("a stop of the app midway leaves a row for each migration whose version is stored", async () => {
    const k = 17;
    let reached!: () => void;
    const stopped = new Promise<void>((resolve) => { reached = resolve; });
    const migrations = makeMigrations(56).map((m) => m.version === k + 1
      ? { ...m, run: () => { reached(); return new Promise<void>(() => {}); } }
      : m);
    // Never settles: the migration after k hangs as the app killed during it would
    void runMigrations(db, migrations);
    await stopped;
    expect((await db.getMigrationHistory()).map((e) => e.version)).toEqual(Array.from({ length: k }, (_, i) => i + 1));
    expect(await getSchemaVersion()).toBe(k);
  });

  it("a failure keeps the rows of the migrations done before it", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runMigrations(db, makeMigrations(56, 30))).rejects.toThrow("boom");
    error.mockRestore();
    expect((await db.getMigrationHistory()).map((e) => e.version)).toEqual(Array.from({ length: 29 }, (_, i) => i + 1));
    expect(await getSchemaVersion()).toBe(29);
  });

  it("a failed versionFirst migration leaves the version before it and no row", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runMigrations(db, [
      { version: 1, run: async () => {} },
      { version: 2, versionFirst: true, run: async () => { throw new Error("boom"); } },
    ])).rejects.toThrow("boom");
    error.mockRestore();
    expect(await getSchemaVersion()).toBe(1);
    expect((await db.getMigrationHistory()).map((e) => e.version)).toEqual([1]);
  });

  it("a history row that cannot be written does not stop the boot", async () => {
    const add = vi.spyOn(db, "addMigrationHistory").mockRejectedValue(new Error("disk full"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await runMigrations(db, makeMigrations(3));
    error.mockRestore();
    add.mockRestore();
    expect(await getSchemaVersion()).toBe(3);
  });

  it("imports the history of the secure store once: one read, then the key shrunk and removed", async () => {
    await setSchemaVersion(56);
    SecureStoragePlugin._store.set(LEGACY_KEY, JSON.stringify(legacyHistory(Array.from({ length: 56 }, (_, i) => i + 1))));
    const calls = countCalls();
    await runMigrations(db, [...makeMigrations(56), { version: 57, run: async () => {} }]);
    calls.restore();
    expect(calls.gets.get(LEGACY_KEY)).toBe(1);
    expect(calls.sets.get(LEGACY_KEY)).toBe(1);
    expect(calls.removes.get(LEGACY_KEY)).toBe(1);
    // remove() decrypts the value it removes: what it finds is two bytes, not the history
    expect(calls.removedValues).toEqual(["[]"]);
    expect(SecureStoragePlugin._store.has(LEGACY_KEY)).toBe(false);
    const rows = await db.getMigrationHistory();
    expect(rows.map((e) => e.version)).toEqual(Array.from({ length: 57 }, (_, i) => i + 1));
    expect(rows[0]).toEqual(legacyHistory([1])[0]);

    const again = countCalls();
    await runMigrations(db, [{ version: 58, run: async () => {} }]);
    again.restore();
    expect(again.gets.get(LEGACY_KEY) ?? 0).toBe(0);
  });

  it("imports the old history even when no migration is pending", async () => {
    await setSchemaVersion(2);
    SecureStoragePlugin._store.set(LEGACY_KEY, JSON.stringify(legacyHistory([1, 2])));
    await runMigrations(db, makeMigrations(2));
    expect((await db.getMigrationHistory()).map((e) => e.version)).toEqual([1, 2]);
    expect(SecureStoragePlugin._store.has(LEGACY_KEY)).toBe(false);
  });

  it("an import stopped before the key is removed adds no row a second time", async () => {
    await setSchemaVersion(3);
    const history = JSON.stringify(legacyHistory([1, 2, 3]));
    SecureStoragePlugin._store.set(LEGACY_KEY, history);
    // The rows are in when the shrinking write fails, as a stop there leaves it: the key keeps its whole value
    const set = vi.spyOn(SecureStoragePlugin, "set").mockRejectedValueOnce(new Error("killed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await runMigrations(db, makeMigrations(3));
    set.mockRestore();
    expect(SecureStoragePlugin._store.get(LEGACY_KEY)).toBe(history);
    await runMigrations(db, makeMigrations(3));
    warn.mockRestore();
    expect((await db.getMigrationHistory()).map((e) => e.version)).toEqual([1, 2, 3]);
    expect(SecureStoragePlugin._store.has(LEGACY_KEY)).toBe(false);
  });

  it("an import stopped after the key was shrunk removes it without a row", async () => {
    SecureStoragePlugin._store.set(LEGACY_KEY, "[]");
    const calls = countCalls();
    await runMigrations(db, []);
    calls.restore();
    expect(calls.sets.get(LEGACY_KEY) ?? 0).toBe(0);
    expect(calls.removes.get(LEGACY_KEY)).toBe(1);
    expect(await db.getMigrationHistory()).toEqual([]);
  });

  it("an unreadable old history is dropped and the runner goes on", async () => {
    SecureStoragePlugin._store.set(LEGACY_KEY, "{not json");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await runMigrations(db, makeMigrations(2));
    warn.mockRestore();
    expect(SecureStoragePlugin._store.has(LEGACY_KEY)).toBe(false);
    expect((await db.getMigrationHistory()).map((e) => e.version)).toEqual([1, 2]);
  });

  it("reports each migration's rank, the total and its description before it runs", async () => {
    const events: string[] = [];
    const migrations = makeMigrations(3).map((m) => ({
      ...m,
      run: async () => { events.push(`run ${m.version}`); },
    }));
    await runMigrations(db, migrations, undefined, (current, total, description) => {
      events.push(`${current}/${total} ${description}`);
    });
    expect(events).toEqual([
      "1/3 step 1", "run 1",
      "2/3 step 2", "run 2",
      "3/3 step 3", "run 3",
    ]);
  });
});
