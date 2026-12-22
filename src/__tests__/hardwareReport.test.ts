// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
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

import { Component, mount, xml } from "@odoo/owl";
import type { Mock } from "vitest";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
    REPORT_FORMAT,
    REPORT_ROUTE,
    REPORT_SECTIONS,
    REPORT_VERSION,
    buildReport,
    readReport,
    reportFileBase,
    reportJson,
    reportText,
} from "../components/options/resources/hardware_report";
import type { HardwareReport, ReportReads } from "../components/options/resources/hardware_report";
import { OptionsResourcesReportComponent } from "../components/options/resources/options_resources_report_component";
import type { DisplayInfo } from "../plugins/hardwarePlugin";
import type { BatteryInfo, NetworksInfo, SensorInfo } from "../plugins/deviceStatsPlugin";
import { t } from "../i18n";
import {
    AUDIO,
    BATTERY_HW,
    CAMERAS,
    CHIP,
    DISPLAY,
    MEMORY,
    SCREEN,
    VIBRATOR,
    audioDevice,
    buttons,
    makeHardwareMock,
    mic,
    mics,
    presences,
    sound,
    usbPort,
} from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const GIB = 2 ** 30;
const NOW = new Date(2026, 0, 5, 23, 0);

/** The display's fields, in the report's order. */
const DISPLAY_FIELDS = [
    "widthPx", "heightPx", "nativeWidthPx", "nativeHeightPx", "densityDpi", "density", "xdpi", "ydpi",
    "diagonalIn", "refreshRateHz", "refreshRatesHz", "hdrTypes", "wideColorGamut", "cutout", "roundedCorners",
    "naturalOrientation", "multitouch",
];
const SCREEN_FIELDS = [
    "brightness", "brightnessMax", "autoBrightness", "screenOffTimeoutMs", "autoRotate", "darkTheme",
    "darkThemeMode", "fontScale", "refreshRateHz",
];

function battery(over: Partial<BatteryInfo> = {}): BatteryInfo {
    return {
        levelPct: 64, charging: true, plugged: "usb", temperatureC: 29.5, voltageMv: 4_100,
        health: "good", thermal: "none", ...over,
    };
}

/** The networks of an invented phone on a Wi-Fi named ExampleNet. */
function networks(): NetworksInfo {
    return {
        wifi: {
            present: true, enabled: true, connected: true, rssiDbm: -55, level: 3, linkSpeedMbps: 433,
            frequencyMhz: 5_180, band: "5 GHz", ssid: "ExampleNet", ssidNeedsPermission: false,
        },
        cellular: {
            present: true, simReady: true, typeName: "LTE", generation: "4G", typeNeedsPermission: false,
            level: 2, dbm: -98,
        },
        bluetooth: { present: true, enabled: true, connectedCount: 1, needsPermission: false },
        nfc: { present: true, enabled: false },
    };
}

const SENSORS: SensorInfo[] = [
    { type: 1, typeName: "android.sensor.accelerometer", name: "X1 Accelerometer", vendor: "Example", unit: "m/s²" },
];

/** Every read of an invented phone, as readReport gives them. */
function reads(over: Partial<ReportReads> = {}): ReportReads {
    return {
        chip: { ...CHIP },
        memory: { ...MEMORY },
        storage: { freeBytes: 10 * GIB, totalBytes: 64 * GIB },
        battery: battery(),
        batteryHw: { ...BATTERY_HW },
        usb: usbPort(),
        display: { ...DISPLAY },
        screen: { ...SCREEN },
        sound: sound(),
        microphones: mics(),
        audio: { ...AUDIO, devices: [...AUDIO.devices] },
        buttons: buttons(),
        vibrator: { ...VIBRATOR },
        cameras: CAMERAS.map((c) => ({ ...c })),
        sensors: SENSORS.map((s) => ({ ...s })),
        presences: presences([{ name: "x1 hinge", vendor: "Example", typeName: "example.sensor.hinge" }]),
        networks: networks(),
        ...over,
    };
}

