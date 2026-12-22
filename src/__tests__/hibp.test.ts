import { afterEach, describe, expect, it, vi } from "vitest";
import { checkPassword, hibpEntry, rangeCount, sha1Hex, splitHash, storedPasswords } from "../services/security/hibp";
import { PASSWORD_MODE, type Application } from "../models/application";
import type { Server } from "../models/server";
import { hibpCountFloor } from "../services/security/securityLog";
import { entryDetailLines } from "../components/options/security/log_view";
import { t } from "../i18n";

const PASSWORD_HASH = "5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8";
const SUFFIX = "1E4C9B93F3F0682250B6CF8331B7EE68FD8";
const RANGE = `${SUFFIX}:3861493\r\nABCDEF0123456789ABCDEF0123456789ABC:0`;

const app = (over: Partial<Application> = {}): Application => ({
    url: "https://erp.example.com", username: "alice", password: "", database: "erp", odooVersion: "18.0",
    autoSync: false, pollIntervalMinutes: 15, ntfyUrl: "", ntfyTopic: "", ntfyToken: "", ...PASSWORD_MODE, ...over,
});

const server = (over: Partial<Server> = {}): Server => ({
    host: "192.0.2.9", port: 22, username: "deploy", authType: "password", password: "", privateKey: "",
    passphrase: "", label: "", deployPath: "~/erplibre", ...over,
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("hash and range", () => {
    it("SHA-1 of a known password", async () => {
        expect(await sha1Hex("password")).toBe(PASSWORD_HASH);
        expect(splitHash(PASSWORD_HASH)).toEqual({ prefix: "5BAA6", suffix: SUFFIX });
        // The UTF-8 bytes of « é » (C3 A9), not its UTF-16 code unit
        expect(await sha1Hex("é")).toBe("BF15BE717AC1B080B4F1C456692825891FF5073D");
    });

    it("counts the suffix, case aside, and ignores padding", () => {
        expect(rangeCount(RANGE, SUFFIX.toLowerCase())).toBe(3861493);
        expect(rangeCount(RANGE, "0000000000000000000000000000000000A")).toBe(0);
        expect(rangeCount(`${SUFFIX}:0\r\n`, SUFFIX)).toBe(0);
        expect(rangeCount("", SUFFIX)).toBe(0);
    });
});

describe("checkPassword", () => {
    it("sends only the 5-character prefix", async () => {
        const pwnedRange = vi.fn(async (_o: { prefix: string }) => ({ body: RANGE }));
        expect(await checkPassword("password", { pwnedRange })).toEqual({ kind: "found", count: 3861493 });
        expect(pwnedRange).toHaveBeenCalledTimes(1);
        expect(pwnedRange.mock.calls[0][0]).toEqual({ prefix: "5BAA6" });
        expect(Object.keys(pwnedRange.mock.calls[0][0])).toEqual(["prefix"]);
    });

    it("says not found when the suffix is absent", async () => {
        const pwnedRange = vi.fn(async () => ({ body: "ABCDEF0123456789ABCDEF0123456789ABC:12" }));
        expect(await checkPassword("password", { pwnedRange })).toEqual({ kind: "not_found" });
    });

    it("nothing kept holds the password, its hash or its suffix", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
        const secret = "password";
        const found = await checkPassword(secret, { pwnedRange: async () => ({ body: RANGE }) });
        const failed = await checkPassword(secret, {
            pwnedRange: async () => { throw Object.assign(new Error("range not read"), { code: "unreachable" }); },
        });
        const kept = JSON.stringify([
            found, failed, hibpEntry(found, null, "manual"), hibpEntry({ kind: "not_found" }, null, "manual"),
            ...warn.mock.calls, ...log.mock.calls,
        ]);
        expect(kept).not.toContain(secret);
        expect(kept).not.toContain("5BAA61E4");
        expect(kept).not.toContain(SUFFIX);
        expect(kept.toLowerCase()).not.toContain(SUFFIX.toLowerCase());
    });

    it("maps rejections to codes", async () => {
        const reject = (code: unknown) => checkPassword("x", {
            pwnedRange: async () => { throw Object.assign(new Error("no"), { code }); },
        });
        for (const code of ["removed", "option_off", "rate_limited", "unreachable"] as const) {
            expect(await reject(code)).toEqual({ kind: "error", code });
        }
        expect(await reject("bad_prefix")).toEqual({ kind: "error", code: "failed" });
        expect(await reject(undefined)).toEqual({ kind: "error", code: "failed" });
        expect(await checkPassword("x", { pwnedRange: async () => { throw "odd"; } })).toEqual({ kind: "error", code: "failed" });
    });
});

describe("entries", () => {
    it("logs a found or not found result, never an error", () => {
        expect(hibpEntry({ kind: "found", count: 3 }, "https://erp.example.com|alice", "saved")).toEqual({
            kind: "app", type: "hibp_found", severity: "risk", account: "https://erp.example.com|alice",
            detail: { countAtLeast: 1, source: "saved" },
        });
        expect(hibpEntry({ kind: "not_found" }, null, "manual")).toEqual({
            kind: "app", type: "hibp_not_found", severity: "info", account: null, detail: { source: "manual" },
        });
        expect(hibpEntry({ kind: "error", code: "unreachable" }, null, "stored")).toBeNull();
    });

    it("says which secret of a stored account leaked", () => {
        const account = "server:192.0.2.9|deploy";
        expect(hibpEntry({ kind: "found", count: 3 }, account, "stored", "passphrase")?.detail)
            .toEqual({ countAtLeast: 1, source: "stored", secret: "passphrase" });
        expect(hibpEntry({ kind: "not_found" }, account, "stored", "password")?.detail)
            .toEqual({ source: "stored", secret: "password" });
        const line = t("security.log.detail.hibp_secret.passphrase");
        const lines = (secret: string) => entryDetailLines({
            id: "e", at: "2026-03-10T17:00:00.000Z", kind: "app", type: "hibp_found", severity: "risk", account,
            dedupeKey: null, subnet: null, fixCount: null, detail: { countAtLeast: 1, source: "stored", secret },
        }, t, "fr");
        expect(lines("passphrase")).toContain(line);
        expect(lines("password")).not.toContain(line);
    });
});

describe("leak count", () => {
    it("keeps only the floor of the count, never the count", () => {
        const floors = [0, 1, 9, 10, 999, 1_000, 99_999, 100_000, 3_861_493].map(hibpCountFloor);
        expect(floors).toEqual([1, 1, 1, 10, 10, 1_000, 1_000, 100_000, 100_000]);
        expect(JSON.stringify(hibpEntry({ kind: "found", count: 3_861_493 }, null, "manual"))).not.toContain("3861493");
    });

    it("says the floor in the log, and few for less than 10", () => {
        const lines = (detail: Record<string, unknown>) => entryDetailLines({
            id: "e", at: "2026-03-10T17:00:00.000Z", kind: "app", type: "hibp_found", severity: "risk", account: null,
            dedupeKey: null, subnet: null, fixCount: null, detail,
        }, t, "fr");
        const atLeast = t("security.log.detail.hibp_count", { count: (100_000).toLocaleString("fr") });
        expect(lines({ countAtLeast: 100_000 })).toContain(atLeast);
        // An entry written with an exact count shows its floor too
        expect(lines({ count: 3_861_493 })).toContain(atLeast);
        expect(lines({ countAtLeast: 1 })).toContain(t("security.log.detail.hibp_count_few"));
        expect(lines({ countAtLeast: 100_000 }).join("\n")).not.toMatch(/3\s?861\s?493/u);
    });
});

describe("storedPasswords", () => {
    it("lists the stored passwords", () => {
        const items = storedPasswords(
            [app({ password: "first-secret" }), app({ username: "bob", password: "" })],
            [
                server({ password: "second-secret" }),
                server({ host: "10.0.0.4", username: "ops", authType: "key", privateKey: "KEY", passphrase: "third-secret" }),
            ],
        );
        expect(items).toEqual([
            {
                account: "https://erp.example.com|alice", label: "alice @ erp.example.com", password: "first-secret",
                secret: "password", editRoute: "/applications/edit/https%3A%2F%2Ferp.example.com/alice",
            },
            {
                account: "server:192.0.2.9|deploy", label: "deploy @ 192.0.2.9", password: "second-secret",
                secret: "password", editRoute: null,
            },
            {
                account: "server:10.0.0.4|ops", label: "ops @ 10.0.0.4", password: "third-secret",
                secret: "passphrase", editRoute: null,
            },
        ]);
    });

    it("skips a server's password when it signs in by key", () => {
        expect(storedPasswords([], [server({ authType: "key", password: "left-over", privateKey: "KEY" })])).toEqual([]);
    });
});
