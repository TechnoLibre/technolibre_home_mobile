// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<h1 class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});
vi.mock("@capacitor/app", () => ({
    App: { addListener: vi.fn(async () => ({ remove: vi.fn(async () => undefined) })) },
}));

import { App } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { buildPortFindings, portTitle, progressPercent } from "../components/options/security/ports_check";
import { endedLine } from "../components/options/security/lan_check";
import { LocalNotifications } from "@capacitor/local-notifications";
import { countFindings, countReview } from "../components/options/security/findings";
import type { CheckStatus, Finding } from "../components/options/security/findings";
import { OptionsSecurityPortsComponent } from "../components/options/security/options_security_ports_component";
import { SecurityFindingCard, STATUS_ICONS } from "../components/options/security/security_finding_card";
import { SECURITY_PORTS_ROUTE, SECURITY_TOOLS } from "../components/options/security/options_security_component";
import type { PhonePort, PortExposure, ScanKind, ScanRule, ScanState, ScanStatus } from "../plugins/securityPlugin";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { getCurrentLocale, t } from "../i18n";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const ROUTES = readFileSync("src/js/routes.ts", "utf8");

const STATUSES: readonly ScanStatus[] = ["running", "done", "cancelled", "interrupted", "failed"];
const RULES: readonly ScanRule[] = ["ftp", "telnet", "smb", "rtsp", "mqtt", "database", "rdp", "adb", "vnc", "odoo_http"];
const EXPOSURES: readonly PortExposure[] = ["phone", "network"];

/** A finished phone scan that found nothing, Wi-Fi part included. */
function scan(over: Partial<ScanState> = {}): ScanState {
    return {
        kind: "phone",
        status: "done",
        failure: null,
        cidr: null,
        phase: null,
        startedAt: 1_000,
        endedAt: 2_000,
        done: 65535,
        total: 65535,
        phone: { wifi: true, wifiLost: false, ports: [] },
        lan: null,
        ...over,
    };
}

const port = (p: number, exposure: PortExposure, rule: ScanRule | null = null, service: string | null = null): PhonePort =>
    ({ port: p, service, exposure, rule });
const withPorts = (ports: PhonePort[], over: Partial<ScanState> = {}) =>
    scan({ phone: { wifi: true, wifiLost: false, ports }, ...over });
const tr = (key: string, params?: Record<string, string | number>) => t(key, params);
const build = (s: ScanState) => buildPortFindings(s, tr);

describe("buildPortFindings", () => {
    it("lists ports to fix first, then network-exposed ports, then by port", () => {
        const fs = build(withPorts([port(8080, "phone"), port(5555, "network", "adb", "adb"), port(22, "network", null, "ssh")]));
        expect(fs.map((f) => f.id)).toEqual(["port_5555", "port_22", "port_8080"]);
        expect(fs.map((f) => f.status)).toEqual(["fix", "review", "review"]);
        expect(fs[1]).toMatchObject({ textKey: "security.ports.port.network", textParams: { port: 22, service: "ssh" } });
        expect(fs[2]).toMatchObject({ textKey: "security.ports.port.phone", textParams: { port: 8080, service: "?" } });
    });

    it("a done scan with no open port says so", () => {
        expect(build(scan())).toEqual([{ id: "none", status: "ok", textKey: "security.ports.none" }]);
    });

    it("an interrupted scan never says nothing is open", () => {
        for (const status of ["cancelled", "interrupted", "failed"] as const) {
            const fs = build(scan({ status }));
            expect(fs.find((f) => f.id === "none"), status).toBeUndefined();
            expect(fs[0]).toEqual({ id: "incomplete", status: "unknown", textKey: `security.ports.incomplete.${status}` });
            expect(fs.some((f) => f.status === "ok"), status).toBe(false);
        }
        const running = build(scan({ status: "running", endedAt: null, phone: null }));
        expect(running.map((f) => [f.id, f.status])).toEqual([["incomplete", "unknown"]]);
    });

    it("a done scan without its result is unknown, not OK", () => {
        const fs = build(scan({ phone: null }));
        expect(fs.some((f) => f.status === "ok")).toBe(false);
        expect(fs[0]).toMatchObject({ id: "incomplete", status: "unknown" });
    });

    it("without Wi-Fi the network part reads unknown", () => {
        const noWifi = build(scan({ phone: { wifi: false, wifiLost: false, ports: [] } }));
        expect(noWifi.map((f) => ({ id: f.id, status: f.status, textKey: f.textKey }))).toEqual([
            { id: "wifi_part", status: "unknown", textKey: "security.ports.no_wifi" },
            { id: "none", status: "ok", textKey: "security.ports.none" },
        ]);
        const lost = build(scan({ phone: { wifi: false, wifiLost: true, ports: [] } }));
        expect(lost[0]).toMatchObject({ id: "wifi_part", status: "unknown", textKey: "security.ports.wifi_lost" });
    });

    it("rule text names the risk", () => {
        const f = build(withPorts([port(5555, "network", "adb", "adb")]))[0];
        expect(f.textKey).toBe("security.ports.port.network_risk");
        expect(f.textParams?.rule).toBe(t("security.scan.rule.adb"));
        const local = build(withPorts([port(23, "phone", "telnet", "telnet")]))[0];
        expect(local).toMatchObject({ status: "fix", textKey: "security.ports.port.phone_risk" });
    });

    it("titles a port by its number and service, and every other line by its id", () => {
        const [p, none] = [build(withPorts([port(5555, "network", "adb", "adb")]))[0], build(scan())[0]];
        expect(portTitle(p, tr)).toBe(t("security.ports.port.title", { port: 5555, service: "adb" }));
        expect(portTitle(none, tr)).toBe(t("security.ports.heading.none"));
    });

    it("gives the progress in whole percent, 0 without a total", () => {
        expect(progressPercent(scan({ done: 32767, total: 65535 }))).toBe(49);
        expect(progressPercent(scan({ done: 0, total: 0 }))).toBe(0);
        expect(progressPercent(scan({ done: 65535, total: 65535 }))).toBe(100);
    });
});

