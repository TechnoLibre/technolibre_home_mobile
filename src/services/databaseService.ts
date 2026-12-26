import {
  CapacitorSQLite,
  SQLiteConnection,
} from "@capacitor-community/sqlite";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { Application, ApplicationPairing, AuthMode, DEFAULT_POLL_MINUTES, KeyState, ServerSyncDefaults } from "../models/application";
import { Note, NoteEntry } from "../models/note";
import { Tag } from "../models/tag";
import { Reminder } from "../models/reminder";
import { Server } from "../models/server";
import { Workspace } from "../models/workspace";
import type { ProcessRecord, ProcessType, ProcessStatus } from "../models/process";
import { StorageConstants } from "../constants/storage";
import { encryptCredential, decryptCredential } from "../utils/cryptoUtils";
import { sameServerUrl, syncConfigIdFor } from "../models/syncConfig";
import { searchTextOf } from "./chat/chatBody";
import type { NoteSyncRow } from "./dataMap";
import type { TargetKind } from "./syncService";
import type { TrackHold } from "./map/trackOdoo";
import type { PulledChanges } from "./note/pullChanges";
import { SYNC_HISTORY_DAYS, SYNC_HISTORY_MAX } from "./syncHistory";
import type { NewSyncHistoryEntry, SyncHistoryEntry } from "./syncHistory";
import { SECURITY_LOG_DAYS } from "./security/securityLog";
import type { NewSecurityLogEntry, SecurityLogEntry, SecurityLogKind, SecurityLogSeverity, TlsSeen } from "./security/securityLog";
import { v4 as uuidv4 } from "uuid";
import type { MigrationHistoryEntry } from "./migrationService";

export type SyncStatus = "local" | "pending" | "synced" | "conflict" | "error";

/** Status of a note on ONE server, stored in notes.sync_per_server_status. */
/**
 * A note's state on one server: synced; pending (something to send);
 * error (the last push failed); conflict (a record of it changed in the
 * app and on the server, the user must choose; nothing is sent meanwhile).
 */
export type PerServerSyncStatus = "synced" | "error" | "pending" | "conflict";

/**
 * How a note is bound to a remote record. "create": the note created the
 * record and is mirrored by it (push writes, pull reads back). "activity":
 * a mail.activity the note scheduled on another record; "message": a
 * mail.message the note posted in another record's chatter. A note can
 * have several of these two on one server, each with its own link.
 */
export type NoteLinkKind = "create" | "activity" | "message";

/**
 * When a note was created and last changed on this device, ISO 8601; null
 * when unknown (a note stored before the columns existed). Kept outside
 * the Note model: merges and shares never carry them.
 */
export interface NoteDates {
  createdAt: string | null;
  modifiedAt: string | null;
}

/**
 * One remote record a note is bound to. A remote id is only meaningful in
 * the database it came from, so a link is scoped to a sync config id
 * ("url|username|database", see syncConfigIdFor).
 */
export interface NoteLink {
  id: string;
  noteId: string;
  configId: string;
  model: string;
  resId: number;
  kind: NoteLinkKind;
  /**
   * ok: the record exists; deleted: deleted on the server, the user not
   * asked yet or declined; dismissed: deleted, and the user stopped sending
   * the note there as that kind (kept as history, never pushed); done: an
   * activity the app marked done (the server removed or archived it).
   * Only ok links are written; the others stay as a trace.
   */
  remoteState: NoteLinkRemoteState;
  createdAt: string;
  lastSyncedAt: string | null;
  /**
   * Key written in the remote record as "erplibre-mobile:<uuid>" when the
   * app created it; null for records linked before the key existed.
   */
  clientUuid?: string | null;
  /**
   * What the link stands for beyond its record, stored as JSON: for an
   * activity, the record it is scheduled on and its type, deadline and
   * user (see ActivityTarget); for a message, its record and the hash of
   * the body last sent (bodyHash). For a "create" link, the state of its
   * mirror, such as the base last agreed (base), the files sent
   * (attachments) and the fields in conflict (conflict), plus markerHidden.
   * markerHidden: true once the record's body holds the marker in the
   * paragraph Odoo hides (see hiddenMarkerParagraph), written so or
   * checked for the visible form an older app wrote; until then the next
   * push of the link swaps that form (a message excepted: see
   * SyncService.writeMessage).
   */
  params?: Record<string, any>;
}

/**
 * One activity of a server shown by the activity calendar, as last read
 * (see ActivityCalendarService): the record it is on, its type, summary,
 * deadline ("YYYY-MM-DD") and user; done (archived on Odoo 17+, with
 * dateDone) or open. pending: a change made in the app (done, new
 * deadline) still waiting in the outbox for the server.
 */
export interface CalendarActivity {
  configId: string;
  resId: number;
  resModel: string;
  recordId: number;
  recordName: string;
  typeId: number | null;
  typeName: string | null;
  summary: string;
  deadline: string;
  userId: number | null;
  userName: string | null;
  done: boolean;
  dateDone: string | null;
  pending: boolean;
  /** Why the server refused the last change made in the app, undone since. */
  lastError?: string | null;
  fetchedAt: string;
}

export type NoteLinkRemoteState = "ok" | "deleted" | "dismissed" | "done";

/**
 * A record a stop in mode "remove" queued for deletion in Odoo: its link
 * (marked deleted), its server, the kind of target it is and its id.
 * Resume reads it back to cancel the deletion, or to recreate the record.
 */
export interface RemovedRecord {
  linkId: string;
  configId: string;
  kind: TargetKind;
  resId: number;
}

/**
 * The stop of a note's sync, stored as JSON in notes.sync_stopped: when it
 * was stopped, how its records and tracks are held back (TrackHold:
 * "keep" leaves them in Odoo as they are, "remove" deletes them there),
 * and, for "remove", the records queued for deletion (empty for "keep").
 */
export interface NoteSyncStop {
  at: string;
  mode: TrackHold;
  removed: RemovedRecord[];
}

const NOTE_LINK_REMOTE_STATES: NoteLinkRemoteState[] = ["ok", "deleted", "dismissed", "done"];

/**
 * State of an outbox operation:
 * - queued: waits for its first run;
 * - running: a run is in progress, or was cut short (app killed), in
 *   which case the server may have applied it: attempts > 0 tells the
 *   handler to look for its client_uuid before acting again;
 * - failed: the last run failed, retried once next_attempt_at is past;
 * - blocked: the server refused it for a reason a retry does not fix
 *   (model gone, access, ambiguous match), waits for the user;
 * - incomplete: saved before every choice was made (record not picked
 *   offline), waits for the user.
 */
export type OutboxStatus = "queued" | "running" | "failed" | "blocked" | "incomplete";

/**
 * One operation of a note waiting to reach one server: a creation, or a
 * one-shot action. client_uuid is generated once and kept across retries;
 * the remote record carries it, so a run whose answer was lost can find
 * what it already did.
 */
export interface OutboxOp {
  id: string;
  clientUuid: string;
  noteId: string;
  configId: string;
  kind: string;
  params: Record<string, any>;
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  /** Id of an operation that must be gone (done) before this one runs. */
  dependsOn: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * What one server allows on one model, as probed by CapabilityService.
 * Access flags are null when the server answered none of the probes.
 */
export interface ServerCapability {
  configId: string;
  model: string;
  exists: boolean;
  canRead: boolean | null;
  canCreate: boolean | null;
  canWrite: boolean | null;
  hasActivities: boolean;
  hasChatter: boolean;
  fields: Record<string, any>;
  odooVersion: number;
  probedAt: string;
  error: string | null;
}

/**
 * A record of a server kept for offline choices (projects, later the
 * records an activity or a message is attached to): its id and name as
 * the server last returned them.
 */
export interface RemoteRecord {
  configId: string;
  model: string;
  resId: number;
  displayName: string;
  extra: Record<string, any>;
  fetchedAt: string;
}

/**
 * The last choice made for one kind of target on one server (the project
 * of a new task, …), offered first the next time.
 */
export interface SyncTargetPref {
  configId: string;
  kind: string;
  params: Record<string, any>;
  updatedAt: string;
}

export interface NoteSyncInfo {
  odooId: number | null;
  odooUrl: string | null;
  syncStatus: SyncStatus;
  lastSyncedAt: string | null;
  syncConfigId: string | null;
  selectedSyncConfigIds: string[] | null;
}

/** The sync fields read from a notes row without decoding its selected targets. */
export type NoteRowSyncInfo = Omit<NoteSyncInfo, "selectedSyncConfigIds">;

const DB_NAME = "erplibre_mobile";

/** Rows of chat_messages read per query when fillChatSearchText fills search_text. */
const SEARCH_FILL_ROUND = 500;

/**
 * The push preference columns of chat_push and their definitions: the
 * phone filter, the inbox switches, the quiet hours (minutes from local
 * midnight, 22:00 to 07:00 by default).
 */
const CHAT_PUSH_PREFS = [
  ["phone_filter", "TEXT NOT NULL DEFAULT 'all'"],
  ["inbox_notify", "INTEGER NOT NULL DEFAULT 1"],
  ["inbox_mentions", "INTEGER NOT NULL DEFAULT 0"],
  ["quiet_on", "INTEGER NOT NULL DEFAULT 0"],
  ["quiet_from", "INTEGER NOT NULL DEFAULT 1320"],
  ["quiet_to", "INTEGER NOT NULL DEFAULT 420"],
] as const;

/**
 * The triggers that keep chat_search_fts in step with chat_messages, by
 * name. An INSERT OR REPLACE over an existing id deletes the old row
 * without firing delete triggers (recursive_triggers is off), so the
 * before-insert trigger removes the old row's entry first: without it the
 * index keeps text it no longer matches and reads as corrupt.
 */
const SEARCH_INDEX_TRIGGERS: Record<string, string> = {
  chat_search_fts_bi:
    "CREATE TRIGGER IF NOT EXISTS chat_search_fts_bi BEFORE INSERT ON chat_messages BEGIN INSERT INTO chat_search_fts(chat_search_fts, rowid, search_text) SELECT 'delete', rowid, search_text FROM chat_messages WHERE id = new.id; END",
  chat_search_fts_ai:
    "CREATE TRIGGER IF NOT EXISTS chat_search_fts_ai AFTER INSERT ON chat_messages BEGIN INSERT INTO chat_search_fts(rowid, search_text) VALUES (new.rowid, new.search_text); END",
  chat_search_fts_ad:
    "CREATE TRIGGER IF NOT EXISTS chat_search_fts_ad AFTER DELETE ON chat_messages BEGIN INSERT INTO chat_search_fts(chat_search_fts, rowid, search_text) VALUES ('delete', old.rowid, old.search_text); END",
  chat_search_fts_au:
    "CREATE TRIGGER IF NOT EXISTS chat_search_fts_au AFTER UPDATE OF search_text ON chat_messages BEGIN INSERT INTO chat_search_fts(chat_search_fts, rowid, search_text) VALUES ('delete', old.rowid, old.search_text); INSERT INTO chat_search_fts(rowid, search_text) VALUES (new.rowid, new.search_text); END",
};

/**
 * The chat tables whose rows belong to one config id, moved together by
 * renameChatRows: every one has a `config_id` column; all but
 * chat_sources and chat_push are keyed `configId#…`.
 */
const CHAT_RENAMED_TABLES = [
  "chat_channels", "chat_messages", "chat_members", "chat_partners", "chat_temp_ids", "chat_attachments",
  "chat_drafts", "chat_reactions", "chat_mailbox", "chat_on_top", "chat_avatars", "chat_profiles", "chat_sources", "chat_push",
];

/** The schema objects of the search index: the virtual table and its triggers. */
const SEARCH_INDEX_PARTS = ["chat_search_fts", ...Object.keys(SEARCH_INDEX_TRIGGERS)];

/** Pairing columns of the applications table, in the order pairingValues() binds them. */
const PAIRING_COLUMNS = [
  "auth_mode", "uid", "api_key", "key_expiry",
  "reconfirm_deadline", "device_uuid", "device_name", "key_state",
];

/** server_auto_sync and server_poll_interval_minutes as bound: null stays null, "Odoo sent none". */
function serverSyncValues(autoSync: boolean | null | undefined, pollIntervalMinutes: number | null | undefined): any[] {
  return [autoSync == null ? null : autoSync ? 1 : 0, pollIntervalMinutes ?? null];
}

export class DatabaseService {
  private sqlite: SQLiteConnection;
  private db: any;
  /**
   * Tail of the read-modify-write chain on each note's
   * sync_per_server_status JSON. Writers queue here, so two writers
   * interleaving across awaits never drop each other's entry.
   */
  private _perServerChain = new Map<string, Promise<unknown>>();

  constructor() {
    this.sqlite = new SQLiteConnection(CapacitorSQLite);
  }

  async initialize(onStep?: (msg: string) => void): Promise<void> {
    const step = (msg: string) => {
      console.log(`[db] ${msg}`);
      onStep?.(msg);
    };

    step("Lecture clé SecureStorage…");
    const encryptionKey = await this.getOrCreateEncryptionKey();

    if (encryptionKey.isNew) {
      step("setEncryptionSecret…");
      await this.sqlite.setEncryptionSecret(encryptionKey.key);
    } else {
      step("setEncryptionSecret ignoré (clé existante)…");
    }

    step("checkConnectionsConsistency…");
    await this.sqlite.checkConnectionsConsistency();

    step("isConnection…");
    const isConn = (await this.sqlite.isConnection(DB_NAME, false)).result;
    step(`isConn = ${isConn}`);

    if (isConn) {
      step("retrieveConnection…");
      this.db = await this.sqlite.retrieveConnection(DB_NAME, false);
    } else {
      step("createConnection…");
      this.db = await this.sqlite.createConnection(
        DB_NAME,
        true,
        "secret",
        1,
        false
      );
    }

    step("db.open…");
    await this.db.open();

    step("createTables…");
    await this.createTables();

    step("initialize() terminé ✓");
  }

  /**
   * Whether the database file is encrypted (SQLCipher), as the SQLite
   * plugin reads its header; null when the plugin cannot tell.
   */
  async isEncrypted(): Promise<boolean | null> {
    try {
      const r = await this.sqlite.isDatabaseEncrypted(DB_NAME);
      return typeof r.result === "boolean" ? r.result : null;
    } catch (e) {
      console.warn("[db] encryption state unreadable:", e);
      return null;
    }
  }

  private async getOrCreateEncryptionKey(): Promise<{ key: string; isNew: boolean }> {
    try {
      const result = await SecureStoragePlugin.get({
        key: StorageConstants.DB_ENCRYPTION_KEY,
      });
      return { key: result.value, isNew: false };
    } catch {
      const bytes = new Uint8Array(32);
      globalThis.crypto.getRandomValues(bytes);
      const key = Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      await SecureStoragePlugin.set({
        key: StorageConstants.DB_ENCRYPTION_KEY,
        value: key,
      });
      return { key, isNew: true };
    }
  }

