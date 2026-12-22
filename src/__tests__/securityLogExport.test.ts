import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fs, share } = vi.hoisted(() => ({
    fs: { rmdir: vi.fn(), mkdir: vi.fn(), getUri: vi.fn(), writeFile: vi.fn() },
    share: vi.fn(),
}));
vi.mock("@capacitor/filesystem", () => ({
    Filesystem: fs,
    Directory: { Data: "DATA", Cache: "CACHE" },
    Encoding: { UTF8: "utf8" },
}));
vi.mock("@capacitor/share", () => ({ Share: { share } }));

import { anonymize, exportJson, exportText, shareSecurityLog } from "../services/security/securityLogExport";
import type { SecurityLogEntry } from "../services/security/securityLog";
import { entryDetailLines, entrySummary, entryTitle } from "../components/options/security/log_view";
import { t } from "../i18n";

const tr = (key: string, params?: Record<string, string | number>) => t(key, params);
const NOW = new Date(Date.UTC(2026, 2, 4, 12, 0, 0));
const at = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

// Ends of validity to the second, as a certificate states them
const OLD_NOT_AFTER = Date.UTC(2026, 2, 10, 23, 41, 7);
const NEW_NOT_AFTER = Date.UTC(2026, 5, 8, 0, 3, 52);

function entry(id: string, over: Partial<SecurityLogEntry> = {}): SecurityLogEntry {
    return {
        id, at: at(1), kind: "scan", type: "scan_lan_all", severity: "info", dedupeKey: null,
        account: null, subnet: null, fixCount: null, detail: {}, ...over,
    };
}

const ENTRIES: SecurityLogEntry[] = [
    entry("tls", {
        at: at(1), kind: "app", type: "tls_changed", severity: "risk", dedupeKey: "tls:https://erp.example.com:443:ab12",
        detail: {
            server: "https://erp.example.com:443", oldIssuer: "Example Org CA", newIssuer: "Other Example CA",
            oldNotAfter: OLD_NOT_AFTER, newNotAfter: NEW_NOT_AFTER,
        },
    }),
    entry("odoo", {
        at: at(2), kind: "app", type: "hibp_found", severity: "risk", account: "https://erp.example.com|alice",
        detail: { count: 3861493, source: "stored" },
    }),
    entry("ssh", { at: at(3), kind: "app", type: "hibp_found", severity: "risk", account: "server:192.0.2.9|deploy" }),
    entry("lan", {
        at: at(4), subnet: "192.0.2.0/24", fixCount: 0, dedupeKey: "scan:lan_all:1",
        detail: {
            status: "done", compared: true, keys: ["192.0.2.5:22", "192.0.2.6"], added: ["192.0.2.5:22"],
            removed: ["192.0.2.7:80"], hosts: 2, open: 1,
        },
    }),
    entry("phone", {
        at: at(5), type: "scan_phone", severity: "risk", fixCount: 1, dedupeKey: "scan:phone:1",
        detail: { status: "done", compared: true, keys: ["5555/network"], added: ["5555/network"], removed: [], wifi: true },
    }),
];

beforeEach(() => {
    fs.getUri.mockImplementation(async ({ path }: { path: string }) => ({ uri: `file:///cache/${path}` }));
    share.mockResolvedValue(undefined);
});

afterEach(() => {
    vi.clearAllMocks();
});

