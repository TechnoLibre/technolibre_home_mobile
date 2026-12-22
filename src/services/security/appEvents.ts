import type { ApplicationID } from "../../models/application";
import type { ServerProbe } from "../../plugins/securityPlugin";
import type { DatabaseService } from "../databaseService";
import type { NewSecurityLogEntry, SecurityLogSeverity, TlsSeen } from "./securityLog";
import type { SecurityLogService } from "./securityLogService";

/**
 * The app's own events in the security log (kind `app`): a pairing, a
 * revocation by the server, a key renewal, a refused biometric unlock and
 * a server certificate that changes. Every entry about an account names
 * it `url|username`; none holds a key, a password or a code.
 *
 * This module imports types only, so biometryUtils.ts, which runs before
 * the database opens, can note a failure here without loading the log.
 */

/** What the pairing and the key renewal tell the log; set on them by app.ts. */
export interface SecurityEventSink {
    paired(app: ApplicationID, repaired: boolean): void;
    revoked(app: ApplicationID): void;
    keyRenewed(app: ApplicationID, via: "key" | "password"): void;
}

/** Where a biometric prompt was refused: the app's start, a protected action, the reveal of a stored password. */
export type BiometryWhere = "startup" | "action" | "reveal";

/** localStorage key of the refused unlocks not yet written to the log. */
export const BIOMETRY_PENDING_KEY = "erplibre.security_log.pending";
/** The most refused unlocks kept waiting; older ones go first. */
export const BIOMETRY_PENDING_MAX = 50;

const WHERES: readonly string[] = ["startup", "action", "reveal"];

interface PendingFailure {
    /** ISO-8601, when the prompt was refused. */
    at: string;
    code: string;
    where: BiometryWhere;
}

let flusher: (() => void) | null = null;

function warnFailed(what: string, e: unknown): void {
    console.warn(`[security] ${what}:`, e instanceof Error ? e.name : typeof e);
}

function storage(): Storage | null {
    return typeof localStorage === "undefined" ? null : localStorage;
}

/** The queued failures; [] for a missing or unparsable queue, invalid items dropped. */
function readPending(): PendingFailure[] {
    const raw = storage()?.getItem(BIOMETRY_PENDING_KEY);
    if (!raw) return [];
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is PendingFailure => {
        if (!p || typeof p !== "object") return false;
        const o = p as Record<string, unknown>;
        return typeof o.at === "string" && typeof o.code === "string" && typeof o.where === "string"
            && WHERES.includes(o.where);
    });
}

const sameFailure = (a: PendingFailure, b: PendingFailure) => a.at === b.at && a.code === b.code && a.where === b.where;

/**
 * Queues a refused biometric prompt in localStorage, keeping the newest
 * BIOMETRY_PENDING_MAX, then calls the flusher set by setBiometryFlusher.
 * The queue outlives a start that stops at the prompt, before the
 * database holding the log is open; AppEventLog.flushBiometry writes it
 * later. Never throws.
 */
export function noteBiometryFailure(code: string, where: BiometryWhere, now: Date = new Date()): void {
    try {
        const s = storage();
        if (!s) return;
        const list = [...readPending(), { at: now.toISOString(), code, where }].slice(-BIOMETRY_PENDING_MAX);
        s.setItem(BIOMETRY_PENDING_KEY, JSON.stringify(list));
    } catch (e) {
        warnFailed("refused unlock not kept", e);
        return;
    }
    try {
        flusher?.();
    } catch (e) {
        warnFailed("refused unlock not written", e);
    }
}

/** The function noteBiometryFailure calls once a failure is queued; null for none (before the log exists). */
export function setBiometryFlusher(fn: (() => void) | null): void {
    flusher = fn;
}

/** biometryLockout (too many tries) is a risk, authenticationFailed (not recognized) to review, any other code info. */
export function biometrySeverity(code: string): SecurityLogSeverity {
    if (code === "biometryLockout") return "risk";
    if (code === "authenticationFailed") return "review";
    return "info";
}

/**
 * The organization of an issuer label as ServerProbeMath.issuerLabel
 * writes it: the text in its trailing parentheses for "CN (O)" (nested
 * parentheses kept), else the whole label, which is then the CN or the O
 * alone. A certificate authority signs from several intermediates whose
 * CN differs while the O stays, so tlsEvent compares this part. Null for
 * a null or empty label.
 */
export function issuerOrganization(label: string | null): string | null {
    if (!label) return null;
    const s = label.trimEnd();
    if (!s.endsWith(")")) return s;
    let depth = 0;
    for (let i = s.length - 1; i >= 0; i--) {
        if (s[i] === ")") depth++;
        else if (s[i] === "(" && --depth === 0) {
            const org = s.slice(i + 1, -1).trim();
            return i > 0 && org ? org : s;
        }
    }
    return s;
}