/** A section that is an object, not a list; fails the test otherwise. */
function fields(r: HardwareReport, id: (typeof REPORT_SECTIONS)[number]): Record<string, unknown> {
    const s = r.sections[id];
    if (s === null || Array.isArray(s)) throw new Error(`${id} is not an object`);
    return s;
}

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Each key of `value`, walked recursively, with the path of the object holding it. */
function keyPaths(value: unknown, path: string[] = []): Array<{ key: string; path: string[] }> {
    if (Array.isArray(value)) return value.flatMap((v, i) => keyPaths(v, [...path, String(i)]));
    if (!isRecord(value)) return [];
    return Object.entries(value).flatMap(([k, v]) => [{ key: k, path }, ...keyPaths(v, [...path, k])]);
}

afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
});

describe("hardware report", () => {
    it("the report has its format, version and the twelve sections in page order", () => {
        const r = buildReport(reads(), NOW);
        expect(r.format).toBe("erplibre-hardware-report");
        expect(REPORT_FORMAT).toBe("erplibre-hardware-report");
        expect(r.version).toBe(1);
        expect(REPORT_VERSION).toBe(1);
        expect(r.createdAt).toBe(NOW.toISOString());
        expect(REPORT_SECTIONS).toEqual([
            "system", "chip", "storage", "battery", "usb", "display", "audio", "buttons", "cameras", "sensors",
            "others", "networks",
        ]);
        expect(Object.keys(r.sections)).toEqual(REPORT_SECTIONS);
        expect(REPORT_ROUTE).toBe("/options/resources/report");
    });

    it("a failed read leaves its section null and the text says « Non disponible »", () => {
        const r = buildReport(reads({ storage: null }), NOW);
        expect(r.sections.storage).toBeNull();
        expect(reportText(r)).toContain("== Stockage ==\nNon disponible\n");
    });

    it("a section made of two reads stays while one of them answers", () => {
        const r = buildReport(reads({ chip: null, battery: null, screen: null }), NOW);
        expect(fields(r, "chip").totalBytes).toBe(MEMORY.totalBytes);
        expect(fields(r, "chip").socModel).toBeNull();
        expect(fields(r, "battery").technology).toBe("Li-ion");
        expect(fields(r, "battery").levelPct).toBeNull();
        expect(fields(r, "display").settings).toBeNull();
        expect(fields(r, "display").widthPx).toBe(DISPLAY.widthPx);
        const none = buildReport(reads({ chip: null, memory: null, display: null, screen: null }), NOW);
        expect(none.sections.chip).toBeNull();
        expect(none.sections.display).toBeNull();
    });

    // Review Focus 5
    it("the report carries no identifier, in JSON or text", () => {
        const base = buttons();
        const r = buildReport(reads({
            networks: networks(),
            microphones: mics({
                microphones: [
                    mic({ address: "AA:BB:CC:DD:EE:01" }),
                    mic({ id: 14, deviceId: 24, type: 8, kind: "bluetooth", description: "Example Buds Mic",
                        address: "AA:BB:CC:DD:EE:01", location: "peripheral", place: "peripheral" }),
                ],
                source: "microphones",
            }),
            audio: { ...AUDIO, devices: [...AUDIO.devices, audioDevice({ id: 9, kind: "bluetooth", type: 8, productName: "Example Buds" })] },
            buttons: {
                ...base,
                devices: [...base.devices, {
                    id: 7, name: "Example Keyboard", keyboardType: "alphabetic", sources: ["keyboard"], keys: [],
                    external: true,
                }],
            },
            usb: usbPort({ accessories: [{ manufacturer: "Example", model: "D1", description: "Example dock", version: "0042" }] }),
        }), NOW);
        const json = reportJson(r);
        const text = reportText(r);
        for (const out of [json, text]) {
            for (const word of ["ExampleNet", "AA:BB:CC:DD:EE:01", "Example Buds", "Example Buds Mic", "Example Keyboard", "Example dock", "0042"]) {
                expect(out).not.toContain(word);
            }
            expect(out).not.toMatch(/\b([0-9a-f]{2}:){5}[0-9a-f]{2}\b/i);
        }
        const keys = keyPaths(JSON.parse(json));
        const banned = ["serial", "imei", "mac", "address", "ssid", "bssid", "androidId", "account"];
        expect(keys.filter((k) => banned.includes(k.key))).toEqual([]);
        // An id stays only on a camera, at sections.cameras.<n>.id
        const ids = keys.filter((k) => k.key === "id" || k.key === "deviceId");
        expect(ids.length).toBe(CAMERAS.length);
        for (const k of ids) {
            expect(k.key).toBe("id");
            expect(k.path.slice(0, 2)).toEqual(["sections", "cameras"]);
            expect(k.path).toHaveLength(3);
        }
    });

    it("the display section lists its fields", () => {
        const extended = { ...DISPLAY, extra: "Example" };
        const display: DisplayInfo = extended;
        const r = buildReport(reads({ display }), NOW);
        const d = fields(r, "display");
        expect(Object.keys(d)).toEqual([...DISPLAY_FIELDS, "settings"]);
        expect(isRecord(d.settings) ? Object.keys(d.settings) : null).toEqual(SCREEN_FIELDS);
        expect(reportJson(r)).not.toContain("extra");
    });

    it("built-in names stay", () => {
        const json = reportJson(buildReport(reads(), NOW));
        expect(json).toContain("\"productName\": \"Phone X1\"");
        expect(json).toContain("\"name\": \"x1-keys\"");
        expect(json).toContain("\"description\": \"built-in mic\"");
        // The wired headset microphone's description is a product name: it stays out
        expect(json).not.toContain("headset mic");
    });

    it("the text starts with the title and the date, one heading per section", () => {
        const text = reportText(buildReport(reads(), NOW));
        const lines = text.split("\n");
        expect(lines[0]).toBe("Rapport matériel");
        expect(lines[1]).toBe(t("resources.report.created", { date: NOW.toLocaleString("fr") }));
        expect(lines[2]).toBe("");
        const headings = lines.filter((l) => /^== .* ==$/.test(l));
        expect(headings).toEqual(REPORT_SECTIONS.map((id) => `== ${t(`resources.section.${id}`)} ==`));
        expect(text.endsWith("\n")).toBe(true);
        expect(text).toContain("model: Phone X1\n");
        expect(text).toContain("abis: arm64-v8a, armeabi-v7a, armeabi\n");
        expect(text).toContain("socModel: —\n");
    });

    it("the JSON parses back to the same report and ends with a newline", () => {
        const r = buildReport(reads(), NOW);
        const json = reportJson(r);
        expect(JSON.parse(json)).toEqual(r);
        expect(json.endsWith("}\n")).toBe(true);
    });

    it("file names carry the language and the local date", () => {
        expect(reportFileBase(new Date(2026, 0, 5, 23, 0))).toBe("rapport-materiel-2026-01-05");
        localStorage.setItem("app_lang", "en");
        expect(reportFileBase(new Date(2026, 0, 5, 23, 0))).toBe("hardware-report-2026-01-05");
    });
});

