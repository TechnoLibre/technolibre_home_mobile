import { describe, it, expect, beforeEach } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { SECURITY_LOG_DAYS } from "../services/security/securityLog";
import type { NewSecurityLogEntry } from "../services/security/securityLog";
import { SecurityLogService } from "../services/security/securityLogService";
import { groupByDay } from "../components/options/security/log_view";

/** days and seconds after 2026-01-01 UTC. */
const at = (days: number, s = 0) => new Date(Date.UTC(2026, 0, 1) + days * 86_400_000 + s * 1000);

const entry = (over: Partial<NewSecurityLogEntry> = {}): NewSecurityLogEntry =>
    ({ kind: "scan", type: "scan_phone", severity: "info", ...over });

describe("DatabaseService — security_log", () => {
    let db: DatabaseService;

    beforeEach(async () => {
        SecureStoragePlugin._store.clear();
        db = new DatabaseService();
        await db.initialize();
        await db.createSecurityLogTable();
    });

    it("returns entries newest first and reads back every field", async () => {
        await db.addSecurityLog(entry({ type: "scan_lan_all" }), at(0, 1));
        const written = await db.addSecurityLog(entry({
            severity: "risk", dedupeKey: "scan:phone:1", account: "https://erp.example.com|alice",
            subnet: "192.0.2.0/24", fixCount: 2, detail: { status: "done", keys: ["22/network"] },
        }), at(0, 2));
        await db.addSecurityLog(entry({ kind: "app", type: "log_cleared", severity: "review" }), at(0, 2));
        const all = await db.getSecurityLog();
        expect(all.map((e) => e.type)).toEqual(["log_cleared", "scan_phone", "scan_lan_all"]);
        expect(all[1]).toEqual(written);
        expect(all[1]).toMatchObject({
            at: at(0, 2).toISOString(), kind: "scan", type: "scan_phone", severity: "risk",
            dedupeKey: "scan:phone:1", account: "https://erp.example.com|alice", subnet: "192.0.2.0/24",
            fixCount: 2, detail: { status: "done", keys: ["22/network"] },
        });
        expect(all[2]).toMatchObject({ dedupeKey: null, account: null, subnet: null, fixCount: null, detail: {} });
        expect((await db.getSecurityLogByType("scan_phone")).map((e) => e.id)).toEqual([written!.id]);
    });

    it("a dedupe key is written once", async () => {
        expect(await db.addSecurityLog(entry({ dedupeKey: "scan:phone:1" }), at(0))).not.toBeNull();
        expect(await db.addSecurityLog(entry({ dedupeKey: "scan:phone:1" }), at(0, 5))).toBeNull();
        await db.addSecurityLog(entry(), at(0, 6));
        await db.addSecurityLog(entry(), at(0, 7));
        expect(await db.getSecurityLog()).toHaveLength(3);
    });

    it("drops entries past 90 days at read, not only at write", async () => {
        await db.addSecurityLog(entry({ type: "scan_lan_all" }), at(0));
        await db.addSecurityLog(entry({ type: "scan_audit" }), at(2));
        expect(await db.pruneSecurityLog(at(91))).toBe(1);
        expect((await db.getSecurityLog()).map((e) => e.type)).toEqual(["scan_audit"]);

        await db.clearSecurityLog();
        await db.addSecurityLog(entry({ type: "scan_lan_all" }), at(0));
        await db.addSecurityLog(entry({ type: "scan_audit" }), at(2));
        const service = new SecurityLogService(db, () => at(91));
        expect((await service.list()).map((e) => e.type)).toEqual(["scan_audit"]);
        expect(await new SecurityLogService(db, () => at(93)).list()).toEqual([]);
        expect(SECURITY_LOG_DAYS).toBe(90);
    });

    it("clear empties the log, then logs the clearing", async () => {
        const service = new SecurityLogService(db, () => at(5));
        let changes = 0;
        service.onChange = () => changes++;
        await service.add(entry());
        await service.add(entry({ type: "scan_audit" }));
        expect(changes).toBe(2);
        await service.clear();
        expect(changes).toBe(3);
        const all = await service.list();
        expect(all).toHaveLength(1);
        expect(all[0]).toMatchObject({ kind: "app", type: "log_cleared", severity: "review", at: at(5).toISOString() });
    });

    it("reads an unparsable detail as empty", async () => {
        await db.rawRun(
            "INSERT INTO security_log (id, at, kind, type, severity, dedupe_key, account, subnet, fix_count, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ["x", at(0).toISOString(), "scan", "scan_phone", "info", null, null, null, null, "{not json"],
        );
        await db.rawRun(
            "INSERT INTO security_log (id, at, kind, type, severity, dedupe_key, account, subnet, fix_count, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ["y", at(0, 1).toISOString(), "scan", "scan_phone", "info", null, null, null, null, "[1, 2]"],
        );
        const all = await db.getSecurityLog();
        expect(all.map((e) => e.detail)).toEqual([{}, {}]);
    });

    it("writes nothing without the table", async () => {
        SecureStoragePlugin._store.clear();
        const bare = new DatabaseService();
        await bare.initialize();
        expect(await bare.addSecurityLog(entry(), at(0))).toBeNull();
        expect(await bare.getSecurityLog()).toEqual([]);
        expect(await bare.getSecurityLogByType("scan_phone")).toEqual([]);
        expect(await bare.pruneSecurityLog(at(0))).toBe(0);
        await bare.clearSecurityLog();
    });

    it("dates an entry when its event happened", async () => {
        const service = new SecurityLogService(db, () => at(0));
        const past = await service.add(entry({ at: at(-3).toISOString() }));
        expect(past!.at).toBe(at(-3).toISOString());
        const future = await service.add(entry({ at: at(4).toISOString() }));
        expect(future!.at).toBe(at(0).toISOString());
        expect(await service.add(entry({ at: at(-91).toISOString() }))).toBeNull();
        const groups = groupByDay(await service.list(), "fr");
        expect(groups).toHaveLength(2);
        expect(groups[1].entries.map((e) => e.id)).toEqual([past!.id]);
        expect(groups[1].day).toBe(groupByDay([past!], "fr")[0].day);
        expect(groups[0].day).not.toBe(groups[1].day);
    });
});
