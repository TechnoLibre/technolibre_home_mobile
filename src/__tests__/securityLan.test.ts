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
vi.mock("@capacitor/dialog", () => ({ Dialog: { confirm: vi.fn() } }));
vi.mock("@capacitor/geolocation", () => ({ Geolocation: { requestPermissions: vi.fn() } }));
vi.mock("@capacitor/local-notifications", () => ({
    LocalNotifications: { checkPermissions: vi.fn(), requestPermissions: vi.fn() },
}));

import { App } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { Geolocation } from "@capacitor/geolocation";
import { LocalNotifications } from "@capacitor/local-notifications";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
    buildLanFindings,
    confirmMessage,
    durationLabel,
    endedLine,
    hostTitle,
    phaseLine,
} from "../components/options/security/lan_check";
import { progressPercent } from "../components/options/security/ports_check";
import { OptionsSecurityLanComponent } from "../components/options/security/options_security_lan_component";
import { SECURITY_LAN_ROUTE, SECURITY_TOOLS } from "../components/options/security/options_security_component";
import type {
    LanHost,
    LanMode,
    LanResult,
    ScanKind,
    ScanRule,
    ScanState,
    ScanStatus,
    WifiTarget,
} from "../plugins/securityPlugin";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { getCurrentLocale, t } from "../i18n";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const ROUTES = readFileSync("src/js/routes.ts", "utf8");

const STATUSES: readonly ScanStatus[] = ["running", "done", "cancelled", "interrupted", "failed"];
const RULES: readonly ScanRule[] = ["ftp", "telnet", "smb", "rtsp", "mqtt", "database", "rdp", "adb", "vnc", "odoo_http"];
const MODES: readonly LanMode[] = ["risky", "all"];

const tr = (key: string, params?: Record<string, string | number>) => t(key, params);
const LOCALE = getCurrentLocale() === "en" ? "en-CA" : "fr-CA";

/** A /24 Wi-Fi target with its name, in TEST-NET-1. */
function target(over: Partial<WifiTarget> = {}): WifiTarget {
    return {
        wifi: true,
        cidr: "192.0.2.0/24",
        address: "192.0.2.10",
        prefix: 24,
        gateway: "192.0.2.1",
        network: "101",
        ssid: "Réseau essai",
        needsPermission: false,
        locationOff: false,
        addressCount: 256,
        hostCount: 253,
        refusal: null,
        estimates: { riskyMs: 245_000, perHostAllMs: 614_400 },
        ...over,
    };
}

const host = (address: string, ports: Array<[number, ScanRule | null]> = [], over: Partial<LanHost> = {}): LanHost => ({
    address,
    names: [],
    gateway: false,
    ports: ports.map(([port, rule]) => ({ port, service: null, rule })),
    ...over,
});

const lan = (hosts: LanHost[], otherNames: string[] = []): LanResult =>
    ({ cidr: "192.0.2.0/24", gateway: "192.0.2.1", ssid: "Réseau essai", hosts, otherNames });

/** A finished risky scan of the test subnet. */
function scan(over: Partial<ScanState> = {}): ScanState {
    return {
        kind: "lan_risky",
        status: "done",
        failure: null,
        cidr: "192.0.2.0/24",
        phase: "discovery",
        startedAt: 1_000,
        endedAt: 2_000,
        done: 6325,
        total: 6325,
        phone: null,
        lan: lan([host("192.0.2.20", [[443, null]])]),
        ...over,
    };
}

