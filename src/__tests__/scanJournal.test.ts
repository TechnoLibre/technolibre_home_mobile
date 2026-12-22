import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { SecurityLogService } from "../services/security/securityLogService";
import type { SecurityLogEntry } from "../services/security/securityLog";
import {
    AUDIT_REPEAT_MS,
    ScanJournal,
    auditKeys,
    journalSubnet,
    scanEntry,
    scanKeys,
} from "../services/security/scanJournal";
import { exportJson, exportText } from "../services/security/securityLogExport";
import type {
    AppAudit,
    AuditApp,
    LanHost,
    LanPort,
    PhonePort,
    PortExposure,
    ScanKind,
    ScanRule,
    ScanState,
    SecurityPluginInterface,
} from "../plugins/securityPlugin";
import { t } from "../i18n";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 10);
/** Minutes after T0, in epoch milliseconds. */
const min = (n: number) => T0 + n * 60_000;

const tr = (key: string, params?: Record<string, string | number>) => t(key, params);

const port = (p: number, exposure: PortExposure, rule: ScanRule | null = null): PhonePort =>
    ({ port: p, service: null, exposure, rule });

/** A phone scan started at `startedAt` minutes, ended one minute later. */
function phoneScan(startedAt: number, ports: PhonePort[], over: Partial<ScanState> = {}, wifiLost = false): ScanState {
    return {
        kind: "phone", status: "done", failure: null, cidr: null, phase: null,
        startedAt: min(startedAt), endedAt: min(startedAt + 1), done: 1, total: 1,
        phone: { wifi: !wifiLost, wifiLost, ports }, lan: null, ...over,
    };
}

const host = (address: string, ports: number[] = [], over: Partial<LanHost> = {}): LanHost => ({
    address, names: [], gateway: false,
    ports: ports.map((p): LanPort => ({ port: p, service: null, rule: null })), ...over,
});

/** A local network scan of `cidr` started at `startedAt` minutes, ended one minute later. */
function lanScan(kind: ScanKind, startedAt: number, cidr: string, hosts: LanHost[], over: Partial<ScanState> = {}): ScanState {
    return {
        kind, status: "done", failure: null, cidr, phase: null,
        startedAt: min(startedAt), endedAt: min(startedAt + 1), done: 1, total: 1, phone: null,
        lan: { cidr, gateway: null, ssid: null, hosts, otherNames: [] }, ...over,
    };
}

function appOf(packageName: string, over: Partial<AuditApp> = {}): AuditApp {
    return {
        packageName, label: null, system: false, source: "store", installer: null, initiator: null,
        accesses: [], sensitive: [], lastUsedMs: null, firstInstallMs: null, ...over,
    };
}

const audit = (apps: AuditApp[]): AppAudit =>
    ({ visibility: "full", usageAccess: true, usageRead: true, unreadAccesses: [], apps });

type Plugin = Pick<SecurityPluginInterface, "getScan" | "addListener">;

let db: DatabaseService;
let now: number;
let log: SecurityLogService;
let scans: Partial<Record<ScanKind, ScanState | null>>;
let listener: ((s: ScanState) => void) | null;
let removed: number;
let plugin: Plugin;
let journal: ScanJournal;

beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await db.createSecurityLogTable();
    now = min(1_000);
    log = new SecurityLogService(db, () => new Date(now));
    scans = {};
    listener = null;
    removed = 0;
    plugin = {
        getScan: vi.fn(async ({ kind }: { kind: ScanKind }) => ({ scan: scans[kind] ?? null, running: null })),
        addListener: vi.fn(async (_event: "scanProgress", fn: (s: ScanState) => void) => {
            listener = fn;
            return { remove: async () => { removed++; listener = null; } };
        }),
    } as unknown as Plugin;
    journal = new ScanJournal(log, plugin, tr);
});

afterEach(() => {
    vi.restoreAllMocks();
});

/** The entries of one type, oldest first. */
async function ofType(type: string): Promise<SecurityLogEntry[]> {
    return (await log.byType(type)).reverse();
}