describe("readReport", () => {
    let stats: Record<string, Mock>;

    beforeEach(() => {
        const mock = makeHardwareMock();
        __setPluginMock("HardwarePlugin", mock.hw);
        stats = {
            getStorage: vi.fn(async () => ({ freeBytes: 10 * GIB, totalBytes: 64 * GIB })),
            getBattery: vi.fn(async () => battery()),
            listSensors: vi.fn(async () => ({ sensors: SENSORS })),
            getNetworks: vi.fn(async () => networks()),
        };
        __setPluginMock("DeviceStatsPlugin", stats);
        mock.hw.getChip.mockRejectedValue(new Error("x"));
    });

    afterEach(() => __clearPluginMocks());

    it("a reader that rejects gives null and logs once", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const r = await readReport();
        expect(r.chip).toBeNull();
        expect(r.memory?.totalBytes).toBe(MEMORY.totalBytes);
        expect(r.cameras).toHaveLength(CAMERAS.length);
        expect(r.sensors).toEqual(SENSORS);
        expect(r.networks?.wifi.band).toBe("5 GHz");
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toContain("chip");
    });
});

describe("Rapport matériel page", () => {
    let host: HTMLElement;
    let destroy: (() => void) | null = null;
    let hw: Record<string, Mock>;

    class Host extends Component {
        static template = xml`<div><OptionsResourcesReportComponent/></div>`;
        static components = { OptionsResourcesReportComponent };
    }

    async function mountPage(): Promise<void> {
        const c = await mount(Host, host, { props: {}, env: { eventBus: new EventTarget() } });
        destroy = () => c.__owl__.app.destroy();
        await settle();
    }

    function page(): HTMLElement {
        const el = host.querySelector<HTMLElement>("#options-resources-report-component.devres");
        if (!el) throw new Error("no report page");
        return el;
    }

    function preview(): string {
        return page().querySelector<HTMLElement>("pre.devres__report-preview[tabindex='0']")?.textContent ?? "";
    }

    function shareButton(): HTMLButtonElement {
        const b = page().querySelector<HTMLButtonElement>("button.devres__test-action[data-share]");
        if (!b) throw new Error("no share button");
        return b;
    }

    beforeEach(() => {
        localStorage.clear();
        const mock = makeHardwareMock();
        hw = mock.hw;
        __setPluginMock("HardwarePlugin", hw);
        __setPluginMock("DeviceStatsPlugin", {
            getStorage: vi.fn(async () => ({ freeBytes: 10 * GIB, totalBytes: 64 * GIB })),
            getBattery: vi.fn(async () => battery()),
            listSensors: vi.fn(async () => ({ sensors: SENSORS })),
            getNetworks: vi.fn(async () => networks()),
        });
        Object.values(fs).forEach((f) => f.mockReset());
        fs.rmdir.mockResolvedValue(undefined);
        fs.mkdir.mockResolvedValue(undefined);
        fs.writeFile.mockResolvedValue({ uri: "" });
        fs.getUri.mockImplementation(async ({ path }: { path: string }) => ({ uri: `file:///cache/${path}` }));
        share.mockReset().mockResolvedValue({});
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        host = document.createElement("div");
        document.body.appendChild(host);
    });

    afterEach(() => {
        destroy?.();
        destroy = null;
        host.remove();
        __clearPluginMocks();
    });

    it("reads at mount and shows the text preview", async () => {
        await mountPage();
        expect(hw.getChip).toHaveBeenCalledTimes(1);
        expect(preview()).toContain("model: Phone X1");
        expect(preview()).not.toContain("ExampleNet");
        const textButton = page().querySelector<HTMLButtonElement>("button[data-view='text']");
        expect(textButton?.getAttribute("aria-pressed")).toBe("true");
    });

    it("the JSON button shows the JSON", async () => {
        await mountPage();
        const json = page().querySelector<HTMLButtonElement>("button[data-view='json']");
        if (!json) throw new Error("no JSON button");
        json.click();
        await settle();
        expect(preview()).toContain("\"format\": \"erplibre-hardware-report\"");
        expect(json.getAttribute("aria-pressed")).toBe("true");
        expect(page().querySelector("button[data-view='text']")?.getAttribute("aria-pressed")).toBe("false");
    });

    it("Partager stages both files and opens the share sheet", async () => {
        await mountPage();
        shareButton().click();
        await settle();
        expect(fs.rmdir).toHaveBeenCalledTimes(1);
        expect(share).toHaveBeenCalledTimes(1);
        const opts = share.mock.calls[0][0];
        expect(opts.files).toHaveLength(2);
        expect(opts.files[0]).toMatch(/^file:\/\/\/cache\/share\/rapport-materiel-\d{4}-\d{2}-\d{2}\.txt$/);
        expect(opts.files[1]).toBe(opts.files[0].replace(/\.txt$/, ".json"));
        expect(opts.dialogTitle).toBe(t("resources.report.share"));
        expect(opts.title).toBe(t("resources.report.title"));
        const written = fs.writeFile.mock.calls.map((c) => c[0].data);
        expect(written[0]).toContain("Rapport matériel\n");
        expect(JSON.parse(written[1]).format).toBe("erplibre-hardware-report");
    });

    it("a share the user closes says nothing", async () => {
        share.mockRejectedValue({ message: "Share canceled" });
        await mountPage();
        shareButton().click();
        await settle();
        expect(page().querySelector(".devres__note")).toBeNull();
    });

    it("a failed share says so", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        share.mockRejectedValue(new Error("x"));
        await mountPage();
        shareButton().click();
        await settle();
        expect(page().querySelector("p.devres__note[role=status]")?.textContent).toBe(t("resources.report.share_failed"));
    });

    it("off Android, says the report needs the phone and reads nothing", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
        await mountPage();
        expect(page().textContent).toContain(t("resources.report.native_only"));
        expect(hw.getChip).not.toHaveBeenCalled();
        expect(page().querySelector("pre")).toBeNull();
        expect(page().querySelector("button[data-share]")).toBeNull();
    });
});
