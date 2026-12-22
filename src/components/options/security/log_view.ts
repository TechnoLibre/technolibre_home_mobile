import { detailList, hibpCountFloor } from "../../../services/security/securityLog";
import type { SecurityLogEntry, SecurityLogSeverity, Translate } from "../../../services/security/securityLog";

/**
 * The texts of a security log entry, shared by the log page and the text
 * export: its title, its one-line summary, its detail lines and the day
 * it belongs to. Each reads the entry only, so the export, which formats
 * the anonymized entries, names `server-N` or `host-N` where the page
 * names the host.
 */

/** The glyph before a severity; aria-hidden, the word after it carries the meaning. */
export const SEVERITY_ICONS: Record<SecurityLogSeverity, string> = { risk: "⚠", review: "•", info: "" };

/** The word of a severity: « À corriger », « À examiner », nothing for info. */
export function severityLabel(s: SecurityLogSeverity, t: Translate): string {
    if (s === "risk") return t("security.status.fix");
    if (s === "review") return t("security.status.review");
    return "";
}

/** The failure codes of a stopped scan that `security.log.failure.<code>` names; any other is shown as is. */
const FAILURE_TEXTS = new Set([
    "left_screen", "left_page", "not_started", "network_changed", "bind_failed", "process_killed", "failed",
]);

function detailText(e: SecurityLogEntry, field: string): string | null {
    const v = e.detail[field];
    return typeof v === "string" && v ? v : null;
}

/**
 * An entry's account as a person reads it: `username @ host` for an Odoo
 * record (`url|username`, the port kept when it is not the scheme's) and
 * for an SSH server (`server:<host>|<user>`); a value without `|`, such as
 * the `account-N` of an export, as it is.
 */
export function accountLabel(account: string): string {
    const bar = account.indexOf("|");
    if (bar < 0) return account;
    const where = account.slice(0, bar);
    const user = account.slice(bar + 1);
    if (where.startsWith("server:")) return `${user} @ ${where.slice("server:".length)}`;
    try {
        return `${user} @ ${new URL(where).host}`;
    } catch {
        return `${user} @ ${where}`;
    }
}

/** The entry's title, `security.log.type.<type>`, with the app, the server and the account it names. */
export function entryTitle(e: SecurityLogEntry, t: Translate): string {
    return t(`security.log.type.${e.type}`, {
        app: detailText(e, "label") ?? detailText(e, "packageName") ?? "?",
        server: detailText(e, "server") ?? "?",
        account: e.account !== null ? accountLabel(e.account) : "?",
    });
}

/**
 * The entry's summary: for a scan, its count « à corriger », what is new
 * since the scan it was compared with, and its status when it did not
 * end done; "" for an entry that has nothing to add to its title.
 */
export function entrySummary(e: SecurityLogEntry, t: Translate): string {
    if (e.kind !== "scan") return "";
    const parts: string[] = [];
    if (e.fixCount !== null) parts.push(t("security.log.summary.scan", { fix: e.fixCount }));
    const added = detailList(e, "added");
    if (e.detail.compared === true && added.length) parts.push(t("security.log.summary.added", { count: added.length }));
    const status = detailText(e, "status");
    if (status && status !== "done") parts.push(t(`security.log.status.${status}`));
    return parts.join(" · ");
}

/** The entry's date and time, short, in `locale`. */
export function entryDate(e: SecurityLogEntry, locale: string): string {
    return new Date(e.at).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
}

/** The entry's time, short, in `locale`. */
export function entryTime(e: SecurityLogEntry, locale: string): string {
    return new Date(e.at).toLocaleTimeString(locale, { timeStyle: "short" });
}

/**
 * The lines under an entry's summary. For a scan: its status and why it
 * stopped; the subnet of a local network scan, or that it was public and
 * nothing of it was kept; the hosts and open ports found; that the
 * phone's Wi-Fi part did not run; the accesses the audit counted; then
 * what was added and removed since the scan it was compared with, that
 * nothing changed, or why it was compared with none (notComparedKey).
 * For a phone change: the package of the app it names; for lost changes,
 * how many. For an app event: see appDetailLines.
 */