describe("security log export", () => {
    it("replaces accounts, servers and LAN hosts by indexes", () => {
        const json = exportJson(ENTRIES, NOW);
        const text = exportText(ENTRIES, tr, "fr", NOW);
        const parsed = JSON.parse(json) as { entries: SecurityLogEntry[] };
        const byId = new Map(parsed.entries.map((e) => [e.id, e]));
        expect(byId.get("odoo")!.account).toBe("account-1");
        expect(byId.get("tls")!.detail).toMatchObject({ server: "server-1", oldIssuer: "issuer-1", newIssuer: "issuer-2" });
        expect(byId.get("ssh")!.account).toBe("server-2");
        expect(byId.get("lan")!.detail).toMatchObject({
            keys: ["host-1:22", "host-2"], added: ["host-1:22"], removed: ["host-3:80"],
        });
        expect(byId.get("lan")!.subnet).toBe("192.0.2.0/24");
        expect(byId.get("phone")!.detail).toMatchObject({ keys: ["5555/network"] });
        for (const e of parsed.entries) expect(e.dedupeKey).toBeNull();
        for (const out of [json, text]) {
            for (const secret of ["alice", "erp.example.com", "Example Org", "deploy", "192.0.2.5", "192.0.2.9"]) {
                expect(out).not.toContain(secret);
            }
        }
        expect(text).toContain("192.0.2.0/24");
        // An exact leak count points back to the password in the public Pwned Passwords list
        expect(byId.get("odoo")!.detail).toEqual({ countAtLeast: 100_000, source: "stored" });
        for (const out of [json, text]) expect(out).not.toMatch(/3\s?861\s?493/u);
        expect(text).toContain(tr("security.log.detail.hibp_count", { count: (100_000).toLocaleString("fr") }));
    });

    it("keeps only the UTC day of a certificate's end of validity", () => {
        const json = exportJson(ENTRIES, NOW);
        const tls = (JSON.parse(json) as { entries: SecurityLogEntry[] }).entries.find((e) => e.id === "tls")!;
        expect(tls.detail).toMatchObject({ oldNotAfter: "2026-03-10", newNotAfter: "2026-06-08" });
        for (const ms of [OLD_NOT_AFTER, NEW_NOT_AFTER]) {
            expect(json).not.toContain(String(ms));
            expect(json).not.toContain(String(Math.floor(ms / 1000)));
            expect(json).not.toContain(new Date(ms).toISOString());
        }
        // The text still says the day, read as the UTC day the export kept
        const until = tr("security.log.detail.valid_until", {
            date: new Date(NEW_NOT_AFTER).toLocaleDateString("fr", { dateStyle: "medium", timeZone: "UTC" }),
        });
        expect(exportText([ENTRIES[0]], tr, "fr", NOW)).toContain(until);
        expect(anonymize([entry("x", { type: "tls_changed", detail: { oldNotAfter: Number.NaN, newNotAfter: null } })])[0].detail)
            .toMatchObject({ oldNotAfter: null, newNotAfter: null });
    });

    it("leaves the entries it is given untouched", () => {
        const before = JSON.stringify(ENTRIES);
        anonymize(ENTRIES);
        expect(JSON.stringify(ENTRIES)).toBe(before);
    });

    it("gives one host the same index everywhere", () => {
        const [a, b] = anonymize([
            entry("a", { detail: { keys: ["192.0.2.5:22"], added: [], removed: [] } }),
            entry("b", { detail: { keys: ["192.0.2.5:80", "192.0.2.5"], added: [], removed: [] } }),
        ]);
        expect(a.detail.keys).toEqual(["host-1:22"]);
        expect(b.detail.keys).toEqual(["host-1:80", "host-1"]);
    });

    it("JSON has its header", () => {
        const parsed = JSON.parse(exportJson(ENTRIES, NOW)) as Record<string, unknown>;
        expect(parsed).toMatchObject({ format: "erplibre-security-log", version: 1, retentionDays: 90 });
        expect(parsed.exportedAt).toBe(NOW.toISOString());
        expect(parsed.entries).toHaveLength(ENTRIES.length);
    });

    it("text has one line per entry, newest first, with title and summary", () => {
        const scans = [ENTRIES[4], ENTRIES[3]];
        const lines = exportText(scans, tr, "fr", NOW).split("\n");
        const entryLines = lines.filter((l) => /^\d/.test(l));
        expect(entryLines).toHaveLength(2);
        const anonymized = anonymize(scans);
        const lan = anonymized.find((e) => e.id === "lan")!;
        const phone = anonymized.find((e) => e.id === "phone")!;
        expect(entryLines[0]).toContain(entryTitle(lan, tr));
        expect(entryLines[0]).toContain(entrySummary(lan, tr));
        expect(entryLines[1]).toContain(entryTitle(phone, tr));
        expect(entryLines[1]).toContain(entrySummary(phone, tr));
        expect(lines[0]).toContain(t("security.log.title"));
    });

    it("names a stopped scan's cause and why an entry was compared with none", () => {
        const lines = (over: Partial<SecurityLogEntry>) => entryDetailLines(entry("e", over), tr, "fr");
        const stopped = lines({ type: "scan_phone", detail: { status: "interrupted", failure: "network_changed", compared: false } });
        expect(stopped).toContain(tr("security.log.detail.failure", { failure: tr("security.log.failure.network_changed") }));
        expect(stopped).toContain(tr("security.log.detail.not_compared_unfinished"));
        expect(lines({ detail: { status: "failed", failure: "odd_code", compared: false } }))
            .toContain(tr("security.log.detail.failure", { failure: "odd_code" }));
        expect(lines({ type: "scan_audit", detail: { compared: false, keys: [] } }))
            .toContain(tr("security.log.detail.not_compared_audit"));
        expect(lines({ type: "scan_phone", detail: { status: "done", compared: false, wifi: true } }))
            .toContain(tr("security.log.detail.not_compared_phone"));
        expect(lines({ detail: { status: "done", compared: false } })).toContain(tr("security.log.detail.not_compared"));
    });

    it("the TLS title names server-N in the text", () => {
        const text = exportText([ENTRIES[0]], tr, "fr", NOW);
        expect(text).toContain("Certificat TLS changé : server-1");
        expect(text).toContain(tr("security.log.detail.issuer_changed", { old: "issuer-1", new: "issuer-2" }));
        expect(text).not.toContain("erp.example.com");
        // The page names the server itself
        expect(entryTitle(ENTRIES[0], tr)).toBe("Certificat TLS changé : https://erp.example.com:443");
    });

    it("names the account of an app event as user @ host, and its index once exported", () => {
        const paired = entry("p", { kind: "app", type: "paired", account: "https://erp.example.com|alice" });
        expect(entryTitle(paired, tr)).toBe("Appairé à alice @ erp.example.com");
        const repaired = { ...paired, type: "repaired" };
        expect(entryTitle(repaired, tr)).toBe("Appairé de nouveau à alice @ erp.example.com");
        expect(entryDetailLines(repaired, tr, "fr")).toContain(tr("security.log.detail.account", { account: "alice @ erp.example.com" }));
        const ssh = entry("s", { kind: "app", type: "hibp_found", account: "server:192.0.2.9|deploy" });
        expect(entryDetailLines(ssh, tr, "fr")).toContain(tr("security.log.detail.account", { account: "deploy @ 192.0.2.9" }));
        const text = exportText([paired], tr, "fr", NOW);
        expect(text).toContain("Appairé à account-1");
        expect(text).not.toContain("alice");
    });

    it("says how a key was renewed and where a biometric unlock was refused", () => {
        const renewed = entry("k", { kind: "app", type: "key_renewed", detail: { via: "password" } });
        expect(entryTitle(renewed, tr)).toBe("Clé API renouvelée");
        expect(entryDetailLines(renewed, tr, "fr")).toContain(tr("security.log.detail.via.password"));
        const bio = entry("b", { kind: "app", type: "biometry_failed", severity: "risk", detail: { code: "biometryLockout", where: "startup" } });
        expect(entryTitle(bio, tr)).toBe("Déverrouillage biométrique refusé");
        const lines = entryDetailLines(bio, tr, "fr");
        expect(lines).toContain(tr("security.log.detail.where.startup"));
        expect(lines).toContain(tr("security.log.detail.code", { code: tr("security.log.code.biometryLockout") }));
        expect(entryDetailLines({ ...bio, detail: { code: "odd", where: "action" } }, tr, "fr"))
            .toContain(tr("security.log.detail.code", { code: "odd" }));
        for (const type of ["paired", "repaired", "revoked", "key_renewed", "biometry_failed", "tls_changed"]) {
            expect(t(`security.log.type.${type}`)).not.toBe(`security.log.type.${type}`);
        }
    });

    it("says why a changed certificate is a risk", () => {
        const tls = entry("t", {
            kind: "app", type: "tls_changed", severity: "risk",
            detail: {
                server: "https://erp.example.com:443", issuerChanged: false, oldIssuer: "A", newIssuer: "A",
                oldNotAfter: NOW.getTime(), newNotAfter: NOW.getTime() + 86_400_000, trusted: false, hostnameMatch: false,
            },
        });
        const lines = entryDetailLines(tls, tr, "fr");
        expect(lines).toContain(tr("security.log.detail.issuer_same", { issuer: "A" }));
        expect(lines).toContain(tr("security.log.detail.untrusted"));
        expect(lines).toContain(tr("security.log.detail.hostname_mismatch"));
        expect(lines).toContain(tr("security.log.detail.pin_kept"));
    });

    it("an empty log shares nothing", async () => {
        expect(await shareSecurityLog("text", [], tr, "fr")).toBe("empty");
        expect(share).not.toHaveBeenCalled();
        expect(fs.writeFile).not.toHaveBeenCalled();
    });

    it("shares a dated file of the chosen format", async () => {
        expect(await shareSecurityLog("json", ENTRIES, tr, "fr", NOW)).toBe("shared");
        expect(fs.writeFile).toHaveBeenCalledTimes(1);
        const written = fs.writeFile.mock.calls[0][0] as { path: string; data: string };
        expect(written.path).toMatch(/security-log-2026-03-04\.json$/);
        expect(written.data).not.toContain("alice");
        expect(share).toHaveBeenCalledWith(expect.objectContaining({ files: [expect.stringMatching(/security-log-2026-03-04\.json$/)] }));
        expect(await shareSecurityLog("text", ENTRIES, tr, "fr", NOW)).toBe("shared");
        expect((fs.writeFile.mock.calls[1][0] as { path: string }).path).toMatch(/security-log-2026-03-04\.txt$/);
    });

    it("a closed chooser is cancelled", async () => {
        share.mockRejectedValue(new Error("Share canceled"));
        expect(await shareSecurityLog("text", ENTRIES, tr, "fr", NOW)).toBe("cancelled");
        share.mockRejectedValue(new Error("disk full"));
        await expect(shareSecurityLog("text", ENTRIES, tr, "fr", NOW)).rejects.toThrow("disk full");
    });
});
