// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: { requestPermissions: vi.fn() },
}));
/** The Capacitor App listeners the page registered, by event name. */
const appListeners = vi.hoisted(() => new Map<string, () => void>());
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (name: string, fn: () => void) => {
            appListeners.set(name, fn);
            return { remove: vi.fn(async () => { appListeners.delete(name); }) };
        }),
    },
}));
vi.mock("../components/options/resources/gpu_renderer", () => ({
    readGpuRenderer: () => "Test GPU 1",
}));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});

import { mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __setPluginMock, __clearPluginMocks } from "../__mocks__/@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import { OptionsResourcesComponent } from "../components/options/resources/options_resources_component";
import {
    DEFAULT_OPEN,
    FAMILIES,
    familyAnchor,
    OPEN_SECTIONS_KEY,
    RESOURCE_ANCHOR_IDS,
    RESOURCE_ANCHORS,
    SECTION_IDS,
    sectionAnchor,
    sectionHeadId,
} from "../components/options/resources/resources_view";
import type { OpenSections } from "../components/options/resources/resources_view";
import { REPAIR_CHECKS } from "../components/options/guides/options_repair_guide_component";
import type { BatteryInfo, NetworksInfo, SensorInfo } from "../plugins/deviceStatsPlugin";
import { t } from "../i18n";
import { makeHardwareMock } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

const NA = () => t("resources.unavailable");

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

function battery(over: Partial<BatteryInfo> = {}): BatteryInfo {
    return {
        levelPct: 81, charging: true, plugged: "usb", temperatureC: 31.5,
        voltageMv: 4123, health: "good", thermal: "light", ...over,
    };
}

function networks(): NetworksInfo {
    return {
        wifi: {
            present: true, enabled: true, connected: true, rssiDbm: -61, level: 3,
            linkSpeedMbps: 433, frequencyMhz: 5180, band: "5 GHz", ssid: "test-net",
            ssidNeedsPermission: false,
        },
        cellular: {
            present: true, simReady: true, typeName: "LTE", generation: "4G",
            typeNeedsPermission: false, level: 2, dbm: -101,
        },
        bluetooth: { present: true, enabled: true, connectedCount: 1, needsPermission: false },
        nfc: { present: true, enabled: false },
    };
}

const SENSORS: SensorInfo[] = [
    { type: 1, typeName: "android.sensor.accelerometer", name: "Accel X1", vendor: "Acme", unit: "m/s²" },
    { type: 6, typeName: "android.sensor.pressure", name: "Baro Y2", vendor: "Acme", unit: "hPa" },
];

type Handle = { remove: ReturnType<typeof vi.fn> };
let native: Record<string, ReturnType<typeof vi.fn>>;
/** Every listener handle the page asked for, by event name. */
let handles: Map<string, Handle[]>;
let listeners: Map<string, (e: any) => void>;
let hardware: HardwareMock;

function makeNative() {
    handles = new Map();
    listeners = new Map();
    native = {
        getStats: vi.fn(async () => ({
            ramTotal: 8e9, ramUsed: 4e9, ramAvail: 4e9, ramPct: 50, cpuPct: 12,
            netRxBytesPerSec: 2048, netTxBytesPerSec: 512,
        })),
        getBattery: vi.fn(async () => battery()),
        getNetworks: vi.fn(async () => networks()),
        getStorage: vi.fn(async () => ({ freeBytes: 32e9, totalBytes: 128e9 })),
        getGpu: vi.fn(async () => ({ busyPct: 37 })),
        listSensors: vi.fn(async () => ({ sensors: SENSORS })),
        startSensors: vi.fn(async (o: { types: number[] }) => ({ types: o.types })),
        stopSensors: vi.fn(async () => undefined),
        startGnss: vi.fn(async () => undefined),
        stopGnss: vi.fn(async () => undefined),
        requestPermissions: vi.fn(async () => ({ bluetooth: "granted" })),
        addListener: vi.fn(async (name: string, fn: (e: any) => void) => {
            listeners.set(name, fn);
            const h: Handle = { remove: vi.fn(async () => undefined) };
            handles.set(name, [...(handles.get(name) ?? []), h]);
            return h;
        }),
    };
    __setPluginMock("DeviceStatsPlugin", native);
    hardware = makeHardwareMock();
    __setPluginMock("HardwarePlugin", hardware.hw);
}

/** Listener handles of `name` still registered. */
function live(name: string): number {
    return (handles.get(name) ?? []).filter((h) => h.remove.mock.calls.length === 0).length;
}

let host: HTMLElement;
let app: { destroy(): void } | null = null;

