import { SecurityPlugin } from "../../../plugins/securityPlugin";
import type { ProbeCertificate, ServerProbe } from "../../../plugins/securityPlugin";
import type { Application } from "../../../models/application";
import { normalizeOdooUrl } from "../../../utils/odooUrl";
import { credentialsOf } from "../../../services/odoo/odooRpcClient";
import type { OdooRpcClient } from "../../../services/odoo/odooRpcClient";
import type { Finding as AnyFinding } from "./findings";
import { SYNC_OPTIONS_ROUTE } from "./network_check";

/**
 * Pure reading of probeServer into the findings of « Serveurs Odoo et
 * TLS », one list per server: how the app reaches it (https, or http on
 * a local or a public address), then for https the certificate (trusted,
 * covering the host, its dates), the TLS version, HSTS, and the software
 * the server names in its headers. Also the servers the app knows, and
 * the paired devices of each paired account. A value the probe does not
 * give reads as unknown, never as OK.
 */

export type ServerFindingId = "transport" | "trust" | "hostname" | "validity" | "protocol" | "hsts" | "software";

/** One line of a server's check; its title is security.servers.<id>.title. */
export type ServerFinding = AnyFinding<ServerFindingId>;

/** How long the phone waits on each step of a probe (connection, handshake, answer). */
export const PROBE_TIMEOUT_MS = 10_000;

/**
 * How long the page waits for the whole probe before it says « délai
 * dépassé »: the phone ends a probe within three steps (lookup and
 * connections included), and each probe runs on its own thread, so the
 * guard counts from a probe that has started; one more step covers the
 * bridge.
 */
export const PROBE_GUARD_MS = 4 * PROBE_TIMEOUT_MS;

/** The probe's rejection codes the page words; any other reads as probe_failed. */
export const PROBE_ERRORS = ["bad_url", "unresolved", "unreachable", "timeout", "tls_failed", "probe_failed"] as const;
export type ProbeError = (typeof PROBE_ERRORS)[number];

const KEY = "security.servers";
const DAY = 86_400_000;

type Translate = (key: string, params?: Record<string, string | number>) => string;

// ── Addresses ────────────────────────────────────────────────────────────────

/** Where an address leads: the phone itself, a local or private network, a link-local one, or the Internet. */
export type AddressScope = "loopback" | "private" | "link_local" | "public";

function ipv4Scope(ip: string): AddressScope | null {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
    if (!m) return null;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if ([a, b, Number(m[3]), Number(m[4])].some((n) => n > 255)) return null;
    if (a === 127) return "loopback";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "private";
    // RFC 6598 shared address space, behind a carrier-grade NAT or a mesh VPN
    if (a === 100 && b >= 64 && b <= 127) return "private";
    if (a === 169 && b === 254) return "link_local";
    return "public";
}

/**
 * The scope of an IPv4 or IPv6 address as Android writes it: RFC 1918
 * and RFC 6598 ranges and IPv6 unique local addresses (fc00::/7) are
 * private, 169.254/16 and fe80::/10 link-local. Null for what is not an
 * address.
 */
export function addressScope(ip: string): AddressScope | null {
    const v4 = ipv4Scope(ip);
    if (v4) return v4;
    const a = ip.toLowerCase().replace(/%.*$/, "");
    if (!a.includes(":") || !/^[0-9a-f:.]+$/.test(a)) return null;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
    if (mapped) return ipv4Scope(mapped[1]);
    if (a === "::1") return "loopback";
    const first = parseInt(a.split(":")[0] || "0", 16);
    if ((first & 0xfe00) === 0xfc00) return "private";
    if ((first & 0xffc0) === 0xfe80) return "link_local";
    return "public";
}

/** Whether every address stays off the Internet; null for no address. */
export function offInternet(addresses: readonly string[]): boolean | null {
    const scopes = addresses.map(addressScope).filter((s): s is AddressScope => s !== null);
    if (!scopes.length) return null;
    return scopes.every((s) => s !== "public");
}

// ── Certificate and headers ──────────────────────────────────────────────────

/**
 * Whether a certificate's names cover `host`, as RFC 6125 matches them: a
 * DNS name equal to it, letter case aside, or a wildcard that stands for
 * its whole first label only ("*.example.org" covers "a.example.org", not
 * "example.org" nor "a.b.example.org"); an IP address only by an equal
 * address entry.
 */
