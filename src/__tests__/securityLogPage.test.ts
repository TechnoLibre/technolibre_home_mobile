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
const { fs, share } = vi.hoisted(() => ({
    fs: { rmdir: vi.fn(), mkdir: vi.fn(), getUri: vi.fn(), writeFile: vi.fn() },
    share: vi.fn(),
}));
vi.mock("@capacitor/filesystem", () => ({
    Filesystem: fs,
    Directory: { Data: "DATA", Cache: "CACHE" },
    Encoding: { UTF8: "utf8" },
}));
vi.mock("@capacitor/share", () => ({ Share: { share } }));

import { App } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { LocalNotifications } from "@capacitor/local-notifications";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { SecurityLogService } from "../services/security/securityLogService";
import type { NewSecurityLogEntry } from "../services/security/securityLog";
import { OptionsSecurityLogComponent } from "../components/options/security/options_security_log_component";
import { SECURITY_LOG_ROUTE, SECURITY_TOOLS } from "../components/options/security/options_security_component";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { t } from "../i18n";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const ROUTES = readFileSync("src/js/routes.ts", "utf8");

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 2, 10, 17, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();

let db: DatabaseService;
let log: SecurityLogService;
let host: HTMLElement;
let owlApp: { destroy(): void } | null = null;

async function mountPage(env: Record<string, unknown> = { securityLog: log }): Promise<void> {
    const owl = new App(OptionsSecurityLogComponent, { env: { eventBus: new EventTarget(), ...env }, props: {} });
    await owl.mount(host);
    owlApp = owl;
    await settle();
}

const ids = () => [...host.querySelectorAll<HTMLElement>("[data-entry]")].map((el) => el.dataset.entry);
const click = async (selector: string) => {
    host.querySelector<HTMLElement>(selector)!.click();
    await settle();
};

const PHONE: NewSecurityLogEntry = {
    kind: "scan", type: "scan_phone", severity: "risk", at: iso(NOW - 60_000), fixCount: 1, dedupeKey: "scan:phone:2",
    detail: { status: "done", compared: true, keys: ["22/network", "5555/network"], added: ["5555/network"], removed: [], wifi: true },
};
const DEVICE: NewSecurityLogEntry = {
    kind: "device", type: "usb_debugging_on", severity: "risk", at: iso(NOW - 2 * 60_000), detail: {},
};
const OLDER: NewSecurityLogEntry = {
    kind: "scan", type: "scan_lan_risky", severity: "info", at: iso(NOW - 2 * DAY), subnet: "10.0.0.0/24", fixCount: 0,
    detail: { status: "done", compared: false, keys: [], added: [], removed: [], hosts: 0, open: 0, subnetPublic: false },
};

beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await db.createSecurityLogTable();
    log = new SecurityLogService(db, () => new Date(NOW));
    fs.getUri.mockImplementation(async ({ path }: { path: string }) => ({ uri: `file:///cache/${path}` }));
    share.mockResolvedValue(undefined);
    vi.mocked(Dialog.confirm).mockResolvedValue({ value: true });
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    owlApp?.destroy();
    owlApp = null;
    host.remove();
    vi.clearAllMocks();
    __clearPluginMocks();
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({ display: "granted" });
    window.history.replaceState(null, "", "/");
});