/**
 * What a probe of `server` (`https://<host>:<port>`) means for the log,
 * given the certificate `seen` last accepted for it. No leaf certificate
 * with a digest (http, a handshake that read none) and the same leaf as
 * `seen` give nothing. A first leaf the phone trusts for the host becomes
 * the pin without an entry. Another leaf gives a `tls_changed` entry:
 * `risk` when the phone does not trust it, it does not cover the host or
 * its issuing organization differs (issuerOrganization), `review`
 * otherwise, as for a renewal signed by another intermediate of the same
 * authority; its dedupe key holds the new
 * digest, so a certificate is logged once per server. Only a leaf the
 * phone trusts for the host replaces the pin.
 */
export function tlsEvent(
    server: string,
    seen: TlsSeen | null,
    probe: ServerProbe,
    now: Date,
): { entry: NewSecurityLogEntry | null; pin: TlsSeen | null } {
    const tls = probe.tls;
    const leaf = tls?.chain[0];
    if (!tls || !leaf || !leaf.sha256) return { entry: null, pin: null };
    if (seen && seen.sha256 === leaf.sha256) return { entry: null, pin: null };
    const accepted = tls.trusted === true && tls.hostnameMatch === true;
    const pin: TlsSeen | null = accepted
        ? { server, sha256: leaf.sha256, issuer: leaf.issuer, notAfter: leaf.notAfter, seenAt: now.toISOString() }
        : null;
    if (!seen) return { entry: null, pin };
    const issuerChanged = issuerOrganization(seen.issuer) !== issuerOrganization(leaf.issuer);
    const risky = tls.trusted === false || tls.hostnameMatch === false || issuerChanged;
    return {
        entry: {
            kind: "app",
            type: "tls_changed",
            severity: risky ? "risk" : "review",
            account: null,
            dedupeKey: `tls:${server}:${leaf.sha256}`,
            detail: {
                server,
                issuerChanged,
                oldIssuer: seen.issuer,
                newIssuer: leaf.issuer,
                oldNotAfter: seen.notAfter,
                newNotAfter: leaf.notAfter,
                trusted: tls.trusted,
                hostnameMatch: tls.hostnameMatch,
            },
        },
        pin,
    };
}

const accountOf = (app: ApplicationID) => `${app.url}|${app.username}`;

/**
 * Writes the app's events to the security log. Each method catches its
 * own failure and logs only the error's name: the pairing, the renewal,
 * the unlock and the server check go on whatever the log does.
 */
export class AppEventLog implements SecurityEventSink {
    constructor(
        private readonly log: SecurityLogService,
        private readonly db: Pick<DatabaseService, "getTlsSeen" | "setTlsSeen">,
        private readonly now: () => Date = () => new Date(),
    ) {}

    /** `paired` for a first pairing of the account, `repaired` for one that replaces an earlier pairing. */
    paired(app: ApplicationID, repaired: boolean): void {
        this.write({ kind: "app", type: repaired ? "repaired" : "paired", severity: "info", account: accountOf(app) });
    }

    /** The server refused this device: the record sends nothing more until a new pairing. */
    revoked(app: ApplicationID): void {
        this.write({ kind: "app", type: "revoked", severity: "risk", account: accountOf(app) });
    }

    /** A new key stored, renewed with the old key or with the stored password. */
    keyRenewed(app: ApplicationID, via: "key" | "password"): void {
        this.write({ kind: "app", type: "key_renewed", severity: "info", account: accountOf(app), detail: { via } });
    }

    /**
     * Writes the queued refused unlocks, each dated when it happened, and
     * removes from the queue those the log took or already held. One the
     * write rejects stays queued for the next flush. Resolves the number
     * of entries written.
     */
    async flushBiometry(): Promise<number> {
        let written = 0;
        try {
            const pending = readPending();
            if (!pending.length) return 0;
            const done: PendingFailure[] = [];
            for (const p of pending) {
                try {
                    const row = await this.log.add({
                        kind: "app",
                        type: "biometry_failed",
                        severity: biometrySeverity(p.code),
                        at: p.at,
                        dedupeKey: `bio:${p.at}:${p.code}`,
                        detail: { code: p.code, where: p.where },
                    });
                    if (row) written++;
                    done.push(p);
                } catch (e) {
                    warnFailed("refused unlock not written", e);
                }
            }
            // Read again: a failure noted while the writes ran stays queued
            const left = readPending().filter((p) => !done.some((d) => sameFailure(d, p)));
            storage()?.setItem(BIOMETRY_PENDING_KEY, JSON.stringify(left));
        } catch (e) {
            warnFailed("refused unlocks not written", e);
        }
        return written;
    }

    /**
     * Compares the certificate of a probed https server with the one last
     * accepted for it (tlsEvent), writes the change, then stores the new
     * pin. A write that fails stores no pin, so the next check sees the
     * change again.
     */
    async serverProbed(server: string, probe: ServerProbe): Promise<void> {
        try {
            const { entry, pin } = tlsEvent(server, await this.db.getTlsSeen(server), probe, this.now());
            if (entry) await this.log.add(entry);
            if (pin) await this.db.setTlsSeen(pin);
        } catch (e) {
            warnFailed("server certificate not compared", e);
        }
    }

    private write(e: NewSecurityLogEntry): void {
        try {
            this.log.add(e).catch((err: unknown) => warnFailed("app event not logged", err));
        } catch (err) {
            warnFailed("app event not logged", err);
        }
    }
}
