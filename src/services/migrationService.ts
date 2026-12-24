import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { DatabaseService } from "./databaseService";

const SCHEMA_VERSION_KEY = "schema_version";
/** Secure-storage key where older builds keep the history; read once to import it into migration_history. */
const MIGRATION_HISTORY_KEY = "migration_history";
/** The shortest value that still parses as a history: one block for remove() to decrypt. */
const EMPTY_HISTORY = "[]";

/**
 * Version format: YYYYMMDDNN (10 digits).
 * YYYY = year, MM = month, DD = day, NN = sequence (01-99).
 * Example: 2026031801 = first migration of March 18, 2026.
 *          2026031802 = second migration of the same day.
 * Versions are compared numerically, so they always increase.
 */

/**
 * Converts a version number to a human-readable string.
 * Handles both legacy YYYYMMDD (8 digits) and current YYYYMMDDNN (10 digits).
 *
 * 2026031801 → "2026.03.18"
 * 2026031802 → "2026.03.18-2"
 * 20260318   → "2026.03.18"  (legacy, treated as sequence 01)
 * 0          → "0000.00.00"
 */
export function versionToDisplay(version: number): string {
  if (version === 0) return "0000.00.00";
  const s = String(version);
  if (s.length === 8) {
    // Legacy YYYYMMDD format
    return `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}`;
  }
  // Current YYYYMMDDNN format (10 digits)
  const padded = s.padStart(10, "0");
  const year = padded.slice(0, 4);
  const month = padded.slice(4, 6);
  const day = padded.slice(6, 8);
  const seq = padded.slice(8, 10);
  return `${year}.${month}.${day}.${seq}`;
}

export interface MigrationEntityCount {
  migrated: number;
  skipped: number;
}

export interface MigrationResult {
  counts: Record<string, MigrationEntityCount>;
}

export interface MigrationHistoryEntry {
  version: number;
  description: string;
  executedAt: string;   // ISO 8601
  durationMs: number;
  fromVersion: number;
  counts: Record<string, MigrationEntityCount>;
}

export type Migration = {
  version: number;
  description?: string;
  /**
   * The version is written before the run instead of after it: for a
   * migration whose second run, after a stop midway, would do harm (write
   * a second copy, skip a step). A stop then leaves it never run again.
   */
  versionFirst?: boolean;
  run: (db: DatabaseService) => Promise<MigrationResult | void>;
};

export async function getSchemaVersion(): Promise<number> {
  try {
    const result = await SecureStoragePlugin.get({ key: SCHEMA_VERSION_KEY });
    const stored = parseInt(result.value, 10);
    // Auto-upgrade legacy 8-digit YYYYMMDD format to 10-digit YYYYMMDDNN.
    // 20260318 → 2026031801 (appended sequence "01").
    // This prevents re-running migrations on existing installs after the format change.
    if (String(stored).length === 8) {
      const upgraded = stored * 100 + 1;
      await setSchemaVersion(upgraded);
      return upgraded;
    }
    return stored;
  } catch {
    return 0;
  }
}

export async function setSchemaVersion(version: number): Promise<void> {
  await SecureStoragePlugin.set({
    key: SCHEMA_VERSION_KEY,
    value: String(version),
  });
}

/**
 * Reads a history as the secure store held it, a JSON array of entries:
 * entries without a numeric version are left out, missing fields take
 * their empty value. Anything else than an array reads as no entry.
 */
function parseLegacyHistory(raw: string): MigrationHistoryEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const entries: MigrationHistoryEntry[] = [];
  for (const item of parsed as Partial<MigrationHistoryEntry>[]) {
    if (!item || typeof item.version !== "number" || !Number.isFinite(item.version)) continue;
    entries.push({
      version: item.version,
      description: typeof item.description === "string" ? item.description : "",
      executedAt: typeof item.executedAt === "string" ? item.executedAt : "",
      durationMs: typeof item.durationMs === "number" ? item.durationMs : 0,
      fromVersion: typeof item.fromVersion === "number" ? item.fromVersion : 0,
      counts: item.counts && typeof item.counts === "object" ? item.counts : {},
    });
  }
  return entries;
}

/**
 * Moves the history the secure store holds under MIGRATION_HISTORY_KEY,
 * if any, into the migration_history table, then removes the key.
 *
 * keys() lists the store without decrypting anything, so an install that
 * never had the key pays nothing. Otherwise the value is read once, its
 * entries inserted in one transaction, and only then the key emptied:
 * remove() decrypts the whole value before removing it, so the value is
 * first replaced by "[]", one block, and then removed. A stop at any
 * point leaves the key with either the whole history, imported again at
 * the next start without a second row (the table skips a version and
 * executedAt it holds), or "[]", which is only removed. A value that does
 * not parse is removed the same way. A failure is logged and leaves the
 * key for the next start: the history only informs.
 */
