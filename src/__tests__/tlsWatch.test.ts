import { beforeEach, describe, expect, it } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { SecurityLogService } from "../services/security/securityLogService";
import { AppEventLog, issuerOrganization, tlsEvent } from "../services/security/appEvents";
import type { ProbeCertificate, ServerProbe } from "../plugins/securityPlugin";

const NOW = new Date(Date.UTC(2026, 11, 22, 12));
const DAY = 86_400_000;
const SERVER = "https://erp.example.com:443";

function cert(sha256: string, over: Partial<ProbeCertificate> = {}): ProbeCertificate {
    return {
        subject: "erp.example.com",
        issuer: "Example R1 (Example Authority)",
        notBefore: NOW.getTime() - 10 * DAY,
        notAfter: NOW.getTime() + 80 * DAY,
        selfSigned: false,
        sha256,
        ...over,
    };
}

function probe(leaf: ProbeCertificate | null, tls: Partial<NonNullable<ServerProbe["tls"]>> = {}): ServerProbe {
    return {
        scheme: "https",
        host: "erp.example.com",
        port: 443,
        addresses: ["192.0.2.10"],
        tls: {
            protocol: "TLSv1.3", cipher: "TLS_AES_128_GCM_SHA256", trusted: true, trustError: null,
            hostnameMatch: true, chain: leaf ? [leaf] : [], san: ["erp.example.com"], ...tls,
        },
        http: { status: 200, headers: {} },
        httpError: null,
    };
}

let db: DatabaseService;
let log: SecurityLogService;
let events: AppEventLog;

beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await db.createSecurityLogTable();
    await db.createSecurityTlsSeenTable();
    log = new SecurityLogService(db, () => NOW);
    events = new AppEventLog(log, db, () => NOW);
});