describe("buildLanFindings", () => {
    it("a risky host is to fix, the others to review", () => {
        const fs = buildLanFindings(scan({
            lan: lan([host("192.0.2.30"), host("192.0.2.20", [[443, null]]), host("192.0.2.40", [[23, "telnet"], [80, null]])]),
        }), tr);
        const risky = fs.find((f) => f.id === "host_192.0.2.40")!;
        expect(risky).toMatchObject({ status: "fix", textKey: "security.lan.host.risky" });
        expect(String(risky.textParams?.risks)).toContain(t("security.scan.rule.telnet"));
        expect(fs.find((f) => f.id === "host_192.0.2.20")).toMatchObject({ status: "review", textKey: "security.lan.host.open" });
        expect(fs.find((f) => f.id === "host_192.0.2.30")).toMatchObject({ status: "review", textKey: "security.lan.host.no_port" });
        expect(fs[0].id).toBe("host_192.0.2.40");
        expect(fs.some((f) => f.id === "summary_ok")).toBe(false);
    });

    it("a done scan with hosts and no rule adds summary_ok", () => {
        const fs = buildLanFindings(scan(), tr);
        expect(fs[fs.length - 1]).toMatchObject({ id: "summary_ok", status: "ok" });
    });

    it("no host answering reads unknown, not OK", () => {
        expect(buildLanFindings(scan({ lan: lan([]) }), tr))
            .toEqual([{ id: "no_host", status: "unknown", textKey: "security.lan.no_host" }]);
    });

    it("an interrupted scan never says nothing is exposed", () => {
        for (const status of ["cancelled", "interrupted", "failed"] as const) {
            for (const hosts of [[], [host("192.0.2.20", [[443, null]])]]) {
                const fs = buildLanFindings(scan({ status, lan: lan(hosts) }), tr);
                expect(fs.some((f) => f.id === "summary_ok" || f.id === "no_host"), status).toBe(false);
                expect(fs[0]).toEqual({ id: "incomplete", status: "unknown", textKey: `security.lan.incomplete.${status}` });
                expect(fs.some((f) => f.status === "ok"), status).toBe(false);
            }
        }
        const running = buildLanFindings(scan({ status: "running", endedAt: null, lan: null }), tr);
        expect(running).toEqual([{ id: "incomplete", status: "unknown", textKey: "security.lan.incomplete.running" }]);
        const noResult = buildLanFindings(scan({ lan: null }), tr);
        expect(noResult.some((f) => f.status === "ok")).toBe(false);
    });

    it("unresolved mDNS names are listed", () => {
        const fs = buildLanFindings(scan({ lan: lan([host("192.0.2.20", [[443, null]])], ["Imprimante"]) }), tr);
        expect(fs.find((f) => f.id === "names")).toMatchObject({ status: "review", textKey: "security.lan.names", textParams: { names: "Imprimante" } });
    });

    it("titles a host by its name and address, and marks the gateway", () => {
        expect(hostTitle(host("192.0.2.20", [], { names: ["nas"] }), tr)).toBe("nas · 192.0.2.20");
        expect(hostTitle(host("192.0.2.20"), tr)).toBe("192.0.2.20");
        expect(hostTitle(host("192.0.2.1", [], { gateway: true }), tr)).toBe(`192.0.2.1 · ${t("security.lan.host.gateway")}`);
    });
});

describe("confirmMessage and the lines", () => {
    it("names the cidr, the gateway and the count", () => {
        const m = confirmMessage(target(), "risky", tr);
        expect(m).toContain("192.0.2.0/24");
        expect(m).toContain("192.0.2.1");
        expect(m).toContain("254");
        expect(m).toContain("Réseau essai");
        expect(m).toContain(durationLabel(245_000, tr));
        expect(confirmMessage(target({ ssid: null }), "risky", tr)).toContain(t("security.lan.target.no_name"));
        const all = confirmMessage(target(), "all", tr);
        expect(all).toContain(t("security.lan.confirm.per_host", { perHost: durationLabel(614_400, tr) }));
    });

    it("gives a duration in seconds under a minute, in minutes above", () => {
        expect(durationLabel(59_000, tr)).toBe(t("security.lan.duration.seconds", { n: 59 }));
        expect(durationLabel(61_000, tr)).toBe(t("security.lan.duration.minutes", { n: 2 }));
    });

    it("gives the phase line, and the end line once ended", () => {
        const s = scan({ status: "running", endedAt: null, phase: "ports", done: 50, total: 200 });
        expect(phaseLine(s, tr)).toBe(t("security.lan.phase.ports", { percent: 25 }));
        expect(phaseLine(scan({ phase: null }), tr)).toBeNull();
        expect(endedLine(s, tr, LOCALE)).toBeNull();
        const line = endedLine(scan({ endedAt: Date.UTC(2026, 0, 2, 3, 4) }), tr, LOCALE)!;
        expect(line).toBe(t("security.scan.ended", {
            date: new Date(Date.UTC(2026, 0, 2, 3, 4)).toLocaleString(LOCALE, { dateStyle: "short", timeStyle: "short" }),
        }));
    });
});