async function importLegacyHistory(db: DatabaseService): Promise<void> {
  try {
    const { value: keys } = await SecureStoragePlugin.keys();
    if (!keys.includes(MIGRATION_HISTORY_KEY)) return;
    const { value: raw } = await SecureStoragePlugin.get({ key: MIGRATION_HISTORY_KEY });
    await db.addMigrationHistory(parseLegacyHistory(raw));
    if (raw !== EMPTY_HISTORY) {
      await SecureStoragePlugin.set({ key: MIGRATION_HISTORY_KEY, value: EMPTY_HISTORY });
    }
    await SecureStoragePlugin.remove({ key: MIGRATION_HISTORY_KEY });
  } catch (error) {
    console.warn("Migration history import from secure storage failed:", error);
  }
}

/**
 * Inserts the row of one migration that ran. A failed insert is logged
 * and not rethrown: the history only informs, and the schema version,
 * which decides what runs, is already stored.
 */
async function recordMigration(db: DatabaseService, entry: MigrationHistoryEntry): Promise<void> {
  try {
    await db.addMigrationHistory([entry]);
  } catch (error) {
    console.error(`Migration history row of v${entry.version} not written:`, error);
  }
}

/**
 * Runs the pending migrations, then hands back a summary of what ran.
 *
 * Each migration's version is written once its run succeeded, so a
 * migration stopped midway runs again at the next start: every migration
 * is written to be run twice (a column added only when PRAGMA table_info
 * lacks it, IF NOT EXISTS, rows already converted skipped), except those
 * marked versionFirst. A failed run leaves the version before it. The
 * version is a single small value, written once per migration; it is read
 * once, before the loop.
 *
 * `annoncer` receives that summary, or nothing is shown. It MUST NOT wait for
 * the user: boot calls this before the interface is painted, and a modal
 * dialog raised there sits behind the splash window, which no one can reach.
 * Boot then waits forever on a tap that cannot happen — the application stays
 * on its starting screen with no error anywhere.
 *
 * `onProgress` receives the rank (from 1), the number of pending migrations
 * and the description of each migration just before it runs, so the boot
 * screen can show which one is under way.
 *
 * The summary is also written to the console, so a build with no reporter
 * still leaves a trace. The durable record is the migration_history table
 * of the database, created here before the loop (importLegacyHistory moves
 * an older history into it): each migration that succeeds has its row
 * inserted right after its version is written, so a stop of the
 * application leaves a row for every stored version except, at most, the
 * last one. One insert costs the same however long the history is.
 */
export async function runMigrations(
  db: DatabaseService,
  migrations: Migration[],
  annoncer?: (resume: string) => void,
  onProgress?: (current: number, total: number, description: string) => void
): Promise<void> {
  await db.createMigrationHistoryTable();
  await importLegacyHistory(db);

  let version = await getSchemaVersion();

  const pending = migrations
    .filter((m) => m.version > version)
    .sort((a, b) => a.version - b.version);

  const executedEntries: MigrationHistoryEntry[] = [];

  for (const [index, migration] of pending.entries()) {
    const fromVersion = version;
    onProgress?.(index + 1, pending.length, migration.description ?? "");
    const startMs = Date.now();
    // Any other one has its version written after its run, so one stopped midway (the app killed) stays pending
    if (migration.versionFirst) await setSchemaVersion(migration.version);

    let result: MigrationResult | void;
    try {
      result = await migration.run(db);
    } catch (error) {
      if (migration.versionFirst) await setSchemaVersion(fromVersion);
      console.error(`Migration v${migration.version} failed:`, error);
      throw error;
    }
    if (!migration.versionFirst) await setSchemaVersion(migration.version);
    version = migration.version;

    const entry: MigrationHistoryEntry = {
      version: migration.version,
      description: migration.description ?? "",
      executedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      fromVersion,
      counts: (result as MigrationResult)?.counts ?? {},
    };
    await recordMigration(db, entry);
    executedEntries.push(entry);
  }

  if (executedEntries.length > 0) {
    const lines: string[] = [];

    for (const entry of executedEntries) {
      if (lines.length > 0) lines.push("");
      lines.push(`v${versionToDisplay(entry.fromVersion)} → v${versionToDisplay(entry.version)}`);
      if (entry.description) lines.push(entry.description);
      lines.push(`Durée : ${entry.durationMs} ms`);

      const countEntries = Object.entries(entry.counts);
      if (countEntries.length > 0) {
        lines.push("");
        lines.push("Données migrées :");
        for (const [entity, c] of countEntries) {
          lines.push(`  ${entity} : ${c.migrated} migrée(s), ${c.skipped} ignorée(s)`);
        }
      }
    }

    const resume = lines.join("\n");
    console.info(`[migration]\n${resume}`);
    annoncer?.(resume);
  }
}
