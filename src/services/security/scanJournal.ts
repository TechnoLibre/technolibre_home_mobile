import type { AppAudit, ScanKind, ScanState, SecurityPluginInterface } from "../../plugins/securityPlugin";
import { countFindings } from "../../components/options/security/findings";
import { buildLanFindings } from "../../components/options/security/lan_check";
import { buildPortFindings } from "../../components/options/security/ports_check";
import { addressScope } from "../../components/options/security/server_check";
import { detailList } from "./securityLog";
import type { NewSecurityLogEntry, SecurityLogEntry, SecurityLogSeverity, Translate } from "./securityLog";
import type { SecurityLogService } from "./securityLogService";

/**
 * The scans of Options › Sécurité (phone ports, local network) and the app
 * audit as entries of the security log, each compared with the last one
 * of its kind made in the same conditions.
 *
 * A scan entry keeps addresses, ports and counts only: never a name a
 * host announced over mDNS, the network's name or its gateway, and no
 * address at all when the subnet is public (journalSubnet).
 */

/** An audit read again within this delay, with the same accesses and fix count, writes nothing. */
export const AUDIT_REPEAT_MS = 24 * 60 * 60 * 1000;

/** The scans getScan keeps, one per kind. */
const SCAN_KINDS: readonly ScanKind[] = ["phone", "lan_risky", "lan_all"];

/** A dotted IPv4 address as a 32-bit unsigned number; null for anything else. */
function ipv4(text: string): number | null {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
    if (!m) return null;
    const parts = m.slice(1).map(Number);
    if (parts.some((n) => n > 255)) return null;
    return parts.reduce((n, p) => n * 256 + p, 0);
}

function dotted(n: number): string {
    return [24, 16, 8, 0].map((shift) => Math.floor(n / 2 ** shift) % 256).join(".");
}

/**
 * The CIDR as given when its whole range lies in one private or
 * link-local block (10/8, 172.16/12, 192.168/16, 100.64/10, 169.254/16):
 * both its network and its broadcast address are checked, so a short
 * prefix that reaches public addresses is refused. Null otherwise, and
 * for what is not an IPv4 CIDR.
 */
export function journalSubnet(cidr: string | null): string | null {
    if (!cidr) return null;
    const m = /^([\d.]+)\/(\d{1,2})$/.exec(cidr);
    if (!m) return null;
    const address = ipv4(m[1]);
    const prefix = Number(m[2]);
    if (address === null || prefix > 32) return null;
    const size = 2 ** (32 - prefix);
    const network = Math.floor(address / size) * size;
    const first = addressScope(dotted(network));
    const last = addressScope(dotted(network + size - 1));
    if (first !== last || (first !== "private" && first !== "link_local")) return null;
    return cidr;
}

const byNatural = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** The confirmed subnet of a local network scan. */
function lanCidr(s: ScanState): string | null {
    return s.cidr ?? s.lan?.cidr ?? null;
}

/**
 * What a scan found, as keys to compare: `<port>/<exposure>` per open
 * port of the phone; `<address>:<port>` per open port of a host of the
 * local network, `<address>` for a host without one; sorted. [] for a
 * local network scan whose subnet is public. Reads `address` and `ports`
 * only.
 */
export function scanKeys(s: ScanState): string[] {
    if (s.kind === "phone") return (s.phone?.ports ?? []).map((p) => `${p.port}/${p.exposure}`).sort(byNatural);
    if (journalSubnet(lanCidr(s)) === null) return [];
    return (s.lan?.hosts ?? [])
        .flatMap((h) => (h.ports.length ? h.ports.map((p) => `${h.address}:${p.port}`) : [h.address]))
        .sort(byNatural);
}

/** The powerful accesses of the audit as `<packageName>:<access>`, sorted. */
export function auditKeys(a: AppAudit): string[] {
    return a.apps.flatMap((app) => app.accesses.map((x) => `${app.packageName}:${x}`)).sort(byNatural);
}

/** The keys of `a` missing from `b`. */
function minus(a: readonly string[], b: readonly string[]): string[] {
    const other = new Set(b);
    return a.filter((k) => !other.has(k));
}