describe("local network texts", () => {
    it("has every key in French and in English", () => {
        const keys = new Set<string>();
        const hosts = (rule: ScanRule | null) => [host("192.0.2.20", rule ? [[23, rule]] : [[443, null]]), host("192.0.2.30")];
        for (const status of STATUSES) {
            for (const rule of [...RULES, null]) {
                for (const names of [[], ["Imprimante"]]) {
                    for (const hs of [[], hosts(rule)]) {
                        for (const f of buildLanFindings(scan({ status, lan: lan(hs, names) }), tr)) {
                            keys.add(f.textKey);
                            if (!f.id.startsWith("host_")) keys.add(`security.lan.heading.${f.id}`);
                        }
                    }
                }
            }
            if (status !== "done") keys.add(`security.lan.incomplete.${status}`);
        }
        for (const mode of MODES) {
            keys.add(`security.lan.confirm.${mode}`);
            keys.add(`security.lan.mode.${mode}`);
            keys.add(`security.lan.mode.${mode}_line`);
        }
        for (const k of ["title", "intro", "native_only", "reading", "target.title", "target.no_name", "target.grant",
            "target.line", "mode.estimate", "stop", "progress", "phase.discovery", "phase.ports", "busy",
            "confirm.title", "confirm.per_host", "confirm.ok", "confirm.cancel", "duration.seconds", "duration.minutes",
            "host.open", "host.risky", "host.no_port", "host.gateway", "no_host", "summary_ok", "names"]) {
            keys.add(`security.lan.${k}`);
        }
        for (const e of ["no_wifi", "subnet_too_large", "no_hosts", "network_changed", "busy", "not_started",
            "bind_failed", "failed", "process_killed", "left_screen", "left_page"]) keys.add(`security.lan.error.${e}`);
        for (const s of ["done", "cancelled", "interrupted", "failed"]) keys.add(`security.lan.status.${s}`);
        for (const rule of RULES) keys.add(`security.scan.rule.${rule}`);
        for (const k of ["security.scan.ended", "security.scan.page_open", "security.tools.lan"]) keys.add(k);
        for (const k of keys) {
            expect(fr[k], `fr ${k}`).toBeTruthy();
            expect(en[k], `en ${k}`).toBeTruthy();
        }
    });

    it("names the page and its modes as the UI check reads them", () => {
        expect(fr["security.lan.title"]).toBe("Réseau local");
        expect(fr["security.lan.mode.risky"]).toBe("Appareils et services à risque");
        expect(fr["security.lan.mode.all"]).toBe("Appareils et tous les ports");
        expect(en["security.lan.title"]).toBe("Local network");
        expect(fr["security.lan.target.grant"]).toBe("Autoriser la localisation");
        expect(fr["security.lan.target.title"]).toBe("Réseau Wi-Fi");
    });
});

// ── The page ─────────────────────────────────────────────────────────────────

type ProgressListener = (s: ScanState) => void;

let listeners: Map<string, ProgressListener>;
let remove: ReturnType<typeof vi.fn>;
let sec: {
    getScan: ReturnType<typeof vi.fn>;
    getWifiTarget: ReturnType<typeof vi.fn>;
    getScanCapabilities: ReturnType<typeof vi.fn>;
    startLanScan: ReturnType<typeof vi.fn>;
    cancelScan: ReturnType<typeof vi.fn>;
    leaveScan: ReturnType<typeof vi.fn>;
    addListener: ReturnType<typeof vi.fn>;
};
let root: HTMLElement;
let owlApp: { destroy(): void } | null = null;

const confirm = vi.mocked(Dialog.confirm);
const requestLocation = vi.mocked(Geolocation.requestPermissions);
const checkNotice = vi.mocked(LocalNotifications.checkPermissions);
const requestNotice = vi.mocked(LocalNotifications.requestPermissions);

