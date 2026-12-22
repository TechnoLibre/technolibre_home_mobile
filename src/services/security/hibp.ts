import type { Application } from "../../models/application";
import type { Server } from "../../models/server";
import type { SecurityPluginInterface } from "../../plugins/securityPlugin";
import { accountLabel } from "../../components/options/security/log_view";
import { accountEditRoute } from "../../components/options/security/app_check";
import { hibpCountFloor } from "./securityLog";
import type { NewSecurityLogEntry } from "./securityLog";

/**
 * The leaked password check by k-anonymity, against Have I Been Pwned's
 * Pwned Passwords range API. The SHA-1 of the password is computed here;
 * only its first 5 hexadecimal characters cross the bridge
 * (SecurityPlugin.pwnedRange), and the suffixes native brings back are
 * compared here, so neither the password nor its full hash leaves the
 * phone.
 *
 * Nothing in this module keeps or prints the password, its hash or its
 * suffix: a result holds a count or an error code, and a log entry the
 * count, where the password came from and the account it belongs to.
 */

/** The hexadecimal SHA-1 of the UTF-8 bytes of `text`, uppercase. */
export async function sha1Hex(text: string): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text)));
    return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** The 5-character prefix that is sent, and the 35-character suffix that is compared here. */
export function splitHash(hex: string): { prefix: string; suffix: string } {
    return { prefix: hex.slice(0, 5), suffix: hex.slice(5) };
}

/**
 * How many times `suffix` appears in a range body of `SUFFIX:COUNT` lines,
 * compared without case; 0 when it is absent. A count of 0 is a padding
 * line (Add-Padding), never a match.
 */
export function rangeCount(body: string, suffix: string): number {
    const wanted = suffix.toUpperCase();
    for (const line of body.split(/\r?\n/)) {
        const colon = line.indexOf(":");
        if (colon < 0 || line.slice(0, colon).trim().toUpperCase() !== wanted) continue;
        const count = Number.parseInt(line.slice(colon + 1).trim(), 10);
        return Number.isFinite(count) && count > 0 ? count : 0;
    }
    return 0;
}

/** Why a check gave no answer: the build, the option, the service's rate limit, no network, anything else. */
export type HibpError = "removed" | "option_off" | "rate_limited" | "unreachable" | "failed";

const ERRORS: ReadonlySet<string> = new Set(["removed", "option_off", "rate_limited", "unreachable"]);

export type HibpResult = { kind: "found"; count: number } | { kind: "not_found" } | { kind: "error"; code: HibpError };

/**
 * Checks one password: hashes it, asks native for the range of its
 * prefix, and looks for its suffix there. A rejection reads as its
 * code when it is one of HibpError, `failed` otherwise.
 */
export async function checkPassword(
    password: string,
    plugin: Pick<SecurityPluginInterface, "pwnedRange">,
): Promise<HibpResult> {
    const { prefix, suffix } = splitHash(await sha1Hex(password));
    let body: string;
    try {
        ({ body } = await plugin.pwnedRange({ prefix }));
    } catch (e) {
        const code = (e as { code?: unknown } | null)?.code;
        return { kind: "error", code: typeof code === "string" && ERRORS.has(code) ? (code as HibpError) : "failed" };
    }
    const count = rangeCount(body, suffix);
    return count > 0 ? { kind: "found", count } : { kind: "not_found" };
}

/**
 * A password the app keeps: an Odoo record's, an SSH server's (password
 * sign-in) or the passphrase of an SSH server's key. `account` is the log's
 * form (`url|username`, `server:<host>|<username>`), `label` the one a
 * person reads, `editRoute` the page that changes it (null for a server).
 */
export interface StoredPassword {
    account: string;
    label: string;
    password: string;
    secret: "password" | "passphrase";
    editRoute: string | null;
}

/** The stored passwords, records first, in the order given; empty ones are left out. */
export function storedPasswords(apps: readonly Application[], servers: readonly Server[]): StoredPassword[] {
    const items: StoredPassword[] = [];
    for (const app of apps) {
        if (!app.password) continue;
        const account = `${app.url}|${app.username}`;
        items.push({ account, label: accountLabel(account), password: app.password, secret: "password", editRoute: accountEditRoute(app) });
    }
    for (const s of servers) {
        const account = `server:${s.host}|${s.username}`;
        const label = accountLabel(account);
        if (s.authType === "password" && s.password) {
            items.push({ account, label, password: s.password, secret: "password", editRoute: null });
        }
        if (s.passphrase) items.push({ account, label, password: s.passphrase, secret: "passphrase", editRoute: null });
    }
    return items;
}

/**
 * The log entry of a check: `hibp_found` (risk, with the floor of its
 * count in `detail.countAtLeast`, never the count itself) or
 * `hibp_not_found` (info); null for an error, which is not logged.
 * `source` says where the password came from: typed by hand, stored, or
 * offered at save. `secret`, given for a stored one, goes to
 * `detail.secret`: an SSH server's account holds both a password and a key
 * passphrase, and only this field tells which one to change.
 */
export function hibpEntry(
    r: HibpResult,
    account: string | null,
    source: "manual" | "stored" | "saved",
    secret?: StoredPassword["secret"],
): NewSecurityLogEntry | null {
    const which = secret ? { secret } : {};
    if (r.kind === "found") {
        return { kind: "app", type: "hibp_found", severity: "risk", account, detail: { countAtLeast: hibpCountFloor(r.count), source, ...which } };
    }
    if (r.kind === "not_found") {
        return { kind: "app", type: "hibp_not_found", severity: "info", account, detail: { source, ...which } };
    }
    return null;
}