/** A phone port key (`22/network`), as opposed to a host key of the local network. */
const PHONE_KEY = /^\d+\/(phone|network)$/;

/** The port of a phone port key: `22` for `22/network`. */
function phonePort(key: string): string {
    return key.slice(0, key.indexOf("/"));
}

/**
 * The severity of a scan entry: risk when it holds a finding to fix, a
 * phone port absent from `before`, or a phone port now reachable from
 * the network; review for a scan that did not end done, or a new open
 * port of the local network, which a lease moving a host also adds; info
 * otherwise, a phone port now reachable from the phone only and a new
 * host without open port included.
 */
function scanSeverity(done: boolean, fixCount: number, added: readonly string[], before: readonly string[]): SecurityLogSeverity {
    if (fixCount > 0) return "risk";
    if (!done) return "review";
    const known = new Set(before.filter((k) => PHONE_KEY.test(k)).map(phonePort));
    if (added.some((k) => PHONE_KEY.test(k) && (k.endsWith("/network") || !known.has(phonePort(k))))) return "risk";
    if (added.some((k) => k.includes(":"))) return "review";
    return "info";
}

/** The phone scan's Wi-Fi state: its Wi-Fi part ran on one network from start to end. */
function phoneWifi(s: ScanState): boolean {
    return !!s.phone && s.phone.wifi && !s.phone.wifiLost;
}

/**
 * The entry of a scan that has ended, compared with `previous` when the
 * scan is done and `previous` is a done entry of the same type; null
 * while it runs or stops (`endedAt` null). Dated by the scan's end; its
 * dedupe key names the kind and the start, so the same scan is written
 * once whoever reports it.
 */
export function scanEntry(s: ScanState, previous: SecurityLogEntry | null, t: Translate): NewSecurityLogEntry | null {
    if (s.endedAt === null) return null;
    const type = `scan_${s.kind}`;
    const done = s.status === "done";
    const keys = scanKeys(s);
    const compared = done && previous !== null && previous.type === type && previous.detail.status === "done";
    const before = compared && previous ? detailList(previous, "keys") : [];
    const added = compared ? minus(keys, before) : [];
    const removed = compared ? minus(before, keys) : [];
    const phone = s.kind === "phone";
    const subnet = phone ? null : journalSubnet(lanCidr(s));
    const subnetPublic = !phone && subnet === null;
    const fixCount = countFindings(phone ? buildPortFindings(s, t) : buildLanFindings(s, t)).fix;
    const detail: Record<string, unknown> = {
        status: s.status, failure: s.failure, startedAt: s.startedAt, endedAt: s.endedAt,
        keys, compared, added, removed, subnetPublic,
    };
    if (phone) {
        detail.wifi = phoneWifi(s);
    } else {
        const hosts = s.lan?.hosts ?? [];
        detail.hosts = hosts.length;
        detail.open = subnetPublic ? 0 : hosts.reduce((n, h) => n + h.ports.length, 0);
    }
    return {
        kind: "scan",
        type,
        severity: scanSeverity(done, fixCount, added, before),
        at: new Date(s.endedAt).toISOString(),
        dedupeKey: `scan:${s.kind}:${s.startedAt}`,
        subnet,
        fixCount,
        detail,
    };
}

/**
 * The entry of an audit read at `now`, compared with `previous` (the
 * newest audit entry) when both saw the apps with the same visibility.
 * Null when `previous` is younger than AUDIT_REPEAT_MS and has the same
 * keys and fix count: a page read at each return to the app writes once
 * a day unless something changed.
 */
export function auditEntry(a: AppAudit, fixCount: number, previous: SecurityLogEntry | null, now: Date): NewSecurityLogEntry | null {
    const keys = auditKeys(a);
    const before = previous ? detailList(previous, "keys") : [];
    if (
        previous
        && now.getTime() - Date.parse(previous.at) < AUDIT_REPEAT_MS
        && previous.fixCount === fixCount
        && before.join("\n") === keys.join("\n")
    ) {
        return null;
    }
    const compared = previous !== null && previous.detail.visibility === a.visibility;
    const added = compared ? minus(keys, before) : [];
    const removed = compared ? minus(before, keys) : [];
    const severity: SecurityLogSeverity = fixCount > 0 ? "risk" : added.length ? "review" : "info";
    return {
        kind: "scan",
        type: "scan_audit",
        severity,
        at: now.toISOString(),
        dedupeKey: null,
        fixCount,
        detail: { visibility: a.visibility, apps: a.apps.length, keys, compared, added, removed },
    };
}

