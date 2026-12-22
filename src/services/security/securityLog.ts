/**
 * The entries of the security log (table security_log): what the scans
 * found, what changed on the phone and what the app itself did, each kept
 * SECURITY_LOG_DAYS days after the moment it happened.
 *
 * An entry holds no secret and no name of a device, a network or a
 * person: a scan keeps addresses of a private subnet, ports and counts;
 * an account is `url|username`, which the export replaces by an index
 * (securityLogExport.ts).
 */

/** Days an entry is kept, counted from its `at`. */
export const SECURITY_LOG_DAYS = 90;

/** Where an entry comes from: a scan or audit, a change of the phone's settings, an event of the app. */
export type SecurityLogKind = "scan" | "device" | "app";

/** info (no icon), review (« À examiner »), risk (« À corriger »). */
export type SecurityLogSeverity = "info" | "review" | "risk";

/** The types of the scan entries: one per scan kind, and the app audit. */
export type ScanLogType = "scan_phone" | "scan_lan_risky" | "scan_lan_all" | "scan_audit";

/** The translate function the log's texts go through. */
export type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface SecurityLogEntry {
    /** A uuid. */
    id: string;
    /** ISO-8601, when the event happened. */
    at: string;
    kind: SecurityLogKind;
    /** What happened: a ScanLogType, `log_cleared`, or a type of the other producers. */
    type: string;
    severity: SecurityLogSeverity;
    /** A key written at most once; null for an entry that may repeat. */
    dedupeKey: string | null;
    /** `url|username` of an Odoo record, `server:<host>|<user>` of an SSH server; null otherwise. */
    account: string | null;
    /** The CIDR of a private subnet a scan covered; null otherwise. */
    subnet: string | null;
    /** The findings « À corriger » of a scan; null for an entry that counts none. */
    fixCount: number | null;
    /** The type's own fields, as JSON; `{}` when it does not parse. */
    detail: Record<string, unknown>;
}

/**
 * An entry to write. `at` is when the event happened, for a producer that
 * learns of it later: the write caps it at now and drops it past
 * SECURITY_LOG_DAYS; without it the entry is dated now.
 */
export type NewSecurityLogEntry = Pick<SecurityLogEntry, "kind" | "type" | "severity">
    & Partial<Pick<SecurityLogEntry, "at" | "dedupeKey" | "account" | "subnet" | "fixCount" | "detail">>;

/** The page's filters: every entry, or one kind. */
export type SecurityLogFilter = "all" | SecurityLogKind;

/** The filters in display order. */
export const SECURITY_LOG_FILTERS: readonly SecurityLogFilter[] = ["all", "scan", "device", "app"];

/** The entries of one kind, or all of them, in the order given. */
export function filterLog(entries: readonly SecurityLogEntry[], f: SecurityLogFilter): SecurityLogEntry[] {
    return f === "all" ? [...entries] : entries.filter((e) => e.kind === f);
}

/**
 * The floors a leak count is kept as, highest first. The Pwned Passwords
 * list, with every hash and its count, is public: an exact count above a
 * few hundred matches only a handful of hashes, each an already cracked
 * password, so the log and its export keep only the floor.
 */
export const HIBP_COUNT_FLOORS: readonly number[] = [100_000, 1_000, 10, 1];

/** The highest floor of HIBP_COUNT_FLOORS at most `count`; 1 below the lowest. */
export function hibpCountFloor(count: number): number {
    return HIBP_COUNT_FLOORS.find((floor) => count >= floor) ?? 1;
}

/** A detail field as a list of strings; [] when it is not one. */
export function detailList(e: SecurityLogEntry, field: string): string[] {
    const v = e.detail[field];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/**
 * The leaf certificate last accepted for a server (table
 * security_tls_seen), which the next check of that server is compared
 * with (appEvents.ts › tlsEvent).
 */
export interface TlsSeen {
    /** `https://<host>:<port>`. */
    server: string;
    /** SHA-256 of the certificate's DER encoding, lowercase hex. */
    sha256: string;
    /** The issuer as the probe names it (ProbeCertificate.issuer). */
    issuer: string | null;
    /** End of validity, epoch milliseconds. */
    notAfter: number | null;
    /** ISO-8601, when it was accepted. */
    seenAt: string;
}