async function mountPage(native = true): Promise<void> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const app = new App(OptionsSecurityLanComponent, { env: { eventBus: new EventTarget() }, props: {} });
    await app.mount(root);
    owlApp = app;
    await settle();
}

async function remount(): Promise<void> {
    owlApp?.destroy();
    owlApp = null;
    await mountPage();
}

async function emit(s: ScanState): Promise<void> {
    listeners.get("scanProgress")!(s);
    await settle();
}

const text = (el: Element | null) => el!.textContent!.replace(/\s+/g, " ").trim();
const ids = () => [...root.querySelectorAll<HTMLElement>("[data-finding]")].map((c) => c.dataset.finding);
const modeButton = (mode: LanMode) => root.querySelector<HTMLButtonElement>(`[data-mode="${mode}"]`)!;
const scanOf = (kind: ScanKind, over: Partial<ScanState> = {}) => scan({ kind, ...over });

beforeEach(() => {
    localStorage.clear();
    listeners = new Map();
    remove = vi.fn(async () => undefined);
    sec = {
        getScan: vi.fn(async () => ({ scan: null, running: null })),
        getWifiTarget: vi.fn(async () => target()),
        getScanCapabilities: vi.fn(async () => ({ scanService: true })),
        startLanScan: vi.fn(async () => ({ scan: scan({ status: "running", endedAt: null, done: 0, lan: null }) })),
        cancelScan: vi.fn(async () => undefined),
        leaveScan: vi.fn(async () => undefined),
        addListener: vi.fn(async (event: string, fn: ProgressListener) => {
            listeners.set(event, fn);
            return { remove };
        }),
    };
    __setPluginMock("SecurityPlugin", sec);
    confirm.mockReset();
    confirm.mockResolvedValue({ value: true });
    requestLocation.mockReset();
    checkNotice.mockReset();
    checkNotice.mockResolvedValue({ display: "granted" });
    requestNotice.mockReset();
    requestNotice.mockResolvedValue({ display: "granted" });
    root = document.createElement("div");
    document.body.appendChild(root);
});