/** The error's name for the console: never its message, which may quote what failed. */
function errorName(e: unknown): string {
    return e instanceof Error ? e.name : typeof e;
}

/**
 * Writes the scans and the audits into the log. A scan comes from the
 * `scanProgress` event (watch) and from getScan at boot and at each return
 * to the app (reconcile), so a scan that ended while the app was closed
 * is written too; its dedupe key writes it once. Calls run one at a time,
 * so the previous entry a scan is compared with is always written.
 *
 * Nothing here throws: a failure is warned with the error's name only.
 */
export class ScanJournal {
    private chain: Promise<unknown> = Promise.resolve();

    constructor(
        private readonly log: SecurityLogService,
        private readonly plugin: Pick<SecurityPluginInterface, "getScan" | "addListener">,
        private readonly t: Translate,
    ) {}

    private serial<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.chain.then(fn, fn);
        this.chain = run.catch(() => undefined);
        return run;
    }

    /**
     * Writes the entry of a scan that has ended; resolves whether one was
     * written. A scan that ended before the newest « Vider le journal »
     * is skipped, so the plugin's last scans do not come back after a
     * clear. The entry is compared with the newest earlier done entry of
     * the same type: on the same subnet for the local network, at the same
     * Wi-Fi state for the phone.
     */
    record(s: ScanState): Promise<boolean> {
        return this.serial(async () => {
            try {
                if (s.endedAt === null) return false;
                const [cleared] = await this.log.byType("log_cleared");
                if (cleared && s.endedAt < Date.parse(cleared.at)) return false;
                const dedupeKey = `scan:${s.kind}:${s.startedAt}`;
                const endedAt = new Date(s.endedAt).toISOString();
                const subnet = s.kind === "phone" ? null : journalSubnet(lanCidr(s));
                const previous = (await this.log.byType(`scan_${s.kind}`)).find((e) =>
                    e.dedupeKey !== dedupeKey
                    && e.at < endedAt
                    && e.detail.status === "done"
                    && (s.kind === "phone" ? e.detail.wifi === phoneWifi(s) : subnet !== null && e.subnet === subnet)) ?? null;
                const entry = scanEntry(s, previous, this.t);
                return entry !== null && (await this.log.add(entry)) !== null;
            } catch (e) {
                console.warn("[security] scan not logged:", errorName(e));
                return false;
            }
        });
    }

    /** Reads the last scan of each kind from the plugin and records those that ended. */
    async reconcile(): Promise<void> {
        for (const kind of SCAN_KINDS) {
            try {
                const { scan } = await this.plugin.getScan({ kind });
                if (scan) await this.record(scan);
            } catch (e) {
                console.warn("[security] scan not read for the log:", errorName(e));
            }
        }
    }

    /** Records each scan the `scanProgress` event reports ended; resolves the listener's remover. */
    async watch(): Promise<() => void> {
        try {
            const handle = await this.plugin.addListener("scanProgress", (s) => {
                if (s.endedAt !== null) void this.record(s);
            });
            return () => {
                handle.remove().catch((e: unknown) => console.warn("[security] scan listener not removed:", errorName(e)));
            };
        } catch (e) {
            console.warn("[security] scans not followed for the log:", errorName(e));
            return () => undefined;
        }
    }

    /** Writes the entry of an audit read at `now` (see auditEntry); resolves whether one was written. */
    recordAudit(a: AppAudit, fixCount: number, now: Date = new Date()): Promise<boolean> {
        return this.serial(async () => {
            try {
                const [previous] = await this.log.byType("scan_audit");
                const entry = auditEntry(a, fixCount, previous ?? null, now);
                return entry !== null && (await this.log.add(entry)) !== null;
            } catch (e) {
                console.warn("[security] audit not logged:", errorName(e));
                return false;
            }
        });
    }
}
