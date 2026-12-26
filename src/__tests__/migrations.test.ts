import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ISQLiteDBConnection } from "@capacitor-community/sqlite";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";

import { addNotePriority } from "../services/migrations/addNotePriority";
import { addReminderCreatedAt } from "../services/migrations/addReminderCreatedAt";
import { addProcessesTable } from "../services/migrations/addProcessesTable";
import { addProcessDebugLogColumn }
    from "../services/migrations/addProcessDebugLogColumn";
import { addProcessResultColumn }
    from "../services/migrations/addProcessResultColumn";
import { addEditableReposTable }
    from "../services/migrations/addEditableReposTable";
import { addOdooVersionToApplications }
    from "../services/migrations/addOdooVersionToApplications";
import { addNtfyTokenColumn }
    from "../services/migrations/addNtfyTokenColumn";
import { addApplicationSyncFields }
    from "../services/migrations/addApplicationSyncFields";
import { addNfcTables } from "../services/migrations/addNfcTables";
import { addSyncColumns } from "../services/migrations/addSyncColumns";
import { addSyncConfigId } from "../services/migrations/addSyncConfigId";
import { addSyncPerServerStatus }
    from "../services/migrations/addSyncPerServerStatus";
import { addSelectedSyncConfigIds }
    from "../services/migrations/addSelectedSyncConfigIds";
import { addChatTables } from "../services/migrations/addChatTables";
import { addChatLot2Columns } from "../services/migrations/addChatLot2Columns";
import { addChatCreateFailed } from "../services/migrations/addChatCreateFailed";
import { addChatLeftUnsent } from "../services/migrations/addChatLeftUnsent";
import { addChatAttachments } from "../services/migrations/addChatAttachments";
import { addChatDrafts } from "../services/migrations/addChatDrafts";
import { addChatDraftOrigin } from "../services/migrations/addChatDraftOrigin";
import { addChatActions } from "../services/migrations/addChatActions";
import { addChatDraftModes } from "../services/migrations/addChatDraftModes";
import { addChatMessageSearch } from "../services/migrations/addChatMessageSearch";
import { addChatMailbox } from "../services/migrations/addChatMailbox";
import { addChatOnTop } from "../services/migrations/addChatOnTop";
import { addChatRecordThreads } from "../services/migrations/addChatRecordThreads";
import { addChatProfiles } from "../services/migrations/addChatProfiles";
import { addChatAvatars } from "../services/migrations/addChatAvatars";
import { addChatPush } from "../services/migrations/addChatPush";
import { addChatPushPrefs } from "../services/migrations/addChatPushPrefs";
import { APP_MIGRATIONS } from "../services/migrations";
import { DatabaseService } from "../services/databaseService";
import { addApplicationPairingColumns }
    from "../services/migrations/addApplicationPairingColumns";
import { addCardMedium } from "../services/migrations/addCardMedium";
import { addMapTables } from "../services/migrations/addMapTables";
import { addTrackUploadsTable } from "../services/migrations/addTrackUploadsTable";
import { addNoteSyncStopped } from "../services/migrations/addNoteSyncStopped";
import { addNotePulledChanges } from "../services/migrations/addNotePulledChanges";
import { addSyncHistoryTable } from "../services/migrations/addSyncHistoryTable";
import { enableApplicationAutoSync } from "../services/migrations/enableApplicationAutoSync";
import { addApplicationServerSync } from "../services/migrations/addApplicationServerSync";
import { addNoteDates } from "../services/migrations/addNoteDates";
import { addSecurityLogTable } from "../services/migrations/addSecurityLogTable";
import { addSecurityTlsSeenTable } from "../services/migrations/addSecurityTlsSeenTable";
import { addMediaLibraryTables } from "../services/migrations/addMediaLibraryTables";
import { addNfcTransferHistoryTable } from "../services/migrations/addNfcTransferHistoryTable";
import { encryptExistingCredentials } from "../services/migrations/encryptExistingCredentials";
import { runMigrations } from "../services/migrationService";

// Each migration is a thin wrapper that delegates to one DatabaseService
// method and returns { counts: {} }. The contract under test is that
// (a) the right db method is called, (b) once, (c) the result shape is
// consistent. Errors in db.* should propagate (not be swallowed).