export function hostCovered(host: string, names: readonly string[]): boolean {
    const h = host.toLowerCase().replace(/\.$/, "");
    return names.some((raw) => {
        const n = raw.toLowerCase().replace(/\.$/, "");
        if (n === h) return true;
        if (!n.startsWith("*.") || addressScope(h) !== null) return false;
        const dot = h.indexOf(".");
        return dot > 0 && h.slice(dot + 1) === n.slice(2);
    });
}

/** The max-age of a Strict-Transport-Security value, in seconds; null when it has none. */
export function hstsMaxAge(value: string): number | null {
    for (const part of value.split(";")) {
        const m = /^\s*max-age\s*=\s*"?(\d+)"?\s*$/i.exec(part);
        if (m) return Number(m[1]);
    }
    return null;
}

/** "YYYY-MM-DD" of an epoch-milliseconds date, in UTC. */
function isoDay(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10);
}

// ── Findings ─────────────────────────────────────────────────────────────────

/** https is OK; http is to fix, the text worded by where the addresses lead. */
function transport(p: ServerProbe): ServerFinding {
    const id = "transport";
    if (p.scheme === "https") return { id, status: "ok", textKey: `${KEY}.transport.https` };
    const link = { url: SYNC_OPTIONS_ROUTE, labelKey: "security.practices.action.sync" };
    const local = offInternet(p.addresses);
    if (local === null) return { id, status: "unknown", textKey: `${KEY}.transport.http_unknown`, link };
    return local
        ? { id, status: "fix", textKey: `${KEY}.transport.http_lan`, link }
        : { id, status: "fix", textKey: `${KEY}.transport.http_public`, textParams: { addresses: p.addresses.join(", ") }, link };
}

/**
 * Trusted is OK; refused is to fix, self-signed told apart. A chain the
 * app's trust accepted before the handshake failed (trusted null) is
 * unknown: the failure has another cause, which the probe does not know.
 */
function trust(leaf: ProbeCertificate | undefined, trusted: boolean | null): ServerFinding {
    const id = "trust";
    if (!leaf) return { id, status: "unknown", textKey: `${KEY}.trust.unknown` };
    const issuer = leaf.issuer ?? "?";
    if (trusted === null) return { id, status: "unknown", textKey: `${KEY}.trust.handshake`, textParams: { issuer } };
    if (trusted) return { id, status: "ok", textKey: `${KEY}.trust.ok`, textParams: { issuer } };
    if (leaf.selfSigned) return { id, status: "fix", textKey: `${KEY}.trust.self_signed` };
    return { id, status: "fix", textKey: `${KEY}.trust.refused`, textParams: { issuer } };
}

function hostname(p: ServerProbe, leaf: ProbeCertificate | undefined): ServerFinding {
    const id = "hostname";
    const tls = p.tls!;
    const match = tls.hostnameMatch ?? (tls.san.length ? hostCovered(p.host, tls.san) : null);
    if (!leaf || match === null) return { id, status: "unknown", textKey: `${KEY}.hostname.unknown` };
    if (match) return { id, status: "ok", textKey: `${KEY}.hostname.ok`, textParams: { host: p.host } };
    return {
        id,
        status: "fix",
        textKey: tls.san.length ? `${KEY}.hostname.mismatch` : `${KEY}.hostname.no_names`,
        textParams: { host: p.host, names: tls.san.join(", ") },
    };
}

/**
 * The longest lifetime, in days, read as a short certificate: one that an
 * ACME client such as Let's Encrypt's (90 days) renews on its own.
 */
export const SHORT_CERT_MAX_DAYS = 100;

/**
 * Days left under which a longer certificate is to fix: this check's own
 * notice, the time left when Let's Encrypt advises renewing a 90-day one.
 */
export const LONG_CERT_NOTICE_DAYS = 30;

/**
 * The leaf's dates. A short certificate (SHORT_CERT_MAX_DAYS or less)
 * with less than a third of its lifetime left is to fix: Let's Encrypt
 * advises renewing automatically at that point, so a certificate past it
 * shows an automatic renewal that did not happen. A longer one, renewed
 * by hand on its own schedule, is to fix only under LONG_CERT_NOTICE_DAYS
 * left: a 200-day certificate enters its last third with more than two
 * months to go.
 */