describe("OptionsSecurityLogComponent", () => {
    it("lists entries by day, newest first", async () => {
        const older = await log.add(OLDER);
        const device = await log.add(DEVICE);
        const phone = await log.add(PHONE);
        await mountPage();
        expect(host.querySelector("#options-security-log-component")).not.toBeNull();
        expect(ids()).toEqual([phone!.id, device!.id, older!.id]);
        expect(host.querySelectorAll(".security__log-day")).toHaveLength(2);
        const summary = host.querySelector(`[data-entry="${phone!.id}"] summary`)!.textContent!;
        expect(summary).toContain(t("security.log.type.scan_phone"));
        expect(summary).toContain(t("security.log.summary.scan", { fix: 1 }));
    });

    it("filters by kind", async () => {
        await log.add(DEVICE);
        const phone = await log.add(PHONE);
        await mountPage();
        expect(ids()).toHaveLength(2);
        await click('[data-filter="scan"]');
        expect(ids()).toEqual([phone!.id]);
        await click('[data-filter="device"]');
        expect(ids()).toHaveLength(1);
        expect(ids()).not.toContain(phone!.id);
        await click('[data-filter="app"]');
        expect(ids()).toEqual([]);
        expect(host.querySelector(".security__log-empty")!.textContent).toBe(t("security.log.empty_filter"));
        await click('[data-filter="all"]');
        expect(ids()).toHaveLength(2);
    });

    it("opens an entry's detail", async () => {
        const phone = await log.add(PHONE);
        await mountPage();
        const details = host.querySelector<HTMLDetailsElement>(`[data-entry="${phone!.id}"] details`)!;
        const lines = [...details.querySelectorAll("li")].map((li) => li.textContent);
        expect(lines).toContain(t("security.log.detail.added", { keys: "5555/network" }));
    });

    it("clears after confirmation only", async () => {
        await log.add(PHONE);
        await mountPage();
        vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
        await click("[data-clear]");
        expect(Dialog.confirm).toHaveBeenCalledTimes(1);
        expect((await log.list()).map((e) => e.type)).toEqual(["scan_phone"]);
        await click("[data-clear]");
        expect((await log.list()).map((e) => e.type)).toEqual(["log_cleared"]);
        await settle();
        expect(ids()).toHaveLength(1);
    });

    it("exports text and JSON", async () => {
        await log.add(PHONE);
        await mountPage();
        await click('[data-export="text"]');
        expect(share).toHaveBeenCalledTimes(1);
        expect(share.mock.calls[0][0]).toMatchObject({ files: [expect.stringMatching(/\.txt$/)] });
        await click('[data-export="json"]');
        expect(share).toHaveBeenCalledTimes(2);
        expect(share.mock.calls[1][0]).toMatchObject({ files: [expect.stringMatching(/\.json$/)] });
    });

    it("says the retention", async () => {
        await mountPage();
        expect(host.querySelector(".security__log-retention")!.textContent).toBe(t("security.log.retention"));
    });

    it("an empty log says so", async () => {
        await mountPage();
        expect(ids()).toEqual([]);
        expect(host.querySelector(".security__log-empty")!.textContent).toBe(t("security.log.empty"));
        await click('[data-export="text"]');
        expect(share).not.toHaveBeenCalled();
    });

    it("follows the entries written while it is open", async () => {
        await mountPage();
        await log.add(PHONE);
        await settle();
        expect(ids()).toHaveLength(1);
    });

    it("off Android there is no log", async () => {
        await mountPage({});
        expect(host.querySelector(".security__native-only")!.textContent).toBe(t("security.log.native_only"));
        expect(host.querySelector("[data-clear]")).toBeNull();
    });
});

describe("the security alerts on the log page", () => {
    function alerts(display: "prompt" | "denied" | "granted", channelBlocked = false) {
        vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({ display });
        const sec = {
            getAlertState: vi.fn(async () => ({ notificationsEnabled: display === "granted", channelBlocked })),
            openSettings: vi.fn(async () => undefined),
        };
        __setPluginMock("SecurityPlugin", sec);
        return sec;
    }
    const notice = () => host.querySelector(".security__alert-notice");

    it("asks for notifications when they are off", async () => {
        alerts("prompt");
        await mountPage();
        expect(notice()!.textContent).toContain(t("security.log.notifications_off"));
        const button = host.querySelector<HTMLButtonElement>("[data-notify]")!;
        expect(button.textContent).toContain(t("security.log.notifications_allow"));
        vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({ display: "granted" });
        await click("[data-notify]");
        expect(LocalNotifications.requestPermissions).toHaveBeenCalledTimes(1);
    });

    it("sends to the settings when notifications are refused or the channel is off", async () => {
        const sec = alerts("denied");
        await mountPage();
        expect(notice()!.textContent).toContain(t("security.log.notifications_off"));
        expect(host.querySelector("[data-notify]")!.textContent).toContain(t("security.log.notifications_settings"));
        await click("[data-notify]");
        expect(sec.openSettings).toHaveBeenCalledWith({ screen: "app_details" });
        expect(LocalNotifications.requestPermissions).not.toHaveBeenCalled();
        owlApp!.destroy();
        owlApp = null;

        const blocked = alerts("granted", true);
        await mountPage();
        expect(notice()).not.toBeNull();
        await click("[data-notify]");
        expect(blocked.openSettings).toHaveBeenCalledWith({ screen: "app_details" });
    });

    it("says nothing when the alerts can show", async () => {
        alerts("granted");
        await mountPage();
        expect(notice()).toBeNull();
        expect(host.querySelector("[data-notify]")).toBeNull();
    });
});

