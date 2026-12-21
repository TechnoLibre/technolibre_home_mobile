import { SecurityPlugin } from "../../../plugins/securityPlugin";
import type { NetworkCheck, UserCa } from "../../../plugins/securityPlugin";
import { isHttpAllowed } from "../../../services/odoo/httpPolicy";
import type { Finding as AnyFinding } from "./findings";

/**
 * Pure reading of getNetworkCheck into the findings of « Réseau » : the
 * Wi-Fi the phone is on, the VPN, private DNS, the proxy, the certificate
 * authorities the user installed and this build's own network config. A
 * value Android does not give reads as unknown, never as OK.
 */

export type NetworkFindingId = "wifi" | "vpn" | "private_dns" | "proxy" | "user_cas" | "app";

/** The findings, in display order. */
export const NETWORK_FINDING_IDS: readonly NetworkFindingId[] = ["wifi", "vpn", "private_dns", "proxy", "user_cas", "app"];

/** One line of the check; its title is security.network.<id>.title. */
export type NetworkFinding = AnyFinding<NetworkFindingId>;

/** The Odoo sync options, where « Autoriser http (non chiffré) » is. */
export const SYNC_OPTIONS_ROUTE = "/options#sync";

type Translate = (key: string, params?: Record<string, string>) => string;

const KEY = "security.network";

function wifi(c: NetworkCheck): NetworkFinding {
    const id = "wifi";
    const key = `${KEY}.wifi`;
    const w = c.wifi;
    if (!w.connected) return { id, status: "ok", textKey: `${key}.not_connected` };
    switch (w.security) {
        case "open":
            return c.vpn === true
                ? { id, status: "ok", textKey: `${key}.open_vpn` }
                : { id, status: "fix", textKey: `${key}.open`, fix: { screen: "wifi" } };
        case "wep":
        case "wpa":
            return { id, status: "fix", textKey: `${key}.${w.security}`, fix: { screen: "wifi" } };
        case "owe":
        case "psk":
        case "sae":
        case "enterprise":
        case "wapi":
        case "dpp":
            return { id, status: "ok", textKey: `${key}.${w.security}` };
        default:
            break;
    }
    if (w.needsPermission) return { id, status: "unknown", textKey: `${key}.needs_permission`, grant: "location" };
    if (w.locationOff === true) {
        return { id, status: "unknown", textKey: `${key}.location_off`, fix: { screen: "location" } };
    }
    return { id, status: "unknown", textKey: `${key}.unknown` };
}

/** A VPN is not a fault: on, the page still offers its settings, to check who provides it. */
function vpn(c: NetworkCheck): NetworkFinding {
    const id = "vpn";
    if (c.vpn === true) return { id, status: "ok", textKey: `${KEY}.vpn.on`, fix: { screen: "vpn" }, verify: true };
    if (c.vpn === false) return { id, status: "ok", textKey: `${KEY}.vpn.off` };
    return { id, status: "unknown", textKey: `${KEY}.vpn.unknown`, fix: { screen: "vpn" } };
}

/**
 * Private DNS in use is OK; not in use, the queries go in clear unless a
 * VPN carries them. Below Android 9 there is no private DNS to turn on.
 */
function privateDns(c: NetworkCheck): NetworkFinding {
    const id = "private_dns";
    const key = `${KEY}.private_dns`;
    const p = c.privateDns;
    if (!p.supported) {
        return c.vpn === true
            ? { id, status: "ok", textKey: `${key}.vpn` }
            : { id, status: "fix", textKey: `${key}.unsupported` };
    }
    if (p.active === true) {
        return p.serverName
            ? { id, status: "ok", textKey: `${key}.strict`, textParams: { host: p.serverName } }
            : { id, status: "ok", textKey: `${key}.auto_active` };
    }
    const fix = { screen: "private_dns" as const };
    if (p.active === null) return { id, status: "unknown", textKey: `${key}.unknown`, fix };
    if (c.vpn === true) return { id, status: "ok", textKey: `${key}.vpn` };
    switch (p.mode) {
        case "off":
            return { id, status: "fix", textKey: `${key}.off`, fix };
        case "opportunistic":
            return { id, status: "fix", textKey: `${key}.auto_inactive`, fix };
        case "hostname":
            return { id, status: "fix", textKey: `${key}.strict_inactive`, textParams: { host: p.specifier ?? "?" }, fix };
        default:
            return { id, status: "fix", textKey: `${key}.inactive`, fix };
    }
}

