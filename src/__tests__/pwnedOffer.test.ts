import { beforeEach, describe, expect, it, vi } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { SecurityLogService } from "../services/security/securityLogService";
import { offerPwnedCheck, type OfferDeps } from "../services/security/pwnedOffer";
import type { HibpState } from "../plugins/securityPlugin";
import { t } from "../i18n";

const NOW = Date.UTC(2026, 2, 10, 17, 0, 0);
const RANGE = "1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493\r\nABCDEF0123456789ABCDEF0123456789ABC:0";
const ACCOUNT = "https://erp.example.com|alice";

let log: SecurityLogService;

beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    await db.createSecurityLogTable();
    log = new SecurityLogService(db, () => new Date(NOW));
});

function deps(over: { state?: HibpState; yes?: boolean; native?: boolean; range?: () => Promise<{ body: string }> } = {}) {
    const d = {
        plugin: {
            getHibp: vi.fn(async () => over.state ?? { inBuild: true, option: true }),
            pwnedRange: vi.fn(over.range ?? (async (_o: { prefix: string }) => ({ body: RANGE }))),
        },
        confirm: vi.fn(async (_o: { title: string; message: string }) => over.yes ?? true),
        alert: vi.fn(async (_o: { title: string; message: string }) => undefined),
        log,
        native: over.native ?? true,
    };
    return d satisfies OfferDeps;
}

describe("offerPwnedCheck", () => {
    it("asks nothing when the option is off or the check is removed", async () => {
        for (const d of [
            deps({ state: { inBuild: true, option: false } }),
            deps({ state: { inBuild: false, option: true } }),
            deps({ native: false }),
        ]) {
            expect(await offerPwnedCheck({ password: "password", account: ACCOUNT }, d)).toBe("skipped");
            expect(d.confirm).not.toHaveBeenCalled();
            expect(d.plugin.pwnedRange).not.toHaveBeenCalled();
        }
        const empty = deps();
        expect(await offerPwnedCheck({ password: "", account: ACCOUNT }, empty)).toBe("skipped");
        expect(empty.confirm).not.toHaveBeenCalled();
        expect(empty.plugin.getHibp).not.toHaveBeenCalled();

        const unreadable = deps();
        unreadable.plugin.getHibp.mockRejectedValueOnce(new Error("not implemented"));
        expect(await offerPwnedCheck({ password: "password", account: ACCOUNT }, unreadable)).toBe("skipped");
        expect(unreadable.confirm).not.toHaveBeenCalled();
    });

    it("a no checks nothing", async () => {
        const d = deps({ yes: false });
        expect(await offerPwnedCheck({ password: "password", account: ACCOUNT }, d)).toBe("declined");
        expect(d.confirm).toHaveBeenCalledWith({ title: t("security.hibp.offer.title"), message: t("security.hibp.offer.message") });
        expect(d.plugin.pwnedRange).not.toHaveBeenCalled();
        expect(await log.list()).toEqual([]);
    });

    it("a yes checks, says the result and logs it", async () => {
        const d = deps();
        expect(await offerPwnedCheck({ password: "password", account: ACCOUNT }, d)).toBe("found");
        const count = (3861493).toLocaleString("fr");
        expect(count).toMatch(/^3\s861\s493$/u);
        expect(d.alert).toHaveBeenCalledWith({ title: t("security.hibp.title"), message: t("security.hibp.found", { count }) });
        const entries = await log.list();
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
            kind: "app", type: "hibp_found", severity: "risk", account: ACCOUNT, detail: { countAtLeast: 100_000, source: "saved" },
        });
        expect(JSON.stringify(entries)).not.toContain("3861493");

        const clean = deps({ range: async () => ({ body: "ABCDEF0123456789ABCDEF0123456789ABC:4" }) });
        expect(await offerPwnedCheck({ password: "password", account: null }, clean)).toBe("not_found");
        expect(clean.alert).toHaveBeenCalledWith({ title: t("security.hibp.title"), message: t("security.hibp.not_found") });
        expect((await log.list())[0]).toMatchObject({ type: "hibp_not_found", account: null, detail: { source: "saved" } });
    });

    it("a failed check says why and logs nothing", async () => {
        const d = deps({ range: async () => { throw Object.assign(new Error("no"), { code: "unreachable" }); } });
        expect(await offerPwnedCheck({ password: "password", account: ACCOUNT }, d)).toBe("failed");
        expect(d.alert).toHaveBeenCalledWith({ title: t("security.hibp.title"), message: t("security.hibp.error.unreachable") });
        expect(await log.list()).toEqual([]);
    });

    it("a failed log write or dialog never fails the save", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const d = deps();
        vi.spyOn(log, "add").mockRejectedValueOnce(new Error("disk"));
        expect(await offerPwnedCheck({ password: "password", account: ACCOUNT }, d)).toBe("found");
        const broken = deps();
        broken.confirm.mockRejectedValueOnce(new Error("no dialog"));
        expect(await offerPwnedCheck({ password: "password", account: ACCOUNT }, broken)).toBe("failed");
    });
});