export function entryDetailLines(e: SecurityLogEntry, t: Translate, locale: string): string[] {
    if (e.kind === "device") return deviceDetailLines(e, t);
    if (e.kind === "app") return appDetailLines(e, t, locale);
    if (e.kind !== "scan") return [];
    const lines: string[] = [];
    const status = detailText(e, "status");
    if (status) lines.push(t("security.log.detail.status", { status: t(`security.log.status.${status}`) }));
    const failure = detailText(e, "failure");
    if (failure) {
        const text = FAILURE_TEXTS.has(failure) ? t(`security.log.failure.${failure}`) : failure;
        lines.push(t("security.log.detail.failure", { failure: text }));
    }
    if (e.type === "scan_lan_risky" || e.type === "scan_lan_all") {
        if (e.subnet) lines.push(t("security.log.detail.subnet", { subnet: e.subnet }));
        else if (e.detail.subnetPublic === true) lines.push(t("security.log.detail.subnet_public"));
    }
    if (typeof e.detail.hosts === "number" && typeof e.detail.open === "number") {
        lines.push(t("security.log.detail.hosts", { hosts: e.detail.hosts, open: e.detail.open }));
    }
    if (e.type === "scan_phone" && e.detail.wifi === false) lines.push(t("security.log.detail.no_wifi"));
    if (e.type === "scan_audit") lines.push(t("security.log.detail.accesses", { count: detailList(e, "keys").length }));
    if (e.detail.compared === true) {
        const added = detailList(e, "added");
        const removed = detailList(e, "removed");
        if (added.length) lines.push(t("security.log.detail.added", { keys: added.join(", ") }));
        if (removed.length) lines.push(t("security.log.detail.removed", { keys: removed.join(", ") }));
        if (!added.length && !removed.length) lines.push(t("security.log.detail.no_change"));
    } else {
        lines.push(t(notComparedKey(e, status)));
    }
    return lines;
}

function deviceDetailLines(e: SecurityLogEntry, t: Translate): string[] {
    const lines: string[] = [];
    const pkg = detailText(e, "packageName");
    if (pkg) lines.push(t("security.log.detail.package", { package: pkg }));
    if (e.type === "changes_dropped" && typeof e.detail.count === "number") {
        lines.push(t("security.log.detail.dropped", { count: e.detail.count }));
    }
    return lines;
}

/** The BiometryError codes `security.log.code.<code>` names; any other is shown as is. */
const BIOMETRY_CODES = new Set(["biometryLockout", "authenticationFailed", "userCancel", "systemCancel", "unknown"]);

/**
 * The lines of an app event: the account it concerns; what a revocation
 * means; how a key was renewed; where and why a biometric unlock was
 * refused; for a changed certificate, its issuer against the previous
 * one, its end of validity, and why the phone refuses it, which keeps the
 * previous certificate as the reference; for a leaked password check, the
 * leak count, where the password came from, and whether it is an SSH
 * key's passphrase rather than the server's password.
 */