const cases: Array<{
    name: string;
    migration: (db: any) => Promise<unknown>;
    method: string;
}> = [
    { name: "addNotePriority",            migration: addNotePriority,            method: "addPriorityToNotes" },
    { name: "addReminderCreatedAt",       migration: addReminderCreatedAt,       method: "addCreatedAtToReminders" },
    { name: "addProcessesTable",          migration: addProcessesTable,          method: "createProcessesTable" },
    { name: "addProcessDebugLogColumn",   migration: addProcessDebugLogColumn,   method: "addDebugLogColumnToProcesses" },
    { name: "addProcessResultColumn",     migration: addProcessResultColumn,     method: "addResultColumnToProcesses" },
    { name: "addEditableReposTable",      migration: addEditableReposTable,      method: "createEditableReposTable" },
    { name: "addOdooVersionToApplications",
                                          migration: addOdooVersionToApplications,
                                          method: "addOdooVersionToApplications" },
    { name: "addNtfyTokenColumn",         migration: addNtfyTokenColumn,         method: "addNtfyTokenColumn" },
    { name: "addApplicationSyncFields",   migration: addApplicationSyncFields,   method: "addSyncFieldsToApplications" },
    { name: "addNfcTables",              migration: addNfcTables,              method: "createNfcTables" },
    { name: "addSyncColumns",             migration: addSyncColumns,             method: "addSyncColumnsToNotes" },
    { name: "addSyncConfigId",            migration: addSyncConfigId,            method: "addSyncConfigIdColumn" },
    { name: "addSyncPerServerStatus",     migration: addSyncPerServerStatus,     method: "addSyncPerServerStatusColumn" },
    { name: "addSelectedSyncConfigIds",   migration: addSelectedSyncConfigIds,   method: "addSelectedSyncConfigIdsColumn" },
    { name: "addChatTables",             migration: addChatTables,             method: "createChatTables" },
    { name: "addChatLot2Columns",       migration: addChatLot2Columns,       method: "addChatLot2Columns" },
    { name: "addChatCreateFailed",      migration: addChatCreateFailed,      method: "addChatLot2Columns" },
    { name: "addChatLeftUnsent",        migration: addChatLeftUnsent,        method: "addChatLeftUnsent" },
    { name: "addChatAttachments",      migration: addChatAttachments,      method: "addChatAttachments" },
    { name: "addChatDrafts",           migration: addChatDrafts,           method: "addChatDrafts" },
    { name: "addChatDraftOrigin",      migration: addChatDraftOrigin,      method: "addChatDraftOrigin" },
    { name: "addChatActions",          migration: addChatActions,          method: "addChatActions" },
    { name: "addChatDraftModes",       migration: addChatDraftModes,       method: "addChatDraftModes" },
    { name: "addChatMessageSearch",    migration: addChatMessageSearch,    method: "addChatMessageSearch" },
    { name: "addChatMailbox",          migration: addChatMailbox,          method: "addChatMailbox" },
    { name: "addChatOnTop",            migration: addChatOnTop,            method: "addChatOnTop" },
    { name: "addChatRecordThreads",    migration: addChatRecordThreads,    method: "addChatRecordThreads" },
    { name: "addChatAvatars",          migration: addChatAvatars,          method: "addChatAvatars" },
    { name: "addChatPush",             migration: addChatPush,             method: "addChatPush" },
    { name: "addChatPushPrefs",        migration: addChatPushPrefs,        method: "addChatPushPrefs" },
    { name: "addChatProfiles",         migration: addChatProfiles,         method: "addChatProfiles" },
    { name: "addApplicationPairingColumns",
                                          migration: addApplicationPairingColumns,
                                          method: "addPairingColumnsToApplications" },
    { name: "addCardMedium",             migration: addCardMedium,             method: "addCardMediumColumns" },
    { name: "addMapTables",               migration: addMapTables,               method: "createMapTables" },
    { name: "addTrackUploadsTable",       migration: addTrackUploadsTable,       method: "createTrackUploadsTable" },
    { name: "addNotePulledChanges",       migration: addNotePulledChanges,       method: "addNotePulledChangesColumn" },
    { name: "addSyncHistoryTable",        migration: addSyncHistoryTable,        method: "createSyncHistoryTable" },
    { name: "enableApplicationAutoSync",  migration: enableApplicationAutoSync,  method: "enableAutoSyncByDefault" },
    { name: "addApplicationServerSync",   migration: addApplicationServerSync,   method: "addServerSyncColumnsToApplications" },
    { name: "addNoteDates",               migration: addNoteDates,               method: "addDatesToNotes" },
    { name: "addSecurityLogTable",        migration: addSecurityLogTable,        method: "createSecurityLogTable" },
    { name: "addSecurityTlsSeenTable",    migration: addSecurityTlsSeenTable,    method: "createSecurityTlsSeenTable" },
    { name: "addMediaLibraryTables",      migration: addMediaLibraryTables,      method: "createMediaLibraryTables" },
    { name: "addNfcTransferHistoryTable", migration: addNfcTransferHistoryTable, method: "createNfcTransferHistoryTable" },
];