afterEach(() => {
    owlApp?.destroy();
    owlApp = null;
    root.remove();
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("OptionsSecurityLanComponent", () => {
    it("shows the target and both modes", async () => {
        await mountPage();
        expect(root.querySelector("#options-security-lan-component")).not.toBeNull();
        const card = root.querySelector("[data-target]")!;
        expect(text(card)).toContain("192.0.2.0/24");
        expect(text(card)).toContain("192.0.2.1");
        expect(text(card)).toContain("Réseau essai");
        expect(card.querySelector("[data-grant]")).toBeNull();
        expect(modeButton("risky").disabled).toBe(false);
        expect(modeButton("all").disabled).toBe(false);
        expect(text(modeButton("risky"))).toContain(t("security.lan.mode.risky"));
        expect(text(root.querySelector('[data-mode-line="all"]'))).toContain(
            t("security.lan.confirm.per_host", { perHost: durationLabel(614_400, tr) }));
    });

    it("offers location when the name needs it", async () => {
        sec.getWifiTarget.mockResolvedValueOnce(target({ ssid: null, needsPermission: true }));
        requestLocation.mockResolvedValue({ location: "granted", coarseLocation: "granted" });
        await mountPage();
        expect(text(root.querySelector("[data-target]"))).toContain(t("security.lan.target.no_name"));
        root.querySelector<HTMLButtonElement>("[data-grant]")!.click();
        await settle();
        expect(requestLocation).toHaveBeenCalledTimes(1);
        expect(sec.getWifiTarget).toHaveBeenCalledTimes(2);
        expect(text(root.querySelector("[data-target]"))).toContain("Réseau essai");
    });

    it("confirms before any scan", async () => {
        confirm.mockResolvedValue({ value: false });
        await mountPage();
        modeButton("risky").click();
        await settle();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm.mock.calls[0][0].message).toBe(confirmMessage(target(), "risky", tr));
        expect(confirm.mock.calls[0][0].title).toBe(t("security.lan.confirm.title"));
        expect(sec.startLanScan).not.toHaveBeenCalled();
        expect(modeButton("risky").disabled).toBe(false);
    });

    it("sends the confirmed cidr and shows network_changed", async () => {
        sec.startLanScan.mockRejectedValue({ code: "network_changed", message: "x" });
        await mountPage();
        expect(sec.getWifiTarget).toHaveBeenCalledTimes(1);
        modeButton("risky").click();
        await settle();
        expect(sec.startLanScan).toHaveBeenCalledWith(
            { mode: "risky", cidr: "192.0.2.0/24", gateway: "192.0.2.1", network: "101" });
        expect(text(root.querySelector(".guide__error"))).toBe(t("security.lan.error.network_changed"));
        // Read at mount, again at the tap, and once more after the refusal
        expect(sec.getWifiTarget).toHaveBeenCalledTimes(3);
    });

    it("confirms the network the phone is on at the tap, not the one read at mount", async () => {
        await mountPage();
        // Another network on the same subnet, joined after the page read its target
        const other = target({ ssid: "Autre réseau", gateway: "192.0.2.254", network: "202" });
        sec.getWifiTarget.mockResolvedValue(other);
        modeButton("all").click();
        await settle();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm.mock.calls[0][0].message).toBe(confirmMessage(other, "all", tr));
        expect(confirm.mock.calls[0][0].message).toContain("Autre réseau");
        expect(sec.startLanScan).toHaveBeenCalledWith(
            { mode: "all", cidr: "192.0.2.0/24", gateway: "192.0.2.254", network: "202" });
        expect(text(root.querySelector("[data-target]"))).toContain("Autre réseau");
    });

    it("a network refused at the tap asks nothing", async () => {
        await mountPage();
        sec.getWifiTarget.mockResolvedValue(target({ wifi: false, cidr: null, address: null, prefix: null,
            gateway: null, network: null, ssid: null, addressCount: null, hostCount: null, refusal: "no_wifi",
            estimates: null, locationOff: null }));
        modeButton("risky").click();
        await settle();
        expect(confirm).not.toHaveBeenCalled();
        expect(sec.startLanScan).not.toHaveBeenCalled();
        expect(text(root.querySelector("[data-target]"))).toContain(t("security.lan.error.no_wifi"));
        expect(modeButton("risky").disabled).toBe(true);
    });

    it("refuses without Wi-Fi or on a large subnet", async () => {
        for (const refusal of ["no_wifi", "subnet_too_large"] as const) {
            sec.getWifiTarget.mockResolvedValue(refusal === "no_wifi"
                ? target({ wifi: false, cidr: null, address: null, prefix: null, gateway: null, network: null, ssid: null,
                    addressCount: null, hostCount: null, refusal, estimates: null, locationOff: null })
                : target({ cidr: "10.0.0.0/16", prefix: 16, addressCount: 65536, hostCount: null, refusal, estimates: null }));
            await remount();
            expect(text(root.querySelector("[data-target]")), refusal).toContain(t(`security.lan.error.${refusal}`));
            expect(modeButton("risky").disabled).toBe(true);
            expect(modeButton("all").disabled).toBe(true);
            modeButton("risky").click();
            await settle();
            expect(confirm).not.toHaveBeenCalled();
        }
    });

    it("follows progress and stops", async () => {
        await mountPage();
        modeButton("all").click();
        await settle();
        expect(sec.startLanScan).toHaveBeenCalledWith(
            { mode: "all", cidr: "192.0.2.0/24", gateway: "192.0.2.1", network: "101" });
        expect(modeButton("risky").disabled).toBe(true);
        await emit(scanOf("lan_all", { status: "running", endedAt: null, done: 10, total: 100, lan: null }));
        expect(root.querySelector('progress[value="10"]')).not.toBeNull();
        root.querySelector<HTMLButtonElement>("[data-stop]")!.click();
        await settle();
        expect(sec.cancelScan).toHaveBeenCalledTimes(1);
        await emit(scanOf("lan_all", { status: "cancelled", endedAt: null, lan: null }));
        expect(modeButton("risky").disabled).toBe(true);
        await emit(scanOf("lan_all", { status: "cancelled", endedAt: 3_000, lan: null }));
        expect(modeButton("risky").disabled).toBe(false);
        expect(root.querySelector("progress")).toBeNull();
        expect(text(root.querySelector(".security__scan-status"))).toBe(t("security.lan.status.cancelled", { hosts: 0 }));
        expect(ids()).toEqual(["incomplete"]);
    });

    it("shows the phase and its percentage while scanning", async () => {
        await mountPage();
        const s = scanOf("lan_all", {
            status: "running", endedAt: null, phase: "ports", done: 50, total: 200,
            lan: lan([host("192.0.2.40", [[23, "telnet"]])]),
        });
        await emit(s);
        expect(root.querySelector('progress[value="25"]')).not.toBeNull();
        expect(progressPercent(s)).toBe(25);
        expect(text(root.querySelector(".security__phase"))).toBe(phaseLine(s, tr));
        expect(phaseLine(s, tr)).toBe(t("security.lan.phase.ports", { percent: 25 }));
        expect(ids()).toEqual(["incomplete", "host_192.0.2.40"]);
        expect(root.querySelector(".security__ended")).toBeNull();
    });

    it("rereads the finished scan when reopened", async () => {
        sec.getScan.mockImplementation(async ({ kind }: { kind: ScanKind }) =>
            kind === "lan_risky"
                ? { scan: scan({ startedAt: 5_000, endedAt: 6_000 }), running: null }
                : { scan: scanOf("lan_all", { startedAt: 1_000, endedAt: 4_000, lan: lan([]) }), running: null });
        await mountPage();
        expect(sec.getScan).toHaveBeenCalledWith({ kind: "lan_risky" });
        expect(sec.getScan).toHaveBeenCalledWith({ kind: "lan_all" });
        expect(ids()).toEqual(["host_192.0.2.20", "summary_ok"]);
        expect(text(root.querySelector(".security__score"))).toBe(t("security.score", { ok: 1, fix: 0, unknown: 0 }));
        expect(text(root.querySelector(".security__review-count"))).toBe(t("security.review_count", { review: 1 }));
    });

    it("shows when the scan ended, and why it was interrupted", async () => {
        const ended = scan({ status: "interrupted", failure: "process_killed", endedAt: 7_000 });
        sec.getScan.mockImplementation(async ({ kind }: { kind: ScanKind }) =>
            ({ scan: kind === "lan_risky" ? ended : null, running: null }));
        await mountPage();
        expect(text(root.querySelector(".security__ended"))).toBe(endedLine(ended, tr, LOCALE));
        expect(text(root.querySelector(".security__failure"))).toBe(t("security.lan.error.process_killed"));
        await emit(scan({ status: "running", startedAt: 8_000, endedAt: null, lan: null }));
        expect(root.querySelector(".security__ended")).toBeNull();
    });

    it("a phone scan does not show on the LAN page", async () => {
        sec.getScan.mockResolvedValue({ scan: null, running: "phone" });
        await mountPage();
        expect(text(root.querySelector(".security__busy"))).toBe(t("security.lan.busy"));
        expect(modeButton("risky").disabled).toBe(true);
        expect(modeButton("all").disabled).toBe(true);
        await emit(scan({ kind: "phone", status: "done", lan: null, phone: { wifi: true, wifiLost: false, ports: [] } }));
        expect(ids()).toEqual([]);
        expect(root.querySelector(".security__busy")).toBeNull();
        expect(modeButton("risky").disabled).toBe(false);
    });

    it("asks the notification right once before the first scan", async () => {
        checkNotice.mockResolvedValue({ display: "prompt" });
        requestNotice.mockRejectedValue(new Error("refused"));
        await mountPage();
        modeButton("risky").click();
        await settle();
        expect(checkNotice).toHaveBeenCalledTimes(1);
        expect(requestNotice).toHaveBeenCalledTimes(1);
        expect(sec.startLanScan).toHaveBeenCalledTimes(1);
        await emit(scan({ status: "done", startedAt: 9_000, endedAt: 9_500 }));
        modeButton("risky").click();
        await settle();
        expect(sec.startLanScan).toHaveBeenCalledTimes(2);
        expect(checkNotice).toHaveBeenCalledTimes(1);
        expect(requestNotice).toHaveBeenCalledTimes(1);
    });

    it("leaving the page keeps the scan", async () => {
        sec.getScan.mockImplementation(async ({ kind }: { kind: ScanKind }) =>
            ({ scan: kind === "lan_risky" ? scan({ status: "running", endedAt: null }) : null, running: "lan_risky" }));
        await mountPage();
        owlApp!.destroy();
        owlApp = null;
        await settle();
        expect(remove).toHaveBeenCalledTimes(1);
        expect(sec.cancelScan).not.toHaveBeenCalled();
        expect(sec.leaveScan).not.toHaveBeenCalled();
    });

    it("without the scan service, says so, asks no notification, and interrupts the scan on leaving", async () => {
        sec.getScanCapabilities.mockResolvedValue({ scanService: false });
        await mountPage();
        expect(text(root.querySelector(".security__page-open"))).toBe(t("security.scan.page_open"));
        modeButton("risky").click();
        await settle();
        expect(sec.startLanScan).toHaveBeenCalledTimes(1);
        expect(checkNotice).not.toHaveBeenCalled();
        await emit(scan({ status: "running", startedAt: 9_000, endedAt: null, lan: null }));
        owlApp!.destroy();
        owlApp = null;
        await settle();
        expect(sec.leaveScan).toHaveBeenCalledTimes(1);
        expect(sec.cancelScan).not.toHaveBeenCalled();
    });

    it("a scan interrupted by leaving the page says so, never nothing exposed", async () => {
        const left = scan({ status: "interrupted", failure: "left_page", endedAt: 7_000 });
        sec.getScan.mockImplementation(async ({ kind }: { kind: ScanKind }) =>
            ({ scan: kind === "lan_risky" ? left : null, running: null }));
        await mountPage();
        expect(text(root.querySelector(".security__failure"))).toBe(t("security.lan.error.left_page"));
        expect(ids()).not.toContain("summary_ok");
        expect(ids()).not.toContain("no_host");
    });

    it("off Android reads nothing", async () => {
        await mountPage(false);
        expect(sec.getScan).not.toHaveBeenCalled();
        expect(sec.getWifiTarget).not.toHaveBeenCalled();
        expect(text(root.querySelector(".security__native-only"))).toBe(t("security.lan.native_only"));
        expect(root.querySelector("[data-mode]")).toBeNull();
    });
});

