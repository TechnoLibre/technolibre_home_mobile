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

function entry(id: string, over: Partial<SecurityLogEntry> = {}): SecurityLogEntry {
    return {
        id, at: at(1), kind: "scan", type: "scan_lan_all", severity: "info", dedupeKey: null,
        account: null, subnet: null, fixCount: null, detail: {}, ...over,
    };
}

const ENTRIES: SecurityLogEntry[] = [
    entry("tls", {
        at: at(1), kind: "app", type: "tls_changed", severity: "risk", dedupeKey: "tls:https://erp.example.com:443:ab12",
        detail: { server: "https://erp.example.com:443", oldIssuer: "Example Org CA", newIssuer: "Other Example CA" },
    }),
    entry("odoo", { at: at(2), kind: "app", type: "hibp_found", severity: "risk", account: "https://erp.example.com|alice" }),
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