describe("schema migrations (one-method wrappers)", () => {
    for (const { name, migration, method } of cases) {
        describe(name, () => {
            it(`calls db.${method}() exactly once and returns { counts: {} }`, async () => {
                const db: any = { [method]: vi.fn().mockResolvedValue(undefined) };
                const r = await migration(db);
                expect(db[method]).toHaveBeenCalledTimes(1);
                expect(r).toEqual({ counts: {} });
            });

            it("propagates db errors instead of swallowing them", async () => {
                const db: any = {
                    [method]: vi.fn().mockRejectedValue(new Error("boom")),
                };
                await expect(migration(db)).rejects.toThrow(/boom/);
            });
        });
    }
});

describe("2026122101 note dates", () => {
    it("follows 2026122002 and adds the two date columns, twice without loss", async () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026122101) - 1]).toBe(2026122002);
        expect(new Set(versions).size).toBe(versions.length);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026122101)!;
        expect(migration.description).toBe("Notes : dates de création et de modification");
        SecureStoragePlugin._store.clear();
        const db = new DatabaseService();
        await db.initialize();
        await db.rawRun("INSERT INTO notes (id, title, tags, entries) VALUES (?, ?, ?, ?)", ["old", "Old", "[]", "[]"]);
        await migration.run(db);
        await migration.run(db);
        const cols = (await db.rawQuery("PRAGMA table_info(notes)")).map((c: any) => c.name);
        expect(cols.filter((c: string) => c === "created_at" || c === "modified_at")).toEqual(["created_at", "modified_at"]);
        expect(await db.getNoteDates("old")).toEqual({ createdAt: null, modifiedAt: null });
    });
});

describe("2026122201 security log", () => {
    it("follows 2026122101 and creates security_log, twice without loss", async () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026122201) - 1]).toBe(2026122101);
        expect(new Set(versions).size).toBe(versions.length);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026122201)!;
        expect(migration.run).toBe(addSecurityLogTable);
        expect(migration.description).toBe("Table security_log du journal de sécurité");
        SecureStoragePlugin._store.clear();
        const db = new DatabaseService();
        await db.initialize();
        await migration.run(db);
        const written = await db.addSecurityLog({ kind: "scan", type: "scan_phone", severity: "info" }, new Date());
        await migration.run(db);
        expect((await db.getSecurityLog()).map((e) => e.id)).toEqual([written!.id]);
        const cols = (await db.rawQuery("PRAGMA table_info(security_log)")).map((c: { name: string }) => c.name);
        expect(cols).toEqual(["id", "at", "kind", "type", "severity", "dedupe_key", "account", "subnet", "fix_count", "detail"]);
    });
});