function appDetailLines(e: SecurityLogEntry, t: Translate, locale: string): string[] {
    const lines: string[] = [];
    if (e.account !== null) lines.push(t("security.log.detail.account", { account: accountLabel(e.account) }));
    if (e.type === "revoked") lines.push(t("security.log.detail.revoked"));
    const via = detailText(e, "via");
    if (e.type === "key_renewed" && (via === "key" || via === "password")) lines.push(t(`security.log.detail.via.${via}`));
    if (e.type === "biometry_failed") {
        const where = detailText(e, "where");
        if (where === "startup" || where === "action" || where === "reveal") lines.push(t(`security.log.detail.where.${where}`));
        const code = detailText(e, "code");
        if (code) {
            lines.push(t("security.log.detail.code", { code: BIOMETRY_CODES.has(code) ? t(`security.log.code.${code}`) : code }));
        }
    }
    const floor = typeof e.detail.countAtLeast === "number" ? e.detail.countAtLeast
        : typeof e.detail.count === "number" ? hibpCountFloor(e.detail.count) : null;
    if (e.type === "hibp_found" && floor !== null) {
        lines.push(floor >= 10
            ? t("security.log.detail.hibp_count", { count: floor.toLocaleString(locale) })
            : t("security.log.detail.hibp_count_few"));
    }
    const source = detailText(e, "source");
    if ((e.type === "hibp_found" || e.type === "hibp_not_found") && (source === "manual" || source === "stored" || source === "saved")) {
        lines.push(t(`security.log.detail.hibp_source.${source}`));
    }
    if ((e.type === "hibp_found" || e.type === "hibp_not_found") && detailText(e, "secret") === "passphrase") {
        lines.push(t("security.log.detail.hibp_secret.passphrase"));
    }
    if (e.type === "tls_changed") {
        const oldIssuer = detailText(e, "oldIssuer") ?? "?";
        const newIssuer = detailText(e, "newIssuer") ?? "?";
        // The two names compared, not issuerChanged: an export numbers one issuer the same in both fields
        lines.push(oldIssuer !== newIssuer
            ? t("security.log.detail.issuer_changed", { old: oldIssuer, new: newIssuer })
            : t("security.log.detail.issuer_same", { issuer: newIssuer }));
        const until = notAfterDate(e.detail.newNotAfter, locale);
        if (until) lines.push(t("security.log.detail.valid_until", { date: until }));
        if (e.detail.trusted === false) lines.push(t("security.log.detail.untrusted"));
        if (e.detail.hostnameMatch === false) lines.push(t("security.log.detail.hostname_mismatch"));
        // Only a certificate trusted for the host replaces the reference; null is a handshake that did not tell
        const refused = [e.detail.trusted, e.detail.hostnameMatch].some((v) => v === false || v === null);
        if (refused) lines.push(t("security.log.detail.pin_kept"));
    }
    return lines;
}

/**
 * A certificate's end of validity as a medium date: epoch milliseconds,
 * as the log stores it, on the phone's day; `YYYY-MM-DD`, as the export
 * writes it, on that UTC day. Null for anything else.
 */
function notAfterDate(v: unknown, locale: string): string | null {
    if (typeof v === "number" && Number.isFinite(v)) return new Date(v).toLocaleDateString(locale, { dateStyle: "medium" });
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        const day = new Date(`${v}T00:00:00.000Z`);
        if (!Number.isNaN(day.getTime())) return day.toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" });
    }
    return null;
}

/**
 * Why a scan entry was compared with none: it did not end done, an audit
 * found no earlier one with the same app visibility, a phone scan none
 * at the same Wi-Fi state, a local network scan none on the same subnet.
 */
function notComparedKey(e: SecurityLogEntry, status: string | null): string {
    if (e.type === "scan_audit") return "security.log.detail.not_compared_audit";
    if (status !== "done") return "security.log.detail.not_compared_unfinished";
    if (e.type === "scan_phone") return "security.log.detail.not_compared_phone";
    return "security.log.detail.not_compared";
}

const DAY_FORMAT: Intl.DateTimeFormatOptions = { weekday: "long", year: "numeric", month: "long", day: "numeric" };

/**
 * The entries grouped by the local day of their `at`, in the order given
 * (newest first from the log), each group named by its day in `locale`.
 */
export function groupByDay(
    entries: readonly SecurityLogEntry[],
    locale: string,
): Array<{ day: string; entries: SecurityLogEntry[] }> {
    const groups: Array<{ key: string; day: string; entries: SecurityLogEntry[] }> = [];
    for (const e of entries) {
        const d = new Date(e.at);
        const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
        let group = groups.find((g) => g.key === key);
        if (!group) {
            group = { key, day: d.toLocaleDateString(locale, DAY_FORMAT), entries: [] };
            groups.push(group);
        }
        group.entries.push(e);
    }
    return groups.map(({ day, entries: list }) => ({ day, entries: list }));
}
