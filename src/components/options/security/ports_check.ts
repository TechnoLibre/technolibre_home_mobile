import type { PhonePort, ScanState } from "../../../plugins/securityPlugin";
import type { Finding } from "./findings";

/** The page's translate function. */
export type Translate = (key: string, params?: Record<string, string | number>) => string;

/**
 * The findings of a phone scan, in display order:
 *
 * - `incomplete` (unknown) when the scan is not done: still running,
 *   cancelled, interrupted or failed, its ports are only what it found so
 *   far;
 * - `wifi_part` (unknown) when the Wi-Fi part did not run, or its network
 *   changed during the scan;
 * - one `port_<n>` per open port, to fix when a risk rule applies, to
 *   review otherwise: those to fix first, then those answering on the
 *   network, then by port;
 * - `none` (OK) when a done scan found no open port.
 *
 * A scan that is not done never gives `none`, so a partial read never
 * says that nothing is open.
 */
export function buildPortFindings(scan: ScanState, t: Translate): Finding[] {
    const out: Finding[] = [];
    const phone = scan.phone;
    if (scan.status !== "done" || !phone) {
        const status = scan.status === "done" ? "failed" : scan.status;
        out.push({ id: "incomplete", status: "unknown", textKey: `security.ports.incomplete.${status}` });
    }
    if (!phone) return out;
    if (!phone.wifi) {
        out.push({
            id: "wifi_part",
            status: "unknown",
            textKey: phone.wifiLost ? "security.ports.wifi_lost" : "security.ports.no_wifi",
        });
    }
    const ports = [...phone.ports].sort(
        (a, b) =>
            Number(b.rule !== null) - Number(a.rule !== null)
            || Number(b.exposure === "network") - Number(a.exposure === "network")
            || a.port - b.port,
    );
    for (const p of ports) out.push(portFinding(p, t));
    if (scan.status === "done" && !ports.length) out.push({ id: "none", status: "ok", textKey: "security.ports.none" });
    return out;
}

function portFinding(p: PhonePort, t: Translate): Finding {
    const textParams: Record<string, string | number> = { port: p.port, service: p.service ?? "?" };
    if (p.rule) textParams.rule = t(`security.scan.rule.${p.rule}`);
    return {
        id: `port_${p.port}`,
        status: p.rule ? "fix" : "review",
        textKey: `security.ports.port.${p.exposure}${p.rule ? "_risk" : ""}`,
        textParams,
    };
}

/** A port's card title, its number and service; every other line's title from its id. */
export function portTitle(f: Finding, t: Translate): string {
    if (f.id.startsWith("port_") && f.textParams) {
        return t("security.ports.port.title", { port: f.textParams.port, service: f.textParams.service });
    }
    return t(`security.ports.heading.${f.id}`);
}

/** The progress of the current phase in whole percent; 0 without a total. */
export function progressPercent(scan: ScanState): number {
    return scan.total > 0 ? Math.floor((scan.done * 100) / scan.total) : 0;
}