describe("2026122202 last seen certificates", () => {
    it("follows 2026122201, and creates security_tls_seen, twice without loss", async () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026122202) + 1]).toBe(2026122203);
        expect(versions[versions.indexOf(2026122202) - 1]).toBe(2026122201);
        expect(new Set(versions).size).toBe(versions.length);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026122202)!;
        expect(migration.run).toBe(addSecurityTlsSeenTable);
        expect(migration.description).toBe("Table security_tls_seen : dernier certificat vu par serveur");
        SecureStoragePlugin._store.clear();
        const db = new DatabaseService();
        await db.initialize();
        await migration.run(db);
        const pin = { server: "https://erp.example.com:443", sha256: "ab12", issuer: "Example CA", notAfter: 1_800_000_000_000, seenAt: "2026-12-22T00:00:00.000Z" };
        await db.setTlsSeen(pin);
        await migration.run(db);
        expect(await db.getTlsSeen("https://erp.example.com:443")).toEqual(pin);
        const cols = (await db.rawQuery("PRAGMA table_info(security_tls_seen)")).map((c: { name: string }) => c.name);
        expect(cols).toEqual(["server", "sha256", "issuer", "not_after", "seen_at"]);
    });
});

describe("2026122203 media library", () => {
    it("follows 2026122202, and runs twice without loss", async () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026122203) - 1]).toBe(2026122202);
        expect(new Set(versions).size).toBe(versions.length);
        expect([...versions].sort((a, b) => a - b)).toEqual(versions);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026122203)!;
        expect(migration.description).toBe("Bibliothèque média : racines, albums, pistes et positions de reprise");
        expect(migration.run).toBe(addMediaLibraryTables);
        SecureStoragePlugin._store.clear();
        const db = new DatabaseService();
        await db.initialize();
        await migration.run(db);
        await db.rawRun(
            "INSERT INTO media_roots (id, kind, uri, name, writable, added_at) VALUES (?, ?, ?, ?, ?, ?)",
            ["phone", "mediastore", "mediastore:external", "Phone", 0, "2026-01-01T00:00:00.000Z"]);
        const raw: ISQLiteDBConnection = db["db"];
        const execute = vi.spyOn(raw, "execute");
        await migration.run(db);
        const statements = execute.mock.calls.map((c) => c[0]);
        execute.mockRestore();
        expect(statements).toHaveLength(6);
        for (const sql of statements) expect(sql).toMatch(/^CREATE (TABLE|INDEX) IF NOT EXISTS /);
        expect((await db.rawQuery("SELECT * FROM media_roots WHERE id = ?", ["phone"])).length).toBe(1);
    });
});