async function mountPage(env: Record<string, unknown> = {}): Promise<void> {
    const c: any = await mount(OptionsResourcesComponent as any, host, { props: {}, env } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

/** The header button of the section titled by `key`. */
function header(key: string): HTMLButtonElement {
    const b = [...host.querySelectorAll<HTMLButtonElement>(".devres__section-head")]
        .find((e) => e.textContent!.includes(t(key)));
    if (!b) throw new Error(`no section ${key}`);
    return b;
}

function section(key: string): HTMLElement {
    return header(key).closest(".devres__section") as HTMLElement;
}

/** The value cell of the row labelled `label` in `sectionKey`. */
function row(sectionKey: string, label: string): HTMLElement {
    const r = [...section(sectionKey).querySelectorAll<HTMLElement>(".devres__row")]
        .find((e) => e.querySelector(".devres__row-label")!.textContent!.trim() === label);
    if (!r) throw new Error(`no row ${label} in ${sectionKey}`);
    return r.querySelector(".devres__row-value") as HTMLElement;
}

async function toggle(key: string): Promise<void> {
    header(key).click();
    await settle();
}

/**
 * Runs the page's refresh timers (1 s and more) by hand. Shorter intervals
 * stay real: jsdom drives animation frames, hence Owl's renders, with one,
 * and so does the sensor flush. Faking every interval would stop rendering.
 */
function manualIntervals() {
    const realSet = globalThis.setInterval;
    const realClear = globalThis.clearInterval;
    const timers = new Map<number, { fn: () => void; ms: number; due: number }>();
    let next = 1_000_000;
    let now = 0;
    vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
        if ((ms ?? 0) < 1_000) return realSet(fn, ms, ...rest);
        const id = next++;
        timers.set(id, { fn, ms: ms!, due: now + ms! });
        return id;
    }) as unknown as typeof setInterval);
    vi.spyOn(globalThis, "clearInterval").mockImplementation(((id: unknown) => {
        if (!timers.delete(id as number)) realClear(id as Parameters<typeof clearInterval>[0]);
    }) as typeof clearInterval);
    return {
        advance(ms: number): void {
            const end = now + ms;
            for (;;) {
                const due = [...timers.values()].filter((t) => t.due <= end).sort((a, b) => a.due - b.due)[0];
                if (!due) break;
                now = due.due;
                due.due += due.ms;
                due.fn();
            }
            now = end;
        },
    };
}

function setHidden(hidden: boolean): void {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
    localStorage.clear();
    makeNative();
    appListeners.clear();
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    vi.mocked(Geolocation.requestPermissions).mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
});

afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("Options › Ressources page", () => {
    it("shows the sections, sensors and GPS closed and not started", async () => {
        await mountPage();
        for (const key of [
            "resources.section.system", "resources.section.battery", "resources.section.networks",
            "resources.section.storage", "resources.section.sensors", "resources.section.gps",
        ]) {
            expect(header(key)).toBeTruthy();
        }
        expect(header("resources.section.sensors").getAttribute("aria-expanded")).toBe("false");
        expect(header("resources.section.gps").getAttribute("aria-expanded")).toBe("false");
        expect(native.listSensors).not.toHaveBeenCalled();
        expect(native.startSensors).not.toHaveBeenCalled();
        expect(native.startGnss).not.toHaveBeenCalled();
        expect(row("resources.section.battery", t("resources.battery.level")).textContent).toContain("81");
        expect(row("resources.section.system", t("resources.gpu.load")).textContent).toContain("37");
        expect(row("resources.section.system", t("resources.gpu.chip")).textContent).toContain("Test GPU 1");
        expect(row("resources.section.networks", t("resources.wifi.network")).textContent).toContain("test-net");
        expect(row("resources.section.storage", t("label.free")).textContent).toMatch(/Go/);
    });

    it("keeps the 1 s / 5 s / 30 s selector, 5 s by default", async () => {
        const clock = manualIntervals();
        await mountPage();
        const rows = [...host.querySelectorAll<HTMLButtonElement>(".devres__rate-row")];
        expect(rows.map((r) => r.dataset.sec)).toEqual(["1", "5", "30"]);
        expect(rows[1].classList.contains("devres__rate-row--active")).toBe(true);
        const before = native.getStats.mock.calls.length;
        clock.advance(5_000);
        expect(native.getStats.mock.calls.length).toBe(before + 1);
        rows[0].click();
        await settle();
        expect(rows[0].classList.contains("devres__rate-row--active")).toBe(true);
        const after = native.getStats.mock.calls.length;
        clock.advance(3_000);
        expect(native.getStats.mock.calls.length).toBe(after + 3);
    });

    it("starts the sensors when their section opens and stops them when it closes", async () => {
        await mountPage();
        await toggle("resources.section.sensors");
        expect(native.startSensors).toHaveBeenCalledWith({ types: [1, 6], maxHz: 5 });
        expect(live("sensor")).toBe(1);
        expect(section("resources.section.sensors").textContent).toContain("Accel X1");

        listeners.get("sensor")!({ type: 6, values: [1013.257], accuracy: 3 });
        await new Promise((r) => setTimeout(r, 250));
        await settle();
        expect(section("resources.section.sensors").textContent).toContain("1013.26 hPa");

        await toggle("resources.section.sensors");
        expect(native.stopSensors).toHaveBeenCalledTimes(1);
        expect(live("sensor")).toBe(0);
        expect(JSON.parse(localStorage.getItem(OPEN_SECTIONS_KEY)!).sensors).toBe(false);

        // Reopened: an old reading is not shown as live
        await toggle("resources.section.sensors");
        expect(section("resources.section.sensors").textContent).not.toContain("1013.26 hPa");
        expect(section("resources.section.sensors").textContent).toContain(t("resources.sensors.waiting"));
    });

    it("rapid open/close of Capteurs leaves at most one listener (Review Focus 5)", async () => {
        await mountPage();
        const head = header("resources.section.sensors");
        for (let i = 0; i < 5; i++) head.click(); // ends open
        await settle();
        expect(live("sensor")).toBe(1);
        head.click();
        head.click();
        head.click(); // ends closed
        await settle();
        expect(live("sensor")).toBe(0);
        const started = native.startSensors.mock.calls.length;
        expect(native.stopSensors.mock.calls.length).toBe(started);
    });

    it("starts GNSS only for an open GPS section and shows the satellites", async () => {
        await mountPage();
        await toggle("resources.section.gps");
        expect(native.startGnss).toHaveBeenCalledTimes(1);
        listeners.get("gnss")!({ seen: 23, used: 9 });
        await settle();
        expect(row("resources.section.gps", t("resources.gps.seen")).textContent).toContain("23");
        expect(row("resources.section.gps", t("resources.gps.used")).textContent).toContain("9");
        await toggle("resources.section.gps");
        expect(native.stopGnss).toHaveBeenCalledTimes(1);
        expect(live("gnss")).toBe(0);
    });

    it("remembers which sections are open (Review: per-section pref)", async () => {
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({ gps: true, battery: false }));
        await mountPage();
        expect(header("resources.section.gps").getAttribute("aria-expanded")).toBe("true");
        expect(header("resources.section.battery").getAttribute("aria-expanded")).toBe("false");
        expect(native.startGnss).toHaveBeenCalledTimes(1);
        expect(native.getBattery).not.toHaveBeenCalled();
    });

    it("hiding the page or pausing the app stops sensors, GNSS and polling (Review Focus 3)", async () => {
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({ sensors: true, gps: true }));
        const clock = manualIntervals();
        await mountPage();
        expect(live("sensor")).toBe(1);
        expect(live("gnss")).toBe(1);

        setHidden(true);
        await settle();
        expect(native.stopSensors).toHaveBeenCalledTimes(1);
        expect(native.stopGnss).toHaveBeenCalledTimes(1);
        expect(live("sensor") + live("gnss")).toBe(0);
        const polled = native.getStats.mock.calls.length;
        clock.advance(60_000);
        expect(native.getStats.mock.calls.length).toBe(polled);

        setHidden(false);
        await settle();
        expect(live("sensor")).toBe(1);
        expect(live("gnss")).toBe(1);

        appListeners.get("pause")!();
        await settle();
        expect(live("sensor") + live("gnss")).toBe(0);
        expect(native.stopSensors).toHaveBeenCalledTimes(2);
        appListeners.get("resume")!();
        await settle();
        expect(live("sensor")).toBe(1);
        expect(live("gnss")).toBe(1);
    });

    it("leaving the page stops everything", async () => {
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({ sensors: true, gps: true }));
        await mountPage();
        app!.destroy();
        app = null;
        await settle();
        expect(native.stopSensors).toHaveBeenCalled();
        expect(native.stopGnss).toHaveBeenCalled();
        expect(live("sensor") + live("gnss")).toBe(0);
        expect(appListeners.size).toBe(0);
    });

    it("missing hardware reads « Non disponible », nothing throws (Review Focus 1)", async () => {
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({ sensors: true }));
        native.getNetworks.mockResolvedValue({
            wifi: { ...networks().wifi, present: false },
            cellular: { ...networks().cellular, present: false },
            bluetooth: { present: false, enabled: false, connectedCount: null, needsPermission: false },
            nfc: { present: false, enabled: false },
        });
        native.getBattery.mockRejectedValue(new Error("boom"));
        native.getGpu.mockResolvedValue({ busyPct: null });
        native.listSensors.mockResolvedValue({ sensors: [] });
        await mountPage();
        for (const label of ["resources.wifi", "resources.cellular", "resources.bluetooth", "resources.nfc"]) {
            expect(row("resources.section.networks", t(label)).textContent!.trim()).toBe(NA());
        }
        expect(section("resources.section.battery").textContent).toContain(NA());
        expect(row("resources.section.system", t("resources.gpu.load")).textContent!.trim()).toBe(NA());
        expect(section("resources.section.sensors").textContent).toContain(t("resources.sensors.none"));
        expect(native.startSensors).not.toHaveBeenCalled();
    });

    it("battery fields the system does not report read « Non disponible »", async () => {
        native.getBattery.mockResolvedValue(battery({ temperatureC: null, voltageMv: null, thermal: null }));
        await mountPage();
        expect(row("resources.section.battery", t("resources.battery.temperature")).textContent!.trim()).toBe(NA());
        expect(row("resources.section.battery", t("resources.battery.voltage")).textContent!.trim()).toBe(NA());
        expect(row("resources.section.battery", t("resources.battery.thermal")).textContent!.trim()).toBe(NA());
    });

    it("an unreadable GPU is « Non disponible » with no log at each refresh (Review Focus 4)", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        native.getGpu.mockRejectedValue(new Error("EACCES"));
        const clock = manualIntervals();
        await mountPage();
        for (let i = 0; i < 5; i++) {
            clock.advance(5_000);
            await settle();
        }
        expect(native.getGpu.mock.calls.length).toBeGreaterThan(3);
        expect(row("resources.section.system", t("resources.gpu.load")).textContent!.trim()).toBe(NA());
        expect(warn.mock.calls.length + error.mock.calls.length).toBeLessThanOrEqual(1);
    });

    it("location denied: Wi-Fi name and GPS offer the permission, the rest of Réseaux works (Review Focus 2)", async () => {
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({ gps: true }));
        const denied = networks();
        denied.wifi.ssid = null;
        denied.wifi.ssidNeedsPermission = true;
        native.getNetworks.mockResolvedValue(denied);
        native.startGnss.mockRejectedValueOnce(new Error("no_location_permission"));
        await mountPage();
        const name = row("resources.section.networks", t("resources.wifi.network"));
        expect(name.textContent).toContain(t("resources.permission_required"));
        expect(name.querySelector("button")).toBeTruthy();
        expect(row("resources.section.networks", t("resources.signal")).textContent).toContain("-61 dBm");
        expect(row("resources.section.networks", t("resources.cellular")).textContent).toContain("LTE");
        expect(section("resources.section.gps").textContent).toContain(t("resources.permission_required"));
        expect(live("gnss")).toBe(0);

        // Granted: the name is read again and GNSS starts
        vi.mocked(Geolocation.requestPermissions).mockResolvedValue({ location: "granted", coarseLocation: "granted" } as any);
        native.getNetworks.mockResolvedValue(networks());
        section("resources.section.gps").querySelector<HTMLButtonElement>(".devres__grant")!.click();
        await settle();
        expect(Geolocation.requestPermissions).toHaveBeenCalledTimes(1);
        expect(native.startGnss).toHaveBeenCalledTimes(2);
        expect(live("gnss")).toBe(1);
        expect(row("resources.section.networks", t("resources.wifi.network")).textContent).toContain("test-net");
    });

    it("a location request refused for good says where to allow it", async () => {
        const denied = networks();
        denied.wifi.ssid = null;
        denied.wifi.ssidNeedsPermission = true;
        native.getNetworks.mockResolvedValue(denied);
        vi.mocked(Geolocation.requestPermissions).mockResolvedValue({ location: "denied", coarseLocation: "denied" } as any);
        await mountPage();
        row("resources.section.networks", t("resources.wifi.network")).querySelector("button")!.click();
        await settle();
        expect(section("resources.section.networks").textContent).toContain(t("resources.permission_refused"));
    });

    it("the refused note goes once the permission is granted from the settings", async () => {
        const denied = networks();
        denied.wifi.ssid = null;
        denied.wifi.ssidNeedsPermission = true;
        native.getNetworks.mockResolvedValue(denied);
        vi.mocked(Geolocation.requestPermissions).mockResolvedValue({ location: "denied", coarseLocation: "denied" } as any);
        const clock = manualIntervals();
        await mountPage();
        row("resources.section.networks", t("resources.wifi.network")).querySelector("button")!.click();
        await settle();
        expect(section("resources.section.networks").textContent).toContain(t("resources.permission_refused"));

        native.getNetworks.mockResolvedValue(networks());
        clock.advance(5_000);
        await settle();
        expect(row("resources.section.networks", t("resources.wifi.network")).textContent).toContain("test-net");
        expect(section("resources.section.networks").textContent).not.toContain(t("resources.permission_refused"));
    });

    it("location services off: the button says to turn location on, not that it was refused", async () => {
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({ gps: true }));
        native.startGnss.mockRejectedValue(new Error("no_location_permission"));
        vi.mocked(Geolocation.requestPermissions).mockRejectedValue(
            Object.assign(new Error("Location services are not enabled."), { code: "OS-PLUG-GLOC-0007" }),
        );
        await mountPage();
        section("resources.section.gps").querySelector<HTMLButtonElement>(".devres__grant")!.click();
        await settle();
        const text = section("resources.section.gps").textContent!;
        expect(text).toContain(t("resources.location_services_off"));
        expect(text).not.toContain(t("resources.permission_refused"));
    });

    it("Bluetooth connected count asks BLUETOOTH_CONNECT through the plugin alias", async () => {
        const n = networks();
        n.bluetooth = { present: true, enabled: true, connectedCount: null, needsPermission: true };
        native.getNetworks.mockResolvedValueOnce(n);
        await mountPage();
        const cell = row("resources.section.networks", t("resources.bluetooth.connected"));
        expect(cell.textContent).toContain(t("resources.permission_required"));
        cell.querySelector("button")!.click();
        await settle();
        expect(native.requestPermissions).toHaveBeenCalledWith({ permissions: ["bluetooth"] });
        expect(row("resources.section.networks", t("resources.bluetooth.connected")).textContent).toContain("1");
    });

    it("cellular network type asks READ_PHONE_STATE through the plugin alias", async () => {
        const n = networks();
        n.cellular = { ...n.cellular, typeName: null, generation: null, typeNeedsPermission: true };
        native.getNetworks.mockResolvedValueOnce(n);
        native.requestPermissions.mockResolvedValueOnce({ bluetooth: "granted", phone: "granted" });
        await mountPage();
        const cell = row("resources.section.networks", t("resources.cellular"));
        expect(cell.textContent).toContain(t("resources.permission_required"));
        cell.querySelector("button")!.click();
        await settle();
        expect(native.requestPermissions).toHaveBeenCalledWith({ permissions: ["phone"] });
        const after = row("resources.section.networks", t("resources.cellular"));
        expect(after.textContent).toContain("LTE");
        expect(after.querySelector("button")).toBeNull();
    });

    it("a refused READ_PHONE_STATE keeps the button and says where to allow it", async () => {
        const n = networks();
        n.cellular = { ...n.cellular, typeName: null, generation: null, typeNeedsPermission: true };
        native.getNetworks.mockResolvedValue(n);
        native.requestPermissions.mockResolvedValueOnce({ bluetooth: "granted", phone: "denied" });
        await mountPage();
        row("resources.section.networks", t("resources.cellular")).querySelector("button")!.click();
        await settle();
        expect(row("resources.section.networks", t("resources.cellular")).querySelector("button")).not.toBeNull();
        expect(section("resources.section.networks").textContent).toContain(t("resources.permission_refused"));
    });

    it("the Système section opens the app rankings", async () => {
        const eventBus = new EventTarget();
        const urls: string[] = [];
        eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent).detail.url));
        await mountPage({ eventBus });
        const button = [...section("resources.section.system").querySelectorAll<HTMLButtonElement>("button")]
            .find((b) => b.textContent!.trim() === t("resources.top.open"));
        expect(button).toBeTruthy();
        button!.click();
        expect(urls).toEqual(["/options/resources/top"]);
    });

    it("Rapport matériel opens the report page", async () => {
        const eventBus = new EventTarget();
        const urls: string[] = [];
        eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent).detail.url));
        await mountPage({ eventBus });
        const button = host.querySelector<HTMLButtonElement>(".devres__contents button#res-report");
        expect(button?.textContent?.trim()).toBe(t("resources.report.open"));
        button!.click();
        expect(urls).toEqual(["/options/resources/report"]);
    });

    it("puts each section under its family heading, with an icon and a heading of its own", async () => {
        await mountPage();
        const families = [...host.querySelectorAll<HTMLElement>("section.devres__family")];
        expect(families.map((f) => f.querySelector("h2")!.textContent)).toEqual(
            FAMILIES.map((f) => t(`resources.family.${f.id}`)),
        );
        for (const [i, family] of FAMILIES.entries()) {
            const el = families[i];
            const heading = el.querySelector("h2")!;
            expect(heading.id).toBe(familyAnchor(family.id));
            expect(el.getAttribute("aria-labelledby")).toBe(heading.id);
            const sections = [...el.querySelectorAll<HTMLElement>(":scope > .devres__section")];
            expect(sections.map((x) => x.id)).toEqual(family.sections.map((id) => sectionAnchor(id)));
            for (const [j, id] of family.sections.entries()) {
                const head = sections[j].querySelector<HTMLButtonElement>("h3 > button.devres__section-head")!;
                expect(head.id).toBe(sectionHeadId(id));
                expect(head.querySelector(".devres__section-title")!.textContent).toBe(t(`resources.section.${id}`));
                const icon = head.querySelector("svg.devres__icon")!;
                expect(icon.getAttribute("aria-hidden")).toBe("true");
                expect(icon.querySelector("path")!.getAttribute("d")).toBeTruthy();
            }
        }
    });

    it("the hardware sections start closed but Batterie et charge, so the page reads only the battery part", async () => {
        await mountPage();
        for (const key of [
            "resources.section.chip", "resources.section.display", "resources.section.audio",
            "resources.section.buttons", "resources.section.cameras", "resources.section.others",
        ]) {
            expect(header(key).getAttribute("aria-expanded"), key).toBe("false");
        }
        const called = Object.entries(hardware.hw).filter(([, fn]) => fn.mock.calls.length > 0).map(([name]) => name);
        expect(called).toEqual(["getBatteryHardware"]);
        const battery = section("resources.section.battery");
        expect([...battery.querySelectorAll(".devres__card-title")].map((e) => e.textContent!.trim()))
            .toEqual([t("resources.battery.live"), t("resources.hw.battery_hw")]);
    });

    it("Caméras et lampe watches the torch and Son et micros the audio list, while open and the page runs", async () => {
        const owner = { owner: "hardware-section" };
        await mountPage();
        await toggle("resources.section.cameras");
        expect(hardware.hw.listCameras).toHaveBeenCalledTimes(1);
        expect(hardware.hw.startTorchWatch).toHaveBeenCalledWith(owner);
        expect(hardware.hw.startAudioWatch).not.toHaveBeenCalled();
        expect(section("resources.section.cameras").querySelectorAll(".devres__camera")).toHaveLength(2);
        await toggle("resources.section.audio");
        expect(hardware.hw.startAudioWatch).toHaveBeenCalledWith(owner);

        setHidden(true);
        await settle();
        expect(hardware.hw.stopTorchWatch).toHaveBeenCalledWith(owner);
        expect(hardware.hw.stopAudioWatch).toHaveBeenCalledWith(owner);
        expect(hardware.live("torch") + hardware.live("audioDevices")).toBe(0);

        setHidden(false);
        await settle();
        expect(hardware.hw.startTorchWatch).toHaveBeenCalledTimes(2);
        expect(hardware.live("torch")).toBe(1);

        appListeners.get("pause")!();
        await settle();
        expect(hardware.hw.stopTorchWatch).toHaveBeenCalledTimes(2);
        appListeners.get("resume")!();
        await settle();
        expect(hardware.hw.startTorchWatch).toHaveBeenCalledTimes(3);

        await toggle("resources.section.cameras");
        await toggle("resources.section.audio");
        expect(hardware.hw.stopTorchWatch).toHaveBeenCalledTimes(3);
        expect(hardware.hw.stopAudioWatch).toHaveBeenCalledTimes(3);
        expect(hardware.live("torch") + hardware.live("audioDevices")).toBe(0);
        expect(hardware.hw.listCameras).toHaveBeenCalledTimes(1);
    });

    it("Écran mounts the screen test while open", async () => {
        await mountPage();
        expect(host.querySelector(".devres__screen-test")).toBeNull();
        await toggle("resources.section.display");
        expect(section("resources.section.display").querySelectorAll(".devres__screen-test")).toHaveLength(1);
        await toggle("resources.section.display");
        expect(host.querySelector(".devres__screen-test")).toBeNull();
    });

    it("Port USB mounts the charger tester while open", async () => {
        await mountPage();
        expect(host.querySelector(".devres__charger")).toBeNull();
        await toggle("resources.section.usb");
        expect(section("resources.section.usb").querySelectorAll(".devres__charger")).toHaveLength(1);
        await toggle("resources.section.usb");
        expect(host.querySelector(".devres__charger")).toBeNull();
    });

    it("Son et micros mounts the speaker test while open", async () => {
        await mountPage();
        expect(host.querySelector(".devres__speaker")).toBeNull();
        await toggle("resources.section.audio");
        expect(section("resources.section.audio").querySelectorAll(".devres__speaker")).toHaveLength(1);
        await toggle("resources.section.audio");
        expect(host.querySelector(".devres__speaker")).toBeNull();
    });

    it("a state stored with Matériel open opens its heirs; leaving the page stops their watches", async () => {
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({ hardware: true }));
        await mountPage();
        for (const key of ["resources.section.chip", "resources.section.cameras", "resources.section.others"]) {
            expect(header(key).getAttribute("aria-expanded"), key).toBe("true");
        }
        expect("hardware" in JSON.parse(localStorage.getItem(OPEN_SECTIONS_KEY)!)).toBe(false);
        expect(hardware.live("torch")).toBe(1);
        app!.destroy();
        app = null;
        await settle();
        expect(hardware.hw.stopTorchWatch).toHaveBeenCalledTimes(1);
        expect(hardware.live("torch") + hardware.live("audioDevices")).toBe(0);
    });

    it("Tout ouvrir opens and stores every section and starts their feeds; Tout fermer closes them all", async () => {
        await mountPage();
        const button = (key: string) => [...host.querySelectorAll<HTMLButtonElement>(".devres__fold-button")]
            .find((b) => b.textContent!.trim() === t(key))!;
        native.getNetworks.mockClear();
        button("resources.open_all").click();
        await settle();
        for (const id of SECTION_IDS) {
            expect(host.querySelector(`#${sectionHeadId(id)}`)!.getAttribute("aria-expanded"), id).toBe("true");
        }
        const all: OpenSections = Object.fromEntries(SECTION_IDS.map((id) => [id, true])) as OpenSections;
        expect(JSON.parse(localStorage.getItem(OPEN_SECTIONS_KEY)!)).toEqual(all);
        expect(native.startSensors).toHaveBeenCalledTimes(1);
        expect(native.startGnss).toHaveBeenCalledTimes(1);
        expect(hardware.hw.startTorchWatch).toHaveBeenCalledTimes(1);
        // Réseaux was already open: nothing new to read at once
        expect(native.getNetworks).not.toHaveBeenCalled();

        button("resources.close_all").click();
        await settle();
        expect(host.querySelectorAll(".devres__section-body")).toHaveLength(0);
        expect(JSON.parse(localStorage.getItem(OPEN_SECTIONS_KEY)!))
            .toEqual(Object.fromEntries(SECTION_IDS.map((id) => [id, false])));
        expect(live("sensor") + live("gnss")).toBe(0);
        expect(hardware.live("torch") + hardware.live("audioDevices")).toBe(0);
    });

    it("sections stored open mount active: each reads its plugin once at the page's opening", async () => {
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({ display: true, audio: true, buttons: true, usb: true }));
        await mountPage();
        for (const read of ["getScreenSettings", "listMicrophones", "getButtons", "getUsbPort"] as const) {
            expect(hardware.hw[read], read).toHaveBeenCalledTimes(1);
        }
        // Once by Réglages du son, once by the speaker test for its volume warning
        expect(hardware.hw.getSoundSettings).toHaveBeenCalledTimes(2);
        expect(hardware.hw.startScreenWatch).toHaveBeenCalledTimes(1);
        expect(hardware.hw.startSoundWatch).toHaveBeenCalledTimes(1);
    });

    it("Tout ouvrir reads at once a polled section it opens", async () => {
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({ ...DEFAULT_OPEN, storage: false }));
        await mountPage();
        expect(native.getStorage).not.toHaveBeenCalled();
        [...host.querySelectorAll<HTMLButtonElement>(".devres__fold-button")][0].click();
        await settle();
        expect(native.getStorage).toHaveBeenCalledTimes(1);
        expect(row("resources.section.storage", t("label.free")).textContent).toMatch(/Go/);
    });

    it("Sur cette page: one button per family, which brings its heading up and gives it the focus", async () => {
        const scrolled: Element[] = [];
        Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
        try {
            await mountPage();
            const nav = host.querySelector<HTMLElement>("nav.devres__toc")!;
            expect(nav.querySelector(`#${nav.getAttribute("aria-labelledby")}`)!.textContent).toBe(t("resources.toc"));
            const links = [...nav.querySelectorAll<HTMLButtonElement>("button")];
            expect(links.map((b) => b.textContent)).toEqual(FAMILIES.map((f) => t(`resources.family.${f.id}`)));
            links[2].click();
            const heading = host.querySelector<HTMLElement>(`#${familyAnchor("hardware")}`)!;
            expect(scrolled).toEqual([heading.closest("section")]);
            expect(document.activeElement).toBe(heading);
            expect(heading.getAttribute("tabindex")).toBe("-1");
        } finally {
            delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
        }
    });

    it("shows the web notice and calls nothing outside the app", async () => {
        vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
        await mountPage();
        expect(host.textContent).toContain(t("resources.native_only"));
        expect(native.getStats).not.toHaveBeenCalled();
        expect(appListeners.size).toBe(0);
    });
});