describe("countFindings and countReview", () => {
    it("keeps « To review » out of the score and counts it apart", () => {
        const statuses: CheckStatus[] = ["ok", "fix", "unknown", "review", "review"];
        const fs: Finding[] = statuses.map((status, i) => ({ id: `f${i}`, status, textKey: "x" }));
        expect(countFindings(fs)).toEqual({ ok: 1, fix: 1, unknown: 1 });
        expect(countReview(fs)).toBe(2);
    });
});

describe("phone ports texts", () => {
    it("has every key in French and in English", () => {
        const keys = new Set<string>();
        for (const status of STATUSES) {
            for (const wifi of [true, false]) {
                for (const wifiLost of [true, false]) {
                    for (const exposure of EXPOSURES) {
                        for (const rule of [...RULES, null]) {
                            for (const ports of [[], [port(4000, exposure, rule)]]) {
                                for (const f of build(scan({ status, phone: { wifi, wifiLost, ports } }))) {
                                    keys.add(f.textKey);
                                    if (f.id.startsWith("port_")) keys.add("security.ports.port.title");
                                    else keys.add(`security.ports.heading.${f.id}`);
                                }
                            }
                        }
                    }
                }
            }
        }
        for (const k of ["title", "intro", "native_only", "app_none", "attribution", "start", "stop", "again",
            "running", "busy", "failed_start", "progress"]) keys.add(`security.ports.${k}`);
        for (const s of ["done", "cancelled", "interrupted", "failed"]) keys.add(`security.ports.status.${s}`);
        for (const rule of RULES) keys.add(`security.scan.rule.${rule}`);
        for (const k of ["security.ports.port.title", "security.status.review", "security.review_count", "security.tools.ports"]) {
            keys.add(k);
        }
        for (const k of keys) {
            expect(fr[k], `fr ${k}`).toBeTruthy();
            expect(en[k], `en ${k}`).toBeTruthy();
        }
    });

    it("names the start, the end and the review count as the page and the UI check read them", () => {
        expect(fr["security.ports.title"]).toBe("Ports du téléphone");
        expect(en["security.ports.title"]).toBe("Phone ports");
        expect(fr["security.status.review"]).toBe("À examiner");
        expect(en["security.status.review"]).toBe("To review");
        expect(fr["security.review_count"]).toBe("À examiner : {review}");
        expect(en["security.review_count"]).toBe("To review: {review}");
        expect(fr["security.ports.status.done"]).toBe("Balayage terminé. Ports ouverts : {open}.");
        expect(en["security.ports.status.done"]).toBe("Scan finished. Open ports: {open}.");
        expect(fr["security.ports.start"]).toBe("Balayer les ports");
        expect(fr["security.ports.stop"]).toBe("Arrêter");
        expect(fr["security.ports.status.cancelled"]).toMatch(/^Balayage arrêté\./);
        expect(fr["security.ports.progress"]).toContain("{percent}");
        expect(en["security.ports.progress"]).toContain("{percent}");
    });
});

