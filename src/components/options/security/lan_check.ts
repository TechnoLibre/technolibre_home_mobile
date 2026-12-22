import { LocalNotifications } from "@capacitor/local-notifications";

import type {
    ConfirmedNetwork,
    LanHost,
    LanMode,
    LanPort,
    ScanState,
    WifiTarget,
} from "../../../plugins/securityPlugin";
import type { Finding } from "./findings";
import { progressPercent } from "./ports_check";
import type { Translate } from "./ports_check";

/**
 * The fields of `target` a scan start gives back, which the plugin compares
 * with the network the phone is on; null when the target has no subnet or
 * no network handle, so that nothing starts on it.
 */
export function confirmedNetwork(target: WifiTarget): ConfirmedNetwork | null {
    if (!target.cidr || !target.network) return null;
    return { cidr: target.cidr, gateway: target.gateway, network: target.network };
}

/** A duration in whole seconds under a minute, else in whole minutes, both rounded up. */
export function durationLabel(ms: number, t: Translate): string {
    if (ms < 60_000) return t("security.lan.duration.seconds", { n: Math.ceil(ms / 1000) });
    return t("security.lan.duration.minutes", { n: Math.ceil(ms / 60_000) });
}

/**
 * The longest time of a mode on a target: the risky scan's, and for mode
 * `all` that time plus « up to … per device found ». Null when the target
 * has no estimates (a refused subnet).
 */
export function modeEstimate(target: WifiTarget, mode: LanMode, t: Translate): string | null {
    const e = target.estimates;
    if (!e) return null;
    const risky = durationLabel(e.riskyMs, t);
    if (mode === "risky") return risky;
    return `${risky} + ${t("security.lan.confirm.per_host", { perHost: durationLabel(e.perHostAllMs, t) })}`;
}

/**
 * The usable addresses of the target's subnet, the network and broadcast
 * addresses left out: what the user knows as the network's addresses.
 */
function usableCount(target: WifiTarget): number | string {
    return target.addressCount === null ? "?" : Math.max(0, target.addressCount - 2);
}

/**
 * The confirmation that precedes a local network scan: the network's
 * name (or that it is unknown), its subnet, its gateway, its address
 * count and the estimate of the mode.
 */
export function confirmMessage(target: WifiTarget, mode: LanMode, t: Translate): string {
    return t(`security.lan.confirm.${mode}`, {
        network: target.ssid ?? t("security.lan.target.no_name"),
        cidr: target.cidr ?? "?",
        gateway: target.gateway ?? "?",
        count: usableCount(target),
        estimate: modeEstimate(target, mode, t) ?? "?",
    });
}

/** The target card's line: name, subnet, gateway, address count. */
export function targetLine(target: WifiTarget, t: Translate): string {
    return t("security.lan.target.line", {
        network: target.ssid ?? t("security.lan.target.no_name"),
        cidr: target.cidr ?? "?",
        gateway: target.gateway ?? "?",
        count: usableCount(target),
    });
}

/** The address as four numbers, to sort hosts in address order. */
function addressKey(address: string): number {
    return address.split(".").reduce((n, part) => n * 256 + Number(part), 0);
}

/** The ports of a host as « 22 (ssh), 8080 », for the text of its card. */
function portList(ports: readonly LanPort[]): string {
    return ports.map((p) => (p.service ? `${p.port} (${p.service})` : String(p.port))).join(", ");
}

function hostFinding(h: LanHost, t: Translate): Finding {
    const id = `host_${h.address}`;
    const rules = [...new Set(h.ports.map((p) => p.rule).filter((r): r is NonNullable<typeof r> => r !== null))];
    if (rules.length) {
        return {
            id,
            status: "fix",
            textKey: "security.lan.host.risky",
            textParams: { ports: portList(h.ports), risks: rules.map((r) => t(`security.scan.rule.${r}`)).join(" ") },
        };
    }
    if (h.ports.length) {
        return { id, status: "review", textKey: "security.lan.host.open", textParams: { ports: portList(h.ports) } };
    }
    return { id, status: "review", textKey: "security.lan.host.no_port" };
}