function validity(leaf: ProbeCertificate | undefined, now: Date): ServerFinding {
    const id = "validity";
    if (!leaf) return { id, status: "unknown", textKey: `${KEY}.validity.unknown` };
    const at = now.getTime();
    const date = isoDay(leaf.notAfter);
    if (at < leaf.notBefore) {
        return { id, status: "fix", textKey: `${KEY}.validity.not_yet`, textParams: { date: isoDay(leaf.notBefore) } };
    }
    if (at > leaf.notAfter) return { id, status: "fix", textKey: `${KEY}.validity.expired`, textParams: { date } };
    const left = leaf.notAfter - at;
    const days = Math.floor(left / DAY);
    const lifetime = leaf.notAfter - leaf.notBefore;
    if (lifetime <= SHORT_CERT_MAX_DAYS * DAY) {
        if (left < lifetime / 3) return { id, status: "fix", textKey: `${KEY}.validity.late`, textParams: { date, days } };
    } else if (left < LONG_CERT_NOTICE_DAYS * DAY) {
        return { id, status: "fix", textKey: `${KEY}.validity.soon`, textParams: { date, days } };
    }
    return { id, status: "ok", textKey: `${KEY}.validity.ok`, textParams: { date, days } };
}

/** TLS 1.2 and 1.3 are OK; an older version is to fix. */
function protocol(p: ServerProbe): ServerFinding {
    const id = "protocol";
    const v = p.tls?.protocol;
    if (!v) return { id, status: "unknown", textKey: `${KEY}.protocol.unknown` };
    if (v === "TLSv1.3" || v === "TLSv1.2") return { id, status: "ok", textKey: `${KEY}.protocol.ok`, textParams: { protocol: v } };
    return { id, status: "fix", textKey: `${KEY}.protocol.old`, textParams: { protocol: v } };
}

/** Why the answer's headers are not known: a key of security.servers.unread.*. */
function unreadKey(p: ServerProbe): string {
    return `${KEY}.unread.${p.httpError ?? "read_failed"}`;
}

/** Strict-Transport-Security with a max-age above zero is OK; absent, zero or without max-age, to fix. */
function hsts(p: ServerProbe): ServerFinding {
    const id = "hsts";
    if (!p.http) return { id, status: "unknown", textKey: unreadKey(p) };
    const value = p.http.headers["strict-transport-security"];
    if (value === undefined) return { id, status: "fix", textKey: `${KEY}.hsts.none` };
    const age = hstsMaxAge(value);
    if (age === null) return { id, status: "fix", textKey: `${KEY}.hsts.invalid`, textParams: { value } };
    if (age === 0) return { id, status: "fix", textKey: `${KEY}.hsts.zero` };
    return { id, status: "ok", textKey: `${KEY}.hsts.ok`, textParams: { days: Math.floor(age / 86_400) } };
}

/**
 * The software the server names in Server and X-Powered-By: a version
 * number in it is to fix, as it tells which known flaws to try; a name
 * alone, or nothing, is OK.
 */
function software(p: ServerProbe): ServerFinding {
    const id = "software";
    if (!p.http) return { id, status: "unknown", textKey: unreadKey(p) };
    const values = [p.http.headers.server, p.http.headers["x-powered-by"]].filter((v): v is string => !!v?.trim());
    if (!values.length) return { id, status: "ok", textKey: `${KEY}.software.none` };
    const value = values.join(" · ");
    return /\d/.test(value)
        ? { id, status: "fix", textKey: `${KEY}.software.version`, textParams: { value } }
        : { id, status: "ok", textKey: `${KEY}.software.name`, textParams: { value } };
}

/**
 * The findings of a probe, in display order: transport, then for https
 * trust, hostname, validity, protocol and hsts, then software.
 */
export function buildServerFindings(p: ServerProbe, now: Date): ServerFinding[] {
    if (p.scheme !== "https" || !p.tls) return [transport(p), software(p)];
    const leaf = p.tls.chain[0];
    return [
        transport(p),
        trust(leaf, p.tls.trusted),
        hostname(p, leaf),
        validity(leaf, now),
        protocol(p),
        hsts(p),
        software(p),
    ];
}

/**
 * Whether the app may send this account's credentials to the server the
 * probe read: a trusted certificate that covers the host over https, or
 * any http server (the app's http option then decides).
 */
export function channelUsable(p: ServerProbe): boolean {
    if (p.scheme === "http") return true;
    return p.tls?.trusted === true && p.tls.hostnameMatch === true;
}

// ── The servers the app knows ────────────────────────────────────────────────

/** One server: its URL and the applications (accounts) on it. */
export interface ServerEntry {
    url: string;
    host: string;
    apps: Application[];
}