describe("2026103001 push preferences", () => {
    let db: DatabaseService;
    const migration = () => APP_MIGRATIONS.find((m) => m.version === 2026103001)!;
    const colsOf = async (t: string) => (await db.rawQuery(`PRAGMA table_info(${t})`)).map((c) => c.name);
    const PUSH_PREFS = ["phone_filter", "inbox_notify", "inbox_mentions", "quiet_on", "quiet_from", "quiet_to"];
    const SOURCE_PREFS = ["channel_notifications", "channel_notifications_at"];

    beforeEach(async () => {
        SecureStoragePlugin._store.clear();
        db = new DatabaseService();
        await db.initialize();
    });

    it("2026103001 adds the push preference columns with their defaults", async () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026103001) - 1]).toBe(2026102801);
        expect(versions[versions.indexOf(2026103001) + 1]).toBe(2026120601);
        expect(migration().description).toBe("Clavardage : préférences de notification");
        // The tables as migration 2026102801 and the chat tables before it left them
        const raw: ISQLiteDBConnection = (db as any).db;
        await raw.execute(`CREATE TABLE IF NOT EXISTS chat_push (
            config_id TEXT PRIMARY KEY NOT NULL, ntfy_url TEXT, odoo_ntfy_url TEXT, prefix TEXT, topic TEXT,
            endpoint TEXT, p256dh TEXT, auth TEXT, vapid_key TEXT, registered_at TEXT,
            stale_endpoints TEXT NOT NULL DEFAULT '[]', lock_screen TEXT NOT NULL DEFAULT 'hidden_locked')`);
        await raw.execute("CREATE TABLE IF NOT EXISTS chat_sources (config_id TEXT PRIMARY KEY NOT NULL, notification_type TEXT)");
        await db.rawRun("INSERT INTO chat_push (config_id, stale_endpoints, lock_screen) VALUES (?, ?, ?)", ["c", "[]", "never"]);
        await db.rawRun("INSERT INTO chat_sources (config_id) VALUES (?)", ["c"]);
        const execute = vi.spyOn(raw, "execute");
        await migration().run(db);
        // The mock's PRAGMA lists names only: the definitions are read from the statements run
        expect(execute.mock.calls.map((c) => c[0]).filter((sql: string) => sql.includes("chat_push"))).toEqual([
            "ALTER TABLE chat_push ADD COLUMN phone_filter TEXT NOT NULL DEFAULT 'all'",
            "ALTER TABLE chat_push ADD COLUMN inbox_notify INTEGER NOT NULL DEFAULT 1",
            "ALTER TABLE chat_push ADD COLUMN inbox_mentions INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE chat_push ADD COLUMN quiet_on INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE chat_push ADD COLUMN quiet_from INTEGER NOT NULL DEFAULT 1320",
            "ALTER TABLE chat_push ADD COLUMN quiet_to INTEGER NOT NULL DEFAULT 420",
        ]);
        execute.mockRestore();
        expect(await colsOf("chat_push")).toEqual(expect.arrayContaining(PUSH_PREFS));
        expect(await colsOf("chat_sources")).toEqual(expect.arrayContaining(SOURCE_PREFS));
        // The values stored in the row, not the repository's fallbacks
        expect((await db.rawQuery(`SELECT lock_screen, ${PUSH_PREFS.join(", ")} FROM chat_push`))[0]).toEqual({
            lock_screen: "never", phone_filter: "all", inbox_notify: 1, inbox_mentions: 0, quiet_on: 0, quiet_from: 1320, quiet_to: 420,
        });
        expect((await db.rawQuery("SELECT channel_notifications, channel_notifications_at FROM chat_sources"))[0])
            .toEqual({ channel_notifications: null, channel_notifications_at: null });
        // A second run changes nothing
        const before = [await colsOf("chat_push"), await colsOf("chat_sources")];
        await migration().run(db);
        expect([await colsOf("chat_push"), await colsOf("chat_sources")]).toEqual(before);
    });

    it("is idempotent on a database that has them, and adds no table to one without the chat", async () => {
        await migration().run(db);
        expect(await colsOf("chat_push")).toEqual([]);
        expect(await colsOf("chat_sources")).toEqual([]);
        await db.createChatTables();
        const fresh = [await colsOf("chat_push"), await colsOf("chat_sources")];
        expect(fresh[0]).toEqual(expect.arrayContaining(PUSH_PREFS));
        expect(fresh[1]).toEqual(expect.arrayContaining(SOURCE_PREFS));
        await migration().run(db);
        expect([await colsOf("chat_push"), await colsOf("chat_sources")]).toEqual(fresh);
    });
});

describe("addNfcTables on a real database", () => {
    it("creates both tables", async () => {
        const db = new DatabaseService();
        await db.initialize();
        await addNfcTables(db);
        for (const table of ["nfc_templates", "nfc_reads"]) {
            const cols = (await db.rawQuery(`PRAGMA table_info(${table})`)).map(
                (c: any) => c.name,
            );
            expect(cols).toContain("records_json");
        }
    });

    it("2026120701 follows 2026120601 and runs twice without loss", async () => {
        SecureStoragePlugin._store.clear();
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026120701) - 1]).toBe(2026120601);
        expect(new Set(versions).size).toBe(versions.length);
        expect([...versions].sort((a, b) => a - b)).toEqual(versions);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026120701)!;
        expect(migration.run).toBe(addNfcTables);
        const db = new DatabaseService();
        await db.initialize();
        await migration.run(db);
        await db.rawRun(
            "INSERT INTO nfc_reads (id, read_at, uid, chip, records_json) VALUES (?, ?, ?, ?, ?)",
            ["r1", "2026-01-01T00:00:00Z", "04A1", "NTAG215", "[]"],
        );
        // A database that already holds the tables, from a build that
        // created them under another version, runs it again
        const raw = (db as any).db;
        const execute = vi.spyOn(raw, "execute");
        await migration.run(db);
        // The mock never drops a table: the statements prove the replay is safe
        expect(execute).toHaveBeenCalledTimes(2);
        for (const [sql] of execute.mock.calls) {
            expect(String(sql).trim()).toMatch(/^CREATE TABLE IF NOT EXISTS /);
        }
        execute.mockRestore();
        expect(await db.rawQuery("SELECT id FROM nfc_reads")).toEqual([{ id: "r1" }]);
    });
});