  private async createTables(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS applications (
        url TEXT NOT NULL,
        username TEXT NOT NULL,
        password TEXT NOT NULL,
        PRIMARY KEY (url, username)
      )
    `);

    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        date TEXT,
        done INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        tags TEXT NOT NULL DEFAULT '[]',
        entries TEXT NOT NULL DEFAULT '[]'
      )
    `);

    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS reminders (
        id TEXT PRIMARY KEY NOT NULL,
        message TEXT NOT NULL,
        interval_minutes INTEGER NOT NULL,
        active INTEGER NOT NULL DEFAULT 0,
        scheduled_ids TEXT NOT NULL DEFAULT '[]',
        batch_ends_at TEXT
      )
    `);
  }

  // Servers

  async createServersTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS servers (
        host         TEXT NOT NULL,
        port         INTEGER NOT NULL DEFAULT 22,
        username     TEXT NOT NULL,
        auth_type    TEXT NOT NULL DEFAULT 'password',
        password     TEXT NOT NULL DEFAULT '',
        private_key  TEXT NOT NULL DEFAULT '',
        passphrase   TEXT NOT NULL DEFAULT '',
        label        TEXT NOT NULL DEFAULT '',
        deploy_path  TEXT NOT NULL DEFAULT '~/erplibre',
        PRIMARY KEY (host, username)
      )
    `);
  }

  async getAllServers(): Promise<Server[]> {
    const result = await this.db.query("SELECT * FROM servers");
    return Promise.all((result.values ?? []).map((row: any) => this.rowToServer(row)));
  }

  async addServer(server: Server): Promise<void> {
    const [encPass, encKey, encPhrase] = await Promise.all([
      encryptCredential(server.password ?? ""),
      encryptCredential(server.privateKey ?? ""),
      encryptCredential(server.passphrase ?? ""),
    ]);
    await this.db.run(
      `INSERT INTO servers
        (host, port, username, auth_type, password, private_key, passphrase, label, deploy_path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        server.host,
        server.port ?? 22,
        server.username,
        server.authType ?? "password",
        encPass,
        encKey,
        encPhrase,
        server.label ?? "",
        server.deployPath ?? "~/erplibre",
      ]
    );
  }

  async deleteServer(host: string, username: string): Promise<void> {
    await this.db.run(
      "DELETE FROM servers WHERE host = ? AND username = ?",
      [host, username]
    );
  }

  async updateServer(host: string, username: string, server: Server): Promise<void> {
    const [encPass, encKey, encPhrase] = await Promise.all([
      encryptCredential(server.password ?? ""),
      encryptCredential(server.privateKey ?? ""),
      encryptCredential(server.passphrase ?? ""),
    ]);
    await this.db.run(
      `UPDATE servers SET
        host = ?, port = ?, username = ?, auth_type = ?,
        password = ?, private_key = ?, passphrase = ?, label = ?, deploy_path = ?
       WHERE host = ? AND username = ?`,
      [
        server.host,
        server.port ?? 22,
        server.username,
        server.authType ?? "password",
        encPass,
        encKey,
        encPhrase,
        server.label ?? "",
        server.deployPath ?? "~/erplibre",
        host,
        username,
      ]
    );
  }

  private async rowToServer(row: any): Promise<Server> {
    const [password, privateKey, passphrase] = await Promise.all([
      decryptCredential(row.password ?? ""),
      decryptCredential(row.private_key ?? ""),
      decryptCredential(row.passphrase ?? ""),
    ]);
    return {
      host: row.host,
      port: row.port ?? 22,
      username: row.username,
      authType: row.auth_type === "key" ? "key" : "password",
      password,
      privateKey,
      passphrase,
      label: row.label ?? "",
      deployPath: row.deploy_path ?? "~/erplibre",
    };
  }

  // Workspaces

  async createServerWorkspacesTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS server_workspaces (
        host     TEXT NOT NULL,
        username TEXT NOT NULL,
        path     TEXT NOT NULL,
        PRIMARY KEY (host, username, path)
      )
    `);
  }

  async getWorkspacesForServer(host: string, username: string): Promise<Workspace[]> {
    const result = await this.db.query(
      "SELECT * FROM server_workspaces WHERE host = ? AND username = ? ORDER BY path",
      [host, username]
    );
    return (result.values ?? []).map((row: any) => ({
      host: row.host,
      username: row.username,
      path: row.path,
    }));
  }

  async addWorkspace(workspace: Workspace): Promise<void> {
    await this.db.run(
      "INSERT OR IGNORE INTO server_workspaces (host, username, path) VALUES (?, ?, ?)",
      [workspace.host, workspace.username, workspace.path]
    );
  }

  async deleteWorkspace(workspace: Workspace): Promise<void> {
    await this.db.run(
      "DELETE FROM server_workspaces WHERE host = ? AND username = ? AND path = ?",
      [workspace.host, workspace.username, workspace.path]
    );
  }

  async workspaceExists(workspace: Workspace): Promise<boolean> {
    const result = await this.db.query(
      "SELECT 1 FROM server_workspaces WHERE host = ? AND username = ? AND path = ?",
      [workspace.host, workspace.username, workspace.path]
    );
    return (result.values ?? []).length > 0;
  }

  // User Graphic Preferences

  async createUserGraphicPrefsTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS user_graphic_prefs (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )
    `);
  }

  async getUserGraphicPref(key: string): Promise<string | null> {
    const result = await this.db.query(
      "SELECT value FROM user_graphic_prefs WHERE key = ?",
      [key]
    );
    return (result.values?.[0] as any)?.value ?? null;
  }

  async setUserGraphicPref(key: string, value: string): Promise<void> {
    await this.db.run(
      "INSERT OR REPLACE INTO user_graphic_prefs (key, value) VALUES (?, ?)",
      [key, value]
    );
  }

  // Applications

  async addSyncFieldsToApplications(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(applications)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    const columns: [string, string][] = [
      ["database",              "TEXT NOT NULL DEFAULT ''"],
      ["auto_sync",             "INTEGER NOT NULL DEFAULT 0"],
      ["poll_interval_minutes", "INTEGER NOT NULL DEFAULT 5"],
      ["ntfy_url",              "TEXT NOT NULL DEFAULT ''"],
      ["ntfy_topic",            "TEXT NOT NULL DEFAULT ''"],
    ];
    for (const [col, def] of columns) {
      if (!existingNames.includes(col)) {
        await this.db.execute(`ALTER TABLE applications ADD COLUMN ${col} ${def}`);
      }
    }
  }

  /**
   * Turns automatic sync on, every 5 minutes, for the applications that
   * still hold the former defaults (off, 5 minutes), and marks the others
   * sync_prefs_local = 1: a row that differs from the former defaults holds
   * a choice, kept as it is. Adds sync_prefs_local (0 for a row created
   * later) first, then writes every row in one transaction. The values are
   * written out rather than read from DEFAULT_AUTO_SYNC: the migration of a
   * version keeps doing what it did when later defaults change.
   *
   * A row already marked is skipped, so a run stopped between the column
   * and the transaction redoes the whole set. A second run after a
   * complete one, which only a stop before the schema version is written
   * gives, marks the rows it turned on as choices; it never turns a row
   * off, nor on a row the user left off at another interval.
   */
  async enableAutoSyncByDefault(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(applications)");
    if (!(existing.values ?? []).some((r: any) => r.name === "sync_prefs_local")) {
      await this.db.execute("ALTER TABLE applications ADD COLUMN sync_prefs_local INTEGER NOT NULL DEFAULT 0");
    }
    const rows = await this.rawQuery(
      "SELECT url, username, auto_sync, poll_interval_minutes, sync_prefs_local FROM applications",
    );
    const set: { statement: string; values: any[] }[] = [];
    for (const row of rows) {
      if (row.sync_prefs_local === 1) continue;
      const on = row.auto_sync === 1 || row.auto_sync === true;
      const formerDefaults = !on && Number(row.poll_interval_minutes ?? 5) === 5;
      set.push(formerDefaults
        ? {
            statement: "UPDATE applications SET auto_sync = ?, poll_interval_minutes = ? WHERE url = ? AND username = ?",
            values: [1, 5, row.url, row.username],
          }
        : {
            statement: "UPDATE applications SET sync_prefs_local = ? WHERE url = ? AND username = ?",
            values: [1, row.url, row.username],
          });
    }
    await this.rawRunSet(set);
  }

  /**
   * Adds server_auto_sync and server_poll_interval_minutes to the
   * applications table, skipping one already there. Both are nullable,
   * with no default: null is "Odoo sent none", on every existing row.
   */
  async addServerSyncColumnsToApplications(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(applications)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    for (const col of ["server_auto_sync", "server_poll_interval_minutes"]) {
      if (!existingNames.includes(col)) {
        await this.db.execute(`ALTER TABLE applications ADD COLUMN ${col} INTEGER`);
      }
    }
  }

  /**
   * Creates the migration_history table when it is absent: one row per
   * migration that ran, keyed on its version and the moment it ran, so a
   * row inserted twice (an import replayed after a stop) is kept once.
   * Called by runMigrations before any migration: the runner's own record,
   * which no migration creates, since the migrations are what it records.
   */
  async createMigrationHistoryTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS migration_history (
        version INTEGER NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        executed_at TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        from_version INTEGER NOT NULL DEFAULT 0,
        counts TEXT NOT NULL DEFAULT '{}',
        PRIMARY KEY (version, executed_at)
      )
    `);
  }

  /**
   * Adds `entries` to migration_history in one transaction: all of them
   * or none. An entry whose version and executedAt are already there is
   * skipped. `counts` is stored as JSON.
   */
  async addMigrationHistory(entries: MigrationHistoryEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await this.db.executeSet(entries.map((e) => ({
      statement: "INSERT OR IGNORE INTO migration_history"
        + " (version, description, executed_at, duration_ms, from_version, counts) VALUES (?, ?, ?, ?, ?, ?)",
      values: [e.version, e.description, e.executedAt, e.durationMs, e.fromVersion, JSON.stringify(e.counts)],
    })), true);
  }

  /**
   * Every row of migration_history in the order it was inserted, which is
   * the order the migrations ran: an imported history first, then each
   * run's rows. Not by executed_at, which follows the device clock. A
   * `counts` that does not parse reads as no counts.
   */
  async getMigrationHistory(): Promise<MigrationHistoryEntry[]> {
    const result = await this.db.query(
      "SELECT version, description, executed_at, duration_ms, from_version, counts FROM migration_history ORDER BY rowid"
    );
    const rows: Record<string, unknown>[] = result.values ?? [];
    return rows.map((row) => {
      let counts: MigrationHistoryEntry["counts"] = {};
      try {
        const parsed: unknown = JSON.parse(String(row.counts ?? "{}"));
        if (parsed && typeof parsed === "object") counts = parsed as MigrationHistoryEntry["counts"];
      } catch {
        // Stays empty
      }
      return {
        version: Number(row.version),
        description: String(row.description ?? ""),
        executedAt: String(row.executed_at),
        durationMs: Number(row.duration_ms ?? 0),
        fromVersion: Number(row.from_version ?? 0),
        counts,
      };
    });
  }

  /** Direct query access for migrations. Returns raw row objects. */
  async rawQuery(sql: string, values?: any[]): Promise<any[]> {
    const result = values
      ? await this.db.query(sql, values)
      : await this.db.query(sql);
    return result.values ?? [];
  }

  /** Direct write access. Resolves to the number of rows changed. */
  async rawRun(sql: string, values: any[] = []): Promise<number> {
    const result = await this.db.run(sql, values);
    return result?.changes?.changes ?? 0;
  }

  /** Several writes in one call and one transaction: all applied, or none. */
  async rawRunSet(set: { statement: string; values: any[] }[]): Promise<void> {
    if (set.length > 0) await this.db.executeSet(set, true);
  }

  async addNtfyTokenColumn(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(applications)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    if (!existingNames.includes("ntfy_token")) {
      await this.db.execute("ALTER TABLE applications ADD COLUMN ntfy_token TEXT NOT NULL DEFAULT ''");
    }
  }

  async addOdooVersionToApplications(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(applications)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    if (!existingNames.includes("odoo_version")) {
      await this.db.execute("ALTER TABLE applications ADD COLUMN odoo_version TEXT NOT NULL DEFAULT ''");
    }
  }

  /**
   * Adds the pairing columns to the applications table, skipping those
   * already present. Their defaults leave existing rows in password mode.
   */
  async addPairingColumnsToApplications(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(applications)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    const columns: [string, string][] = [
      ["auth_mode",          "TEXT NOT NULL DEFAULT 'password'"],
      ["uid",                "INTEGER NOT NULL DEFAULT 0"],
      ["api_key",            "TEXT NOT NULL DEFAULT ''"],
      ["key_expiry",         "TEXT NOT NULL DEFAULT ''"],
      ["reconfirm_deadline", "TEXT NOT NULL DEFAULT ''"],
      ["device_uuid",        "TEXT NOT NULL DEFAULT ''"],
      ["device_name",        "TEXT NOT NULL DEFAULT ''"],
      ["key_state",          "TEXT NOT NULL DEFAULT ''"],
    ];
    for (const [col, def] of columns) {
      if (!existingNames.includes(col)) {
        await this.db.execute(`ALTER TABLE applications ADD COLUMN ${col} ${def}`);
      }
    }
  }

  /**
   * Returns the eight pairing column values in PAIRING_COLUMNS order, the
   * API key encrypted. Missing fields fall back to password mode, so an
   * Application built without pairing fields still writes a valid row.
   */
  private async pairingValues(p: Partial<ApplicationPairing>): Promise<any[]> {
    return [
      p.authMode ?? "password",
      p.uid ?? 0,
      await encryptCredential(p.apiKey ?? ""),
      p.keyExpiry ?? "",
      p.reconfirmDeadline ?? "",
      p.deviceUuid ?? "",
      p.deviceName ?? "",
      p.keyState ?? "",
    ];
  }

  async getAllApplications(): Promise<Application[]> {
    const result = await this.db.query("SELECT * FROM applications");
    return Promise.all((result.values ?? []).map((row: any) => this.rowToApplication(row)));
  }

  async addApplication(app: Application): Promise<void> {
    const [encPassword, encToken, pairing] = await Promise.all([
      encryptCredential(app.password),
      encryptCredential(app.ntfyToken ?? ""),
      this.pairingValues(app),
    ]);
    await this.db.run(
      `INSERT INTO applications
        (url, username, password, database, odoo_version, auto_sync, poll_interval_minutes, ntfy_url, ntfy_topic, ntfy_token, ${PAIRING_COLUMNS.join(", ")}, sync_prefs_local, server_auto_sync, server_poll_interval_minutes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${PAIRING_COLUMNS.map(() => "?").join(", ")}, ?, ?, ?)`,
      [app.url, app.username, encPassword,
       app.database ?? "", app.odooVersion ?? "",
       app.autoSync ? 1 : 0,
       app.pollIntervalMinutes ?? DEFAULT_POLL_MINUTES, app.ntfyUrl ?? "", app.ntfyTopic ?? "",
       encToken, ...pairing,
       app.syncPrefsLocal ? 1 : 0, ...serverSyncValues(app.serverAutoSync, app.serverPollIntervalMinutes)]
    );
  }

  /** Writes the pairing fields of one application; the API key is stored encrypted. */
  async setApplicationPairing(url: string, username: string, p: ApplicationPairing): Promise<void> {
    await this.db.run(
      `UPDATE applications SET ${PAIRING_COLUMNS.map((c) => `${c} = ?`).join(", ")} WHERE url = ? AND username = ?`,
      [...await this.pairingValues(p), url, username]
    );
  }

  /**
   * Writes the sync settings Odoo sent for one application, and, unless
   * `applied` is null, the auto_sync and poll_interval_minutes it applies.
   */
  async setApplicationServerSync(
    url: string,
    username: string,
    server: ServerSyncDefaults,
    applied: { autoSync: boolean; pollIntervalMinutes: number } | null
  ): Promise<void> {
    await this.db.run(
      "UPDATE applications SET server_auto_sync = ?, server_poll_interval_minutes = ? WHERE url = ? AND username = ?",
      [...serverSyncValues(server.autoSync, server.pollIntervalMinutes), url, username]
    );
    if (applied) {
      await this.db.run(
        "UPDATE applications SET auto_sync = ?, poll_interval_minutes = ? WHERE url = ? AND username = ?",
        [applied.autoSync ? 1 : 0, applied.pollIntervalMinutes, url, username]
      );
    }
  }

  /** Writes the password of one application, encrypted; "" stores no password. */
  async setApplicationPassword(url: string, username: string, password: string): Promise<void> {
    await this.db.run(
      "UPDATE applications SET password = ? WHERE url = ? AND username = ?",
      [await encryptCredential(password), url, username]
    );
  }

  async setApplicationOdooVersion(url: string, username: string, version: string): Promise<void> {
    await this.db.run(
      "UPDATE applications SET odoo_version = ? WHERE url = ? AND username = ?",
      [version, url, username]
    );
  }

  async deleteApplication(url: string, username: string): Promise<void> {
    await this.db.run(
      "DELETE FROM applications WHERE url = ? AND username = ?",
      [url, username]
    );
  }

  async updateApplication(
    url: string,
    username: string,
    app: Application
  ): Promise<void> {
    const [encPassword, encToken, pairing] = await Promise.all([
      encryptCredential(app.password),
      encryptCredential(app.ntfyToken ?? ""),
      this.pairingValues(app),
    ]);
    await this.db.run(
      `UPDATE applications SET url = ?, username = ?, password = ?, database = ?, odoo_version = ?, auto_sync = ?, poll_interval_minutes = ?, ntfy_url = ?, ntfy_topic = ?, ntfy_token = ?, ${PAIRING_COLUMNS.map((c) => `${c} = ?`).join(", ")}, sync_prefs_local = ? WHERE url = ? AND username = ?`,
      [app.url, app.username, encPassword,
       app.database ?? "", app.odooVersion ?? "",
       app.autoSync ? 1 : 0,
       app.pollIntervalMinutes ?? DEFAULT_POLL_MINUTES, app.ntfyUrl ?? "", app.ntfyTopic ?? "",
       encToken, ...pairing,
       app.syncPrefsLocal ? 1 : 0,
       url, username]
    );
  }

  private async rowToApplication(row: any): Promise<Application> {
    const [password, ntfyToken, apiKey] = await Promise.all([
      decryptCredential(row.password ?? ""),
      decryptCredential(row.ntfy_token ?? ""),
      decryptCredential(row.api_key ?? ""),
    ]);
    return {
      url: row.url,
      username: row.username,
      password,
      database: row.database ?? "",
      odooVersion: row.odoo_version ?? "",
      autoSync: row.auto_sync === 1 || row.auto_sync === true,
      pollIntervalMinutes: row.poll_interval_minutes ?? DEFAULT_POLL_MINUTES,
      ntfyUrl: row.ntfy_url ?? "",
      ntfyTopic: row.ntfy_topic ?? "",
      ntfyToken,
      // A row written before the pairing columns existed reads back in password mode.
      authMode: (row.auth_mode ?? "password") as AuthMode,
      uid: Number(row.uid ?? 0),
      apiKey,
      keyExpiry: row.key_expiry ?? "",
      reconfirmDeadline: row.reconfirm_deadline ?? "",
      deviceUuid: row.device_uuid ?? "",
      deviceName: row.device_name ?? "",
      keyState: (row.key_state ?? "") as KeyState,
      syncPrefsLocal: row.sync_prefs_local === 1 || row.sync_prefs_local === true,
      serverAutoSync: row.server_auto_sync == null ? null : row.server_auto_sync === 1 || row.server_auto_sync === true,
      serverPollIntervalMinutes: row.server_poll_interval_minutes == null ? null : Number(row.server_poll_interval_minutes),
    };
  }

  // Notes

  /** Every note, in the note list's order: rowid order (see reorderNotes). */
  async getAllNotes(): Promise<Note[]> {
    const result = await this.db.query("SELECT * FROM notes ORDER BY rowid");
    const rows = result.values || [];
    return rows.map((row: any) => this.rowToNote(row));
  }

  /**
   * Puts the given notes last in rowid order, in the order given: the note
   * list's order is rowid order. Each row is read as stored, then deleted
   * and inserted again with every column it holds (content and sync
   * columns), all in one transaction. Only the notes table is touched: the
   * note's links and queued sync operations stay, and the list's in-memory
   * copy of a note never overwrites its row. Ids without a row are skipped.
   */
  async reorderNotes(ids: string[]): Promise<void> {
    const set: { statement: string; values: any[] }[] = [];
    for (const id of ids) {
      const result = await this.db.query("SELECT * FROM notes WHERE id = ?", [id]);
      const row = result.values?.[0];
      if (!row) continue;
      const cols = Object.keys(row);
      set.push({ statement: "DELETE FROM notes WHERE id = ?", values: [id] });
      set.push({
        statement: `INSERT INTO notes (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
        values: cols.map((col) => row[col]),
      });
    }
    await this.rawRunSet(set);
  }

  /**
   * Inserts note. Without dates, its creation and modification dates are
   * both now (ISO 8601); given dates are written as they are, a null one
   * by leaving its column out, so the row reads it as unknown. A note
   * whose two dates are null is inserted without the date columns, which
   * is how a migration that runs before addDatesToNotes adds one.
   */
  async addNote(note: Note, dates?: NoteDates): Promise<void> {
    const now = new Date().toISOString();
    const stamps = dates ?? { createdAt: now, modifiedAt: now };
    const columns = ["id", "title", "date", "done", "archived", "pinned", "tags", "entries", "priority"];
    const values: any[] = [
      note.id,
      note.title,
      note.date ?? null,
      note.done ? 1 : 0,
      note.archived ? 1 : 0,
      note.pinned ? 1 : 0,
      JSON.stringify(note.tags),
      JSON.stringify(note.entries),
      note.priority ?? null,
    ];
    if (stamps.createdAt !== null) { columns.push("created_at"); values.push(stamps.createdAt); }
    if (stamps.modifiedAt !== null) { columns.push("modified_at"); values.push(stamps.modifiedAt); }
    await this.db.run(
      `INSERT INTO notes (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      values
    );
  }

  /**
   * Adds the created_at and modified_at columns (ISO 8601 text) to the
   * notes table, once: the notes already there read both as null.
   */
  async addDatesToNotes(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(notes)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    for (const col of ["created_at", "modified_at"]) {
      if (!existingNames.includes(col)) {
        await this.db.execute(`ALTER TABLE notes ADD COLUMN ${col} TEXT`);
      }
    }
  }

  /** Sets the modification date of note id to at (ISO 8601); its creation date is left alone. */
  async touchNoteModified(id: string, at: string): Promise<void> {
    await this.db.run("UPDATE notes SET modified_at = ? WHERE id = ?", [at, id]);
  }

  /** The creation and modification dates of note id; null when unknown, or for a note not stored. */
  async getNoteDates(id: string): Promise<NoteDates> {
    const result = await this.db.query("SELECT created_at, modified_at FROM notes WHERE id = ?", [id]);
    const row = result.values?.[0];
    return { createdAt: row?.created_at ?? null, modifiedAt: row?.modified_at ?? null };
  }

  async deleteNote(id: string): Promise<void> {
    // Under the note's sync lock: a push settling meanwhile then finds no
    // note and writes no link. Its queued operations go with it; the remote
    // records are left untouched.
    await this.withPerServerLock(id, async () => {
      await this.db.run("DELETE FROM notes WHERE id = ?", [id]);
      await this.deleteNoteLinks(id);
      await this.deleteOutboxOpsForNote(id);
      await this.markSyncHistoryNoteDeleted(id);
    });
  }

  async updateNote(id: string, note: Note): Promise<void> {
    await this.db.run(
      "UPDATE notes SET title = ?, date = ?, done = ?, archived = ?, pinned = ?, tags = ?, entries = ?, priority = ? WHERE id = ?",
      [
        note.title,
        note.date ?? null,
        note.done ? 1 : 0,
        note.archived ? 1 : 0,
        note.pinned ? 1 : 0,
        JSON.stringify(note.tags),
        JSON.stringify(note.entries),
        note.priority ?? null,
        id,
      ]
    );
  }

  async getDbSize(): Promise<{ pageCount: number; pageSize: number; totalBytes: number; diagnostics: string[] }> {
    const diagnostics: string[] = [];
    let pageCount = 0;
    let pageSize = 0;
    let totalBytes = 0;

    // Try dbstat virtual table first (most accurate, per-table breakdown)
    try {
      const result = await this.db.query(
        "SELECT name, SUM(pgsize) as bytes FROM dbstat GROUP BY name ORDER BY bytes DESC"
      );
      const rows: { name: string; bytes: number }[] = result.values ?? [];
      if (rows.length > 0) {
        const dbstatTotal = rows.reduce((sum, r) => sum + Number(r.bytes), 0);
        totalBytes = dbstatTotal;
        diagnostics.push(`dbstat total : ${dbstatTotal} octets`);
        for (const row of rows) {
          diagnostics.push(`  ${row.name} : ${Number(row.bytes)} octets`);
        }
      } else {
        diagnostics.push(`dbstat : 0 lignes (table vide ou indisponible)`);
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      diagnostics.push(`✗ dbstat : ${msg}`);
    }

    // PRAGMA page_count * page_size as cross-check
    try {
      const [pcResult, psResult] = await Promise.all([
        this.db.query("PRAGMA page_count"),
        this.db.query("PRAGMA page_size"),
      ]);
      // Column name varies across SQLCipher builds — check both forms
      const pcRow = pcResult.values?.[0] ?? {};
      const psRow = psResult.values?.[0] ?? {};
      pageCount = pcRow.page_count ?? pcRow["page_count"] ?? Number(Object.values(pcRow)[0]) ?? 0;
      pageSize = psRow.page_size ?? psRow["page_size"] ?? Number(Object.values(psRow)[0]) ?? 0;
      const pragmaBytes = pageCount * pageSize;
      if (totalBytes === 0 && pragmaBytes > 0) totalBytes = pragmaBytes;
      diagnostics.push(`PRAGMA page_count=${pageCount}, page_size=${pageSize} → ${pragmaBytes} octets`);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      diagnostics.push(`✗ PRAGMA : ${msg}`);
    }

    return { pageCount, pageSize, totalBytes, diagnostics };
  }

  // Sync

  async addSyncColumnsToNotes(): Promise<void> {
    const columns = ["odoo_id", "odoo_url", "sync_status", "last_synced_at"];
    const existing = await this.db.query("PRAGMA table_info(notes)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    for (const col of columns) {
      if (existingNames.includes(col)) continue;
      if (col === "odoo_id") {
        await this.db.execute(`ALTER TABLE notes ADD COLUMN odoo_id INTEGER`);
      } else if (col === "sync_status") {
        await this.db.execute(`ALTER TABLE notes ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'local'`);
      } else {
        await this.db.execute(`ALTER TABLE notes ADD COLUMN ${col} TEXT`);
      }
    }
  }

  async addSyncConfigIdColumn(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(notes)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    if (!existingNames.includes("sync_config_id")) {
      await this.db.execute(`ALTER TABLE notes ADD COLUMN sync_config_id TEXT`);
    }
  }

  async addSelectedSyncConfigIdsColumn(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(notes)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    if (!existingNames.includes("selected_sync_config_ids")) {
      await this.db.execute(`ALTER TABLE notes ADD COLUMN selected_sync_config_ids TEXT`);
    }
  }

  async addSyncPerServerStatusColumn(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(notes)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    if (!existingNames.includes("sync_per_server_status")) {
      await this.db.execute(`ALTER TABLE notes ADD COLUMN sync_per_server_status TEXT`);
    }
  }

  /** Adds notes.sync_stopped (see getNoteSyncStop) when missing. */
  async addNoteSyncStoppedColumn(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(notes)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    if (!existingNames.includes("sync_stopped")) {
      await this.db.execute(`ALTER TABLE notes ADD COLUMN sync_stopped TEXT`);
    }
  }

  /**
   * The stop of the note's sync, or null while it syncs, the note is not
   * stored, or sync_stopped does not exist yet. A stored value that does
   * not parse reads as a "keep" stop without removed records, so a damaged
   * value never sends the note again.
   */
  async getNoteSyncStop(noteId: string): Promise<NoteSyncStop | null> {
    let raw: string | null | undefined;
    try {
      raw = (await this.db.query("SELECT sync_stopped FROM notes WHERE id = ?", [noteId])).values?.[0]?.sync_stopped;
    } catch {
      return null;
    }
    return raw ? this.parseNoteSyncStop(raw) : null;
  }

  /** Stores the stop of the note's sync; null clears it (the note syncs again). */
  async setNoteSyncStop(noteId: string, stop: NoteSyncStop | null): Promise<void> {
    await this.db.run("UPDATE notes SET sync_stopped = ? WHERE id = ?",
      [stop ? JSON.stringify(stop) : null, noteId]);
  }

  /**
   * The mode of each note whose sync is stopped, by note id; empty while
   * sync_stopped does not exist yet.
   */
  async getSyncStoppedNotes(): Promise<Map<string, TrackHold>> {
    const stops = new Map<string, TrackHold>();
    for (const row of await this.syncStoppedRows()) {
      if (row.sync_stopped) stops.set(row.id, this.parseNoteSyncStop(row.sync_stopped).mode);
    }
    return stops;
  }

  /** id and sync_stopped of every note; none while sync_stopped does not exist yet. */
  private async syncStoppedRows(): Promise<Array<{ id: string; sync_stopped: string | null }>> {
    try {
      return (await this.db.query("SELECT id, sync_stopped FROM notes")).values ?? [];
    } catch {
      return [];
    }
  }

  private parseNoteSyncStop(raw: string): NoteSyncStop {
    try {
      const parsed = JSON.parse(raw);
      return {
        at: typeof parsed?.at === "string" ? parsed.at : "",
        mode: parsed?.mode === "remove" ? "remove" : "keep",
        removed: Array.isArray(parsed?.removed) ? parsed.removed : [],
      };
    } catch {
      return { at: "", mode: "keep", removed: [] };
    }
  }

  /** Adds notes.pulled_changes (see getNotePulledChanges) when missing. */
  async addNotePulledChangesColumn(): Promise<void> {
    if (!(await this.notesHavePulledChanges())) {
      await this.db.execute(`ALTER TABLE notes ADD COLUMN pulled_changes TEXT`);
    }
  }

  /** Whether notes.pulled_changes exists (the 2026121502 migration ran). */
  private async notesHavePulledChanges(): Promise<boolean> {
    const existing = await this.db.query("PRAGMA table_info(notes)");
    return (existing.values ?? []).some((r: any) => r.name === "pulled_changes");
  }

  /**
   * What syncs brought from Odoo into the note since it was last opened,
   * or null when nothing did, the note is not stored, pulled_changes does
   * not exist yet, or the stored value does not parse.
   */
  async getNotePulledChanges(noteId: string): Promise<PulledChanges | null> {
    if (!(await this.notesHavePulledChanges())) return null;
    const raw = (await this.db.query("SELECT pulled_changes FROM notes WHERE id = ?", [noteId])).values?.[0]?.pulled_changes;
    return raw ? this.parsePulledChanges(raw) : null;
  }

  /** Stores what syncs changed in the note; null clears it. Nothing is written while pulled_changes does not exist. */
  async setNotePulledChanges(noteId: string, changes: PulledChanges | null): Promise<void> {
    if (!(await this.notesHavePulledChanges())) return;
    await this.db.run("UPDATE notes SET pulled_changes = ? WHERE id = ?",
      [changes ? JSON.stringify(changes) : null, noteId]);
  }

  /** The notes holding pulled changes; none while pulled_changes does not exist yet. */
  async getPulledNoteIds(): Promise<Set<string>> {
    if (!(await this.notesHavePulledChanges())) return new Set();
    const rows: Array<{ id: string; pulled_changes: string | null }> =
      (await this.db.query("SELECT id, pulled_changes FROM notes")).values ?? [];
    return new Set(rows.filter((r) => r.pulled_changes && this.parsePulledChanges(r.pulled_changes)).map((r) => r.id));
  }

  /** A stored pulled_changes value, or null when it does not parse as one. */
  private parsePulledChanges(raw: string): PulledChanges | null {
    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
    return {
      entryIds: Array.isArray(parsed.entryIds) ? parsed.entryIds.filter((id: unknown) => typeof id === "string") : [],
      fields: Array.isArray(parsed.fields)
        ? parsed.fields.filter((f: unknown) => ["title", "tags", "done", "archived", "pinned"].includes(f as string))
        : [],
      added: count(parsed.added),
      changed: count(parsed.changed),
      moved: count(parsed.moved),
      removed: count(parsed.removed),
    };
  }

  async addCreatedAtToReminders(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(reminders)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    if (!existingNames.includes("created_at")) {
      await this.db.execute(`ALTER TABLE reminders ADD COLUMN created_at TEXT`);
    }
  }

  async addPriorityToNotes(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(notes)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    if (!existingNames.includes("priority")) {
      await this.db.execute(`ALTER TABLE notes ADD COLUMN priority INTEGER`);
    }
  }

  async getNoteSyncInfo(noteId: string): Promise<NoteSyncInfo> {
    const result = await this.db.query(
      "SELECT odoo_id, odoo_url, sync_status, last_synced_at, sync_config_id, selected_sync_config_ids FROM notes WHERE id = ?",
      [noteId]
    );
    const row = result.values?.[0];
    if (!row) return { odooId: null, odooUrl: null, syncStatus: "local", lastSyncedAt: null, syncConfigId: null, selectedSyncConfigIds: null };
    let selectedSyncConfigIds: string[] | null = null;
    if (row.selected_sync_config_ids) {
      try { selectedSyncConfigIds = JSON.parse(row.selected_sync_config_ids); } catch { /* ignore */ }
    }
    return {
      odooId: row.odoo_id ?? null,
      odooUrl: row.odoo_url ?? null,
      syncStatus: (row.sync_status as SyncStatus) ?? "local",
      lastSyncedAt: row.last_synced_at ?? null,
      syncConfigId: row.sync_config_id ?? null,
      selectedSyncConfigIds,
    };
  }

  /** The newest `last_synced_at` of the notes (ISO 8601), or null when no note ever synced. */
  async getLastNoteSyncedAt(): Promise<string | null> {
    const result = await this.db.query("SELECT MAX(last_synced_at) AS last FROM notes");
    return result.values?.[0]?.last ?? null;
  }

  async setNoteSyncInfo(noteId: string, info: Partial<NoteSyncInfo>): Promise<void> {
    const fields: string[] = [];
    const values: any[] = [];
    if (info.odooId !== undefined) { fields.push("odoo_id = ?"); values.push(info.odooId); }
    if (info.odooUrl !== undefined) { fields.push("odoo_url = ?"); values.push(info.odooUrl); }
    if (info.syncStatus !== undefined) { fields.push("sync_status = ?"); values.push(info.syncStatus); }
    if (info.lastSyncedAt !== undefined) { fields.push("last_synced_at = ?"); values.push(info.lastSyncedAt); }
    if (info.syncConfigId !== undefined) { fields.push("sync_config_id = ?"); values.push(info.syncConfigId); }
    if (info.selectedSyncConfigIds !== undefined) {
      fields.push("selected_sync_config_ids = ?");
      values.push(info.selectedSyncConfigIds !== null ? JSON.stringify(info.selectedSyncConfigIds) : null);
    }
    if (fields.length === 0) return;
    values.push(noteId);
    await this.db.run(`UPDATE notes SET ${fields.join(", ")} WHERE id = ?`, values);
  }

  async getNotesBySyncConfigId(syncConfigId: string): Promise<Array<Note & { syncInfo: NoteRowSyncInfo }>> {
    const result = await this.db.query(
      "SELECT * FROM notes WHERE sync_config_id = ?",
      [syncConfigId]
    );
    return (result.values ?? []).map((row: any) => ({
      ...this.rowToNote(row),
      syncInfo: this.rowToSyncInfo(row),
    }));
  }

  async getNoteById(id: string): Promise<Note | null> {
    const result = await this.db.query("SELECT * FROM notes WHERE id = ?", [id]);
    const row = result.values?.[0];
    return row ? this.rowToNote(row) : null;
  }

  async getNotesByOdooUrl(odooUrl: string): Promise<Array<Note & { syncInfo: NoteRowSyncInfo }>> {
    const result = await this.db.query(
      "SELECT * FROM notes WHERE odoo_url = ?",
      [odooUrl]
    );
    return (result.values ?? []).map((row: any) => ({
      ...this.rowToNote(row),
      syncInfo: this.rowToSyncInfo(row),
    }));
  }

  private rowToSyncInfo(row: any): NoteRowSyncInfo {
    return {
      odooId: row.odoo_id ?? null,
      odooUrl: row.odoo_url ?? null,
      syncStatus: (row.sync_status as SyncStatus) ?? "local",
      lastSyncedAt: row.last_synced_at ?? null,
      syncConfigId: row.sync_config_id ?? null,
    };
  }

  /**
   * Per note, over the live servers only: how many are "synced", how many
   * in "error" or "conflict" (a conflict counts as an error, as the sync
   * sheet shows it) and how many "pending". A note is listed when one of
   * the three is above 0; a server no application has is skipped.
   */
  async getNoteSyncCounts(): Promise<Record<string, { synced: number; error: number; pending: number }>> {
    const live = await this.getLiveSyncConfigIds();
    const result = await this.db.query(
      "SELECT id, sync_per_server_status FROM notes WHERE sync_per_server_status IS NOT NULL"
    );
    const counts: Record<string, { synced: number; error: number; pending: number }> = {};
    for (const row of result.values ?? []) {
      let synced = 0, error = 0, pending = 0;
      for (const [configId, status] of Object.entries(this.parsePerServerStatus(row.sync_per_server_status))) {
        if (!live.has(configId)) continue;
        if (status === "synced") synced++;
        else if (status === "error" || status === "conflict") error++;
        else if (status === "pending") pending++;
      }
      if (synced > 0 || error > 0 || pending > 0) counts[row.id] = { synced, error, pending };
    }
    return counts;
  }

  /**
   * The ids of the notes in conflict on a server an application still has
   * (sync_per_server_status), whether a sync just found the conflict or it
   * waits from before: what /notes/updated lists first.
   */
  async getConflictNoteIds(): Promise<Set<string>> {
    const live = await this.getLiveSyncConfigIds();
    const result = await this.db.query(
      "SELECT id, sync_per_server_status FROM notes WHERE sync_per_server_status IS NOT NULL"
    );
    const ids = new Set<string>();
    for (const row of result.values ?? []) {
      const statuses = Object.entries(this.parsePerServerStatus(row.sync_per_server_status));
      if (statuses.some(([configId, status]) => status === "conflict" && live.has(configId))) ids.add(row.id);
    }
    return ids;
  }

  /** Runs fn after every earlier per-server writer of this note. */
  private withPerServerLock<T>(noteId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this._perServerChain.get(noteId) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(fn);
    this._perServerChain.set(noteId, current);
    current.finally(() => {
      if (this._perServerChain.get(noteId) === current) this._perServerChain.delete(noteId);
    }).catch(() => {});
    return current;
  }

  /**
   * Rewrites the per-server statuses of a note under its lock: update
   * receives the current map and edits it in place. Every writer of the
   * note's sync state — edit, push settle, pull — runs its read-decide-
   * write inside one such call, so none acts on a state another changed
   * meanwhile. update must not call another method that takes this lock
   * for the same note (setNotePerServerStatus, markNotePendingForConfigs…):
   * it would wait on itself.
   */
  async updateNotePerServerStatus(
    noteId: string,
    update: (perServer: Record<string, PerServerSyncStatus>) => void | Promise<void>
  ): Promise<void> {
    await this.withPerServerLock(noteId, async () => {
      const perServer = await this.getNotePerServerStatus(noteId);
      await update(perServer);
      await this.db.run(
        "UPDATE notes SET sync_per_server_status = ? WHERE id = ?",
        [JSON.stringify(perServer), noteId]
      );
    });
  }

  async setNotePerServerStatus(
    noteId: string,
    syncConfigId: string,
    status: PerServerSyncStatus
  ): Promise<void> {
    await this.updateNotePerServerStatus(noteId, (perServer) => { perServer[syncConfigId] = status; });
  }

  /** Drops one server from the note's statuses: nothing is queued for it. */
  async clearNotePerServerStatus(noteId: string, syncConfigId: string): Promise<void> {
    await this.updateNotePerServerStatus(noteId, (perServer) => { delete perServer[syncConfigId]; });
  }

  async getNotePerServerStatus(noteId: string): Promise<Record<string, PerServerSyncStatus>> {
    const result = await this.db.query(
      "SELECT sync_per_server_status FROM notes WHERE id = ?",
      [noteId]
    );
    return this.parsePerServerStatus(result.values?.[0]?.sync_per_server_status);
  }

  /** The per-server statuses of every note, archived ones included, in one query. */
  async getAllNotePerServerStatuses(): Promise<NoteSyncRow[]> {
    const result = await this.db.query("SELECT id, sync_per_server_status FROM notes");
    return (result.values ?? []).map((row: any) => ({
      id: row.id,
      perServer: this.parsePerServerStatus(row.sync_per_server_status),
    }));
  }

  private parsePerServerStatus(raw: string | null | undefined): Record<string, PerServerSyncStatus> {
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  /**
   * Marks the note as waiting to be pushed to each of the given servers,
   * then re-derives its global status. syncAll(config) later pushes exactly
   * the notes pending (or in error) for that config. Does nothing for a
   * note whose sync is stopped (getNoteSyncStop): no push would come to
   * clear the mark. Resume clears the stop before it marks the note.
   */
  async markNotePendingForConfigs(noteId: string, configIds: string[]): Promise<void> {
    if (configIds.length === 0) return;
    if (await this.getNoteSyncStop(noteId)) return;
    await this.updateNotePerServerStatus(noteId, (perServer) => {
      for (const id of configIds) perServer[id] = "pending";
    });
    await this.refreshNoteSyncStatus(noteId);
  }

  /**
   * Ids of the applications that can sync — those with a database, the set
   * loadSyncConfigs builds — in the order the applications were added.
   */
  async getLiveSyncConfigIds(): Promise<Set<string>> {
    const result = await this.db.query("SELECT url, username, database FROM applications ORDER BY rowid");
    return new Set(
      (result.values ?? [])
        .filter((a: any) => a.database)
        .map((a: any) => syncConfigIdFor(a.url, a.username, a.database))
    );
  }

  /**
   * Config ids of the note's live links: links whose remote record still
   * exists and whose application can still sync, under that same id.
   */
  async getLiveLinkConfigIds(noteId: string, except?: string): Promise<string[]> {
    const live = await this.getLiveSyncConfigIds();
    const ids = (await this.getNoteLinks(noteId))
      .filter((l) => l.remoteState === "ok" && live.has(l.configId) && l.configId !== except)
      .map((l) => l.configId);
    return [...new Set(ids)];
  }

  /**
   * Derives the note's global sync_status from its per-server statuses:
   * any "conflict", or a live link holding one (params.conflict) →
   * conflict (the user must act), else any "error" →
   * error, else any "pending" → pending, else any "synced" → synced. Entries of ids no live application has (deleted, renamed, or
   * switched to another database) are ignored: nothing would ever clear
   * them. With no live entry left, the note is "synced" if it still has a
   * live link, "local" otherwise. A note "synced" or "local" with a
   * creation still in the outbox for a live server is "pending". A note
   * whose sync is stopped (getNoteSyncStop) is "local", whatever its
   * statuses and links: nothing goes to or comes from a server for it.
   */
  async refreshNoteSyncStatus(noteId: string): Promise<SyncStatus> {
    if (await this.getNoteSyncStop(noteId)) {
      await this.setNoteSyncInfo(noteId, { syncStatus: "local" });
      return "local";
    }
    const live = await this.getLiveSyncConfigIds();
    const statuses = Object.entries(await this.getNotePerServerStatus(noteId))
      .filter(([configId]) => live.has(configId))
      .map(([, status]) => status);
    // A link holding a conflict keeps the note in conflict, whatever wrote its server's status last
    const conflicted = (await this.getNoteLinks(noteId))
      .some((l) => l.remoteState === "ok" && live.has(l.configId) && !!l.params?.conflict);
    let status: SyncStatus;
    if (conflicted || statuses.includes("conflict")) status = "conflict";
    else if (statuses.includes("error")) status = "error";
    else if (statuses.includes("pending")) status = "pending";
    else if (statuses.includes("synced")) status = "synced";
    else status = (await this.getLiveLinkConfigIds(noteId)).length > 0 ? "synced" : "local";
    // A creation still in the outbox for a live server (waiting for a choice,
    // blocked, retrying) is not sent: the note is not synced there yet
    if (status !== "error" && status !== "pending" && status !== "conflict"
      && (await this.outboxOpsOrNone(noteId)).some((op) => live.has(op.configId))) {
      status = "pending";
    }
    await this.setNoteSyncInfo(noteId, { syncStatus: status });
    return status;
  }

  /**
   * The note's outbox operations, or none while sync_outbox does not exist
   * yet: migration 2026102201 derives statuses before 2026102202 creates it.
   */
  private async outboxOpsOrNone(noteId: string): Promise<OutboxOp[]> {
    try {
      return await this.getOutboxOpsForNote(noteId);
    } catch {
      return [];
    }
  }

  /** How many notes have each sync status. */
  async countNotesBySyncStatus(): Promise<Partial<Record<SyncStatus, number>>> {
    const result = await this.db.query("SELECT sync_status FROM notes");
    const counts: Partial<Record<SyncStatus, number>> = {};
    for (const row of result.values ?? []) {
      const status = (row.sync_status ?? "local") as SyncStatus;
      counts[status] = (counts[status] ?? 0) + 1;
    }
    return counts;
  }

  /** refreshNoteSyncStatus for every note: after an application changed. */
  async refreshAllNoteSyncStatuses(): Promise<void> {
    const result = await this.db.query("SELECT id FROM notes");
    for (const row of result.values ?? []) await this.refreshNoteSyncStatus(row.id);
  }

  /**
   * Returns the ids of the notes to push to one server: those whose
   * per-server status for configId is "pending" or "error". An error stays
   * queued, so a push that failed (server unreachable right after the
   * network came back, 5xx…) is retried by the next syncAll. A note whose
   * sync is stopped (a non-null sync_stopped) is left out, whatever its
   * status; every note is read as syncing while the column does not
   * exist yet.
   */
  async getNoteIdsPendingForConfig(configId: string): Promise<string[]> {
    const stopped = new Set((await this.syncStoppedRows()).filter((r) => !!r.sync_stopped).map((r) => r.id));
    const result = await this.db.query("SELECT id, sync_per_server_status FROM notes");
    return (result.values ?? [])
      .filter((row: any) => {
        if (stopped.has(row.id)) return false;
        const status = this.parsePerServerStatus(row.sync_per_server_status)[configId];
        return status === "pending" || status === "error";
      })
      .map((row: any) => row.id as string);
  }

  /**
   * Rewrites the "url|username" ids older versions stored (last-used
   * config, remembered selection, per-server status keys) as the current
   * id of the application with that user on the same server — url
   * compared with sameServerUrl, since older versions kept the old
   * spelling when an application's url was edited. An id no application
   * matches is left as is, and stays non-live. Returns the notes rewritten.
   */
  async addDatabaseToLegacySyncConfigIds(): Promise<number> {
    const apps = (await this.db.query("SELECT url, username, database FROM applications")).values ?? [];
    const upgraded = new Map<string, string>();
    const upgrade = (id: string): string | undefined => {
      if (upgraded.has(id)) return upgraded.get(id);
      const sep = id.lastIndexOf("|");
      const [url, username] = [id.slice(0, sep), id.slice(sep + 1)];
      const app = sep > 0 && id.split("|").length === 2
        ? apps.find((a: any) => a.username === username && sameServerUrl(a.url, url))
        : undefined;
      const result = app ? syncConfigIdFor(app.url, app.username, app.database ?? "") : undefined;
      if (result) upgraded.set(id, result);
      return result;
    };
    const up = (id: string) => upgrade(id) ?? id;
    const result = await this.db.query(
      "SELECT id, sync_config_id, selected_sync_config_ids, sync_per_server_status FROM notes"
    );
    let rewritten = 0;
    for (const row of result.values ?? []) {
      const perServer = this.parsePerServerStatus(row.sync_per_server_status);
      let selected: string[] | null = null;
      try { selected = row.selected_sync_config_ids ? JSON.parse(row.selected_sync_config_ids) : null; } catch { /* ignore */ }
      const touched = (row.sync_config_id && upgrade(row.sync_config_id))
        || (selected ?? []).some((id) => upgrade(id))
        || Object.keys(perServer).some((id) => upgrade(id));
      if (!touched) continue;
      const newPerServer: Record<string, PerServerSyncStatus> = {};
      for (const [id, status] of Object.entries(perServer)) newPerServer[up(id)] = status;
      await this.db.run(
        "UPDATE notes SET sync_config_id = ?, selected_sync_config_ids = ?, sync_per_server_status = ? WHERE id = ?",
        [row.sync_config_id ? up(row.sync_config_id) : null,
         selected ? JSON.stringify([...new Set(selected.map(up))]) : null,
         JSON.stringify(newPerServer), row.id]
      );
      rewritten++;
    }
    return rewritten;
  }

  /**
   * Notes left "pending" by the global flag of older versions: sync_status
   * "pending" with no per-server "pending" entry. Read before any step
   * that writes per-server entries.
   */
  async getLegacyPendingNoteIds(): Promise<string[]> {
    const result = await this.db.query("SELECT id, sync_status, sync_per_server_status FROM notes");
    return (result.values ?? [])
      .filter((row: any) => row.sync_status === "pending"
        && !Object.values(this.parsePerServerStatus(row.sync_per_server_status)).includes("pending"))
      .map((row: any) => row.id as string);
  }

  /**
   * Turns the global "pending" flag of the given notes (see
   * getLegacyPendingNoteIds) into a per-server "pending" for every server
   * each targets: its per-server entries, live links, remembered selection
   * and last-used config. Without it, the first server to sync would clear
   * the global flag and the others would never receive the note. Returns
   * the notes converted.
   */
  async convertLegacyPendingToPerServer(noteIds: string[]): Promise<number> {
    const live = await this.getLiveSyncConfigIds();
    const wanted = new Set(noteIds);
    const result = await this.db.query(
      "SELECT id, sync_status, sync_per_server_status, selected_sync_config_ids, sync_config_id FROM notes"
    );
    let converted = 0;
    for (const row of result.values ?? []) {
      if (!wanted.has(row.id)) continue;
      const perServer = this.parsePerServerStatus(row.sync_per_server_status);
      const targets = new Set([...Object.keys(perServer), ...await this.getLiveLinkConfigIds(row.id)]);
      try {
        for (const id of JSON.parse(row.selected_sync_config_ids ?? "[]")) targets.add(id);
      } catch { /* ignore */ }
      if (row.sync_config_id) targets.add(row.sync_config_id);
      const liveTargets = [...targets].filter((id) => live.has(id));
      if (liveTargets.length === 0) continue;
      await this.markNotePendingForConfigs(row.id, liveTargets);
      converted++;
    }
    return converted;
  }

  /**
   * Re-keys every sync record of one target after its application's url
   * was respelled: links, queued operations, pull cursor, last-used
   * config, remembered selections, per-server statuses, remembered
   * targets (sync_target_prefs), the calendar's activities and the track
   * uploads (track_uploads, skipped when the table is missing); its probes
   * and cached records are dropped and fetched again. Without it the next push finds no
   * link under the new id and creates a duplicate remote record. The
   * chat cache moves last, in one transaction (renameChatRows): when it
   * fails, the error is thrown with the chat rows whole under the old id.
   */
  async renameSyncConfigId(oldId: string, newId: string): Promise<void> {
    if (oldId === newId) return;
    await this.db.run("UPDATE note_links SET config_id = ? WHERE config_id = ?", [newId, oldId]);
    await this.db.run("UPDATE sync_outbox SET config_id = ? WHERE config_id = ?", [newId, oldId]);
    await this.deleteServerCapabilities(oldId);
    await this.db.run("DELETE FROM remote_records_cache WHERE config_id = ?", [oldId]);
    // The calendar's activities move with their changes still waiting in the outbox
    for (const a of await this.getCalendarActivities(oldId)) await this.putCalendarActivity({ ...a, configId: newId });
    await this.db.run("DELETE FROM activities_cache WHERE config_id = ?", [oldId]).catch(() => {});
    const pref = await this.db.query("SELECT * FROM sync_target_prefs WHERE config_id = ?", [oldId]);
    for (const row of pref.values ?? []) {
      await this.db.run("DELETE FROM sync_target_prefs WHERE id = ?", [row.id]);
      await this.db.run(
        "INSERT OR REPLACE INTO sync_target_prefs (id, config_id, kind, params_json, updated_at) VALUES (?, ?, ?, ?, ?)",
        [`${newId}#${row.kind}`, newId, row.kind, row.params_json, row.updated_at]
      );
    }
    const cursor = await this.getSyncPullCursor(oldId);
    if (cursor) {
      await this.setSyncPullCursor(newId, cursor);
      await this.db.run("DELETE FROM sync_pull_cursors WHERE scope = ?", [oldId]);
    }
    const result = await this.db.query("SELECT id, sync_config_id, selected_sync_config_ids FROM notes");
    for (const row of result.values ?? []) {
      let selected: string[] | null = null;
      try { selected = row.selected_sync_config_ids ? JSON.parse(row.selected_sync_config_ids) : null; } catch { /* ignore */ }
      const info: Partial<NoteSyncInfo> = {};
      if (row.sync_config_id === oldId) info.syncConfigId = newId;
      if (selected?.includes(oldId)) {
        info.selectedSyncConfigIds = [...new Set(selected.map((id) => (id === oldId ? newId : id)))];
      }
      if (Object.keys(info).length > 0) await this.setNoteSyncInfo(row.id, info);
      await this.updateNotePerServerStatus(row.id, (perServer) => {
        if (!(oldId in perServer)) return;
        perServer[newId] = perServer[oldId];
        delete perServer[oldId];
      });
    }
    await this.db.run("UPDATE track_uploads SET config_id = ? WHERE config_id = ?", [newId, oldId]).catch(() => {});
    await this.renameChatRows(oldId, newId);
  }

  // Chat cache

  /**
   * Chat cache: one row per channel, message, member and partner, keyed
   * `configId#<id>` so two accounts on one server never share a row (a
   * message not yet known to the server is `configId#u<clientUuid>`), plus one
   * sync-state row per source. The text key is the first column of each table.
   */
  async createChatTables(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_channels (
        id                        TEXT PRIMARY KEY NOT NULL,
        config_id                 TEXT NOT NULL,
        channel_id                INTEGER NOT NULL,
        channel_type              TEXT NOT NULL,
        name                      TEXT NOT NULL,
        description               TEXT NOT NULL,
        last_interest_dt          TEXT,
        unread_counter            INTEGER NOT NULL,
        needaction_counter        INTEGER NOT NULL,
        new_message_separator     INTEGER NOT NULL,
        seen_message_id           INTEGER,
        mute_until_dt             TEXT,
        custom_notifications      TEXT,
        is_member                 INTEGER NOT NULL,
        local_pinned              INTEGER NOT NULL,
        last_message_id           INTEGER,
        oldest_loaded_id          INTEGER,
        history_complete          INTEGER NOT NULL,
        correspondent_partner_id  INTEGER,
        updated_at                TEXT NOT NULL,
        unread_counter_bus_id     INTEGER NOT NULL DEFAULT 0,
        needaction_counter_bus_id INTEGER NOT NULL DEFAULT 0,
        is_pinned                 INTEGER NOT NULL DEFAULT 1,
        is_editable               INTEGER,
        custom_channel_name       TEXT,
        member_count              INTEGER,
        group_public_id           INTEGER,
        authorized_group_full_name TEXT,
        create_uid                INTEGER,
        group_based_subscription  INTEGER NOT NULL DEFAULT 0,
        parent_channel_id         INTEGER,
        create_op_id              TEXT,
        create_failed             INTEGER NOT NULL DEFAULT 0,
        left_unsent               INTEGER NOT NULL DEFAULT 0
      )
    `);
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_messages (
        id                TEXT PRIMARY KEY NOT NULL,
        config_id         TEXT NOT NULL,
        channel_id        INTEGER NOT NULL,
        message_id        INTEGER,
        client_uuid       TEXT,
        author_partner_id INTEGER,
        body              TEXT NOT NULL,
        date              TEXT NOT NULL,
        message_type      TEXT NOT NULL,
        status            TEXT NOT NULL,
        outbox_op_id      TEXT,
        write_date        TEXT,
        parent_id         INTEGER,
        parent_client_uuid TEXT,
        recipient_ids     TEXT,
        search_text       TEXT NOT NULL DEFAULT '',
        pinned_at         TEXT,
        starred           INTEGER NOT NULL DEFAULT 0,
        is_note           INTEGER NOT NULL DEFAULT 0
      )
    `);
    await this.db.execute(
      "CREATE INDEX IF NOT EXISTS chat_messages_channel ON chat_messages (config_id, channel_id)",
    );
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_members (
        id                 TEXT PRIMARY KEY NOT NULL,
        config_id          TEXT NOT NULL,
        channel_id         INTEGER NOT NULL,
        member_id          INTEGER NOT NULL,
        partner_id         INTEGER NOT NULL,
        seen_message_id    INTEGER,
        fetched_message_id INTEGER,
        is_typing          INTEGER NOT NULL,
        typing_at          TEXT,
        create_date        TEXT
      )
    `);
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_partners (
        id         TEXT PRIMARY KEY NOT NULL,
        config_id  TEXT NOT NULL,
        partner_id INTEGER NOT NULL,
        name       TEXT NOT NULL,
        im_status  TEXT,
        write_date TEXT
      )
    `);
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_sources (
        config_id       TEXT PRIMARY KEY NOT NULL,
        self_partner_id INTEGER,
        last_bus_id     INTEGER NOT NULL,
        bus_seen_at     TEXT,
        ws_version      TEXT,
        is_system       INTEGER NOT NULL,
        module_state    TEXT NOT NULL,
        inbox_counter   INTEGER NOT NULL,
        loaded_at       TEXT,
        counter_bus_id  INTEGER NOT NULL DEFAULT 0,
        internal_user_group_id INTEGER,
        global_mute_until      TEXT,
        global_mute_at         TEXT,
        is_internal_user       INTEGER NOT NULL DEFAULT 0,
        file_dir               TEXT,
        module_level           TEXT,
        starred_counter        INTEGER NOT NULL DEFAULT 0,
        notification_type      TEXT,
        channel_notifications    TEXT,
        channel_notifications_at TEXT
      )
    `);
    await this.createChatMailboxTable();
    await this.createChatOnTopTable();
    await this.createChatTempIdsTable();
    await this.createChatAttachmentsTable();
    await this.createChatDraftsTable();
    await this.createChatReactionsTable();
    await this.createChatAvatarsTable();
    await this.createChatPushTable();
    await this.createChatProfilesTable();
    for (const [table, col] of [
      ["chat_channels", "config_id"],
      ["chat_messages", "config_id, channel_id"],
      ["chat_members", "config_id, channel_id"],
      ["chat_partners", "config_id"],
    ]) {
      await this.db.execute(`CREATE INDEX IF NOT EXISTS idx_${table}_cfg ON ${table}(${col})`);
    }
    await this.createChatSearchIndex();
  }

  /**
   * Adds the conversation management columns (pin, edit right, naming,
   * access group, membership, a create still running or refused, the
   * session's group and global mute) to the chat tables of migration
   * 2026102501, and the table of temporary ids. Each column is added only
   * when PRAGMA table_info does not list it, so a fresh install
   * (createChatTables already has them) and a second run change nothing.
   */
  async addChatLot2Columns(): Promise<void> {
    const columns: Record<string, [string, string][]> = {
      chat_channels: [
        ["is_pinned", "INTEGER NOT NULL DEFAULT 1"],
        ["is_editable", "INTEGER"],
        ["custom_channel_name", "TEXT"],
        ["member_count", "INTEGER"],
        ["group_public_id", "INTEGER"],
        ["authorized_group_full_name", "TEXT"],
        ["create_uid", "INTEGER"],
        ["group_based_subscription", "INTEGER NOT NULL DEFAULT 0"],
        ["parent_channel_id", "INTEGER"],
        ["create_op_id", "TEXT"],
        ["create_failed", "INTEGER NOT NULL DEFAULT 0"],
      ],
      chat_members: [["create_date", "TEXT"]],
      chat_sources: [
        ["internal_user_group_id", "INTEGER"],
        ["global_mute_until", "TEXT"],
        ["global_mute_at", "TEXT"],
        ["is_internal_user", "INTEGER NOT NULL DEFAULT 0"],
      ],
    };
    for (const [table, wanted] of Object.entries(columns)) {
      const existing = await this.db.query(`PRAGMA table_info(${table})`);
      const names = (existing.values ?? []).map((r: any) => r.name as string);
      for (const [col, def] of wanted) {
        if (!names.includes(col)) await this.db.execute(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
      }
    }
    await this.createChatTempIdsTable();
  }

  /**
   * Adds the flag of a conversation left with texts still queued
   * (chat_channels.left_unsent) to tables created before it, when PRAGMA
   * table_info does not list it; a fresh install (createChatTables already
   * has it) and a second run change nothing.
   */
  async addChatLeftUnsent(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(chat_channels)");
    const names = (existing.values ?? []).map((r: any) => r.name as string);
    if (!names.includes("left_unsent")) {
      await this.db.execute("ALTER TABLE chat_channels ADD COLUMN left_unsent INTEGER NOT NULL DEFAULT 0");
    }
  }

  /**
   * Adds the attachments table and the two columns of chat_sources (the
   * account's random file directory, the server module level) to tables
   * created before them. Each piece is added only when it is absent, so a
   * fresh install (createChatTables already has them) and a second run
   * change nothing.
   */
  async addChatAttachments(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(chat_sources)");
    const names = (existing.values ?? []).map((r: any) => r.name as string);
    if (names.length > 0) {
      for (const col of ["file_dir", "module_level"]) {
        if (!names.includes(col)) await this.db.execute(`ALTER TABLE chat_sources ADD COLUMN ${col} TEXT`);
      }
    }
    await this.createChatAttachmentsTable();
  }

  /**
   * Adds the drafts table to tables created before it. CREATE TABLE IF NOT
   * EXISTS: a fresh install (createChatTables already has it) and a second
   * run change nothing.
   */
  async addChatDrafts(): Promise<void> {
    await this.createChatDraftsTable();
  }

  /**
   * Adds chat_attachments.origin (where a draft file was taken) to a table
   * created before it, when PRAGMA table_info does not list it; a fresh
   * install (the table already has it), a second run and a database
   * without the chat tables change nothing.
   */
  async addChatDraftOrigin(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(chat_attachments)");
    const names = (existing.values ?? []).map((r: any) => r.name as string);
    if (names.length > 0 && !names.includes("origin")) {
      await this.db.execute("ALTER TABLE chat_attachments ADD COLUMN origin TEXT");
    }
  }

  /**
   * Adds the reactions table and the reply and mention columns of
   * chat_messages (parent_id, parent_client_uuid, recipient_ids) to tables
   * created before them. A column is added only when PRAGMA table_info
   * does not list it, and only to an existing chat_messages; the table is
   * CREATE TABLE IF NOT EXISTS. A fresh install (createChatTables already
   * has them) and a second run change nothing.
   */
  async addChatActions(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(chat_messages)");
    const names = (existing.values ?? []).map((r: any) => r.name as string);
    if (names.length > 0) {
      for (const [col, def] of [["parent_id", "INTEGER"], ["parent_client_uuid", "TEXT"], ["recipient_ids", "TEXT"]]) {
        if (!names.includes(col)) await this.db.execute(`ALTER TABLE chat_messages ADD COLUMN ${col} ${def}`);
      }
    }
    await this.createChatReactionsTable();
  }

  /**
   * Adds the reply target, the edit in progress and the mention picks of
   * chat_drafts (reply_to, edit_of, edit_text, mentions) to a table created
   * before them. A column is added only when PRAGMA table_info does not
   * list it, and only to an existing chat_drafts: a fresh install
   * (createChatDraftsTable already has them), a second run and a database
   * without the chat tables change nothing.
   */
  async addChatDraftModes(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(chat_drafts)");
    const names = (existing.values ?? []).map((r: any) => r.name as string);
    if (names.length === 0) return;
    for (const col of ["reply_to", "edit_of", "edit_text", "mentions"]) {
      if (!names.includes(col)) await this.db.execute(`ALTER TABLE chat_drafts ADD COLUMN ${col} TEXT`);
    }
  }

  /**
   * Adds the searchable text, the pin date and the starred flag of
   * chat_messages (search_text, pinned_at, starred) and
   * chat_sources.starred_counter to tables created before them, then
   * creates the search index. A column is added only when PRAGMA
   * table_info does not list it, and only to an existing table: a fresh
   * install (createChatTables already has them), a second run and a
   * database without the chat tables change nothing. The rows already
   * cached keep an empty search_text here; fillChatSearchText gives it to
   * them after start, so the size of the cache never holds the boot.
   */
  async addChatMessageSearch(): Promise<void> {
    const names = async (table: string) =>
      ((await this.db.query(`PRAGMA table_info(${table})`)).values ?? []).map((r: any) => r.name as string);
    const sources = await names("chat_sources");
    if (sources.length > 0 && !sources.includes("starred_counter")) {
      await this.db.execute("ALTER TABLE chat_sources ADD COLUMN starred_counter INTEGER NOT NULL DEFAULT 0");
    }
    const messages = await names("chat_messages");
    if (messages.length === 0) return;
    for (const [col, def] of [
      ["search_text", "TEXT NOT NULL DEFAULT ''"],
      ["pinned_at", "TEXT"],
      ["starred", "INTEGER NOT NULL DEFAULT 0"],
    ]) {
      if (!messages.includes(col)) await this.db.execute(`ALTER TABLE chat_messages ADD COLUMN ${col} ${def}`);
    }
    await this.createChatSearchIndex();
  }

  /**
   * The mailbox cache: one row per message the inbox, history and starred
   * boxes show, of any model, keyed `configId#m<messageId>`; the flags say
   * which boxes hold it and search_text is the folded record name and
   * body. The IF NOT EXISTS makes it safe to call from the migration and
   * from createChatTables.
   */
  async createChatMailboxTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_mailbox (
        id                TEXT PRIMARY KEY NOT NULL,
        config_id         TEXT NOT NULL,
        message_id        INTEGER NOT NULL,
        thread_model      TEXT NOT NULL,
        thread_id         INTEGER NOT NULL,
        record_name       TEXT NOT NULL DEFAULT '',
        author_partner_id INTEGER,
        body              TEXT NOT NULL DEFAULT '',
        date              TEXT,
        message_type      TEXT,
        needaction        INTEGER NOT NULL DEFAULT 0,
        starred           INTEGER NOT NULL DEFAULT 0,
        history           INTEGER NOT NULL DEFAULT 0,
        search_text       TEXT NOT NULL DEFAULT ''
      )
    `);
    await this.db.execute("CREATE INDEX IF NOT EXISTS idx_chat_mailbox_needaction ON chat_mailbox(config_id, needaction)");
    await this.db.execute("CREATE INDEX IF NOT EXISTS idx_chat_mailbox_starred ON chat_mailbox(config_id, starred)");
  }

  /**
   * Creates the mailbox table and adds chat_sources.notification_type to
   * a table created before it. The column is added only when PRAGMA
   * table_info does not list it and only to an existing table: a fresh
   * install (createChatTables already has it), a second run and a
   * database without chat_sources change nothing more.
   */
  async addChatMailbox(): Promise<void> {
    await this.createChatMailboxTable();
    const sources = ((await this.db.query("PRAGMA table_info(chat_sources)")).values ?? []).map((r: any) => r.name as string);
    if (sources.length > 0 && !sources.includes("notification_type")) {
      await this.db.execute("ALTER TABLE chat_sources ADD COLUMN notification_type TEXT");
    }
  }

  /**
   * The conversations kept on top of the list: one row per conversation,
   * keyed `configId#channelId`, with the moment it was put there. Local to
   * the phone, never sent to the server.
   */
  async createChatOnTopTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_on_top (
        id         TEXT PRIMARY KEY NOT NULL,
        config_id  TEXT NOT NULL,
        channel_id INTEGER NOT NULL,
        since      TEXT NOT NULL
      )
    `);
    await this.db.execute("CREATE INDEX IF NOT EXISTS idx_chat_on_top_config ON chat_on_top(config_id)");
  }

  /** Creates the on-top table; a second run changes nothing. */
  async addChatOnTop(): Promise<void> {
    await this.createChatOnTopTable();
  }

  /**
   * Adds the record of a reply on a record (thread_model, thread_id) to
   * chat_attachments and chat_drafts created before them; a conversation's
   * rows keep null there. A column is added only when PRAGMA table_info
   * does not list it, and only to an existing table: a fresh install (the
   * tables already have them), a second run and a database without the
   * chat tables change nothing.
   */
  async addChatRecordThreads(): Promise<void> {
    for (const table of ["chat_attachments", "chat_drafts"]) {
      const names = ((await this.db.query(`PRAGMA table_info(${table})`)).values ?? []).map((r: any) => r.name as string);
      if (names.length === 0) continue;
      for (const [col, def] of [["thread_model", "TEXT"], ["thread_id", "INTEGER"]]) {
        if (!names.includes(col)) await this.db.execute(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
      }
    }
  }

  /**
   * The authors' avatars cached on the phone: one row per partner and
   * account, keyed `configId#p<partnerId>`, with the `unique` key the file
   * was fetched with, its path under the account's chat directory and its
   * bytes. The IF NOT EXISTS makes it safe to call from the migration and
   * from createChatTables.
   */
  async createChatAvatarsTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_avatars (
        id         TEXT PRIMARY KEY NOT NULL,
        config_id  TEXT NOT NULL,
        partner_id INTEGER NOT NULL,
        unique_key TEXT NOT NULL,
        path       TEXT NOT NULL,
        bytes      INTEGER NOT NULL,
        fetched_at TEXT NOT NULL
      )
    `);
    await this.db.execute("CREATE INDEX IF NOT EXISTS idx_chat_avatars_config ON chat_avatars(config_id)");
  }

  /**
   * What the server let the user read of a person, for the profile card
   * offline: one row per partner and account, keyed `configId#p<partnerId>`,
   * with the email, phone, mobile and job title ("" for a field empty or
   * not readable) and the moment of the read. The name and the presence
   * stay in chat_partners. The IF NOT EXISTS makes it safe to call from the
   * migration and from createChatTables.
   */
  async createChatProfilesTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_profiles (
        id         TEXT PRIMARY KEY NOT NULL,
        config_id  TEXT NOT NULL,
        partner_id INTEGER NOT NULL,
        email      TEXT NOT NULL,
        phone      TEXT NOT NULL,
        mobile     TEXT NOT NULL,
        job        TEXT NOT NULL,
        read_at    TEXT NOT NULL
      )
    `);
    await this.db.execute("CREATE INDEX IF NOT EXISTS idx_chat_profiles_config ON chat_profiles(config_id)");
  }

  /** Migration 2026120601: the chat_profiles table, made once (createChatProfilesTable). */
  async addChatProfiles(): Promise<void> {
    await this.createChatProfilesTable();
  }

  /**
   * The closed-app notifications of each account (ChatPushRow): one row
   * per config id with its ntfy, its Web Push subscription's public key
   * and auth secret, the endpoint registered with Odoo, the endpoints left
   * to unregister (a JSON array) and the lock-screen choice. The private
   * key and the ntfy token stay in native code. The IF NOT EXISTS makes it
   * safe to call from the migration and from createChatTables.
   */
  async createChatPushTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_push (
        config_id       TEXT PRIMARY KEY NOT NULL,
        ntfy_url        TEXT,
        odoo_ntfy_url   TEXT,
        prefix          TEXT,
        topic           TEXT,
        endpoint        TEXT,
        p256dh          TEXT,
        auth            TEXT,
        vapid_key       TEXT,
        registered_at   TEXT,
        stale_endpoints TEXT NOT NULL DEFAULT '[]',
        lock_screen     TEXT NOT NULL DEFAULT 'hidden_locked',
        ${CHAT_PUSH_PREFS.map(([col, def]) => `${col} ${def}`).join(",\n        ")}
      )
    `);
  }

  /** Migration 2026102801: the chat_push table, made once (createChatPushTable). */
  async addChatPush(): Promise<void> {
    await this.createChatPushTable();
  }

  /**
   * Migration 2026103001: adds the push preferences (CHAT_PUSH_PREFS) to
   * chat_push and Odoo's general channel setting with its stale guard
   * (channel_notifications, channel_notifications_at) to chat_sources. A
   * column is added only when PRAGMA table_info does not list it, and only
   * to an existing table: a fresh install (createChatTables already has
   * them), a second run and a database without the chat tables change
   * nothing.
   */
  async addChatPushPrefs(): Promise<void> {
    const columns: Record<string, readonly (readonly [string, string])[]> = {
      chat_push: CHAT_PUSH_PREFS,
      chat_sources: [
        ["channel_notifications", "TEXT"],
        ["channel_notifications_at", "TEXT"],
      ],
    };
    for (const [table, wanted] of Object.entries(columns)) {
      const names = ((await this.db.query(`PRAGMA table_info(${table})`)).values ?? []).map((r: any) => r.name as string);
      if (names.length === 0) continue;
      for (const [col, def] of wanted) {
        if (!names.includes(col)) await this.db.execute(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
      }
    }
  }

  /**
   * Creates the avatars table and adds chat_partners.write_date and
   * chat_messages.is_note to tables created before them. A column is added
   * only when PRAGMA table_info does not list it, and only to an existing
   * table: a fresh install (createChatTables already has them), a second
   * run and a database without the chat tables change nothing more.
   */
  async addChatAvatars(): Promise<void> {
    await this.createChatAvatarsTable();
    for (const [table, col, def] of [
      ["chat_partners", "write_date", "TEXT"],
      // No backfill: a note cached before the column reads as a message, so it may join a run, until it is read again
      ["chat_messages", "is_note", "INTEGER NOT NULL DEFAULT 0"],
    ]) {
      const names = ((await this.db.query(`PRAGMA table_info(${table})`)).values ?? []).map((r: any) => r.name as string);
      if (names.length > 0 && !names.includes(col)) await this.db.execute(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    }
  }

  /**
   * Gives search_text (searchTextOf of the body) to the cached messages
   * that have a body and an empty search_text: the rows cached before the
   * column existed. Reads SEARCH_FILL_ROUND rows per query, in id order
   * from the last one read, and writes each round in one transaction; a
   * body whose text is empty is read once per call, never looped on. A
   * write applies only while the row still holds the body it was computed
   * from, so a message rewritten meanwhile keeps the text of its new body.
   * A database without search_text is left as it is.
   */
  async fillChatSearchText(): Promise<void> {
    const cols = ((await this.db.query("PRAGMA table_info(chat_messages)")).values ?? []).map((r: any) => r.name);
    if (!cols.includes("search_text")) return;
    let after = "";
    for (;;) {
      const rows = await this.rawQuery(
        `SELECT id, body FROM chat_messages WHERE id > ? AND search_text = ? AND body != ? ORDER BY id LIMIT ${SEARCH_FILL_ROUND}`,
        [after, "", ""],
      );
      await this.rawRunSet(rows.map((r) => ({
        statement: "UPDATE chat_messages SET search_text = ? WHERE id = ? AND body = ?",
        values: [searchTextOf(r.body), r.id, r.body],
      })));
      if (rows.length < SEARCH_FILL_ROUND) return;
      after = rows[rows.length - 1].id;
    }
  }

  /** Memo of chatSearchEngine; createChatSearchIndex clears it. */
  private searchEngine: Promise<"fts5" | "like"> | null = null;

  /**
   * Creates chat_search_fts, an FTS5 index of chat_messages.search_text
   * with the trigram tokenizer (any substring of three characters or
   * more), when the SQLite build has FTS5 and that tokenizer (SQLite 3.34
   * and later): the virtual table reads its text from chat_messages by
   * rowid, the triggers of SEARCH_INDEX_TRIGGERS keep it in step.
   *
   * A complete index (all of SEARCH_INDEX_PARTS) is left as it is. Any
   * other state is made again in this order: the table, a rebuild that
   * indexes every row, then the triggers. The last trigger is what marks
   * the index complete, so an app stopped at any step leaves a part
   * missing and the next call rebuilds; each start makes that call after
   * the migrations, before any chat write. A row is therefore indexed
   * before a trigger can delete its entry: deleting an entry the index
   * never held corrupts an external-content FTS5 index. The plugin splits
   * statements on a semicolon followed by a line end, so each statement
   * goes alone, on one line. Any failure leaves no part of the index behind, and
   * search keeps the LIKE over search_text. A database without
   * search_text gets nothing.
   */
  async createChatSearchIndex(): Promise<void> {
    this.searchEngine = null;
    const cols = ((await this.db.query("PRAGMA table_info(chat_messages)")).values ?? []).map((r: any) => r.name);
    if (!cols.includes("search_text")) return;
    if ((await this.searchIndexParts()) === SEARCH_INDEX_PARTS.length) return;
    try {
      await this.db.execute(
        "CREATE VIRTUAL TABLE IF NOT EXISTS chat_search_fts USING fts5(search_text, content='chat_messages', content_rowid='rowid', tokenize='trigram')",
      );
      await this.db.execute("INSERT INTO chat_search_fts(chat_search_fts) VALUES ('rebuild')");
      for (const sql of Object.values(SEARCH_INDEX_TRIGGERS)) await this.db.execute(sql);
    } catch (e) {
      console.warn(`[chat] search index not created, search uses LIKE: ${e instanceof Error ? e.message : e}`);
      for (const name of Object.keys(SEARCH_INDEX_TRIGGERS)) {
        try { await this.db.execute(`DROP TRIGGER IF EXISTS ${name}`); } catch { /* absent */ }
      }
      try { await this.db.execute("DROP TABLE IF EXISTS chat_search_fts"); } catch { /* absent */ }
    }
  }

  /** How many of SEARCH_INDEX_PARTS the schema holds. */
  private async searchIndexParts(): Promise<number> {
    const names = new Set((await this.rawQuery("SELECT name FROM sqlite_master")).map((r) => r.name));
    return SEARCH_INDEX_PARTS.filter((n) => names.has(n)).length;
  }

  /**
   * How message search runs on this database: "fts5" when chat_search_fts
   * and all its triggers exist, else "like" (a LIKE over search_text).
   * Read once, then memoized; the first read logs `[chat] search engine:`.
   */
  chatSearchEngine(): Promise<"fts5" | "like"> {
    if (!this.searchEngine) {
      this.searchEngine = this.searchIndexParts().then((n) => {
        const engine = n === SEARCH_INDEX_PARTS.length ? "fts5" : "like";
        console.log(`[chat] search engine: ${engine}`);
        return engine;
      });
    }
    return this.searchEngine;
  }

  /**
   * One row per reaction group of a message, keyed
   * `configId#<messageKey>#<content>`: `message_key` is `m<messageId>`, or
   * `u<clientUuid>` for a message still queued. `partner_ids` is a JSON
   * list in the server's order; guests are only counted.
   */
  private async createChatReactionsTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_reactions (
        id           TEXT PRIMARY KEY NOT NULL,
        config_id    TEXT NOT NULL,
        channel_id   INTEGER NOT NULL,
        message_key  TEXT NOT NULL,
        message_id   INTEGER,
        content      TEXT NOT NULL,
        count        INTEGER NOT NULL,
        self_reacted INTEGER NOT NULL,
        partner_ids  TEXT NOT NULL,
        guest_count  INTEGER NOT NULL DEFAULT 0,
        sequence     INTEGER NOT NULL
      )
    `);
    await this.db.execute("CREATE INDEX IF NOT EXISTS chat_reactions_channel ON chat_reactions (config_id, channel_id)");
  }

  /**
   * The text typed in a conversation's composer and not sent yet, one row
   * per conversation keyed `configId#channelId`. Its files are the
   * conversation's chat_attachments rows in the "draft" state. `reply_to`
   * is the message the text answers and `edit_of` the message being edited
   * (each a JSON MessageTarget, null for none), `edit_text` the edit's text
   * and `mentions` the people and channels picked in either text (JSON
   * Mentions). The draft of a reply on a record is keyed
   * `configId#r<model>#<resId>`, with channel_id 0 and the record in
   * thread_model / thread_id (null for a conversation's).
   */
  private async createChatDraftsTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_drafts (
        id         TEXT PRIMARY KEY NOT NULL,
        config_id  TEXT NOT NULL,
        channel_id INTEGER NOT NULL,
        text       TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        reply_to   TEXT,
        edit_of    TEXT,
        edit_text  TEXT,
        mentions   TEXT,
        thread_model TEXT,
        thread_id  INTEGER
      )
    `);
    await this.db.execute("CREATE INDEX IF NOT EXISTS chat_drafts_config ON chat_drafts (config_id)");
  }

  /**
   * One row per file of a message, keyed `configId#a<attachmentId>` or
   * `configId#l<localUuid>` (see ChatAttachment). The paths and byte
   * counts describe the files cached on the phone. thread_model /
   * thread_id name the record of a reply's file (channel_id 0 then), null
   * for a conversation's.
   */
  private async createChatAttachmentsTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_attachments (
        id               TEXT PRIMARY KEY NOT NULL,
        config_id        TEXT NOT NULL,
        channel_id       INTEGER NOT NULL,
        message_id       INTEGER,
        attachment_id    INTEGER,
        local_uuid       TEXT,
        post_client_uuid TEXT,
        seq              INTEGER NOT NULL DEFAULT 0,
        name             TEXT NOT NULL,
        mimetype         TEXT NOT NULL,
        size             INTEGER NOT NULL,
        checksum         TEXT,
        voice            INTEGER NOT NULL DEFAULT 0,
        thumb_path       TEXT,
        thumb_bytes      INTEGER NOT NULL DEFAULT 0,
        original_path    TEXT,
        original_bytes   INTEGER NOT NULL DEFAULT 0,
        state            TEXT NOT NULL,
        error            TEXT,
        last_opened_at   TEXT,
        created_at       TEXT NOT NULL,
        origin           TEXT,
        thread_model     TEXT,
        thread_id        INTEGER
      )
    `);
    for (const [name, cols] of [
      ["channel", "config_id, channel_id"],
      ["message", "config_id, message_id"],
      ["post", "config_id, post_client_uuid"],
    ]) {
      await this.db.execute(`CREATE INDEX IF NOT EXISTS chat_attachments_${name} ON chat_attachments (${cols})`);
    }
  }

  /**
   * The server id each conversation created on the phone was given, by its
   * temporary id (row key `configId#<tempId>`): a screen or a route still
   * naming the temporary id finds the conversation, and a fingerprint
   * search never adopts a conversation another create already took.
   */
  private async createChatTempIdsTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS chat_temp_ids (
        id        TEXT PRIMARY KEY NOT NULL,
        config_id TEXT NOT NULL,
        temp_id   INTEGER NOT NULL,
        real_id   INTEGER NOT NULL
      )
    `);
  }

  /**
   * Moves the chat rows of one config id under another, in one transaction:
   * all of them move, or none and the error is thrown. Each table takes
   * one UPDATE of its `config_id` column and of the `configId#` prefix of
   * its key (chat_sources and chat_push are keyed by the config id and
   * take the column alone); the prefix is cut by SQLite's length of the
   * old id, in characters as its substr counts. A row the new id already
   * holds under the same key gives way to the moved one: it is deleted
   * first by a plain DELETE, whose trigger takes it out of the search
   * index (a REPLACE conflict would not fire it). The UPDATE keeps each
   * rowid and leaves search_text alone, so the index needs no change. A
   * table not created yet is skipped.
   */
  private async renameChatRows(oldId: string, newId: string): Promise<void> {
    const set: { statement: string; values: any[] }[] = [];
    for (const table of CHAT_RENAMED_TABLES) {
      const cols = await this.db.query(`PRAGMA table_info(${table})`);
      if ((cols.values ?? []).length === 0) continue;
      if (table === "chat_sources" || table === "chat_push") {
        set.push({ statement: `UPDATE OR REPLACE ${table} SET config_id = ? WHERE config_id = ?`, values: [newId, oldId] });
        continue;
      }
      const moved = "? || substr(id, length(?) + 1)";
      set.push(
        {
          statement: `DELETE FROM ${table} WHERE config_id = ? AND id IN (SELECT ${moved} FROM ${table} WHERE config_id = ?)`,
          values: [newId, newId, oldId, oldId],
        },
        { statement: `UPDATE ${table} SET config_id = ?, id = ${moved} WHERE config_id = ?`, values: [newId, newId, oldId, oldId] },
      );
    }
    await this.rawRunSet(set);
  }

  // Pull cursors

  /**
   * Highest task write_date already pulled, per sync config id: the next
   * pull starts there instead of re-reading every task since the oldest
   * link.
   */
  async createSyncPullCursorsTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS sync_pull_cursors (
        scope      TEXT PRIMARY KEY NOT NULL,
        write_date TEXT NOT NULL
      )
    `);
  }

  async getSyncPullCursor(scope: string): Promise<string | null> {
    const result = await this.db.query("SELECT write_date FROM sync_pull_cursors WHERE scope = ?", [scope]);
    return result.values?.[0]?.write_date ?? null;
  }

  async setSyncPullCursor(scope: string, writeDate: string): Promise<void> {
    await this.db.run(
      "INSERT OR REPLACE INTO sync_pull_cursors (scope, write_date) VALUES (?, ?)",
      [scope, writeDate]
    );
  }

  // Note links

  async createNoteLinksTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS note_links (
        id             TEXT PRIMARY KEY NOT NULL,
        note_id        TEXT NOT NULL,
        config_id      TEXT NOT NULL,
        model          TEXT NOT NULL,
        res_id         INTEGER NOT NULL,
        kind           TEXT NOT NULL,
        remote_state   TEXT NOT NULL,
        created_at     TEXT NOT NULL,
        last_synced_at TEXT,
        client_uuid    TEXT,
        params_json    TEXT
      )
    `);
    await this.db.execute(
      "CREATE INDEX IF NOT EXISTS idx_note_links_note ON note_links(note_id)"
    );
    await this.db.execute(
      "CREATE INDEX IF NOT EXISTS idx_note_links_config ON note_links(config_id)"
    );
  }

  async addNoteLink(link: NoteLink): Promise<void> {
    await this.db.run(
      "INSERT INTO note_links (id, note_id, config_id, model, res_id, kind, remote_state, created_at, last_synced_at, client_uuid, params_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [link.id, link.noteId, link.configId, link.model, link.resId, link.kind,
       link.remoteState, link.createdAt, link.lastSyncedAt, link.clientUuid ?? null,
       JSON.stringify(link.params ?? {})]
    );
  }

  async getNoteLinks(noteId: string): Promise<NoteLink[]> {
    const result = await this.db.query("SELECT * FROM note_links WHERE note_id = ?", [noteId]);
    return (result.values ?? []).map((row: any) => this.rowToNoteLink(row));
  }

  /** Every link of every note, any remoteState, in one query. */
  async getAllNoteLinks(): Promise<NoteLink[]> {
    const result = await this.db.query("SELECT * FROM note_links");
    return (result.values ?? []).map((row: any) => this.rowToNoteLink(row));
  }

  async getNoteLinksForConfig(configId: string): Promise<NoteLink[]> {
    const result = await this.db.query("SELECT * FROM note_links WHERE config_id = ?", [configId]);
    return (result.values ?? []).map((row: any) => this.rowToNoteLink(row));
  }

  /**
   * The note's link to (config, model, kind) whose remote record still
   * exists; with includeDeleted, the most recently created deleted one
   * when no live one exists (a record recreated, then deleted again,
   * leaves several). Dismissed links are never returned.
   */
  async findNoteLink(
    noteId: string,
    configId: string,
    model: string,
    kind: NoteLinkKind,
    includeDeleted = false
  ): Promise<NoteLink | null> {
    const matching = (await this.getNoteLinks(noteId))
      .filter((l) => l.configId === configId && l.model === model && l.kind === kind && l.remoteState !== "dismissed");
    const latest = [...matching].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))[0];
    return matching.find((l) => l.remoteState === "ok")
      ?? (includeDeleted ? latest ?? null : null);
  }

  /** Marks a deleted link dismissed: see NoteLink.remoteState. */
  async setNoteLinkDismissed(linkId: string): Promise<void> {
    await this.db.run("UPDATE note_links SET remote_state = ? WHERE id = ?", ["dismissed", linkId]);
  }

  async setNoteLinkRemoteDeleted(linkId: string): Promise<void> {
    await this.db.run("UPDATE note_links SET remote_state = ? WHERE id = ?", ["deleted", linkId]);
  }

  /** Marks a link ok again: its record was never deleted (a removal cancelled before it ran). */
  async setNoteLinkRemoteOk(linkId: string): Promise<void> {
    await this.db.run("UPDATE note_links SET remote_state = ? WHERE id = ?", ["ok", linkId]);
  }

  /** Replaces a link's params (see NoteLink.params). */
  async setNoteLinkParams(linkId: string, params: Record<string, any>): Promise<void> {
    await this.db.run("UPDATE note_links SET params_json = ? WHERE id = ?", [JSON.stringify(params), linkId]);
  }

  /** Marks an activity link done: see NoteLink.remoteState. */
  async setNoteLinkDone(linkId: string): Promise<void> {
    await this.db.run("UPDATE note_links SET remote_state = ? WHERE id = ?", ["done", linkId]);
  }

  async setNoteLinkSyncedAt(linkId: string, lastSyncedAt: string): Promise<void> {
    await this.db.run("UPDATE note_links SET last_synced_at = ? WHERE id = ?", [lastSyncedAt, linkId]);
  }

  async deleteNoteLinks(noteId: string): Promise<void> {
    await this.db.run("DELETE FROM note_links WHERE note_id = ?", [noteId]);
  }

  private rowToNoteLink(row: any): NoteLink {
    let params: Record<string, any> = {};
    try { params = JSON.parse(row.params_json ?? "{}") ?? {}; } catch { /* keep {} */ }
    return {
      id: row.id,
      noteId: row.note_id,
      configId: row.config_id,
      model: row.model,
      resId: Number(row.res_id),
      kind: row.kind === "activity" || row.kind === "message" ? row.kind : "create",
      remoteState: NOTE_LINK_REMOTE_STATES.includes(row.remote_state) ? row.remote_state : "ok",
      createdAt: row.created_at,
      lastSyncedAt: row.last_synced_at ?? null,
      clientUuid: row.client_uuid ?? null,
      params,
    };
  }

  /** For a note_links table created before the params_json column existed. */
  async addParamsToNoteLinks(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(note_links)");
    if (!(existing.values ?? []).some((r: any) => r.name === "params_json")) {
      await this.db.execute("ALTER TABLE note_links ADD COLUMN params_json TEXT");
    }
  }

  /** For a note_links table created before the column existed. */
  async addClientUuidToNoteLinks(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(note_links)");
    if (!(existing.values ?? []).some((r: any) => r.name === "client_uuid")) {
      await this.db.execute("ALTER TABLE note_links ADD COLUMN client_uuid TEXT");
    }
  }

  // Activity calendar

  async createActivitiesCacheTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS activities_cache (
        id         TEXT PRIMARY KEY NOT NULL,
        config_id  TEXT NOT NULL,
        res_id     INTEGER NOT NULL,
        deadline   TEXT NOT NULL,
        data_json  TEXT NOT NULL,
        fetched_at TEXT NOT NULL
      )
    `);
    await this.db.execute(
      "CREATE INDEX IF NOT EXISTS idx_activities_cache_config ON activities_cache(config_id)"
    );
  }

  /** Replaces the cached activities of one server with those just read. */
  async replaceCalendarActivities(configId: string, activities: CalendarActivity[]): Promise<void> {
    await this.db.run("DELETE FROM activities_cache WHERE config_id = ?", [configId]);
    for (const a of activities) await this.putCalendarActivity(a);
  }

  /** Adds or replaces one cached activity. */
  async putCalendarActivity(a: CalendarActivity): Promise<void> {
    await this.db.run(
      "INSERT OR REPLACE INTO activities_cache (id, config_id, res_id, deadline, data_json, fetched_at) VALUES (?, ?, ?, ?, ?, ?)",
      [`${a.configId}#${a.resId}`, a.configId, a.resId, a.deadline, JSON.stringify(a), a.fetchedAt]
    );
  }

  async deleteCalendarActivity(configId: string, resId: number): Promise<void> {
    await this.db.run("DELETE FROM activities_cache WHERE id = ?", [`${configId}#${resId}`]);
  }

  /** The cached activities of one server; none for a table not created yet. */
  async getCalendarActivities(configId: string): Promise<CalendarActivity[]> {
    try {
      const result = await this.db.query("SELECT * FROM activities_cache WHERE config_id = ?", [configId]);
      const rows: CalendarActivity[] = [];
      for (const row of result.values ?? []) {
        try { rows.push(JSON.parse(row.data_json)); } catch { /* skip a damaged row */ }
      }
      return rows;
    } catch {
      return [];
    }
  }

  // Outbox

  async createSyncOutboxTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS sync_outbox (
        id              TEXT PRIMARY KEY NOT NULL,
        client_uuid     TEXT NOT NULL,
        note_id         TEXT NOT NULL,
        config_id       TEXT NOT NULL,
        kind            TEXT NOT NULL,
        params_json     TEXT NOT NULL,
        status          TEXT NOT NULL,
        attempts        INTEGER NOT NULL,
        next_attempt_at TEXT,
        last_error      TEXT,
        depends_on      TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
      )
    `);
    await this.db.execute(
      "CREATE INDEX IF NOT EXISTS idx_sync_outbox_config ON sync_outbox(config_id)"
    );
    await this.db.execute(
      "CREATE INDEX IF NOT EXISTS idx_sync_outbox_note ON sync_outbox(note_id)"
    );
  }

  async addOutboxOp(op: OutboxOp): Promise<void> {
    await this.db.run(
      "INSERT INTO sync_outbox (id, client_uuid, note_id, config_id, kind, params_json, status, attempts, next_attempt_at, last_error, depends_on, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [op.id, op.clientUuid, op.noteId, op.configId, op.kind, JSON.stringify(op.params),
       op.status, op.attempts, op.nextAttemptAt, op.lastError, op.dependsOn, op.createdAt, op.updatedAt]
    );
  }

  async getOutboxOp(id: string): Promise<OutboxOp | null> {
    const result = await this.db.query("SELECT * FROM sync_outbox WHERE id = ?", [id]);
    const row = result.values?.[0];
    return row ? this.rowToOutboxOp(row) : null;
  }

  /** Operations of one server, oldest first. */
  async getOutboxOpsForConfig(configId: string): Promise<OutboxOp[]> {
    const result = await this.db.query("SELECT * FROM sync_outbox WHERE config_id = ?", [configId]);
    return this.sortOutboxOps(result.values ?? []);
  }

  /** Operations of one note, oldest first. */
  async getOutboxOpsForNote(noteId: string): Promise<OutboxOp[]> {
    const result = await this.db.query("SELECT * FROM sync_outbox WHERE note_id = ?", [noteId]);
    return this.sortOutboxOps(result.values ?? []);
  }

  /** Every operation of the outbox, oldest first. */
  async getAllOutboxOps(): Promise<OutboxOp[]> {
    const result = await this.db.query("SELECT * FROM sync_outbox");
    return this.sortOutboxOps(result.values ?? []);
  }

  /** Writes the given fields of one operation; updatedAt is always set. */
  async updateOutboxOp(
    id: string,
    update: Partial<Pick<OutboxOp, "params" | "status" | "attempts" | "nextAttemptAt" | "lastError" | "dependsOn">>
      & { updatedAt: string }
  ): Promise<void> {
    const columns: Record<string, string> = {
      params: "params_json", status: "status", attempts: "attempts",
      nextAttemptAt: "next_attempt_at", lastError: "last_error",
      dependsOn: "depends_on", updatedAt: "updated_at",
    };
    const sets: string[] = [];
    const values: any[] = [];
    for (const [key, column] of Object.entries(columns)) {
      if (!(key in update)) continue;
      const value = (update as any)[key];
      sets.push(`${column} = ?`);
      values.push(key === "params" ? JSON.stringify(value) : value);
    }
    await this.db.run(`UPDATE sync_outbox SET ${sets.join(", ")} WHERE id = ?`, [...values, id]);
  }

  async deleteOutboxOp(id: string): Promise<void> {
    await this.db.run("DELETE FROM sync_outbox WHERE id = ?", [id]);
  }

  async deleteOutboxOpsForNote(noteId: string): Promise<void> {
    await this.db.run("DELETE FROM sync_outbox WHERE note_id = ?", [noteId]);
  }

  /**
   * Turns the operations left "running" by an interrupted app into
   * "failed", due now. Their attempts count stays, so the next run looks
   * for what the cut-short run may already have done. Returns how many.
   */
  async failInterruptedOutboxOps(now: string): Promise<number> {
    const result = await this.db.query("SELECT id FROM sync_outbox WHERE status = ?", ["running"]);
    const ids = (result.values ?? []).map((r: any) => r.id as string);
    for (const id of ids) {
      await this.updateOutboxOp(id, {
        status: "failed", nextAttemptAt: now, lastError: "interrupted", updatedAt: now,
      });
    }
    return ids.length;
  }

  private sortOutboxOps(rows: any[]): OutboxOp[] {
    return rows
      .map((row) => this.rowToOutboxOp(row))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  private rowToOutboxOp(row: any): OutboxOp {
    let params: Record<string, any> = {};
    try { params = JSON.parse(row.params_json ?? "{}") ?? {}; } catch { /* keep {} */ }
    return {
      id: row.id,
      clientUuid: row.client_uuid,
      noteId: row.note_id,
      configId: row.config_id,
      kind: row.kind,
      params,
      status: row.status as OutboxStatus,
      attempts: Number(row.attempts ?? 0),
      nextAttemptAt: row.next_attempt_at ?? null,
      lastError: row.last_error ?? null,
      dependsOn: row.depends_on ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // Server capabilities

  async createServerCapabilitiesTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS server_capabilities (
        id             TEXT PRIMARY KEY NOT NULL,
        config_id      TEXT NOT NULL,
        model          TEXT NOT NULL,
        exists_flag    INTEGER NOT NULL,
        can_read       INTEGER,
        can_create     INTEGER,
        can_write      INTEGER,
        has_activities INTEGER NOT NULL,
        has_chatter    INTEGER NOT NULL,
        fields_json    TEXT NOT NULL,
        odoo_version   INTEGER NOT NULL,
        probed_at      TEXT NOT NULL,
        error          TEXT
      )
    `);
    await this.db.execute(
      "CREATE INDEX IF NOT EXISTS idx_server_capabilities_config ON server_capabilities(config_id)"
    );
  }

  async setServerCapability(cap: ServerCapability): Promise<void> {
    const flag = (v: boolean | null) => (v === null ? null : v ? 1 : 0);
    await this.db.run(
      "INSERT OR REPLACE INTO server_capabilities (id, config_id, model, exists_flag, can_read, can_create, can_write, has_activities, has_chatter, fields_json, odoo_version, probed_at, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [this.capabilityId(cap.configId, cap.model), cap.configId, cap.model, cap.exists ? 1 : 0,
       flag(cap.canRead), flag(cap.canCreate), flag(cap.canWrite),
       cap.hasActivities ? 1 : 0, cap.hasChatter ? 1 : 0, JSON.stringify(cap.fields),
       cap.odooVersion, cap.probedAt, cap.error]
    );
  }

  async getServerCapability(configId: string, model: string): Promise<ServerCapability | null> {
    const result = await this.db.query(
      "SELECT * FROM server_capabilities WHERE id = ?",
      [this.capabilityId(configId, model)]
    );
    const row = result.values?.[0];
    if (!row) return null;
    const flag = (v: any) => (v === null || v === undefined ? null : Number(v) === 1);
    let fields: Record<string, any> = {};
    try { fields = JSON.parse(row.fields_json ?? "{}") ?? {}; } catch { /* keep {} */ }
    return {
      configId: row.config_id,
      model: row.model,
      exists: Number(row.exists_flag) === 1,
      canRead: flag(row.can_read),
      canCreate: flag(row.can_create),
      canWrite: flag(row.can_write),
      hasActivities: Number(row.has_activities) === 1,
      hasChatter: Number(row.has_chatter) === 1,
      fields,
      odooVersion: Number(row.odoo_version),
      probedAt: row.probed_at,
      error: row.error ?? null,
    };
  }

  /** Forgets every probe of one server: they are redone on next use. */
  async deleteServerCapabilities(configId: string): Promise<void> {
    await this.db.run("DELETE FROM server_capabilities WHERE config_id = ?", [configId]);
  }

  /** Primary key of a capability row: one per server and model. */
  private capabilityId(configId: string, model: string): string {
    return `${configId}#${model}`;
  }

  // Remote records cache

  async createRemoteRecordsCacheTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS remote_records_cache (
        id           TEXT PRIMARY KEY NOT NULL,
        config_id    TEXT NOT NULL,
        model        TEXT NOT NULL,
        res_id       INTEGER NOT NULL,
        display_name TEXT NOT NULL,
        extra_json   TEXT NOT NULL,
        fetched_at   TEXT NOT NULL
      )
    `);
    await this.db.execute(
      "CREATE INDEX IF NOT EXISTS idx_remote_records_cache_config_model ON remote_records_cache(config_id, model)"
    );
  }

  /**
   * Replaces the cached records of one model on one server with records:
   * a record the server no longer returned is dropped from the cache.
   */
  async replaceRemoteRecords(configId: string, model: string, records: RemoteRecord[]): Promise<void> {
    await this.db.run("DELETE FROM remote_records_cache WHERE config_id = ? AND model = ?", [configId, model]);
    for (const r of records) {
      await this.db.run(
        "INSERT OR REPLACE INTO remote_records_cache (id, config_id, model, res_id, display_name, extra_json, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [`${configId}#${model}#${r.resId}`, configId, model, r.resId, r.displayName,
         JSON.stringify(r.extra ?? {}), r.fetchedAt]
      );
    }
  }

  /**
   * Adds or refreshes cached records of one model on one server, then
   * keeps only the keep most recently fetched ones of that model there.
   */
  async upsertRemoteRecords(configId: string, model: string, records: RemoteRecord[], keep: number): Promise<void> {
    for (const r of records) {
      await this.db.run(
        "INSERT OR REPLACE INTO remote_records_cache (id, config_id, model, res_id, display_name, extra_json, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [`${configId}#${model}#${r.resId}`, configId, model, r.resId, r.displayName,
         JSON.stringify(r.extra ?? {}), r.fetchedAt]
      );
    }
    const all = await this.getRemoteRecords(configId, model);
    const stale = [...all].sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt)).slice(keep);
    for (const r of stale) {
      await this.db.run("DELETE FROM remote_records_cache WHERE id = ?", [`${configId}#${model}#${r.resId}`]);
    }
  }

  /** Cached records of one model on one server, by display name. */
  async getRemoteRecords(configId: string, model: string): Promise<RemoteRecord[]> {
    const result = await this.db.query(
      "SELECT * FROM remote_records_cache WHERE config_id = ? AND model = ?",
      [configId, model]
    );
    return (result.values ?? [])
      .map((row: any) => {
        let extra: Record<string, any> = {};
        try { extra = JSON.parse(row.extra_json ?? "{}") ?? {}; } catch { /* keep {} */ }
        return {
          configId: row.config_id,
          model: row.model,
          resId: Number(row.res_id),
          displayName: row.display_name,
          extra,
          fetchedAt: row.fetched_at,
        };
      })
      .sort((a: RemoteRecord, b: RemoteRecord) => a.displayName.localeCompare(b.displayName));
  }

  // Sync target preferences

  async createSyncTargetPrefsTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS sync_target_prefs (
        id          TEXT PRIMARY KEY NOT NULL,
        config_id   TEXT NOT NULL,
        kind        TEXT NOT NULL,
        params_json TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      )
    `);
  }

  async setSyncTargetPref(pref: SyncTargetPref): Promise<void> {
    await this.db.run(
      "INSERT OR REPLACE INTO sync_target_prefs (id, config_id, kind, params_json, updated_at) VALUES (?, ?, ?, ?, ?)",
      [`${pref.configId}#${pref.kind}`, pref.configId, pref.kind, JSON.stringify(pref.params), pref.updatedAt]
    );
  }

  async getSyncTargetPref(configId: string, kind: string): Promise<SyncTargetPref | null> {
    const result = await this.db.query("SELECT * FROM sync_target_prefs WHERE id = ?", [`${configId}#${kind}`]);
    const row = result.values?.[0];
    if (!row) return null;
    let params: Record<string, any> = {};
    try { params = JSON.parse(row.params_json ?? "{}") ?? {}; } catch { /* keep {} */ }
    return { configId: row.config_id, kind: row.kind, params, updatedAt: row.updated_at };
  }

  /**
   * Copies the single binding of older versions (notes.odoo_id + odoo_url,
   * a project.task) into note_links. Expects the ids already upgraded by
   * addDatabaseToLegacySyncConfigIds.
   *
   * The id was issued by one database at odoo_url, and nothing recorded
   * which one; older versions also write()-ed it to every server a note was
   * pushed to. So a link is written only where the id is unambiguous: all
   * applications at odoo_url point at one database. It goes to the configs
   * the note recorded there (sync_config_id, "synced" per-server keys), or,
   * when it recorded none, to the one application at that url. Every other
   * live target of the note (selection, per-server keys) is queued
   * "pending", so it gets a record of its own rather than a foreign one.
   * Re-running writes no duplicate. Returns the links written.
   */
  async backfillNoteLinksFromLegacyColumns(newId: () => string): Promise<number> {
    const notes = await this.db.query(
      "SELECT id, odoo_id, odoo_url, sync_config_id, selected_sync_config_ids, sync_per_server_status, last_synced_at FROM notes"
    );
    const apps = (await this.db.query("SELECT url, username, database FROM applications")).values ?? [];
    const live = await this.getLiveSyncConfigIds();
    let written = 0;
    for (const row of notes.values ?? []) {
      if (row.odoo_id === null || row.odoo_id === undefined || !row.odoo_url) continue;
      const perServer = this.parsePerServerStatus(row.sync_per_server_status);
      // Applications without a database cannot sync and say nothing here
      const atUrl = apps.filter((a: any) => a.database && sameServerUrl(a.url, row.odoo_url));
      const idsAtUrl = new Set<string>(atUrl.map((a: any) => syncConfigIdFor(a.url, a.username, a.database ?? "")));
      const unambiguous = new Set(atUrl.map((a: any) => a.database ?? "")).size === 1;

      const linked = new Set<string>();
      if (unambiguous) {
        if (row.sync_config_id && idsAtUrl.has(row.sync_config_id)) linked.add(row.sync_config_id);
        for (const [configId, status] of Object.entries(perServer)) {
          if (status === "synced" && idsAtUrl.has(configId)) linked.add(configId);
        }
        if (linked.size === 0 && atUrl.length === 1) linked.add([...idsAtUrl][0]);
      }
      for (const configId of linked) {
        if (await this.findNoteLink(row.id, configId, "project.task", "create")) continue;
        await this.addNoteLink({
          id: newId(),
          noteId: row.id,
          configId,
          model: "project.task",
          resId: Number(row.odoo_id),
          kind: "create",
          remoteState: "ok",
          createdAt: row.last_synced_at ?? new Date().toISOString(),
          lastSyncedAt: row.last_synced_at ?? null,
        });
        written++;
      }

      const targets = new Set<string>(Object.keys(perServer));
      try {
        for (const id of JSON.parse(row.selected_sync_config_ids ?? "[]")) targets.add(id);
      } catch { /* ignore */ }
      if (row.sync_config_id) targets.add(row.sync_config_id);
      const unlinked = [...targets].filter((id) => live.has(id) && !linked.has(id)
        && perServer[id] !== "pending");
      if (unlinked.length > 0) await this.markNotePendingForConfigs(row.id, unlinked);
    }
    return written;
  }

  async getNoteRawData(noteId: string): Promise<Record<string, any> | null> {
    const result = await this.db.query("SELECT * FROM notes WHERE id = ?", [noteId]);
    return result.values?.[0] ?? null;
  }

  async getTableColumns(tableName: string): Promise<{ cid: number; name: string; type: string; notnull: number; dflt_value: any; pk: number }[]> {
    const result = await this.db.query(`PRAGMA table_info("${tableName}")`);
    return result.values ?? [];
  }

  async getTablesInfo(): Promise<{ name: string; count: number }[]> {
    const result = await this.db.query(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
    );
    const tables: string[] = (result.values || []).map((row: any) => row.name);

    return Promise.all(
      tables.map(async (name) => {
        const countResult = await this.db.query(
          `SELECT COUNT(*) as count FROM "${name}"`
        );
        const count = countResult.values?.[0]?.count ?? 0;
        return { name, count };
      })
    );
  }

  // Reminders

  async getAllReminders(): Promise<Reminder[]> {
    const result = await this.db.query("SELECT * FROM reminders");
    return (result.values ?? []).map((row: any) => this.rowToReminder(row));
  }

  async upsertReminder(reminder: Reminder): Promise<void> {
    await this.db.run(
      `INSERT OR REPLACE INTO reminders
        (id, message, interval_minutes, active, scheduled_ids, batch_ends_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        reminder.id,
        reminder.message,
        reminder.intervalMinutes,
        reminder.active ? 1 : 0,
        JSON.stringify(reminder.scheduledIds),
        reminder.batchEndsAt ?? null,
        reminder.createdAt,
      ]
    );
  }

  async deleteReminder(id: string): Promise<void> {
    await this.db.run("DELETE FROM reminders WHERE id = ?", [id]);
  }

  private rowToReminder(row: any): Reminder {
    return {
      id: row.id,
      message: row.message,
      intervalMinutes: row.interval_minutes,
      active: row.active === 1 || row.active === true,
      scheduledIds:
        typeof row.scheduled_ids === "string"
          ? JSON.parse(row.scheduled_ids)
          : (row.scheduled_ids ?? []),
      batchEndsAt: row.batch_ends_at ?? null,
      createdAt: row.created_at ?? new Date().toISOString(),
    };
  }

  // Processes

  async createProcessesTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS processes (
        id            TEXT PRIMARY KEY,
        type          TEXT NOT NULL,
        status        TEXT NOT NULL DEFAULT 'running',
        label         TEXT NOT NULL DEFAULT '',
        started_at    INTEGER NOT NULL,
        completed_at  INTEGER,
        error_message TEXT,
        note_id       TEXT,
        model         TEXT,
        result        TEXT,
        debug_log     TEXT
      )
    `);
  }

  async createEditableReposTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS editable_repos (
        slug          TEXT PRIMARY KEY,
        baseline_sha  TEXT NOT NULL,
        build_id      TEXT NOT NULL,
        promoted_at   INTEGER NOT NULL,
        head_sha      TEXT
      )
    `);
    await this.db.execute(`
      CREATE INDEX IF NOT EXISTS idx_editable_repos_promoted_at
        ON editable_repos(promoted_at)
    `);
  }

  async addResultColumnToProcesses(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(processes)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    if (!existingNames.includes("result")) {
      await this.db.execute("ALTER TABLE processes ADD COLUMN result TEXT");
    }
  }

  async addDebugLogColumnToProcesses(): Promise<void> {
    const existing = await this.db.query("PRAGMA table_info(processes)");
    const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
    if (!existingNames.includes("debug_log")) {
      await this.db.execute("ALTER TABLE processes ADD COLUMN debug_log TEXT");
    }
  }

  async deleteAllProcesses(): Promise<void> {
    await this.db.run("DELETE FROM processes");
  }

  async getAllProcesses(): Promise<ProcessRecord[]> {
    const result = await this.db.query(
      "SELECT * FROM processes ORDER BY started_at ASC"
    );
    return (result.values ?? []).map((row: any) => this.rowToProcess(row));
  }

  async insertProcess(record: ProcessRecord): Promise<void> {
    await this.db.run(
      `INSERT INTO processes
         (id, type, status, label, started_at, completed_at, error_message, note_id, model, result)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.type,
        record.status,
        record.label,
        record.startedAt.getTime(),
        record.completedAt ? record.completedAt.getTime() : null,
        record.errorMessage ?? null,
        record.noteId ?? null,
        record.model ?? null,
        record.result ?? null,
      ]
    );
  }

  async updateProcessStatus(
    id: string,
    status: ProcessStatus,
    completedAt: Date | null,
    errorMessage: string | null,
    result?: string,
    debugLog?: string[]
  ): Promise<void> {
    const debugLogJson = debugLog && debugLog.length > 0
      ? JSON.stringify(debugLog)
      : null;
    await this.db.run(
      `UPDATE processes
         SET status = ?, completed_at = ?, error_message = ?, result = ?, debug_log = ?
       WHERE id = ?`,
      [status, completedAt ? completedAt.getTime() : null, errorMessage ?? null, result ?? null, debugLogJson, id]
    );
  }

  /** Mark every process still flagged "running" as interrupted (app restarted). */
  async markInterruptedProcesses(): Promise<void> {
    await this.db.run(
      `UPDATE processes
         SET status = 'error',
             error_message = 'Interrompu (redémarrage)',
             completed_at = ?
       WHERE status = 'running'`,
      [Date.now()]
    );
  }

  private rowToProcess(row: any): ProcessRecord {
    let debugLog: string[] | undefined;
    if (row.debug_log) {
      try { debugLog = JSON.parse(row.debug_log); } catch { debugLog = undefined; }
    }
    return {
      id:           row.id,
      type:         row.type as ProcessType,
      status:       row.status as ProcessStatus,
      label:        row.label,
      startedAt:    new Date(Number(row.started_at)),
      completedAt:  row.completed_at != null ? new Date(Number(row.completed_at)) : null,
      errorMessage: row.error_message ?? null,
      noteId:       row.note_id ?? undefined,
      model:        row.model ?? undefined,
      result:       row.result ?? undefined,
      debugLog,
    };
  }

  // Maps

  /**
   * Tables of the maps feature: the points of each track entry (one row per
   * kept fix, keyed by entry and sequence number), the user's own map
   * sources and the offline zones, the last two stored as JSON documents.
   */
  async createMapTables(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS track_points (
        entry_id TEXT NOT NULL,
        seq      INTEGER NOT NULL,
        t        INTEGER NOT NULL,
        lat      REAL NOT NULL,
        lon      REAL NOT NULL,
        alt      REAL,
        acc      REAL NOT NULL,
        speed    REAL,
        segment  INTEGER NOT NULL,
        PRIMARY KEY (entry_id, seq)
      )
    `);
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS map_sources (
        id   TEXT PRIMARY KEY,
        json TEXT NOT NULL
      )
    `);
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS map_zones (
        id         TEXT PRIMARY KEY,
        source_id  TEXT NOT NULL,
        json       TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);
  }

  /**
   * Per track entry and sync config, what the geo.track upload left: the
   * remote id, the signature last sent, the signature refused (by the
   * server, or for a track that draws no line) with its error, and when.
   * See TrackUploadStore.
   */
  async createTrackUploadsTable(): Promise<void> {
    await this.db.execute(
      "CREATE TABLE IF NOT EXISTS track_uploads (entry_id TEXT NOT NULL, config_id TEXT NOT NULL, remote_id INTEGER, sig TEXT, refused_sig TEXT, error TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (entry_id, config_id))"
    );
  }

  /**
   * The history of the notes' syncs (see SyncHistoryEntry): one row per
   * pull, push, error or restore, with the note's title when written. The
   * JSON columns hold changes (PulledChanges), fields (string[]) and the
   * note before and after a pull or a restore (before_json, after_json).
   */
  async createSyncHistoryTable(): Promise<void> {
    await this.db.execute(
      "CREATE TABLE IF NOT EXISTS sync_history (id TEXT PRIMARY KEY NOT NULL, at TEXT NOT NULL, note_id TEXT NOT NULL, note_title TEXT NOT NULL, note_deleted INTEGER NOT NULL, config_id TEXT, model TEXT, res_id INTEGER, kind TEXT NOT NULL, action TEXT, changes TEXT, fields TEXT, reason TEXT, before_json TEXT, after_json TEXT, source_id TEXT)"
    );
  }

  /** Whether sync_history exists (the 2026121701 migration ran). */
  private async hasSyncHistory(): Promise<boolean> {
    return ((await this.db.query("PRAGMA table_info(sync_history)")).values ?? []).length > 0;
  }

  /**
   * Writes a history row at now (id a new uuid), then prunes: every row
   * past the SYNC_HISTORY_MAX newest (by at, then insertion order) and
   * every row older than SYNC_HISTORY_DAYS before now goes, never the row
   * just written. The rows to drop are picked here and deleted by id, in
   * chunks of 400 bound values. Returns the row as written, or null with
   * nothing written while sync_history does not exist.
   */
  async addSyncHistory(entry: NewSyncHistoryEntry, now: Date = new Date()): Promise<SyncHistoryEntry | null> {
    if (!(await this.hasSyncHistory())) return null;
    const row: SyncHistoryEntry = {
      id: uuidv4(),
      at: now.toISOString(),
      noteId: entry.noteId,
      noteTitle: entry.noteTitle,
      noteDeleted: entry.noteDeleted ?? false,
      configId: entry.configId,
      model: entry.model ?? null,
      resId: entry.resId ?? null,
      kind: entry.kind,
      action: entry.action ?? null,
      changes: entry.changes ?? null,
      fields: entry.fields ?? [],
      reason: entry.reason ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
      sourceId: entry.sourceId ?? null,
    };
    await this.db.run(
      "INSERT INTO sync_history (id, at, note_id, note_title, note_deleted, config_id, model, res_id, kind, action, changes, fields, reason, before_json, after_json, source_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        row.id, row.at, row.noteId, row.noteTitle, row.noteDeleted ? 1 : 0, row.configId, row.model, row.resId,
        row.kind, row.action, row.changes ? JSON.stringify(row.changes) : null, JSON.stringify(row.fields),
        row.reason, row.before ? JSON.stringify(row.before) : null, row.after ? JSON.stringify(row.after) : null,
        row.sourceId,
      ]
    );
    const cutoff = new Date(now.getTime() - SYNC_HISTORY_DAYS * 86_400_000).toISOString();
    const kept: Array<{ id: string; at: string }> =
      (await this.db.query("SELECT id, at FROM sync_history ORDER BY at DESC, rowid DESC")).values ?? [];
    const drop = kept
      .filter((r, i) => r.id !== row.id && (i >= SYNC_HISTORY_MAX || r.at < cutoff))
      .map((r) => r.id);
    for (let i = 0; i < drop.length; i += 400) {
      const chunk = drop.slice(i, i + 400);
      await this.db.run(`DELETE FROM sync_history WHERE id IN (${chunk.map(() => "?").join(", ")})`, chunk);
    }
    return row;
  }

  /**
   * The history rows, newest first (by at, then insertion order), only
   * noteId's when given; none while sync_history does not exist. A JSON
   * column that does not parse reads as null (fields as []).
   */
  async getSyncHistory(noteId?: string): Promise<SyncHistoryEntry[]> {
    if (!(await this.hasSyncHistory())) return [];
    const rows: any[] = noteId === undefined
      ? (await this.db.query("SELECT * FROM sync_history ORDER BY at DESC, rowid DESC")).values ?? []
      : (await this.db.query("SELECT * FROM sync_history WHERE note_id = ? ORDER BY at DESC, rowid DESC", [noteId])).values ?? [];
    return rows.map((r) => this.rowToSyncHistory(r));
  }

  /**
   * Marks the note's history rows « note supprimée » and clears their
   * before/after snapshots; nothing while sync_history does not exist.
   * The row, its kind, record, changes and fields stay, so the history
   * still says what happened; no copy of the note's content outlives
   * « Supprimer » or « Oublier sur ce téléphone », which both reach
   * deleteNote, the caller (under the note's lock, after its rows go).
   * Every SET column is bound to a ?: the test mock pairs SET columns with
   * the first bound values.
   */
  async markSyncHistoryNoteDeleted(noteId: string): Promise<void> {
    if (!(await this.hasSyncHistory())) return;
    await this.db.run(
      "UPDATE sync_history SET note_deleted = ?, before_json = ?, after_json = ? WHERE note_id = ?",
      [1, null, null, noteId]
    );
  }

  /** A sync_history row as a SyncHistoryEntry; see getSyncHistory for the JSON columns. */
  private rowToSyncHistory(r: any): SyncHistoryEntry {
    const json = (raw: unknown): any => {
      if (typeof raw !== "string" || raw === "") return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    };
    const note = (raw: unknown): Note | null => {
      const v = json(raw);
      return v && typeof v === "object" && !Array.isArray(v) && Array.isArray(v.entries) ? v as Note : null;
    };
    const fields = json(r.fields);
    return {
      id: r.id,
      at: r.at,
      noteId: r.note_id,
      noteTitle: r.note_title ?? "",
      noteDeleted: !!Number(r.note_deleted),
      configId: r.config_id ?? null,
      model: r.model ?? null,
      resId: r.res_id === null || r.res_id === undefined ? null : Number(r.res_id),
      kind: r.kind,
      action: r.action ?? null,
      changes: typeof r.changes === "string" && r.changes ? this.parsePulledChanges(r.changes) : null,
      fields: Array.isArray(fields) ? fields.filter((f: unknown) => typeof f === "string") : [],
      reason: r.reason ?? null,
      before: note(r.before_json),
      after: note(r.after_json),
      sourceId: r.source_id ?? null,
    };
  }

  /**
   * The security log (see SecurityLogEntry), with an index on at for the
   * purge and a unique index on dedupe_key, which SQLite lets hold any
   * number of NULLs. detail is the JSON of the entry's own fields.
   */
  async createSecurityLogTable(): Promise<void> {
    await this.db.execute(
      "CREATE TABLE IF NOT EXISTS security_log (id TEXT PRIMARY KEY NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, type TEXT NOT NULL, severity TEXT NOT NULL, dedupe_key TEXT, account TEXT, subnet TEXT, fix_count INTEGER, detail TEXT NOT NULL)"
    );
    await this.db.execute("CREATE INDEX IF NOT EXISTS security_log_at ON security_log (at)");
    await this.db.execute("CREATE UNIQUE INDEX IF NOT EXISTS security_log_dedupe ON security_log (dedupe_key)");
  }

  /** Whether security_log exists (the 2026122201 migration ran). */
  private async hasSecurityLog(): Promise<boolean> {
    return ((await this.db.query("PRAGMA table_info(security_log)")).values ?? []).length > 0;
  }

  /**
   * Writes an entry (id a new uuid) dated e.at capped at now, or now
   * without one. Writes nothing and returns null while security_log does
   * not exist, when that date is older than SECURITY_LOG_DAYS before now,
   * or when an entry already holds e.dedupeKey: the key is looked up
   * before the insert, so a caller that writes one entry at a time never
   * meets the unique index. Does not prune (see pruneSecurityLog).
   */
  async addSecurityLog(e: NewSecurityLogEntry, now: Date): Promise<SecurityLogEntry | null> {
    if (!(await this.hasSecurityLog())) return null;
    const asked = e.at === undefined ? NaN : Date.parse(e.at);
    const atMs = Number.isNaN(asked) ? now.getTime() : Math.min(asked, now.getTime());
    if (atMs < now.getTime() - SECURITY_LOG_DAYS * 86_400_000) return null;
    const dedupeKey = e.dedupeKey ?? null;
    if (dedupeKey !== null) {
      const found = (await this.db.query("SELECT id FROM security_log WHERE dedupe_key = ?", [dedupeKey])).values ?? [];
      if (found.length) return null;
    }
    const row: SecurityLogEntry = {
      id: uuidv4(),
      at: new Date(atMs).toISOString(),
      kind: e.kind,
      type: e.type,
      severity: e.severity,
      dedupeKey,
      account: e.account ?? null,
      subnet: e.subnet ?? null,
      fixCount: e.fixCount ?? null,
      detail: e.detail ?? {},
    };
    await this.db.run(
      "INSERT INTO security_log (id, at, kind, type, severity, dedupe_key, account, subnet, fix_count, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [row.id, row.at, row.kind, row.type, row.severity, row.dedupeKey, row.account, row.subnet, row.fixCount, JSON.stringify(row.detail)]
    );
    return row;
  }

  /** Every entry, newest first (by at, then insertion order); none while security_log does not exist. */
  async getSecurityLog(): Promise<SecurityLogEntry[]> {
    if (!(await this.hasSecurityLog())) return [];
    const rows: Array<Record<string, unknown>> =
      (await this.db.query("SELECT * FROM security_log ORDER BY at DESC, rowid DESC")).values ?? [];
    return rows.map((r) => this.rowToSecurityLog(r));
  }

  /** The entries of one type, newest first; none while security_log does not exist. */
  async getSecurityLogByType(type: string): Promise<SecurityLogEntry[]> {
    if (!(await this.hasSecurityLog())) return [];
    const rows: Array<Record<string, unknown>> =
      (await this.db.query("SELECT * FROM security_log WHERE type = ? ORDER BY at DESC, rowid DESC", [type])).values ?? [];
    return rows.map((r) => this.rowToSecurityLog(r));
  }

  /**
   * Deletes every entry older than SECURITY_LOG_DAYS before now and
   * returns how many went. The rows are picked here and deleted by id, in
   * chunks of 400 bound values.
   */
  async pruneSecurityLog(now: Date): Promise<number> {
    if (!(await this.hasSecurityLog())) return 0;
    const cutoff = new Date(now.getTime() - SECURITY_LOG_DAYS * 86_400_000).toISOString();
    const rows: Array<{ id: string; at: string }> =
      (await this.db.query("SELECT id, at FROM security_log ORDER BY at DESC, rowid DESC")).values ?? [];
    const drop = rows.filter((r) => r.at < cutoff).map((r) => r.id);
    for (let i = 0; i < drop.length; i += 400) {
      const chunk = drop.slice(i, i + 400);
      await this.db.run(`DELETE FROM security_log WHERE id IN (${chunk.map(() => "?").join(", ")})`, chunk);
    }
    return drop.length;
  }

  /** Deletes every entry; nothing while security_log does not exist. */
  async clearSecurityLog(): Promise<void> {
    if (!(await this.hasSecurityLog())) return;
    await this.db.run("DELETE FROM security_log");
  }

  /**
   * The leaf certificate last accepted per server (`https://<host>:<port>`),
   * the reference the security log compares a server's next certificate
   * with. Kept apart from security_log, so clearing the log keeps it.
   */
  async createSecurityTlsSeenTable(): Promise<void> {
    await this.db.execute(
      "CREATE TABLE IF NOT EXISTS security_tls_seen (server TEXT PRIMARY KEY NOT NULL, sha256 TEXT NOT NULL, issuer TEXT, not_after INTEGER, seen_at TEXT NOT NULL)"
    );
  }

  /** The certificate last accepted for `server`; null when none is, or while security_tls_seen does not exist. */
  async getTlsSeen(server: string): Promise<TlsSeen | null> {
    if (!((await this.db.query("PRAGMA table_info(security_tls_seen)")).values ?? []).length) return null;
    const rows: Array<Record<string, unknown>> =
      (await this.db.query("SELECT * FROM security_tls_seen WHERE server = ?", [server])).values ?? [];
    if (!rows.length) return null;
    const r = rows[0];
    return {
      server: String(r.server),
      sha256: String(r.sha256),
      issuer: typeof r.issuer === "string" ? r.issuer : null,
      notAfter: r.not_after === null || r.not_after === undefined ? null : Number(r.not_after),
      seenAt: String(r.seen_at),
    };
  }

  /** Stores `row` as the certificate accepted for its server, replacing the one before. */
  async setTlsSeen(row: TlsSeen): Promise<void> {
    await this.db.run(
      "INSERT OR REPLACE INTO security_tls_seen (server, sha256, issuer, not_after, seen_at) VALUES (?, ?, ?, ?, ?)",
      [row.server, row.sha256, row.issuer, row.notAfter, row.seenAt]
    );
  }

  /** A security_log row as a SecurityLogEntry; a detail that is not a JSON object reads `{}`. */
  private rowToSecurityLog(r: Record<string, unknown>): SecurityLogEntry {
    let detail: Record<string, unknown> = {};
    if (typeof r.detail === "string") {
      try {
        const parsed: unknown = JSON.parse(r.detail);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) detail = parsed as Record<string, unknown>;
      } catch {
        // An unparsable detail reads as empty
      }
    }
    const text = (v: unknown): string | null => (typeof v === "string" ? v : null);
    return {
      id: String(r.id),
      at: String(r.at),
      kind: r.kind as SecurityLogKind,
      type: String(r.type),
      severity: r.severity as SecurityLogSeverity,
      dedupeKey: text(r.dedupe_key),
      account: text(r.account),
      subnet: text(r.subnet),
      fixCount: r.fix_count === null || r.fix_count === undefined ? null : Number(r.fix_count),
      detail,
    };
  }

  // Media library

  /**
   * Tables of the media library (see MediaLibraryStore): the folder roots,
   * the albums and tracks a scan of each root found, and the resume
   * position of each album. Each statement starts with CREATE … IF NOT
   * EXISTS, so a second run changes nothing and keeps the rows.
   */
  async createMediaLibraryTables(): Promise<void> {
    await this.db.execute(`CREATE TABLE IF NOT EXISTS media_roots (
        id         TEXT PRIMARY KEY NOT NULL,
        kind       TEXT NOT NULL,
        uri        TEXT NOT NULL,
        name       TEXT NOT NULL,
        writable   INTEGER NOT NULL DEFAULT 0,
        added_at   TEXT NOT NULL,
        scanned_at TEXT,
        scan_error TEXT
      )`);
    await this.db.execute(`CREATE TABLE IF NOT EXISTS media_albums (
        id          TEXT PRIMARY KEY NOT NULL,
        root_id     TEXT NOT NULL,
        rel_path    TEXT NOT NULL,
        name        TEXT NOT NULL,
        track_count INTEGER NOT NULL,
        audio_count INTEGER NOT NULL,
        video_count INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        artist      TEXT,
        cover_uri   TEXT,
        signature   TEXT NOT NULL,
        search_text TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      )`);
    await this.db.execute(`CREATE TABLE IF NOT EXISTS media_tracks (
        album_id      TEXT NOT NULL,
        file_name     TEXT NOT NULL,
        root_id       TEXT NOT NULL,
        uri           TEXT NOT NULL,
        kind          TEXT NOT NULL,
        mime          TEXT,
        size          INTEGER,
        last_modified INTEGER,
        duration_ms   INTEGER,
        title         TEXT,
        artist        TEXT,
        album         TEXT,
        tags          TEXT NOT NULL DEFAULT 'pending',
        PRIMARY KEY (album_id, file_name)
      )`);
    await this.db.execute(`CREATE TABLE IF NOT EXISTS media_positions (
        album_id    TEXT PRIMARY KEY NOT NULL,
        root_id     TEXT NOT NULL,
        file_name   TEXT NOT NULL,
        position_ms INTEGER NOT NULL,
        updated_at  TEXT NOT NULL
      )`);
    await this.db.execute("CREATE INDEX IF NOT EXISTS media_albums_root ON media_albums (root_id)");
    await this.db.execute("CREATE INDEX IF NOT EXISTS media_tracks_root ON media_tracks (root_id)");
  }

  // NFC transfer history

  /**
   * The history of the NFC transfers (see TransferHistoryStore): one row
   * per transfer that ended, received or sent. CREATE … IF NOT EXISTS: a
   * second run changes nothing and keeps the rows.
   */
  async createNfcTransferHistoryTable(): Promise<void> {
    await this.db.execute(
      "CREATE TABLE IF NOT EXISTS nfc_transfer_history (id TEXT PRIMARY KEY NOT NULL, at TEXT NOT NULL, direction TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, link TEXT NOT NULL, outcome TEXT NOT NULL, reason TEXT, uri TEXT, gallery_note_id TEXT)"
    );
  }

  // Tags

  async createTagsTable(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS tags (
        id        TEXT PRIMARY KEY NOT NULL,
        name      TEXT NOT NULL,
        color     TEXT NOT NULL DEFAULT '#6b7280',
        parent_id TEXT
      )
    `);
  }

  /**
   * Creates the NFC tool tables: saved card templates and the read history.
   * Records are stored as the JSON of their wire form (base64 fields);
   * timestamps are ISO-8601 strings.
   */
  async createNfcTables(): Promise<void> {
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS nfc_templates (
        id           TEXT PRIMARY KEY NOT NULL,
        name         TEXT NOT NULL,
        records_json TEXT NOT NULL,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      )
    `);
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS nfc_reads (
        id           TEXT PRIMARY KEY NOT NULL,
        read_at      TEXT NOT NULL,
        uid          TEXT NOT NULL,
        chip         TEXT NOT NULL,
        records_json TEXT NOT NULL
      )
    `);
  }

  /**
   * Adds the card columns to the NFC tool tables, each only when PRAGMA
   * table_info does not list it: the medium of a template or a read
   * ('nfc' | 'qr'), the origin of a read ('read' | 'made') and whether its
   * secrets were masked (0 | 1). Their defaults make existing rows NFC
   * reads, not masked; no row is rewritten.
   */
  async addCardMediumColumns(): Promise<void> {
    const columns: [string, string, string][] = [
      ["nfc_templates", "medium", "TEXT NOT NULL DEFAULT 'nfc'"],
      ["nfc_reads",     "medium", "TEXT NOT NULL DEFAULT 'nfc'"],
      ["nfc_reads",     "origin", "TEXT NOT NULL DEFAULT 'read'"],
      ["nfc_reads",     "masked", "INTEGER NOT NULL DEFAULT 0"],
    ];
    for (const [table, col, def] of columns) {
      const existing = await this.db.query(`PRAGMA table_info(${table})`);
      const existingNames = (existing.values ?? []).map((r: any) => r.name as string);
      if (!existingNames.includes(col)) {
        await this.db.execute(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
      }
    }
  }

  async getAllTags(): Promise<Tag[]> {
    const result = await this.db.query("SELECT * FROM tags ORDER BY name");
    return (result.values ?? []).map((row: any) => this.rowToTag(row));
  }

  async getTagById(id: string): Promise<Tag | null> {
    const result = await this.db.query("SELECT * FROM tags WHERE id = ?", [id]);
    const row = result.values?.[0];
    return row ? this.rowToTag(row) : null;
  }

  async addTag(tag: Tag): Promise<void> {
    await this.db.run(
      "INSERT INTO tags (id, name, color, parent_id) VALUES (?, ?, ?, ?)",
      [tag.id, tag.name, tag.color, tag.parentId ?? null]
    );
  }

  async updateTag(id: string, tag: Tag): Promise<void> {
    await this.db.run(
      "UPDATE tags SET name = ?, color = ?, parent_id = ? WHERE id = ?",
      [tag.name, tag.color, tag.parentId ?? null, id]
    );
  }

  async deleteTag(id: string): Promise<void> {
    await this.db.run("DELETE FROM tags WHERE id = ?", [id]);
  }

  private rowToTag(row: any): Tag {
    return {
      id: row.id,
      name: row.name,
      color: row.color ?? "#6b7280",
      parentId: row.parent_id ?? undefined,
    };
  }

  private rowToNote(row: any): Note {
    return {
      id: row.id,
      title: row.title,
      date: row.date ?? undefined,
      done: row.done === 1 || row.done === true,
      archived: row.archived === 1 || row.archived === true,
      pinned: row.pinned === 1 || row.pinned === true,
      priority: row.priority != null ? (row.priority as 1 | 2 | 3 | 4) : undefined,
      tags: typeof row.tags === "string" ? JSON.parse(row.tags) : row.tags,
      entries:
        typeof row.entries === "string"
          ? JSON.parse(row.entries)
          : row.entries,
    };
  }
}