describe("TLS certificate watch", () => {
    it("the first trusted certificate is pinned silently", async () => {
        await events.serverProbed(SERVER, probe(cert("aa")));
        expect(await log.list()).toEqual([]);
        expect(await db.getTlsSeen(SERVER)).toEqual({
            server: SERVER, sha256: "aa", issuer: "Example R1 (Example Authority)",
            notAfter: NOW.getTime() + 80 * DAY, seenAt: NOW.toISOString(),
        });
        // The same certificate again changes nothing
        await events.serverProbed(SERVER, probe(cert("aa")));
        expect(await log.list()).toEqual([]);
    });

    it("an untrusted certificate seen first is not pinned", async () => {
        await events.serverProbed(SERVER, probe(cert("bad"), { trusted: false, hostnameMatch: null }));
        expect(await db.getTlsSeen(SERVER)).toBeNull();
        expect(await log.list()).toEqual([]);
    });

    it("a renewed certificate from the same issuer is to review, and re-pinned", async () => {
        await events.serverProbed(SERVER, probe(cert("aa")));
        const renewed = cert("bb", { notAfter: NOW.getTime() + 170 * DAY });
        await events.serverProbed(SERVER, probe(renewed));
        const all = await log.list();
        expect(all).toHaveLength(1);
        expect(all[0]).toMatchObject({
            kind: "app", type: "tls_changed", severity: "review", account: null,
            dedupeKey: `tls:${SERVER}:bb`,
            detail: {
                server: SERVER, issuerChanged: false,
                oldIssuer: "Example R1 (Example Authority)", newIssuer: "Example R1 (Example Authority)",
                oldNotAfter: NOW.getTime() + 80 * DAY, newNotAfter: NOW.getTime() + 170 * DAY,
                trusted: true, hostnameMatch: true,
            },
        });
        expect((await db.getTlsSeen(SERVER))!.sha256).toBe("bb");
    });

    it("an untrusted certificate is a risk and never replaces the pin", async () => {
        await events.serverProbed(SERVER, probe(cert("aa")));
        const forged = probe(cert("ff"), { trusted: false, hostnameMatch: null });
        await events.serverProbed(SERVER, forged);
        let all = await log.list();
        expect(all).toHaveLength(1);
        expect(all[0]).toMatchObject({ type: "tls_changed", severity: "risk", detail: { trusted: false } });
        expect((await db.getTlsSeen(SERVER))!.sha256).toBe("aa");
        // The pinned one again writes nothing new; the untrusted one again neither (dedupe)
        await events.serverProbed(SERVER, probe(cert("aa")));
        await events.serverProbed(SERVER, forged);
        all = await log.list();
        expect(all).toHaveLength(1);
    });

    it("a certificate for another host is a risk and is not pinned", async () => {
        await events.serverProbed(SERVER, probe(cert("aa")));
        await events.serverProbed(SERVER, probe(cert("cc"), { hostnameMatch: false }));
        const [entry] = await log.list();
        expect(entry).toMatchObject({ severity: "risk", detail: { hostnameMatch: false } });
        expect((await db.getTlsSeen(SERVER))!.sha256).toBe("aa");
    });

    it("another issuer is a risk", async () => {
        await events.serverProbed(SERVER, probe(cert("aa")));
        await events.serverProbed(SERVER, probe(cert("dd", { issuer: "Other Example CA" })));
        const [entry] = await log.list();
        expect(entry).toMatchObject({
            severity: "risk",
            detail: { issuerChanged: true, oldIssuer: "Example R1 (Example Authority)", newIssuer: "Other Example CA" },
        });
        // Trusted and for the host: it becomes the pin
        expect((await db.getTlsSeen(SERVER))!.sha256).toBe("dd");
    });

    it("a renewal signed by another intermediate of the same authority is to review", async () => {
        await events.serverProbed(SERVER, probe(cert("aa", { issuer: "Example R10 (Example Authority)" })));
        await events.serverProbed(SERVER, probe(cert("bb", { issuer: "Example R11 (Example Authority)" })));
        let all = await log.list();
        expect(all).toHaveLength(1);
        expect(all[0]).toMatchObject({
            severity: "review",
            detail: { issuerChanged: false, oldIssuer: "Example R10 (Example Authority)", newIssuer: "Example R11 (Example Authority)" },
        });
        expect((await db.getTlsSeen(SERVER))!.sha256).toBe("bb");
        // Another authority stays a risk
        await events.serverProbed(SERVER, probe(cert("cc", { issuer: "Example WE1 (Other Example Trust)" })));
        all = await log.list();
        expect(all[0]).toMatchObject({ severity: "risk", dedupeKey: `tls:${SERVER}:cc`, detail: { issuerChanged: true } });
    });

    it("the issuing organization is the label's trailing parentheses, else the whole label", () => {
        expect(issuerOrganization("Example R11 (Example Authority)")).toBe("Example Authority");
        expect(issuerOrganization("Example CA (Example Trust (EU))")).toBe("Example Trust (EU)");
        expect(issuerOrganization("Example Authority")).toBe("Example Authority");
        expect(issuerOrganization("(Example)")).toBe("(Example)");
        expect(issuerOrganization("")).toBeNull();
        expect(issuerOrganization(null)).toBeNull();
    });

    it("each server keeps its own pin", async () => {
        const other = "https://erp.example.com:8443";
        await events.serverProbed(SERVER, probe(cert("aa")));
        await events.serverProbed(other, probe(cert("bb")));
        expect(await log.list()).toEqual([]);
        expect((await db.getTlsSeen(other))!.sha256).toBe("bb");
    });

    it("http and a failed handshake log nothing", async () => {
        const http: ServerProbe = { ...probe(null), scheme: "http", port: 80, tls: null };
        expect(tlsEvent("http://erp.example.com:80", null, http, NOW)).toEqual({ entry: null, pin: null });
        expect(tlsEvent(SERVER, null, probe(null), NOW)).toEqual({ entry: null, pin: null });
        await events.serverProbed(SERVER, probe(cert("aa")));
        await events.serverProbed(SERVER, probe(null, { trusted: null, protocol: null, hostnameMatch: null }));
        expect(await log.list()).toEqual([]);
        expect((await db.getTlsSeen(SERVER))!.sha256).toBe("aa");
    });

    it("a pin survives a cleared log", async () => {
        await events.serverProbed(SERVER, probe(cert("aa")));
        await log.clear();
        expect((await db.getTlsSeen(SERVER))!.sha256).toBe("aa");
    });
});
