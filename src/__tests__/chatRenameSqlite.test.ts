import { describe, it, expect, beforeEach, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { DatabaseService } from "../services/databaseService";

/**
 * renameChatRows on a real SQLite (node:sqlite), not the in-memory mock:
 * the statements are parsed and run by SQLite itself, with the FTS5
 * search index and its triggers, and executeSet runs in a transaction
 * that a failing statement rolls back, as the plugin's executeSet does.
 */
function sqlite(): any {
  const d = new DatabaseSync(":memory:");
  const run = (sql: string, values: any[] = []) => {
    const r = d.prepare(sql).run(...values);
    return { changes: { changes: Number(r.changes) } };
  };
  return {
    raw: d,
    execute: async (sql: string) => { d.exec(sql); return { changes: { changes: 0 } }; },
    query: async (sql: string, values: any[] = []) => ({ values: d.prepare(sql).all(...values) }),
    run: async (sql: string, values: any[] = []) => run(sql, values),
    executeSet: async (set: { statement: string; values?: any[] }[]) => {
      d.exec("BEGIN");
      try {
        let changes = 0;
        for (const s of set) changes += run(s.statement, s.values ?? []).changes.changes;
        d.exec("COMMIT");
        return { changes: { changes } };
      } catch (e) {
        d.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

const A = "https://odoo.example.test|alice|db1";
const B = "https://ODOO.example.test/|alice|db1";

function message(configId: string, uuid: string, text: string): any[] {
  return [`${configId}#u:${uuid}`, configId, 7, uuid, text, "2026-10-25 10:00:00", "comment", "sent", text];
}

describe("renameChatRows on SQLite", () => {
  let svc: DatabaseService;
  let db: any;

  const insertMessage = (row: any[]) => db.raw.prepare(
    "INSERT INTO chat_messages (id, config_id, channel_id, client_uuid, body, date, message_type, status, search_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(...row);
  const rows = (table: string, configId: string) =>
    db.raw.prepare(`SELECT * FROM ${table} WHERE config_id = ? ORDER BY 1`).all(configId);
  const found = (term: string) =>
    db.raw.prepare("SELECT m.id FROM chat_search_fts f JOIN chat_messages m ON m.rowid = f.rowid WHERE chat_search_fts MATCH ? ORDER BY m.id").all(term).map((r: any) => r.id);
  const indexIsSound = () =>
    expect(() => db.raw.exec("INSERT INTO chat_search_fts(chat_search_fts, rank) VALUES ('integrity-check', 1)")).not.toThrow();

  beforeEach(async () => {
    svc = new DatabaseService();
    db = sqlite();
    (svc as any).db = db;
    await svc.createChatTables();
    expect(await svc.chatSearchEngine()).toBe("fts5");
    insertMessage(message(A, "u1", "budget review"));
    insertMessage(message(A, "u2", "lunch plans"));
    db.raw.prepare("INSERT INTO chat_sources (config_id, last_bus_id, is_system, module_state, inbox_counter) VALUES (?, 41, 0, 'installed', 2)").run(A);
  });

  it("moves the keys, the config id and the search index in one go", async () => {
    await (svc as any).renameChatRows(A, B);
    expect(rows("chat_messages", A)).toEqual([]);
    expect(rows("chat_messages", B).map((r: any) => r.id)).toEqual([`${B}#u:u1`, `${B}#u:u2`]);
    expect(rows("chat_sources", B)).toHaveLength(1);
    expect(rows("chat_sources", B)[0].last_bus_id).toBe(41);
    expect(found("budget")).toEqual([`${B}#u:u1`]);
    indexIsSound();
  });

  it("a row the new id already holds gives way to the moved one, out of the index too", async () => {
    insertMessage(message(B, "u1", "stale words"));
    insertMessage(message(B, "u9", "kept words"));
    db.raw.prepare("INSERT INTO chat_sources (config_id, last_bus_id, is_system, module_state, inbox_counter) VALUES (?, 3, 0, 'installed', 0)").run(B);
    await (svc as any).renameChatRows(A, B);
    expect(rows("chat_messages", B).map((r: any) => [r.id, r.body])).toEqual([
      [`${B}#u:u1`, "budget review"], [`${B}#u:u2`, "lunch plans"], [`${B}#u:u9`, "kept words"],
    ]);
    expect(rows("chat_sources", B).map((r: any) => r.last_bus_id)).toEqual([41]);
    expect(found("stale")).toEqual([]);
    expect(found("kept")).toEqual([`${B}#u:u9`]);
    indexIsSound();
  });

  it("a failing table leaves every row under the old id", async () => {
    db.raw.exec("CREATE TRIGGER block_push BEFORE UPDATE ON chat_push BEGIN SELECT RAISE(ABORT, 'disk'); END");
    db.raw.prepare("INSERT INTO chat_push (config_id) VALUES (?)").run(A);
    await expect((svc as any).renameChatRows(A, B)).rejects.toThrow("disk");
    expect(rows("chat_messages", A)).toHaveLength(2);
    expect(rows("chat_sources", A)).toHaveLength(1);
    expect(rows("chat_messages", B)).toEqual([]);
    expect(found("budget")).toEqual([`${A}#u:u1`]);
    indexIsSound();
  });

  it("a table not created yet is skipped", async () => {
    db.raw.exec("DROP TABLE chat_reactions");
    await (svc as any).renameChatRows(A, B);
    expect(rows("chat_messages", B)).toHaveLength(2);
  });

  it("the prefix is cut by characters, as SQLite counts them", async () => {
    const wide = "https://odoo.example.test|élise😀|db1";
    insertMessage(message(wide, "u5", "wide key"));
    await (svc as any).renameChatRows(wide, B);
    expect(rows("chat_messages", B).map((r: any) => r.id)).toContain(`${B}#u:u5`);
  });

  it("renameSyncConfigId moves the chat last and throws when it fails", async () => {
    vi.spyOn(svc as any, "renameChatRows").mockRejectedValueOnce(new Error("disk"));
    const order: string[] = [];
    vi.spyOn(svc, "getSyncPullCursor").mockImplementation(async () => { order.push("cursor"); return null; });
    for (const m of ["deleteServerCapabilities", "getCalendarActivities"] as const) vi.spyOn(svc as any, m).mockResolvedValue([]);
    vi.spyOn(db, "run").mockResolvedValue({ changes: { changes: 0 } });
    vi.spyOn(db, "query").mockResolvedValue({ values: [] });
    await expect(svc.renameSyncConfigId(A, B)).rejects.toThrow("disk");
    expect(order).toEqual(["cursor"]);
  });
});