describe("addCardMedium on a real database", () => {
    it("2026121102 follows the previous last migration and runs twice", async () => {
        SecureStoragePlugin._store.clear();
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026121102) + 1]).toBe(2026121201);
        expect(versions[versions.indexOf(2026121102) - 1]).toBe(2026121101);
        expect(new Set(versions).size).toBe(versions.length);
        expect([...versions].sort((a, b) => a - b)).toEqual(versions);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026121102)!;
        expect(migration.run).toBe(addCardMedium);
        expect(migration.description).toBe("Cartes : support NFC/QR, origine et masquage de l'historique");

        const db = new DatabaseService();
        await db.initialize();
        await addNfcTables(db);
        // Rows with addNfcTables' columns only, as a database before the migration holds them
        await db.rawRun(
            "INSERT INTO nfc_reads (id, read_at, uid, chip, records_json) VALUES (?, ?, ?, ?, ?)",
            ["r1", "2026-01-01T00:00:00Z", "04A1", "NTAG215", "[]"],
        );
        await db.rawRun(
            "INSERT INTO nfc_templates (id, name, records_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            ["t1", "Badge", "[]", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"],
        );
        const raw = (db as any).db;
        const execute = vi.spyOn(raw, "execute");
        await migration.run(db);
        // The mock's PRAGMA lists names only: the definitions are read from the statements run
        expect(execute.mock.calls.map((c) => c[0])).toEqual([
            "ALTER TABLE nfc_templates ADD COLUMN medium TEXT NOT NULL DEFAULT 'nfc'",
            "ALTER TABLE nfc_reads ADD COLUMN medium TEXT NOT NULL DEFAULT 'nfc'",
            "ALTER TABLE nfc_reads ADD COLUMN origin TEXT NOT NULL DEFAULT 'read'",
            "ALTER TABLE nfc_reads ADD COLUMN masked INTEGER NOT NULL DEFAULT 0",
        ]);
        execute.mockClear();
        await expect(migration.run(db)).resolves.toEqual({ counts: {} });
        expect(execute).not.toHaveBeenCalled();
        execute.mockRestore();

        expect(await db.rawQuery("SELECT id, medium, origin, masked FROM nfc_reads")).toEqual([
            { id: "r1", medium: "nfc", origin: "read", masked: 0 },
        ]);
        expect(await db.rawQuery("SELECT id, medium FROM nfc_templates")).toEqual([
            { id: "t1", medium: "nfc" },
        ]);
    });
});

describe("addMapTables in the app's migrations", () => {
    it("2026121201 is followed by 2026121401, after 2026121102", () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026121201) + 1]).toBe(2026121401);
        expect(versions[versions.indexOf(2026121201) - 1]).toBe(2026121102);
        expect(new Set(versions).size).toBe(versions.length);
        expect([...versions].sort((a, b) => a - b)).toEqual(versions);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026121201)!;
        expect(migration.run).toBe(addMapTables);
        expect(migration.description).toBe("Tables track_points, map_sources, map_zones des cartes");
    });
});

describe("addTrackUploadsTable in the app's migrations", () => {
    it("2026121401 is followed by 2026121501, after 2026121201", () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026121401) + 1]).toBe(2026121501);
        expect(versions[versions.indexOf(2026121401) - 1]).toBe(2026121201);
        expect(new Set(versions).size).toBe(versions.length);
        expect([...versions].sort((a, b) => a - b)).toEqual(versions);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026121401)!;
        expect(migration.run).toBe(addTrackUploadsTable);
        expect(migration.description).toBe("Table track_uploads des traces envoyées à Odoo");
    });
});

describe("addNoteSyncStopped in the app's migrations", () => {
    it("2026121501 is followed by 2026121502, after 2026121401", () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026121501) + 1]).toBe(2026121502);
        expect(versions[versions.indexOf(2026121501) - 1]).toBe(2026121401);
        expect(new Set(versions).size).toBe(versions.length);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026121501)!;
        expect(migration.run).toBe(addNoteSyncStopped);
        expect(migration.description).toBe("Colonne sync_stopped des notes (synchro arrêtée)");
    });
});