/** The proxy as the page shows it: host:port, else the PAC file's address. */
export function proxyLabel(p: NetworkCheck["proxy"]): string {
    if (p.host) return p.port ? `${p.host}:${p.port}` : p.host;
    return p.pac ?? "";
}

function proxy(c: NetworkCheck): NetworkFinding {
    const id = "proxy";
    const p = c.proxy;
    if (p.set === true) {
        return { id, status: "fix", textKey: `${KEY}.proxy.set`, textParams: { proxy: proxyLabel(p) }, fix: { screen: "wifi" } };
    }
    if (p.set === false) return { id, status: "ok", textKey: `${KEY}.proxy.none` };
    return { id, status: "unknown", textKey: `${KEY}.proxy.unknown` };
}

/** "YYYY-MM-DD" of an epoch-milliseconds date, in UTC. */
function isoDay(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10);
}

/** One certificate as the page lists it: its name, then until when it is valid or since when it expired. */
export function caLabel(ca: UserCa, now: Date, t: Translate): string {
    const subject = ca.subject?.trim() || t(`${KEY}.user_cas.no_subject`);
    if (ca.notAfter === null || !Number.isFinite(ca.notAfter)) return subject;
    const date = isoDay(ca.notAfter);
    return ca.notAfter < now.getTime()
        ? t(`${KEY}.user_cas.expired`, { subject, date })
        : t(`${KEY}.user_cas.valid`, { subject, date });
}

/**
 * Certificate authorities the user installed: any is to check, as one can
 * sign a certificate for any site; the text says whether this build
 * trusts them.
 */
function userCas(c: NetworkCheck, now: Date, t: Translate): NetworkFinding {
    const id = "user_cas";
    const key = `${KEY}.user_cas`;
    const fix = { screen: "user_credentials" as const };
    if (!c.userCas.readable) return { id, status: "unknown", textKey: `${key}.unknown`, fix };
    const certs = c.userCas.certs;
    if (!certs.length) return { id, status: "ok", textKey: `${key}.none` };
    return {
        id,
        status: "fix",
        textKey: c.app.trustsUserCa ? `${key}.some_trusted` : `${key}.some`,
        textParams: { count: certs.length, certs: certs.map((ca) => caLabel(ca, now, t)).join(" · ") },
        fix,
    };
}

/**
 * This build's network config: the default one refuses cleartext and
 * trusts the system's authorities only. The LAN demonstration build
 * (-PlanCleartext) lets cleartext through for any host, leaving the app's
 * « Autoriser http » option as the only gate; the bench build
 * (-PtrustUserCa) also trusts the user's authorities. No settings screen
 * changes a build.
 */
function app(c: NetworkCheck, httpAllowed: boolean): NetworkFinding {
    const id = "app";
    const key = `${KEY}.app`;
    if (c.app.trustsUserCa) return { id, status: "fix", textKey: `${key}.bench` };
    if (c.app.cleartext === true) {
        return httpAllowed
            ? {
                id,
                status: "fix",
                textKey: `${key}.cleartext_http_on`,
                link: { url: SYNC_OPTIONS_ROUTE, labelKey: "security.practices.action.sync" },
            }
            : { id, status: "fix", textKey: `${key}.cleartext` };
    }
    if (c.app.cleartext === false) return { id, status: "ok", textKey: `${key}.default` };
    return { id, status: "unknown", textKey: `${key}.unknown` };
}

/**
 * The findings of NETWORK_FINDING_IDS, in that order. `httpAllowed` is the
 * app's « Autoriser http » option; `t` translates the certificate lines,
 * which go into their finding's text.
 */
export function buildNetworkFindings(c: NetworkCheck, httpAllowed: boolean, now: Date, t: Translate): NetworkFinding[] {
    return [wifi(c), vpn(c), privateDns(c), proxy(c), userCas(c, now, t), app(c, httpAllowed)];
}

/** Reads the plugin and builds the findings: null when getNetworkCheck rejects. */
export async function readNetworkFindings(now: Date, t: Translate): Promise<NetworkFinding[] | null> {
    const check = await SecurityPlugin.getNetworkCheck().catch((e: unknown) => {
        console.warn("[security] network check unavailable:", e);
        return null;
    });
    return check ? buildNetworkFindings(check, isHttpAllowed(), now, t) : null;
}