describe("journalSubnet and keys", () => {
    it("keeps a private or link-local subnet only", () => {
        expect(journalSubnet("192.0.2.0/24")).toBeNull();
        expect(journalSubnet("10.0.0.0/24")).toBe("10.0.0.0/24");
        expect(journalSubnet("172.16.4.0/22")).toBe("172.16.4.0/22");
        expect(journalSubnet("192.168.0.0/24")).toBe("192.168.0.0/24");
        expect(journalSubnet("100.64.0.0/16")).toBe("100.64.0.0/16");
        expect(journalSubnet("169.254.0.0/16")).toBe("169.254.0.0/16");
        expect(journalSubnet("198.51.100.0/24")).toBeNull();
        expect(journalSubnet("10.0.0.0/7")).toBeNull();
        expect(journalSubnet("10.0.0.0")).toBeNull();
        expect(journalSubnet(null)).toBeNull();
    });

    it("names ports, hosts and accesses, sorted", () => {
        expect(scanKeys(phoneScan(0, [port(5555, "network"), port(22, "phone")]))).toEqual(["22/phone", "5555/network"]);
        expect(scanKeys(lanScan("lan_all", 0, "10.0.0.0/24", [host("10.0.0.9", [8080, 22]), host("10.0.0.10")])))
            .toEqual(["10.0.0.9:22", "10.0.0.9:8080", "10.0.0.10"]);
        expect(auditKeys(audit([appOf("com.example.b", { accesses: ["vpn"] }), appOf("com.example.a", { accesses: ["overlay", "accessibility"] })])))
            .toEqual(["com.example.a:accessibility", "com.example.a:overlay", "com.example.b:vpn"]);
    });
});

