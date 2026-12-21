import { describe, it, expect, beforeEach, vi } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { APP_MIGRATIONS } from "../services/migrations";
import { addChatTables } from "../services/migrations/addChatTables";
import { OdooRpcError, RequestNotSentError, type SyncCredentials } from "../services/odoo/odooRpcClient";
import { ChatRepository } from "../services/chat/chatRepository";
import { ChatProfiles, PROFILE_FIELDS, mailHref, telHref } from "../services/chat/chatProfile";
import type { ChatSource } from "../services/chat/chatSources";
import type { StoreDelta } from "../services/chat/chatStore";

const CREDS: SyncCredentials = { odooUrl: "https://odoo.example.com", username: "alice", password: "pw", database: "db1" };
const A = "https://odoo.example.com|alice|db1";
const B = "https://odoo.example.com|bob|db1";
const SRC = { configId: A, creds: CREDS } as unknown as ChatSource;
const NOW = new Date("2026-12-06T10:00:00.000Z");

const delta = (p: Partial<StoreDelta>): StoreDelta => ({
  channels: [], deletedChannelIds: [], members: [], deletedMemberIds: [], messages: [], partners: [], attachments: [], deletedAttachmentIds: [],
  inboxCounter: null, selfPartnerId: null, ...p,
});

const ROW = {
  id: 8, name: "Alice Martin", email: "alice@example.com", phone: "+1 555-0100", mobile: false, function: "Comptable", im_status: "away",
};