describe("Options › Ressources anchors", () => {
    let scrolled: Element[];

    beforeEach(() => {
        scrolled = [];
        Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({
            battery: true, sensors: true, buttons: true, cameras: true, audio: true,
        }));
    });

    afterEach(() => {
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
        history.replaceState(null, "", "/");
    });

    it("gives every anchor a guide names to one element of the page", async () => {
        await mountPage();
        for (const id of RESOURCE_ANCHOR_IDS) expect(host.querySelectorAll(`#${id}`)).toHaveLength(1);
        expect(host.querySelector(`#${RESOURCE_ANCHORS.battery}`)).toBe(section("resources.section.battery"));
        expect(host.querySelector(`#${RESOURCE_ANCHORS.sensors}`)).toBe(section("resources.section.sensors"));
        expect(host.querySelector(`#${RESOURCE_ANCHORS.power} .devres__row-label`)!.textContent!.trim())
            .toBe(t("resources.battery.power"));
        for (const [anchor, title] of [
            [RESOURCE_ANCHORS.cameras, "resources.hw.cameras"],
            [RESOURCE_ANCHORS.vibrator, "resources.hw.vibrator"],
            [RESOURCE_ANCHORS.audio, "resources.hw.audio"],
        ]) {
            expect(host.querySelector(`#${anchor} > .devres__card-header .devres__card-title`)!.textContent).toBe(t(title));
        }
        expect(host.querySelectorAll(".devres__row[id]")).toHaveLength(1);
    });

    it.each(REPAIR_CHECKS.flatMap((c) => (c.target && "anchor" in c.target ? [[c.id, c.target] as const] : [])))(
        "the sections the %s check opens hold its anchor",
        async (_id, target) => {
            const only = Object.fromEntries(SECTION_IDS.map((id) => [id, target.sections.includes(id)]));
            localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify(only));
            await mountPage();
            expect(host.querySelectorAll(`#${target.anchor}`)).toHaveLength(1);
        },
    );

    it("mounted at #hw-audio, scrolls to the Audio card, highlights it and moves the focus there", async () => {
        history.replaceState(null, "", `/options/resources#${RESOURCE_ANCHORS.audio}`);
        await mountPage();
        const card = host.querySelector<HTMLElement>(`#${RESOURCE_ANCHORS.audio}`)!;
        expect(scrolled).toEqual([card]);
        expect(card.classList.contains("devres__anchor--flash")).toBe(true);
        expect(card.getAttribute("tabindex")).toBe("-1");
        expect(document.activeElement).toBe(card);
    });

    it("mounted at the power line, scrolls to it once the battery is read", async () => {
        history.replaceState(null, "", `/options/resources#${RESOURCE_ANCHORS.power}`);
        await mountPage();
        expect(scrolled).toEqual([host.querySelector(`#${RESOURCE_ANCHORS.power}`)]);
    });

    it("takes the hash off the history entry: a later mount there stays at the top", async () => {
        history.replaceState({ k: 1 }, "", `/options/resources?x=1#${RESOURCE_ANCHORS.audio}`);
        await mountPage();
        expect(scrolled).toHaveLength(1);
        expect(location.pathname + location.search + location.hash).toBe("/options/resources?x=1");
        expect(history.state).toEqual({ k: 1 });
        app?.destroy();
        app = null;
        host.innerHTML = "";
        scrolled = [];
        await mountPage();
        expect(scrolled).toEqual([]);
    });

    it("mounted at the power line with a battery read that fails, scrolls to the Batterie section", async () => {
        native.getBattery.mockRejectedValue(new Error("no battery"));
        history.replaceState(null, "", `/options/resources#${RESOURCE_ANCHORS.power}`);
        await mountPage();
        const battery = section("resources.section.battery");
        expect(host.querySelector(`#${RESOURCE_ANCHORS.power}`)).toBeNull();
        expect(scrolled).toEqual([battery]);
        expect(document.activeElement).toBe(battery);
    });

    it("leaves the page at its top for a hash no guide names", async () => {
        history.replaceState(null, "", "/options/resources#res-networks");
        await mountPage();
        expect(host.querySelector("#res-networks")).not.toBeNull();
        expect(scrolled).toEqual([]);
    });
});

describe("Options › Ressources grant button style", () => {
    // Styles are not rendered in this suite: the rule is read from source.
    // The card background is fixed whatever the theme, so the theme's blue
    // as text on it falls under 4.5:1; the button is filled instead, with
    // the text colour vars.scss defines for saturated brand fills.
    it("fills the button with the theme blue and writes on it in the on-colour text", async () => {
        const { readFileSync } = await import("node:fs");
        const { resolve, dirname } = await import("node:path");
        const { fileURLToPath } = await import("node:url");
        const scss = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "../components/options/resources/options_resources_component.scss"),
            "utf-8",
        );
        const at = scss.indexOf(".devres__grant {");
        expect(at).toBeGreaterThanOrEqual(0);
        const decl = scss.slice(at, scss.indexOf("}", at));
        expect(decl).toMatch(/background: var\(--btn-blue-color\);/);
        expect(decl).toMatch(/color: var\(--btn-on-color-text\);/);
        expect(decl).toMatch(/border: 1px solid var\(--btn-blue-color\);/);
    });
});