describe("a tapped security alert", () => {
    const USB: NewSecurityLogEntry = {
        kind: "device", type: "usb_debugging_on", severity: "risk", at: iso(NOW - 5 * 60_000),
        dedupeKey: "device:1700000000000:usb_debugging_on:", detail: { packageName: null, label: null },
    };

    it("opens the change it names, whatever the filter", async () => {
        await log.add(PHONE);
        const usb = await log.add(USB);
        window.history.replaceState(null, "", "/options/security/log?change=1700000000000:usb_debugging_on:");
        await mountPage();
        const open = [...host.querySelectorAll<HTMLDetailsElement>("[data-entry] details")].filter((d) => d.open);
        expect(open).toHaveLength(1);
        expect(open[0].closest<HTMLElement>("[data-entry]")!.dataset.entry).toBe(usb!.id);
        expect(window.location.search).toBe("");
    });

    it("opens a change written after the page opened", async () => {
        window.history.replaceState(null, "", "/options/security/log?change=1700000000000:usb_debugging_on:");
        await mountPage();
        const usb = await log.add(USB);
        await settle();
        const details = host.querySelector<HTMLDetailsElement>(`[data-entry="${usb!.id}"] details`)!;
        expect(details.open).toBe(true);
    });

    it("a tap while the page is open opens that change", async () => {
        const usb = await log.add(USB);
        const eventBus = new EventTarget();
        await mountPage({ securityLog: log, eventBus });
        await click('[data-filter="scan"]');
        eventBus.dispatchEvent(new CustomEvent("routernav", {
            detail: { url: "/options/security/log?change=1700000000000:usb_debugging_on:" },
        }));
        await settle();
        const details = host.querySelector<HTMLDetailsElement>(`[data-entry="${usb!.id}"] details`)!;
        expect(details.open).toBe(true);
    });
});

describe("security log wiring", () => {
    it("lists the tool after the audit, routes it before /options", () => {
        expect(SECURITY_TOOLS.find((tool) => tool.id === "log")).toMatchObject({
            url: SECURITY_LOG_ROUTE, icon: "history", titleKey: "security.log.title", textKey: "security.tools.log",
        });
        expect(SECURITY_LOG_ROUTE).toBe("/options/security/log");
        const at = ROUTES.indexOf('{ pathname: "/options/security/log", component: OptionsSecurityLogComponent }');
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(ROUTES.indexOf('{ pathname: "/options", '));
    });

    it("lists the page in the catalog", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const node = walk(FEATURE_TREE, "security.log")!;
        expect(node.dependsOn).toEqual(["security.page", "security.ports"]);
        for (const f of [
            "src/services/security/securityLog.ts", "src/services/security/securityLogService.ts",
            "src/services/security/scanJournal.ts", "src/services/security/securityLogExport.ts",
            "src/services/migrations/addSecurityLogTable.ts", "src/components/options/security/log_view.ts",
            "src/components/options/security/options_security_log_component.ts",
        ]) expect(node.files).toContain(f);
        for (const f of ["securityLogDb", "scanJournal", "securityLogExport", "securityLogPage", "appWiring"]) {
            expect(node.tests).toContain(`src/__tests__/${f}.test.ts`);
        }
        expect(node.demo).toEqual({ kind: "route", url: "/options/security/log" });
    });

    it("finds the Options row by the log's words", () => {
        for (const w of ["journal", "historique"]) expect(fr["options.keywords.security"]).toContain(w);
        for (const w of ["log", "history"]) expect(en["options.keywords.security"]).toContain(w);
    });

    it("has every text in both languages", () => {
        const keys = Object.keys(fr).filter((k) => k.startsWith("security.log."));
        expect(keys.length).toBeGreaterThan(20);
        for (const k of keys) expect(en[k], k).toBeTruthy();
        expect(en["security.tools.log"]).toBeTruthy();
    });
});

describe("phone changes wiring", () => {
    it("lists the watch in the catalog", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const node = walk(FEATURE_TREE, "security.watch")!;
        expect(node.dependsOn).toEqual(["security.log", "security.device"]);
        expect(node.permissions).toEqual(["notifications"]);
        expect(node.demo).toBeUndefined();
        for (const f of [
            "src/services/security/deviceWatch.ts",
            "src/components/options/security/alert_notice_component.ts",
            "android/app/src/main/java/ca/erplibre/home/DeviceWatchMath.java",
            "android/app/src/main/java/ca/erplibre/home/DeviceWatch.java",
            "android/app/src/main/java/ca/erplibre/home/SecurityWatchJob.java",
            "android/app/src/main/java/ca/erplibre/home/SecurityAlerts.java",
        ]) expect(node.files).toContain(f);
        for (const f of [
            "src/__tests__/deviceWatch.test.ts",
            "android/app/src/test/java/ca/erplibre/home/DeviceWatchMathTest.java",
            "android/app/src/test/java/ca/erplibre/home/SecurityAlertsTest.java",
        ]) expect(node.tests).toContain(f);
    });
});