/** The host of a URL as the page heads its card; the URL itself when it does not parse. */
export function urlHost(url: string): string {
    try {
        return new URL(url).host || url;
    } catch {
        return url;
    }
}

/**
 * The servers of the applications, one per URL however it is spelled
 * (normalizeOdooUrl, letter case aside), in the order first met.
 */
export function serverEntries(apps: readonly Application[]): ServerEntry[] {
    const byKey = new Map<string, ServerEntry>();
    for (const app of apps) {
        if (!app.url?.trim()) continue;
        const url = normalizeOdooUrl(app.url);
        const key = url.toLowerCase();
        const entry = byKey.get(key) ?? { url, host: urlHost(url), apps: [] };
        entry.apps.push(app);
        byKey.set(key, entry);
    }
    return [...byKey.values()];
}

/**
 * Probes one server: the probe's result, or the code of its rejection,
 * PROBE_ERRORS only. A probe that has not answered after PROBE_GUARD_MS
 * gives "timeout".
 */
export async function probeServer(url: string, guardMs: number = PROBE_GUARD_MS): Promise<ServerProbe | ProbeError> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const guard = new Promise<ProbeError>((resolve) => {
        timer = setTimeout(() => resolve("timeout"), guardMs);
    });
    const probe = SecurityPlugin.probeServer({ url, timeoutMs: PROBE_TIMEOUT_MS }).catch((e: unknown): ProbeError => {
        const code = (e as { code?: unknown })?.code;
        console.warn("[security] server probe failed:", e);
        return (PROBE_ERRORS as readonly unknown[]).includes(code) ? (code as ProbeError) : "probe_failed";
    });
    try {
        return await Promise.race([probe, guard]);
    } finally {
        clearTimeout(timer);
    }
}

// ── Paired devices ───────────────────────────────────────────────────────────

/** The Odoo model of paired devices (erplibre_mobile_pairing). */
export const DEVICE_MODEL = "erplibre.mobile.device";

/** One active device of the account, as Odoo lists it. */
export interface PairedDevice {
    id: number;
    name: string;
    model: string;
    /** ISO 8601, UTC; null when the device never reported. */
    lastActivity: string | null;
    /** This phone. */
    current: boolean;
}

/** An Odoo UTC datetime ("2026-01-31 12:00:00") as ISO 8601; null for none. */
export function odooUtcToIso(value: unknown): string | null {
    if (typeof value !== "string" || !value) return null;
    const iso = `${value.replace(" ", "T")}Z`;
    return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/** The page of one device in Odoo's web client, where its « Revoke » button is. */
export function deviceRevokeUrl(serverUrl: string, id: number): string {
    return `${normalizeOdooUrl(serverUrl)}/odoo/action-erplibre_mobile_pairing.action_erplibre_mobile_device/${id}`;
}

/** The pairing by login of an account, its server and user filled in (applications_pair_component). */
export function pairLoginRoute(app: Pick<Application, "url" | "username">): string {
    return `/applications/pair/login/${encodeURIComponent(app.url)}/${encodeURIComponent(app.username)}`;
}

/** Whether the app lists the devices of this account: a paired one, which holds a key. */
export function listsDevices(app: Application): boolean {
    return app.authMode === "apikey" && !!app.apiKey && !!app.database && app.uid > 0;
}

/**
 * The active devices of a paired account, most recently active first,
 * read with its key: the account's own devices only, also for an
 * administrator, who may read every user's.
 */
export async function readPairedDevices(rpc: OdooRpcClient, app: Application): Promise<PairedDevice[]> {
    const rows = await rpc.searchRead<Record<string, unknown>>(
        credentialsOf(app, app.database),
        DEVICE_MODEL,
        [["user_id", "=", app.uid], ["state", "=", "active"]],
        ["name", "phone_model", "last_activity", "device_uuid"],
        { order: "last_activity desc" },
    );
    return rows.map((r) => ({
        id: Number(r.id),
        name: typeof r.name === "string" ? r.name : "",
        model: typeof r.phone_model === "string" ? r.phone_model : "",
        lastActivity: odooUtcToIso(r.last_activity),
        current: !!app.deviceUuid && r.device_uuid === app.deviceUuid,
    }));
}

/** A device's line under its name: its model, then when it was last active. */
export function deviceLine(d: PairedDevice, when: string | null, t: Translate): string {
    const parts = [d.model, when ? t(`${KEY}.devices.last_activity`, { when }) : t(`${KEY}.devices.never`)];
    return parts.filter(Boolean).join(" · ");
}