// ── The page ─────────────────────────────────────────────────────────────────

type ProgressListener = (s: ScanState) => void;

let listeners: Map<string, ProgressListener>;
let remove: ReturnType<typeof vi.fn>;
let sec: {
    getScan: ReturnType<typeof vi.fn>;
    startPhoneScan: ReturnType<typeof vi.fn>;
    getScanCapabilities: ReturnType<typeof vi.fn>;
    cancelScan: ReturnType<typeof vi.fn>;
    leaveScan: ReturnType<typeof vi.fn>;
    addListener: ReturnType<typeof vi.fn>;
    openSettings: ReturnType<typeof vi.fn>;
};
let host: HTMLElement;
let owlApp: { destroy(): void } | null = null;

async function mountPage(native = true): Promise<void> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const app = new App(OptionsSecurityPortsComponent, { env: { eventBus: new EventTarget() }, props: {} });
    await app.mount(host);
    owlApp = app;
    await settle();
}

async function emit(s: ScanState): Promise<void> {
    listeners.get("scanProgress")!(s);
    await settle();
}

const text = (el: Element | null) => el!.textContent!.replace(/\s+/g, " ").trim();
const ids = () => [...host.querySelectorAll<HTMLElement>("[data-finding]")].map((c) => c.dataset.finding);
const startButton = () => host.querySelector<HTMLButtonElement>("[data-scan]")!;
const DONE = withPorts([port(8080, "phone", null, "http-alt"), port(5555, "network", "adb", "adb")]);
const other = (kind: ScanKind, over: Partial<ScanState> = {}) =>
    scan({ kind, cidr: "192.0.2.0/24", phone: null, status: "running", endedAt: null, ...over });