describe("ChatProfiles", () => {
  let db: DatabaseService;
  let repo: ChatRepository;
  let online: boolean;
  let answer: any;
  let reads: any[];
  let fetch: ReturnType<typeof vi.fn>;
  let profiles: ChatProfiles;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await addChatTables(db);
    repo = new ChatRepository(db);
    online = true;
    answer = [ROW];
    reads = [];
    const rpc = {
      searchRead: async (_c: any, model: string, domain: any[], fields: string[], options: any) => {
        reads.push({ model, domain, fields, options });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    };
    fetch = vi.fn(async (): Promise<string | null> => null);
    const files = { webUrl: async (rel: string) => "http://localhost/_capacitor_file_/" + rel };
    profiles = new ChatProfiles(repo, rpc as any, async () => online, () => ({ fetch } as any), () => files as any, () => NOW);
    await repo.applyDelta(A, delta({ partners: [{ partnerId: 8, name: "Alice", imStatus: "online", writeDate: "2026-10-20 08:00:00" }] }));
  });

  it("cached gives the chat's name and presence, without details until a read", async () => {
    expect(await profiles.cached(A, 8)).toEqual({ partnerId: 8, name: "Alice", imStatus: "online", details: null });
    expect(await profiles.cached(A, 99)).toBeNull();
  });

  it("read asks res.partner for the person, archived ones included, and stores the answer", async () => {
    const r = await profiles.read(SRC, 8);
    expect(reads).toEqual([{
      model: "res.partner", domain: [["id", "=", 8]], fields: PROFILE_FIELDS, options: { limit: 1, context: { active_test: false } },
    }]);
    const details = { configId: A, partnerId: 8, email: "alice@example.com", phone: "+1 555-0100", mobile: "", job: "Comptable", readAt: NOW.toISOString() };
    expect(r).toEqual({ offline: false, profile: { partnerId: 8, name: "Alice Martin", imStatus: "away", details } });
    // Kept for offline: the partner's avatar key stays
    online = false;
    expect(await profiles.read(SRC, 8)).toEqual({ offline: true, profile: r.profile });
    expect((await repo.partner(A, 8))?.writeDate).toBe("2026-10-20 08:00:00");
    expect(reads).toHaveLength(1);
  });

  it("a person the phone never saw is stored by the read", async () => {
    answer = [{ ...ROW, id: 12, name: "Bob Démo", im_status: false }];
    const r = await profiles.read(SRC, 12);
    expect(r.profile).toMatchObject({ partnerId: 12, name: "Bob Démo", imStatus: null, details: { email: "alice@example.com" } });
    expect(await repo.partner(A, 12)).toMatchObject({ name: "Bob Démo" });
  });

  it("a request that never left answers the cache as offline", async () => {
    answer = new RequestNotSentError("unsent");
    expect(await profiles.read(SRC, 8)).toEqual({ offline: true, profile: { partnerId: 8, name: "Alice", imStatus: "online", details: null } });
  });

  it("no row or an AccessError forgets the stored details; another error propagates", async () => {
    await profiles.read(SRC, 8);
    answer = [];
    expect((await profiles.read(SRC, 8)).profile?.details).toBeNull();
    await (answer = [ROW], profiles.read(SRC, 8));
    answer = new OdooRpcError("no", "odoo.exceptions.AccessError");
    expect(await profiles.read(SRC, 8)).toEqual({ offline: false, profile: { partnerId: 8, name: "Alice Martin", imStatus: "away", details: null } });
    answer = new OdooRpcError("boom", "builtins.ValueError");
    await expect(profiles.read(SRC, 8)).rejects.toThrow("boom");
  });

  it("avatarUrl fetches the current key online and falls back to the phone's file", async () => {
    await repo.putAvatar({ configId: A, partnerId: 8, uniqueKey: "old", path: "chat/d/avatars/8_old.png", bytes: 9, fetchedAt: "" });
    fetch.mockResolvedValueOnce("chat/d/avatars/8_new.png");
    expect(await profiles.avatarUrl(A, SRC, 8)).toBe("http://localhost/_capacitor_file_/chat/d/avatars/8_new.png");
    expect(fetch).toHaveBeenCalledWith(SRC, 8, "2026-10-20 08:00:00");
    fetch.mockRejectedValueOnce(new Error("refused"));
    expect(await profiles.avatarUrl(A, SRC, 8)).toBe("http://localhost/_capacitor_file_/chat/d/avatars/8_old.png");
    online = false;
    expect(await profiles.avatarUrl(A, SRC, 8)).toBe("http://localhost/_capacitor_file_/chat/d/avatars/8_old.png");
    expect(await profiles.avatarUrl(A, null, 9)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("dropSource removes the account's details; a rename re-keys them", async () => {
    await profiles.read(SRC, 8);
    await repo.saveProfile({ configId: B, partnerId: 8, name: "", email: "b@example.com", phone: "", mobile: "", job: "", readAt: "x" });
    const C = "https://odoo.example.com|alice2|db1";
    await db.renameSyncConfigId(A, C);
    expect(await repo.profile(A, 8)).toBeNull();
    expect(await repo.profile(C, 8)).toMatchObject({ configId: C, email: "alice@example.com" });
    expect(await db.rawQuery("SELECT id FROM chat_profiles WHERE config_id = ?", [C])).toEqual([{ id: `${C}#p8` }]);
    await repo.dropSource(C);
    expect(await repo.profile(C, 8)).toBeNull();
    expect(await repo.profile(B, 8)).toMatchObject({ email: "b@example.com" });
  });
});

describe("profile links", () => {
  it("telHref keeps what a dialer reads, and needs a digit", () => {
    expect(telHref("+1 (555) 010-0100 ext. 12")).toBe("tel:+1555010010012");
    expect(telHref("n/a")).toBeNull();
  });

  it("mailHref takes one address only", () => {
    expect(mailHref(" alice@example.com ")).toBe("mailto:alice@example.com");
    expect(mailHref("alice")).toBeNull();
    expect(mailHref("a@b, c@d")).toBeNull();
  });
});

describe("2026120601 chat profiles", () => {
  const colsOf = async (db: DatabaseService, t: string) => (await db.rawQuery(`PRAGMA table_info(${t})`)).map((c) => c.name);
  const COLS = ["id", "config_id", "partner_id", "email", "phone", "mobile", "job", "read_at"];

  it("follows 2026103001 and creates the table once, keeping its rows", async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    const versions = APP_MIGRATIONS.map((m) => m.version);
    expect(versions[versions.indexOf(2026120601) - 1]).toBe(2026103001);
    const migration = APP_MIGRATIONS.find((m) => m.version === 2026120601)!;
    expect(migration.description).toBe("Clavardage : coordonnées des personnes");
    await migration.run(db);
    expect(await colsOf(db, "chat_profiles")).toEqual(COLS);
    await db.rawRun(
      "INSERT INTO chat_profiles (id, config_id, partner_id, email, phone, mobile, job, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ["a#p8", "a", 8, "", "", "", "", "x"],
    );
    await migration.run(db);
    expect(await db.rawQuery("SELECT id FROM chat_profiles")).toEqual([{ id: "a#p8" }]);
  });

  it("a fresh install has the table", async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    await addChatTables(db);
    expect(await colsOf(db, "chat_profiles")).toEqual(COLS);
  });
});
