// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<h1 class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});
vi.mock("@capacitor/dialog", () => ({ Dialog: { confirm: vi.fn(), alert: vi.fn() } }));
vi.mock("../utils/biometryUtils", () => ({ BiometryUtils: { authenticateIfAvailable: vi.fn(async () => false) } }));

import { App } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { ApplicationsComponent } from "../components/applications/applications_component";
import type { WifiTarget } from "../plugins/securityPlugin";
import type { ScannedHost } from "../plugins/networkScanPlugin";
import { t } from "../i18n";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

/** A /24 Wi-Fi target in TEST-NET-1. */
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

type HostListener = (host: ScannedHost) => void;

let sec: { getWifiTarget: ReturnType<typeof vi.fn> };
let ssh: {
    scan: ReturnType<typeof vi.fn>;
    cancelScan: ReturnType<typeof vi.fn>;
    addListener: ReturnType<typeof vi.fn>;
};
let root: HTMLElement;
let owlApp: { destroy(): void } | null = null;

const confirm = vi.mocked(Dialog.confirm);

async function mountPage(): Promise<void> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    const env = {
        eventBus: new EventTarget(),
        appService: { getApps: vi.fn(async () => []) },
        serverService: { getServers: vi.fn(async () => []) },
    };
    const app = new App(ApplicationsComponent, { env, props: {} });
    await app.mount(root);
    owlApp = app;
    await settle();
}

async function clickScan(): Promise<void> {
    root.querySelector<HTMLButtonElement>("#servers-scan")!.click();
    await settle();
}

const errorText = () => root.querySelector(".scan-error")?.textContent?.trim() ?? null;

beforeEach(() => {
    sec = { getWifiTarget: vi.fn(async () => target()) };
    ssh = {
        scan: vi.fn(async () => ({ hosts: [] })),
        cancelScan: vi.fn(async () => undefined),
        addListener: vi.fn(async (_event: string, _fn: HostListener) => ({ remove: vi.fn(async () => undefined) })),
    };
    __setPluginMock("SecurityPlugin", sec);
    __setPluginMock("NetworkScanPlugin", ssh);
    confirm.mockReset();
    confirm.mockResolvedValue({ value: true });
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

describe("Applications › SSH discovery", () => {
    it("asks before scanning, naming the subnet", async () => {
        let answer: (v: { value: boolean }) => void = () => {};
        confirm.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
        await mountPage();
        await clickScan();
        expect(confirm).toHaveBeenCalledTimes(1);
        const message = confirm.mock.calls[0][0].message;
        expect(message).toContain("192.0.2.0/24");
        expect(message).toContain("254");
        expect(message).toContain("192.0.2.1");
        expect(message).toContain("Réseau essai");
        expect(ssh.scan).not.toHaveBeenCalled();
        answer({ value: true });
        await settle();
        expect(ssh.scan).toHaveBeenCalledTimes(1);
    });

    it("scans the confirmed cidr", async () => {
        await mountPage();
        await clickScan();
        expect(ssh.scan).toHaveBeenCalledWith(
            { timeoutMs: 500, cidr: "192.0.2.0/24", gateway: "192.0.2.1", network: "101" });
        expect(errorText()).toBeNull();
    });

    it("no confirmation, no scan", async () => {
        confirm.mockResolvedValue({ value: false });
        await mountPage();
        await clickScan();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(ssh.scan).not.toHaveBeenCalled();
        expect(ssh.addListener).not.toHaveBeenCalled();
    });

    it("refuses off Wi-Fi without asking", async () => {
        sec.getWifiTarget.mockResolvedValue(target({
            wifi: false, cidr: null, address: null, prefix: null, gateway: null, network: null, ssid: null,
            addressCount: null, hostCount: null, refusal: "no_wifi", estimates: null,
        }));
        await mountPage();
        await clickScan();
        expect(errorText()).toBe(t("applications.scan.error.no_wifi"));
        expect(confirm).not.toHaveBeenCalled();
        expect(ssh.scan).not.toHaveBeenCalled();
    });

    it("refuses a subnet too large without asking", async () => {
        sec.getWifiTarget.mockResolvedValue(target({ cidr: "10.0.0.0/16", prefix: 16, addressCount: 65536,
            hostCount: null, refusal: "subnet_too_large", estimates: null }));
        await mountPage();
        await clickScan();
        expect(errorText()).toBe(t("applications.scan.error.subnet_too_large"));
        expect(confirm).not.toHaveBeenCalled();
        expect(ssh.scan).not.toHaveBeenCalled();
    });

    it("says busy when the security scan runs", async () => {
        ssh.scan.mockRejectedValue(Object.assign(new Error("busy"), { code: "busy" }));
        await mountPage();
        await clickScan();
        expect(errorText()).toBe(t("applications.scan.error.busy"));
        expect(root.querySelector<HTMLButtonElement>("#servers-scan")!.disabled).toBe(false);
    });

    it("says when the network changed since the confirmation", async () => {
        ssh.scan.mockRejectedValue(Object.assign(new Error("network_changed"), { code: "network_changed" }));
        await mountPage();
        await clickScan();
        expect(errorText()).toBe(t("applications.scan.error.network_changed"));
    });

    it("says when the Wi-Fi socket cannot be bound", async () => {
        ssh.scan.mockRejectedValue(Object.assign(new Error("bind_failed"), { code: "bind_failed" }));
        await mountPage();
        await clickScan();
        expect(errorText()).toBe(t("applications.scan.error.bind_failed"));
    });

    it("clears the last error on the next scan", async () => {
        ssh.scan.mockRejectedValueOnce(Object.assign(new Error("busy"), { code: "busy" }));
        await mountPage();
        await clickScan();
        expect(errorText()).toBe(t("applications.scan.error.busy"));
        await clickScan();
        expect(errorText()).toBeNull();
    });

    it("has every scan text in French and in English", async () => {
        const { translations: fr } = await import("../i18n/fr");
        const { translations: en } = await import("../i18n/en");
        const keys = ["applications.scan.confirm.title", "applications.scan.confirm.message",
            ...["no_wifi", "subnet_too_large", "no_hosts", "network_changed", "busy", "bind_failed"]
                .map((c) => `applications.scan.error.${c}`)];
        for (const k of keys) {
            expect(fr[k as keyof typeof fr], k).toBeTruthy();
            expect(en[k as keyof typeof en], k).toBeTruthy();
        }
    });
});