beforeEach(() => {
    localStorage.clear();
    vi.mocked(LocalNotifications.checkPermissions).mockClear();
    listeners = new Map();
    remove = vi.fn(async () => undefined);
    sec = {
        getScan: vi.fn(async () => ({ scan: DONE, running: null })),
        startPhoneScan: vi.fn(async () => ({ scan: scan({ status: "running", endedAt: null, done: 0, phone: null }) })),
        getScanCapabilities: vi.fn(async () => ({ scanService: true })),
        cancelScan: vi.fn(async () => undefined),
        leaveScan: vi.fn(async () => undefined),
        addListener: vi.fn(async (event: string, fn: ProgressListener) => {
            listeners.set(event, fn);
            return { remove };
        }),
        openSettings: vi.fn(async () => undefined),
    };
    __setPluginMock("SecurityPlugin", sec);
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    owlApp?.destroy();
    owlApp = null;
    host.remove();
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("OptionsSecurityPortsComponent", () => {
    it("reads the last scan at mount and shows its cards", async () => {
        await mountPage();
        expect(host.querySelector("#options-security-ports-component")).not.toBeNull();
        expect(sec.getScan).toHaveBeenCalledWith({ kind: "phone" });
        expect(ids()).toEqual(["port_5555", "port_8080"]);
        expect(text(host.querySelector(".security__score"))).toBe(t("security.score", { ok: 0, fix: 1, unknown: 0 }));
        expect(text(host.querySelector(".security__review-count"))).toBe(t("security.review_count", { review: 1 }));
        expect(text(host.querySelector(".security__scan-status"))).toBe(t("security.ports.status.done", { open: 2 }));
        expect(text(host.querySelector('[data-finding="port_5555"] h2'))).toBe(t("security.ports.port.title", { port: 5555, service: "adb" }));
        expect(text(startButton())).toContain(t("security.ports.again"));
        expect(startButton().disabled).toBe(false);
    });

    it("ignores a scan of another kind", async () => {
        await mountPage();
        await emit(other("lan_risky"));
        expect(ids()).toEqual(["port_5555", "port_8080"]);
        expect(text(host.querySelector(".security__busy"))).toBe(t("security.ports.busy"));
        expect(startButton().disabled).toBe(true);
        await emit(other("lan_risky", { status: "done", endedAt: 3_000 }));
        expect(ids()).toEqual(["port_5555", "port_8080"]);
        expect(host.querySelector(".security__busy")).toBeNull();
        expect(startButton().disabled).toBe(false);

        owlApp!.destroy();
        owlApp = null;
        sec.getScan.mockResolvedValue({ scan: null, running: "lan_all" });
        await mountPage();
        expect(text(host.querySelector(".security__busy"))).toBe(t("security.ports.busy"));
        expect(startButton().disabled).toBe(true);
    });

    it("a stopping scan keeps the start disabled", async () => {
        await mountPage();
        await emit(scan({ status: "cancelled", endedAt: null, phone: null }));
        expect(startButton().disabled).toBe(true);
        await emit(scan({ status: "cancelled", endedAt: 3_000, phone: null }));
        expect(startButton().disabled).toBe(false);
        expect(text(host.querySelector(".security__scan-status"))).toBe(t("security.ports.status.cancelled", { open: 0 }));
        expect(ids()).toEqual(["incomplete"]);
    });

    it("starts a scan, follows progress, and stops", async () => {
        sec.getScan.mockResolvedValue({ scan: null, running: null });
        await mountPage();
        expect(text(startButton())).toContain(t("security.ports.start"));
        startButton().click();
        await settle();
        expect(sec.startPhoneScan).toHaveBeenCalledTimes(1);
        expect(startButton().disabled).toBe(true);
        await emit(scan({ status: "running", endedAt: null, done: 32767, total: 65535, phone: null }));
        expect(host.querySelector('progress[value="49"]')).not.toBeNull();
        const progress = t("security.ports.progress", { percent: 49 });
        expect(text(host.querySelector(".security__progress-text"))).toBe(progress);
        expect(text(host.querySelector('[role="status"]'))).toBe(t("security.ports.progress", { percent: 40 }));
        await emit(scan({ status: "running", endedAt: null, done: 39321, total: 65535, phone: null }));
        expect(text(host.querySelector(".security__progress-text"))).toBe(t("security.ports.progress", { percent: 60 }));
        expect(text(host.querySelector('[role="status"]'))).toBe(t("security.ports.progress", { percent: 60 }));
        await emit(scan({ status: "running", endedAt: null, done: 42598, total: 65535, phone: null }));
        expect(text(host.querySelector(".security__progress-text"))).toBe(t("security.ports.progress", { percent: 65 }));
        expect(text(host.querySelector('[role="status"]'))).toBe(t("security.ports.progress", { percent: 60 }));
        expect(host.querySelector("[data-finding]")).toBeNull();
        host.querySelector<HTMLButtonElement>("[data-stop]")!.click();
        await settle();
        expect(sec.cancelScan).toHaveBeenCalledTimes(1);
        await emit(scan({ status: "done", endedAt: 3_000 }));
        expect(host.querySelector("progress")).toBeNull();
        expect(text(host.querySelector('[role="status"]'))).toBe(t("security.ports.status.done", { open: 0 }));
        expect(ids()).toEqual(["none"]);
    });

    it("says busy when another scan runs", async () => {
        sec.startPhoneScan.mockRejectedValue({ code: "busy", message: "a scan is running" });
        await mountPage();
        startButton().click();
        await settle();
        expect(text(host.querySelector(".guide__error"))).toBe(t("security.ports.busy"));
        expect(startButton().disabled).toBe(false);
    });

    it("says a start that failed otherwise", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        sec.startPhoneScan.mockRejectedValue(new Error("x"));
        await mountPage();
        startButton().click();
        await settle();
        expect(text(host.querySelector(".guide__error"))).toBe(t("security.ports.failed_start"));
    });

    it("leaving the page keeps the scan", async () => {
        await mountPage();
        owlApp!.destroy();
        owlApp = null;
        await settle();
        expect(remove).toHaveBeenCalledTimes(1);
        expect(sec.cancelScan).not.toHaveBeenCalled();
        expect(sec.leaveScan).not.toHaveBeenCalled();
    });

    it("shows when the scan ended", async () => {
        await mountPage();
        const locale = getCurrentLocale() === "en" ? "en-CA" : "fr-CA";
        expect(text(host.querySelector(".security__ended"))).toBe(endedLine(DONE, (k, p) => t(k, p), locale));
        await emit(scan({ status: "running", startedAt: 3_000, endedAt: null, done: 10, phone: null }));
        expect(host.querySelector(".security__ended")).toBeNull();
    });

    it("asks the notification right before the first scan", async () => {
        sec.getScan.mockResolvedValue({ scan: null, running: null });
        await mountPage();
        startButton().click();
        await settle();
        expect(LocalNotifications.checkPermissions).toHaveBeenCalledTimes(1);
        expect(sec.startPhoneScan).toHaveBeenCalledTimes(1);
    });

    it("without the scan service, says so and interrupts the scan on leaving", async () => {
        sec.getScanCapabilities.mockResolvedValue({ scanService: false });
        sec.getScan.mockResolvedValue({ scan: null, running: null });
        await mountPage();
        expect(text(host.querySelector(".security__page-open"))).toBe(t("security.scan.page_open"));
        startButton().click();
        await settle();
        expect(LocalNotifications.checkPermissions).not.toHaveBeenCalled();
        expect(sec.startPhoneScan).toHaveBeenCalledTimes(1);
        owlApp!.destroy();
        owlApp = null;
        await settle();
        expect(sec.leaveScan).toHaveBeenCalledTimes(1);
        expect(sec.cancelScan).not.toHaveBeenCalled();
    });

    it("states that ERPLibre listens on no port, and why a port names no app", async () => {
        await mountPage();
        expect(text(host.querySelector(".security__app-none"))).toBe(t("security.ports.app_none"));
        expect(text(host.querySelector(".security__attribution"))).toBe(t("security.ports.attribution"));
    });

    it("off Android reads nothing", async () => {
        await mountPage(false);
        expect(sec.getScan).not.toHaveBeenCalled();
        expect(sec.addListener).not.toHaveBeenCalled();
        expect(text(host.querySelector(".security__native-only"))).toBe(t("security.ports.native_only"));
        expect(host.querySelector("[data-scan]")).toBeNull();
    });
});

describe("SecurityFindingCard and « To review »", () => {
    it("« Corriger » on a review finding", async () => {
        expect(STATUS_ICONS.review).toBe("•");
        const onFix = vi.fn();
        const finding: Finding = { id: "x", status: "review", textKey: "security.ports.none", fix: { screen: "security" } };
        const app = new App(SecurityFindingCard, {
            env: { eventBus: new EventTarget() },
            props: { finding, title: "Titre", onFix },
        });
        await app.mount(host);
        owlApp = app;
        await settle();
        const b = host.querySelector<HTMLButtonElement>("[data-fix]")!;
        expect(text(b)).toBe(`${t("security.finding.fix")} : Titre ›`);
        expect(b.classList.contains("guide__go")).toBe(false);
        expect(text(host.querySelector(".security__status"))).toBe(`•${t("security.status.review")}`);
        b.click();
        expect(onFix).toHaveBeenCalledWith(finding);
    });
});

describe("phone ports wiring", () => {
    it("lists the tool before the lost phone guide and routes it before /options", () => {
        const order = SECURITY_TOOLS.map((tool) => tool.id);
        expect(order.indexOf("ports")).toBeGreaterThan(order.indexOf("app"));
        expect(order.indexOf("ports")).toBeLessThan(order.indexOf("lost"));
        expect(SECURITY_TOOLS.find((tool) => tool.id === "ports")).toMatchObject({
            url: SECURITY_PORTS_ROUTE, icon: "probe", titleKey: "security.ports.title", textKey: "security.tools.ports",
        });
        const at = ROUTES.indexOf('{ pathname: "/options/security/ports", component: OptionsSecurityPortsComponent }');
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(ROUTES.indexOf('{ pathname: "/options", '));
    });

    it("lists the page in the catalog", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const node = walk(FEATURE_TREE, "security.ports")!;
        expect(node.files).toContain("src/components/options/security/ports_check.ts");
        expect(node.files).toContain("src/components/options/security/options_security_ports_component.ts");
        expect(node.files).toContain("android/app/src/main/java/ca/erplibre/home/PhoneScan.java");
        expect(node.tests).toContain("src/__tests__/securityPorts.test.ts");
        expect(node.demo).toEqual({ kind: "route", url: "/options/security/ports" });
    });

    it("finds the Options row by the scan's words", () => {
        for (const w of ["ports", "adb", "balayage"]) expect(fr["options.keywords.security"]).toContain(w);
        for (const w of ["ports", "adb", "scan"]) expect(en["options.keywords.security"]).toContain(w);
    });
});
