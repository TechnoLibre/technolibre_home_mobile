import { Share } from "@capacitor/share";

import { entryDate, entryDetailLines, entrySummary, entryTitle, severityLabel } from "../../components/options/security/log_view";
import { stageShareText } from "../share/noteShareFiles";
import { isShareCancelled } from "../share/shareCancel";
import { SECURITY_LOG_DAYS, hibpCountFloor } from "./securityLog";
import type { SecurityLogEntry, Translate } from "./securityLog";

/**
 * The export of the security log, as text or JSON, through Android's share
 * sheet. Both formats are made from anonymize(entries) only, so no account,
 * server, certificate issuer or host address of the phone's network leaves
 * the phone, whatever the format.
 */

/** A LAN host key: `<address>` or `<address>:<port>`. */
const HOST_KEY = /^(\d{1,3}(?:\.\d{1,3}){3})(:\d+)?$/;

/** Numbers each value in order of first appearance: `<prefix>-1`, `<prefix>-2`… */
class Indexer {
    private readonly seen = new Map<string, string>();

    constructor(private readonly prefix: string) {}

    of(value: string): string {
        let name = this.seen.get(value);
        if (!name) {
            name = `${this.prefix}-${this.seen.size + 1}`;
            this.seen.set(value, name);
        }
        return name;
    }
}

/** The host of an `https://<host>:<port>` URL; the text itself when it does not parse. */
function urlHost(url: string): string {
    try {
        return new URL(url).hostname;
    } catch {
        return url;
    }
}

/**
 * A copy of the entries without identifier, numbered in their order:
 * an account `url|username` becomes `account-N`; an SSH account
 * `server:<host>|<user>` and a `detail.server` URL become `server-N`, one
 * index per host for both; `detail.oldIssuer` and `detail.newIssuer`
 * become `issuer-N`; each host address in `detail.keys`, `added` and
 * `removed` becomes `host-N`, its port kept. `detail.oldNotAfter` and
 * `detail.newNotAfter` become their UTC day, `YYYY-MM-DD`: Certificate
 * Transparency logs index a certificate's end of validity to the second,
 * so the exact pair names the server. A `detail.count` becomes
 * `detail.countAtLeast`, its floor (hibpCountFloor), for an entry written
 * with an exact leak count. Every dedupe key is dropped, since
 * it embeds a server or a scan's time. Subnets, ports, package names, app
 * labels, counts and entry dates stay. The entries given are not changed.
 */
export function anonymize(entries: readonly SecurityLogEntry[]): SecurityLogEntry[] {
    const accounts = new Indexer("account");
    const servers = new Indexer("server");
    const issuers = new Indexer("issuer");
    const hosts = new Indexer("host");
    return entries.map((e) => {
        const detail: Record<string, unknown> = JSON.parse(JSON.stringify(e.detail)) as Record<string, unknown>;
        let account = e.account;
        if (account !== null) {
            const ssh = /^server:(.*)\|[^|]*$/.exec(account);
            account = ssh ? servers.of(ssh[1]) : accounts.of(account);
        }
        if (typeof detail.server === "string") detail.server = servers.of(urlHost(detail.server));
        for (const field of ["oldIssuer", "newIssuer"]) {
            if (typeof detail[field] === "string") detail[field] = issuers.of(detail[field] as string);
        }
        if (typeof detail.count === "number") {
            detail.countAtLeast = hibpCountFloor(detail.count);
            delete detail.count;
        }
        for (const field of ["oldNotAfter", "newNotAfter"]) {
            const ms = detail[field];
            if (typeof ms !== "number") continue;
            const day = new Date(ms);
            detail[field] = Number.isNaN(day.getTime()) ? null : day.toISOString().slice(0, 10);
        }
        for (const field of ["keys", "added", "removed"]) {
            const list = detail[field];
            if (!Array.isArray(list)) continue;
            detail[field] = list.map((k: unknown) => {
                const m = typeof k === "string" ? HOST_KEY.exec(k) : null;
                return m ? hosts.of(m[1]) + (m[2] ?? "") : k;
            });
        }
        return { ...e, account, dedupeKey: null, detail };
    });
}

/** The entries newest first, ties in the order given. */
function newestFirst(entries: readonly SecurityLogEntry[]): SecurityLogEntry[] {
    return [...entries].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** The JSON export: a header, then the anonymized entries, newest first. */
export function exportJson(entries: readonly SecurityLogEntry[], now: Date): string {
    return JSON.stringify({
        format: "erplibre-security-log",
        version: 1,
        exportedAt: now.toISOString(),
        retentionDays: SECURITY_LOG_DAYS,
        entries: anonymize(newestFirst(entries)),
    }, null, 2);
}

/**
 * The text export: a header (title, export date, what was replaced, the
 * retention), then one line per anonymized entry, newest first (date,
 * severity, title, summary), each followed by its detail lines indented
 * by two spaces.
 */
export function exportText(entries: readonly SecurityLogEntry[], t: Translate, locale: string, now: Date): string {
    const lines = [
        t("security.log.title"),
        t("security.log.export.exported_at", { date: now.toLocaleString(locale, { dateStyle: "short", timeStyle: "short" }) }),
        t("security.log.export.anonymized"),
        t("security.log.retention"),
        "",
    ];
    for (const e of anonymize(newestFirst(entries))) {
        const parts = [entryDate(e, locale), severityLabel(e.severity, t), entryTitle(e, t), entrySummary(e, t)];
        lines.push(parts.filter(Boolean).join(" · "));
        for (const detail of entryDetailLines(e, t, locale)) lines.push(`  ${detail}`);
    }
    return lines.join("\n") + "\n";
}

/**
 * Shares the log as `security-log-YYYY-MM-DD.txt` or `.json` (the UTC date
 * of `now`): "empty" without writing anything for an empty log,
 * "cancelled" when the share sheet is closed; any other failure rejects.
 */
export async function shareSecurityLog(
    format: "text" | "json",
    entries: readonly SecurityLogEntry[],
    t: Translate,
    locale: string,
    now: Date = new Date(),
): Promise<"shared" | "empty" | "cancelled"> {
    if (!entries.length) return "empty";
    const day = now.toISOString().slice(0, 10);
    const text = format === "json" ? exportJson(entries, now) : exportText(entries, t, locale, now);
    const uri = await stageShareText(`security-log-${day}.${format === "json" ? "json" : "txt"}`, text);
    try {
        await Share.share({
            title: t("security.log.title"),
            files: [uri],
            dialogTitle: t(format === "json" ? "security.log.export_json" : "security.log.export_text"),
        });
    } catch (e) {
        if (isShareCancelled(e)) return "cancelled";
        throw e;
    }
    return "shared";
}