describe("ScanJournal", () => {
    it("compares with the last done scan of the same type and subnet", async () => {
        await journal.record(phoneScan(0, [port(22, "network")]));
        await journal.record(phoneScan(10, [port(22, "network"), port(5555, "network")]));
        const [first, second] = await ofType("scan_phone");
        expect(first.detail).toMatchObject({ compared: false, added: [], removed: [], wifi: true });
        expect(second.detail).toMatchObject({ compared: true, added: ["5555/network"], removed: [] });
        expect(second.severity).toBe("risk");
        expect(second.at).toBe(new Date(min(11)).toISOString());

        // Without Wi-Fi no port is network: never compared with a Wi-Fi scan
        await journal.record(phoneScan(20, [port(22, "phone"), port(5555, "phone")], {}, true));
        const noWifi = (await ofType("scan_phone"))[2];
        expect(noWifi.detail).toMatchObject({ compared: false, added: [], wifi: false });
        expect(noWifi.severity).not.toBe("risk");

        // The next Wi-Fi scan compares with the last Wi-Fi one
        await journal.record(phoneScan(30, [port(22, "network"), port(5555, "phone")]));
        await journal.record(phoneScan(40, [port(22, "network"), port(5555, "network")]));
        const [, , , phoneOnly, network] = await ofType("scan_phone");
        expect(phoneOnly.detail).toMatchObject({ compared: true, added: ["5555/phone"], removed: ["5555/network"] });
        expect(phoneOnly.severity).toBe("info");
        expect(network.detail).toMatchObject({ compared: true, added: ["5555/network"], removed: ["5555/phone"] });
        expect(network.severity).toBe("risk");

        // A new port is risk even when it answers on the phone only
        await journal.record(phoneScan(50, [port(22, "network"), port(5555, "network"), port(8080, "phone")]));
        const newPort = (await ofType("scan_phone"))[5];
        expect(newPort.detail).toMatchObject({ compared: true, added: ["8080/phone"], removed: [] });
        expect(newPort.severity).toBe("risk");

        await journal.record(lanScan("lan_risky", 100, "10.0.0.0/24", [host("10.0.0.5", [22])]));
        await journal.record(lanScan("lan_risky", 110, "10.0.0.0/24", [host("10.0.0.5", [22])]));
        await journal.record(lanScan("lan_risky", 120, "10.1.0.0/24", [host("10.1.0.5", [22])]));
        const risky = await ofType("scan_lan_risky");
        expect(risky.map((e) => e.detail.compared)).toEqual([false, true, false]);
        expect(risky[1].detail).toMatchObject({ added: [], removed: [] });
        expect(risky[1].severity).toBe("info");
        expect(risky.map((e) => e.subnet)).toEqual(["10.0.0.0/24", "10.0.0.0/24", "10.1.0.0/24"]);

        await journal.record(lanScan("lan_all", 200, "10.0.0.0/24", [host("10.0.0.5", [8080])]));
        await journal.record(lanScan("lan_all", 210, "10.0.0.0/24", [host("10.0.0.5", [8080]), host("10.0.0.30")]));
        await journal.record(lanScan("lan_all", 220, "10.0.0.0/24", [host("10.0.0.6", [8080]), host("10.0.0.30")]));
        const [, newHost, moved] = await ofType("scan_lan_all");
        expect(newHost.detail).toMatchObject({ compared: true, added: ["10.0.0.30"], removed: [] });
        expect(newHost.severity).toBe("info");
        expect(moved.detail).toMatchObject({ compared: true, added: ["10.0.0.6:8080"], removed: ["10.0.0.5:8080"] });
        expect(moved.severity).toBe("review");
        expect(moved.at).toBe(new Date(min(221)).toISOString());
    });

    it("a cancelled scan is logged, never compared, never a reference", async () => {
        await journal.record(phoneScan(0, [port(22, "network")]));
        await journal.record(phoneScan(10, [], { status: "cancelled" }));
        await journal.record(phoneScan(20, [port(22, "network")]));
        const [, cancelled, last] = await ofType("scan_phone");
        expect(cancelled.detail).toMatchObject({ status: "cancelled", compared: false, added: [], removed: [] });
        expect(cancelled.severity).toBe("review");
        expect(last.detail).toMatchObject({ compared: true, added: [], removed: [] });
    });

    it("records a scan once, from the event and from getScan", async () => {
        const s = phoneScan(0, [port(22, "network")]);
        scans.phone = s;
        expect(await journal.record(s)).toBe(true);
        expect(await journal.record(s)).toBe(false);
        await journal.reconcile();
        const all = await log.list();
        expect(all).toHaveLength(1);
        expect(all[0].dedupeKey).toBe(`scan:phone:${s.startedAt}`);
        expect(plugin.getScan).toHaveBeenCalledTimes(3);
    });

    it("a running or stopping scan writes nothing", async () => {
        expect(await journal.record(phoneScan(0, [], { status: "running", endedAt: null }))).toBe(false);
        expect(await journal.record(phoneScan(0, [], { status: "cancelled", endedAt: null }))).toBe(false);
        expect(scanEntry(phoneScan(0, [], { endedAt: null }), null, tr)).toBeNull();
        expect(await log.list()).toEqual([]);
    });

    it("a public Wi-Fi subnet is never stored, nor its hosts", async () => {
        await journal.record(lanScan("lan_all", 0, "198.51.100.0/24", [host("198.51.100.7", [22])]));
        const [e] = await log.list();
        expect(e.subnet).toBeNull();
        expect(e.detail).toMatchObject({ subnetPublic: true, keys: [], hosts: 1, open: 0 });
        expect(JSON.stringify(e)).not.toContain("198.51.100");
    });

    it("no mDNS name is stored nor exported", async () => {
        const s = lanScan("lan_all", 0, "10.0.0.0/24", [host("10.0.0.7", [22], { names: ["alice-phone.local"] })]);
        s.lan = { ...s.lan!, otherNames: ["alice-tv.local"], ssid: "alice-home", gateway: "10.0.0.1" };
        await journal.record(s);
        const [e] = await log.list();
        expect(e.detail.hosts).toBe(1);
        expect(e.detail.open).toBe(1);
        const exportedAt = new Date(now);
        for (const text of [JSON.stringify(e), exportJson([e], exportedAt), exportText([e], tr, "fr", exportedAt)]) {
            expect(text).not.toContain("alice");
        }
    });

    it("a cleared log does not take back the plugin's last scans", async () => {
        const s = phoneScan(0, [port(22, "network")]);
        scans.phone = s;
        await journal.record(s);
        await log.clear();
        await journal.reconcile();
        expect((await log.list()).map((e) => e.type)).toEqual(["log_cleared"]);

        const after = phoneScan(1_000, [port(22, "network")]);
        now = min(1_010);
        expect(await journal.record(after)).toBe(true);
        const scansLogged = await log.byType("scan_phone");
        expect(scansLogged).toHaveLength(1);
        expect(scansLogged[0].detail.compared).toBe(false);
    });

    it("counts the findings to fix", async () => {
        await journal.record(phoneScan(0, [port(5555, "network", "adb"), port(22, "phone")]));
        const [e] = await log.list();
        expect(e.fixCount).toBe(1);
        expect(e.severity).toBe("risk");
    });

    it("an audit identical to the last one within 24 h writes nothing", async () => {
        now = min(0) + 10 * DAY;
        const apps = [appOf("com.example.vpn", { accesses: ["vpn"] })];
        expect(await journal.recordAudit(audit(apps), 0, new Date(min(0)))).toBe(true);
        expect(await journal.recordAudit(audit(apps), 0, new Date(min(60)))).toBe(false);
        expect(await log.byType("scan_audit")).toHaveLength(1);
        expect(await journal.recordAudit(audit(apps), 0, new Date(min(0) + AUDIT_REPEAT_MS + 60 * 60_000))).toBe(true);
        expect(await log.byType("scan_audit")).toHaveLength(2);
        const more = [...apps, appOf("com.example.reader", { accesses: ["accessibility"] })];
        expect(await journal.recordAudit(audit(more), 0, new Date(min(0) + AUDIT_REPEAT_MS + 2 * 60 * 60_000))).toBe(true);
        const [latest] = await log.byType("scan_audit");
        expect(latest.detail).toMatchObject({ compared: true, added: ["com.example.reader:accessibility"], removed: [] });
        expect(latest).toMatchObject({ kind: "scan", type: "scan_audit", dedupeKey: null, fixCount: 0, severity: "review" });
    });

    it("an audit with another fix count within 24 h is written", async () => {
        const apps = [appOf("com.example.vpn", { accesses: ["vpn"] })];
        await journal.recordAudit(audit(apps), 0, new Date(min(0)));
        expect(await journal.recordAudit(audit(apps), 1, new Date(min(60)))).toBe(true);
        const [latest] = await log.byType("scan_audit");
        expect(latest).toMatchObject({ fixCount: 1, severity: "risk" });
    });

    it("watch records each terminal event and its remover removes the listener", async () => {
        const remove = await journal.watch();
        expect(plugin.addListener).toHaveBeenCalledWith("scanProgress", expect.any(Function));
        listener!(phoneScan(0, [], { status: "running", endedAt: null }));
        listener!(phoneScan(0, [port(22, "network")]));
        listener!(lanScan("lan_risky", 10, "10.0.0.0/24", [host("10.0.0.5", [22])], { status: "interrupted", failure: "network_changed" }));
        await vi.waitFor(async () => expect(await log.list()).toHaveLength(2));
        const [lan, phone] = await log.list();
        expect(phone.type).toBe("scan_phone");
        expect(lan.detail).toMatchObject({ status: "interrupted", failure: "network_changed", compared: false });
        remove();
        await vi.waitFor(() => expect(removed).toBe(1));
    });

    it("a log that fails to write never throws", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        vi.spyOn(log, "add").mockRejectedValue(new TypeError("boom"));
        expect(await journal.record(phoneScan(0, []))).toBe(false);
        expect(await journal.recordAudit(audit([]), 0, new Date(min(0)))).toBe(false);
        vi.mocked(plugin.getScan).mockRejectedValue(new Error("bad_kind"));
        await journal.reconcile();
        for (const call of warn.mock.calls) expect(call.join(" ")).not.toContain("boom");
        expect(warn).toHaveBeenCalled();
    });

    it("never dates a scan 90 days back", async () => {
        now = T0 + 91 * DAY;
        expect(await journal.record(phoneScan(0, []))).toBe(false);
    });
});