describe("addNotePulledChanges in the app's migrations", () => {
    it("2026121502 is followed by a later one, after 2026121501", () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026121502) + 1]).toBeGreaterThan(2026121502);
        expect(versions[versions.indexOf(2026121502) - 1]).toBe(2026121501);
        expect(new Set(versions).size).toBe(versions.length);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026121502)!;
        expect(migration.run).toBe(addNotePulledChanges);
        expect(migration.description).toBe("Colonne pulled_changes des notes (changements ramenés d'Odoo)");
    });
});

describe("addSyncHistoryTable in the app's migrations", () => {
    it("2026121701 is followed by a later one, after 2026121502", () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026121701) + 1]).toBeGreaterThan(2026121701);
        expect(versions[versions.indexOf(2026121701) - 1]).toBe(2026121502);
        expect(new Set(versions).size).toBe(versions.length);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026121701)!;
        expect(migration.run).toBe(addSyncHistoryTable);
        expect(migration.description).toBe("Table sync_history de l'historique des synchros");
    });
});

describe("enableApplicationAutoSync in the app's migrations", () => {
    it("2026122001 is followed by a later one, after 2026121701", () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026122001) + 1]).toBeGreaterThan(2026122001);
        expect(versions[versions.indexOf(2026122001) - 1]).toBe(2026121701);
        expect(new Set(versions).size).toBe(versions.length);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026122001)!;
        expect(migration.run).toBe(enableApplicationAutoSync);
        expect(migration.description).toBe(
            "Synchro automatique activée par défaut ; un réglage qui diffère de l'ancien défaut est gardé",
        );
    });
});

describe("addApplicationServerSync in the app's migrations", () => {
    it("2026122002 is followed by 2026122101, above every other before it", () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.indexOf(2026122002) + 1]).toBe(2026122101);
        for (const v of versions.slice(0, versions.indexOf(2026122002))) expect(v).toBeLessThan(2026122002);
        expect(new Set(versions).size).toBe(versions.length);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026122002)!;
        expect(migration.run).toBe(addApplicationServerSync);
        expect(migration.description).toBe(
            "Colonnes server_auto_sync et server_poll_interval_minutes : les réglages de synchro reçus d'Odoo",
        );
    });
});

describe("encryptExistingCredentials counts", () => {
    beforeEach(() => {
        SecureStoragePlugin._store.clear();
    });

    // Rows as the database holds them before the migration: one plaintext value per table, the rest empty or encrypted
    const stubRows = (db: DatabaseService) => {
        vi.spyOn(db, "rawQuery").mockImplementation(async (sql: string) =>
            sql.includes("FROM applications")
                ? [{ url: "https://odoo.example.test", username: "user", password: "plain", ntfy_token: "" }]
                : [{ host: "host.example.test", username: "user", password: "enc:iv:ct",
                     private_key: "plain-key", passphrase: "" }],
        );
        return vi.spyOn(db, "rawRun").mockResolvedValue(1);
    };

    it("returns an entity count: plaintext values migrated, empty or encrypted ones skipped", async () => {
        const db = new DatabaseService();
        const rawRun = stubRows(db);
        const result = await encryptExistingCredentials(db);
        expect(result.counts.encrypted).toEqual({ migrated: 2, skipped: 3 });
        expect(rawRun).toHaveBeenCalledTimes(2);
    });

    it("prints numbers in the migration summary", async () => {
        const db = new DatabaseService();
        // runMigrations writes its history rows in the database
        await db.initialize();
        stubRows(db);
        const info = vi.spyOn(console, "info").mockImplementation(() => {});
        const summaries: string[] = [];
        await runMigrations(db, [{ version: 1, run: encryptExistingCredentials }], (s) => summaries.push(s));
        info.mockRestore();
        expect(summaries).toHaveLength(1);
        expect(summaries[0]).toContain("encrypted : 2 migrée(s), 3 ignorée(s)");
        expect(summaries[0]).not.toContain("undefined");
    });
});
