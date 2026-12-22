import { describe, it, expect, vi, beforeEach } from "vitest";

const native = vi.hoisted(() => ({
    getStats: vi.fn(),
    getBattery: vi.fn(),
    getNetworks: vi.fn(),
    getStorage: vi.fn(),
    getGpu: vi.fn(),
    listSensors: vi.fn(),
    startSensors: vi.fn(),
    stopSensors: vi.fn(),
    startGnss: vi.fn(),
    stopGnss: vi.fn(),
    requestPermissions: vi.fn(),
    addListener: vi.fn(),
    getUsageAccess: vi.fn(),
    openUsageAccessSettings: vi.fn(),
    getTopNetwork: vi.fn(),
    getTopScreenTime: vi.fn(),
    getOwnProcesses: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
    registerPlugin: () => native,
}));

import {
    DeviceStatsPlugin,
    DeviceStats,
    BatteryInfo,
    NetworksInfo,
    SensorInfo,
    SensorReading,
    GnssStatusEvent,
    MAX_SENSOR_HZ,
    TOP_PERIODS,
    TOP_LIMIT,
    TopNetworkResult,
    OwnProcessesResult,
} from "../plugins/deviceStatsPlugin";

describe("DeviceStatsPlugin TS bridge", () => {
    beforeEach(() => {
        for (const fn of Object.values(native)) fn.mockReset();
    });

    it("getStats returns the typed payload from native", async () => {
        const sample: DeviceStats = {
            ramTotal: 8 * 1024 ** 3,
            ramUsed: 4 * 1024 ** 3,
            ramAvail: 4 * 1024 ** 3,
            ramPct: 50,
            cpuPct: 12,
            netRxBytesPerSec: 1024,
            netTxBytesPerSec: 256,
        };
        native.getStats.mockResolvedValue(sample);
        const r = await DeviceStatsPlugin.getStats();
        expect(r).toEqual(sample);
        expect(native.getStats).toHaveBeenCalledTimes(1);
    });

    it("propagates a native error rather than swallowing it", async () => {
        native.getStats.mockRejectedValue(new Error("perms denied"));
        await expect(DeviceStatsPlugin.getStats()).rejects.toThrow(/perms denied/);
    });

    it("getBattery returns the battery and thermal state", async () => {
        const battery: BatteryInfo = {
            levelPct: 81,
            charging: true,
            plugged: "usb",
            temperatureC: 31.5,
            voltageMv: 4120,
            health: "good",
            thermal: null,
        };
        native.getBattery.mockResolvedValue(battery);
        expect(await DeviceStatsPlugin.getBattery()).toEqual(battery);
    });

    it("getNetworks carries absent radios and missing permissions as plain values", async () => {
        const networks: NetworksInfo = {
            wifi: {
                present: true,
                enabled: true,
                connected: true,
                rssiDbm: -61,
                level: 3,
                linkSpeedMbps: 433,
                frequencyMhz: 5180,
                band: "5 GHz",
                ssid: null,
                ssidNeedsPermission: true,
            },
            cellular: {
                present: false,
                simReady: false,
                typeName: null,
                generation: null,
                level: null,
                dbm: null,
                typeNeedsPermission: false,
            },
            bluetooth: {
                present: true,
                enabled: true,
                connectedCount: null,
                needsPermission: true,
            },
            nfc: { present: false, enabled: false },
        };
        native.getNetworks.mockResolvedValue(networks);
        expect(await DeviceStatsPlugin.getNetworks()).toEqual(networks);
    });

    it("getStorage and getGpu forward their payloads", async () => {
        native.getStorage.mockResolvedValue({ freeBytes: 10, totalBytes: 64 });
        native.getGpu.mockResolvedValue({ busyPct: null });
        expect(await DeviceStatsPlugin.getStorage()).toEqual({ freeBytes: 10, totalBytes: 64 });
        expect((await DeviceStatsPlugin.getGpu()).busyPct).toBeNull();
    });

    it("lists sensors and starts them with the requested types and rate", async () => {
        const sensors: SensorInfo[] = [
            { type: 1, typeName: "android.sensor.accelerometer", name: "Accel", vendor: "V", unit: "m/s²" },
        ];
        native.listSensors.mockResolvedValue({ sensors });
        native.startSensors.mockResolvedValue({ types: [1] });
        native.stopSensors.mockResolvedValue(undefined);
        expect((await DeviceStatsPlugin.listSensors()).sensors).toEqual(sensors);
        const r = await DeviceStatsPlugin.startSensors({ types: [1, 6], maxHz: MAX_SENSOR_HZ });
        expect(native.startSensors).toHaveBeenCalledWith({ types: [1, 6], maxHz: 5 });
        expect(r.types).toEqual([1]);
        await DeviceStatsPlugin.stopSensors();
        expect(native.stopSensors).toHaveBeenCalledTimes(1);
    });

    it("startGnss rejection carries the native code", async () => {
        native.startGnss.mockRejectedValue(Object.assign(new Error("no_location_permission"), {
            code: "no_location_permission",
        }));
        await expect(DeviceStatsPlugin.startGnss()).rejects.toMatchObject({
            code: "no_location_permission",
        });
        native.stopGnss.mockResolvedValue(undefined);
        await DeviceStatsPlugin.stopGnss();
        expect(native.stopGnss).toHaveBeenCalledTimes(1);
    });

    it("asks READ_PHONE_STATE through the phone alias", async () => {
        native.requestPermissions.mockResolvedValue({ bluetooth: "granted", phone: "granted" });
        const states = await DeviceStatsPlugin.requestPermissions({ permissions: ["phone"] });
        expect(native.requestPermissions).toHaveBeenCalledWith({ permissions: ["phone"] });
        expect(states.phone).toBe("granted");
    });

    it("forwards sensor and gnss listeners", async () => {
        const handle = { remove: vi.fn() };
        native.addListener.mockResolvedValue(handle);
        const onSensor = (_e: SensorReading) => {};
        const onGnss = (_e: GnssStatusEvent) => {};
        expect(await DeviceStatsPlugin.addListener("sensor", onSensor)).toBe(handle);
        expect(await DeviceStatsPlugin.addListener("gnss", onGnss)).toBe(handle);
        expect(native.addListener).toHaveBeenCalledWith("sensor", onSensor);
        expect(native.addListener).toHaveBeenCalledWith("gnss", onGnss);
    });

    it("exposes the three periods and the ranking length", () => {
        expect(TOP_PERIODS).toEqual(["1h", "24h", "7d"]);
        expect(TOP_LIMIT).toBe(20);
    });

    it("getUsageAccess forwards the access state", async () => {
        native.getUsageAccess.mockResolvedValue({ granted: false });
        expect(await DeviceStatsPlugin.getUsageAccess()).toEqual({ granted: false });
    });

    it("openUsageAccessSettings rejection carries no_settings", async () => {
        native.openUsageAccessSettings.mockRejectedValue(
            Object.assign(new Error("no_settings"), { code: "no_settings" }),
        );
        await expect(DeviceStatsPlugin.openUsageAccessSettings()).rejects.toMatchObject({
            code: "no_settings",
        });
    });

    it("getTopNetwork sends the period and limit and returns unnamed rows as null", async () => {
        const payload: TopNetworkResult = {
            period: "1h",
            sinceMs: 1_000,
            untilMs: 3_601_000,
            mobile: "needs_permission",
            apps: [
                {
                    uid: -4,
                    kind: "removed",
                    packageName: null,
                    label: null,
                    icon: null,
                    wifiBytes: 50,
                    mobileBytes: null,
                },
            ],
            visibility: "partial",
        };
        native.getTopNetwork.mockResolvedValue(payload);
        const r = await DeviceStatsPlugin.getTopNetwork({ period: "1h", limit: TOP_LIMIT });
        expect(native.getTopNetwork).toHaveBeenCalledWith({ period: "1h", limit: 20 });
        expect(r).toEqual(payload);
    });

    it("getTopScreenTime rejection carries no_usage_access", async () => {
        native.getTopScreenTime.mockRejectedValue(
            Object.assign(new Error("no_usage_access"), { code: "no_usage_access" }),
        );
        await expect(
            DeviceStatsPlugin.getTopScreenTime({ period: "24h" }),
        ).rejects.toMatchObject({ code: "no_usage_access" });
    });

    it("getOwnProcesses returns the renderer state and missing figures as null", async () => {
        const result: OwnProcessesResult = {
            cores: 8,
            renderer: "unknown",
            processes: [
                {
                    pid: 4242,
                    name: "ca.erplibre.home",
                    self: true,
                    pssKb: null,
                    cpuMs: 1200,
                    cpuPctSinceStart: 0.4,
                    threads: 31,
                },
            ],
        };
        native.getOwnProcesses.mockResolvedValue(result);
        expect(await DeviceStatsPlugin.getOwnProcesses()).toEqual(result);
    });
});