/**
 * The findings of a local network scan, in display order:
 *
 * - `incomplete` (unknown) when the scan is not done: still running,
 *   cancelled, interrupted or failed, its hosts are only those found so
 *   far;
 * - one `host_<address>` per host found, to fix when one of its ports
 *   meets a risk rule, to review otherwise: those to fix first, then by
 *   address;
 * - `names` (to review) for the names announced without an address in
 *   the subnet;
 * - `no_host` (unknown) when a done scan found no host: a network where
 *   nothing answered is not shown as safe;
 * - `summary_ok` (OK) when a done scan found hosts and none to fix.
 *
 * A scan that is not done never gives `no_host` or `summary_ok`.
 */
export function buildLanFindings(scan: ScanState, t: Translate): Finding[] {
    const out: Finding[] = [];
    const lan = scan.lan;
    const done = scan.status === "done" && lan !== null;
    if (!done) {
        const status = scan.status === "done" ? "failed" : scan.status;
        out.push({ id: "incomplete", status: "unknown", textKey: `security.lan.incomplete.${status}` });
    }
    if (!lan) return out;
    const hosts = lan.hosts.map((h) => ({ h, f: hostFinding(h, t) }));
    hosts.sort((a, b) =>
        Number(b.f.status === "fix") - Number(a.f.status === "fix") || addressKey(a.h.address) - addressKey(b.h.address));
    for (const { f } of hosts) out.push(f);
    if (lan.otherNames.length) {
        out.push({ id: "names", status: "review", textKey: "security.lan.names", textParams: { names: lan.otherNames.join(", ") } });
    }
    if (done && !lan.hosts.length) {
        out.push({ id: "no_host", status: "unknown", textKey: "security.lan.no_host" });
    } else if (done && !out.some((f) => f.status === "fix")) {
        out.push({ id: "summary_ok", status: "ok", textKey: "security.lan.summary_ok" });
    }
    return out;
}

/** A host's card title: its first announced name and its address, the gateway marked. */
export function hostTitle(h: LanHost, t: Translate): string {
    const parts = h.names.length ? [h.names[0], h.address] : [h.address];
    if (h.gateway) parts.push(t("security.lan.host.gateway"));
    return parts.join(" · ");
}

/** The phase of a running local network scan and its percentage; null without a phase. */
export function phaseLine(scan: ScanState, t: Translate): string | null {
    if (!scan.phase) return null;
    return t(`security.lan.phase.${scan.phase}`, { percent: progressPercent(scan) });
}

/** When a scan ended, in the app's language (`locale`, "fr-CA" or "en-CA"); null while it has not ended. */
export function endedLine(scan: ScanState, t: Translate, locale: string): string | null {
    if (scan.endedAt === null) return null;
    const date = new Date(scan.endedAt).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
    return t("security.scan.ended", { date });
}

/** localStorage key: the notification right was asked once for the scans. */
const NOTICE_ASKED_KEY = "security.scan.noticeAsked";

/**
 * Asks once for the notification right the scan's notification needs
 * (runtime from Android 13), unless granted or refused already. A refusal,
 * or a plugin that rejects, never stops the scan: the page's « Arrêter »
 * still stops it. Never throws.
 */
export async function askScanNoticePermission(): Promise<void> {
    try {
        if (localStorage.getItem(NOTICE_ASKED_KEY)) return;
        localStorage.setItem(NOTICE_ASKED_KEY, "1");
        const { display } = await LocalNotifications.checkPermissions();
        if (display === "prompt" || display === "prompt-with-rationale") await LocalNotifications.requestPermissions();
    } catch {
        // Not granted: the scan runs without its notification
    }
}