describe("local network wiring", () => {
    it("lists the tool after the phone ports and before the lost phone guide, and routes it before /options", () => {
        const order = SECURITY_TOOLS.map((tool) => tool.id);
        expect(order.indexOf("lan")).toBe(order.indexOf("ports") + 1);
        expect(order.indexOf("lan")).toBeLessThan(order.indexOf("lost"));
        expect(SECURITY_TOOLS.find((tool) => tool.id === "lan")).toMatchObject({
            url: SECURITY_LAN_ROUTE, icon: "search", titleKey: "security.lan.title", textKey: "security.tools.lan",
        });
        expect(SECURITY_LAN_ROUTE).toBe("/options/security/lan");
        const at = ROUTES.indexOf('{ pathname: "/options/security/lan", component: OptionsSecurityLanComponent }');
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(ROUTES.indexOf('{ pathname: "/options", '));
    });

    it("lists the page in the catalog", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const node = walk(FEATURE_TREE, "security.lan")!;
        expect(node.dependsOn).toEqual(["security.ports"]);
        expect(node.files).toContain("src/components/options/security/lan_check.ts");
        expect(node.files).toContain("src/components/options/security/options_security_lan_component.ts");
        expect(node.files).toContain("android/app/src/main/java/ca/erplibre/home/LanScan.java");
        expect(node.files).toContain("android/app/src/main/java/ca/erplibre/home/MdnsBrowser.java");
        expect(node.files).toContain("android/app/src/main/java/ca/erplibre/home/SecurityScanService.java");
        expect(node.tests).toContain("src/__tests__/securityLan.test.ts");
        expect(node.demo).toEqual({ kind: "route", url: "/options/security/lan" });
    });

    it("finds the Options row by the scan's words", () => {
        for (const w of ["réseau local", "mdns"]) expect(fr["options.keywords.security"]).toContain(w);
        for (const w of ["local network", "mdns"]) expect(en["options.keywords.security"]).toContain(w);
    });
});
