import { registerPlugin } from "@capacitor/core";
import type { PermissionState, PluginListenerHandle } from "@capacitor/core";
import type { PackageVisibilityMode } from "./securityPlugin";

export interface DeviceStats {
    /** Total physical RAM in bytes. */
    ramTotal: number;
    /** RAM currently in use (bytes). */
    ramUsed: number;
    /** Available RAM (bytes). */
    ramAvail: number;
    /** RAM used percentage 0-100. */
    ramPct: number;
    /** CPU busy percentage 0-100 (delta since last call; 0 on first call). */
    cpuPct: number;
    /** Download speed in bytes/sec (delta since last call). */
    netRxBytesPerSec: number;
    /** Upload speed in bytes/sec (delta since last call). */
    netTxBytesPerSec: number;
}

/** Highest rate of `sensor` events per sensor; the native side caps `maxHz` at it. */
export const MAX_SENSOR_HZ = 5;

export type BatteryPlugged = "none" | "ac" | "usb" | "wireless" | "dock" | "unknown";
export type BatteryHealth =
    | "good"
    | "overheat"
    | "dead"
    | "over_voltage"
    | "failure"
    | "cold"
    | "unknown";
/** Android thermal status (API 29+), from `none` to `shutdown`. */
export type ThermalStatus =
    | "none"
    | "light"
    | "moderate"
    | "severe"
    | "critical"
    | "emergency"
    | "shutdown";

export interface BatteryInfo {
    /** Charge 0-100; null when the system does not report it. */
    levelPct: number | null;
    /** Charging, or full while on power. */
    charging: boolean;
    plugged: BatteryPlugged;
    temperatureC: number | null;
    voltageMv: number | null;
    health: BatteryHealth;
    /** Null below Android 10, which has no thermal status. */
    thermal: ThermalStatus | null;
}

export interface WifiState {
    /** False when the device has no Wi-Fi. */
    present: boolean;
    enabled: boolean;
    connected: boolean;
    rssiDbm: number | null;
    /** Signal level 0-4. */
    level: number | null;
    linkSpeedMbps: number | null;
    frequencyMhz: number | null;
    /** "2.4 GHz", "5 GHz", "6 GHz" or "60 GHz". */
    band: string | null;
    /** Network name; null without location access or when hidden. */
    ssid: string | null;
    /** Connected, but the name needs location access (fine from Android 10). */
    ssidNeedsPermission: boolean;
}

export interface CellularState {
    /** False when the device has no telephony. */
    present: boolean;
    simReady: boolean;
    /** Data network type, e.g. "LTE", "NR"; null when unknown or not permitted. */
    typeName: string | null;
    /** "2G" to "5G". */
    generation: string | null;
    /** The network type needs READ_PHONE_STATE. */
    typeNeedsPermission: boolean;
    /** Signal level 0-4 (Android 9+). */
    level: number | null;
    /** Signal strength in dBm (Android 10+). */
    dbm: number | null;
}

export interface BluetoothState {
    present: boolean;
    enabled: boolean;
    /** Distinct connected devices; null when off or not permitted. */
    connectedCount: number | null;
    /** The connected count needs BLUETOOTH_CONNECT (Android 12+). */
    needsPermission: boolean;
}

export interface NfcState {
    present: boolean;
    enabled: boolean;
}

export interface NetworksInfo {
    wifi: WifiState;
    cellular: CellularState;
    bluetooth: BluetoothState;
    nfc: NfcState;
}

export interface StorageInfo {
    /** Internal storage available to apps, in bytes. */
    freeBytes: number;
    totalBytes: number;
}

export interface GpuInfo {
    /** GPU load 0-100; null when the device does not expose it. */
    busyPct: number | null;
}

export interface SensorInfo {
    /** Android `Sensor.TYPE_*` value. */
    type: number;
    /** Platform string type, e.g. "android.sensor.accelerometer". */
    typeName: string;
    name: string;
    vendor: string;
    /** Unit of the values; empty when unitless. */
    unit: string;
}

export interface SensorReading {
    type: number;
    /** Sensor values; a non-finite reading arrives as null. */
    values: (number | null)[];
    /** `SENSOR_STATUS_*`: 0 unreliable to 3 high accuracy. */
    accuracy: number;
}

export interface GnssStatusEvent {
    /** Satellites the receiver tracks. */
    seen: number;
    /** Satellites used in the current fix. */
    used: number;
}

export type TopPeriod = "1h" | "24h" | "7d";
/** Periods the native side accepts, in display order. */
export const TOP_PERIODS: readonly TopPeriod[] = ["1h", "24h", "7d"];
/** Length of a ranking asked by the page; the native side clamps to 1-50. */
export const TOP_LIMIT = 20;

export type UidKind = "app" | "system" | "removed" | "tethering";
/** How mobile bytes were read: every network (Android 10+), the SIM's subscriber, or not at all. */
export type MobileQuery = "all" | "subscriber" | "needs_permission";

export interface AppNetworkUsage {
    uid: number;
    kind: UidKind;
    packageName: string | null;
    label: string | null;
    /** PNG data URL; null when the package is not visible. */
    icon: string | null;
    wifiBytes: number;
    /** Null when `mobile` is "needs_permission". */
    mobileBytes: number | null;
}

export interface TopNetworkResult {
    period: TopPeriod;
    sinceMs: number;
    untilMs: number;
    mobile: MobileQuery;
    apps: AppNetworkUsage[];
    /** What native sees of the installed apps: outside `full`, the apps it hides read unnamed. */
    visibility: PackageVisibilityMode;
}

export interface AppScreenTime {
    packageName: string;
    label: string | null;
    icon: string | null;
    foregroundMs: number;
}

export interface TopScreenTimeResult {
    period: TopPeriod;
    sinceMs: number;
    untilMs: number;
    apps: AppScreenTime[];
    /** What native sees of the installed apps: outside `full`, the apps it hides read unlabelled. */
    visibility: PackageVisibilityMode;
}

export interface OwnProcess {
    pid: number;
    name: string;
    self: boolean;
    pssKb: number | null;
    cpuMs: number | null;
    cpuPctSinceStart: number | null;
    threads: number | null;
}

export type RendererProcess = "separate" | "in_app" | "unknown";

export interface OwnProcessesResult {
    cores: number;
    renderer: RendererProcess;
    processes: OwnProcess[];
}

/** Capacitor permission aliases: `bluetooth` is BLUETOOTH_CONNECT, `phone` READ_PHONE_STATE. */
export type DeviceStatsPermission = "bluetooth" | "phone";

/**
 * Native device measures (Android). Snapshots are read at each call.
 * `sensor` and `gnss` events flow only between their start and stop, are
 * never retained (a listener added later waits for the next reading), and
 * pause with the app, resuming with it while still started. The app
 * rankings need Android's usage access, granted by the user in a system
 * setting and checked by the native side before every ranking query.
 */
export interface DeviceStatsPluginInterface {
    getStats(): Promise<DeviceStats>;
    getBattery(): Promise<BatteryInfo>;
    getNetworks(): Promise<NetworksInfo>;
    getStorage(): Promise<StorageInfo>;
    getGpu(): Promise<GpuInfo>;
    /** One entry per sensor type the device has. */
    listSensors(): Promise<{ sensors: SensorInfo[] }>;
    /**
     * Replaces the set of live sensors; resolves the types the device has
     * as continuous sensors. `maxHz` is capped at MAX_SENSOR_HZ.
     * Rejects `missing_types`.
     */
    startSensors(options: { types: number[]; maxHz?: number }): Promise<{ types: number[] }>;
    stopSensors(): Promise<void>;
    /** Rejects `no_location_permission`, `no_gnss` or `location_disabled`. */
    startGnss(): Promise<void>;
    stopGnss(): Promise<void>;
    /**
     * BLUETOOTH_CONNECT state under the `bluetooth` alias, meaningful from
     * Android 12 where it exists, and READ_PHONE_STATE under `phone`.
     */
    checkPermissions(): Promise<Record<DeviceStatsPermission, PermissionState>>;
    /** Asks for the aliased permissions the system still may ask for, then resolves their state. */
    requestPermissions(options: {
        permissions: DeviceStatsPermission[];
    }): Promise<Record<DeviceStatsPermission, PermissionState>>;
    getUsageAccess(): Promise<{ granted: boolean }>;
    /** Opens Android's usage-access setting (the app's own page when the system offers it). Rejects `no_settings`. */
    openUsageAccessSettings(): Promise<void>;
    /** Rejects `bad_period`, `no_usage_access` (checked before any query) or `read_failed`. */
    getTopNetwork(options: { period: TopPeriod; limit?: number }): Promise<TopNetworkResult>;
    getTopScreenTime(options: { period: TopPeriod; limit?: number }): Promise<TopScreenTimeResult>;
    /** ERPLibre's own processes; Android 7+ shows no other app's. */
    getOwnProcesses(): Promise<OwnProcessesResult>;
    addListener(
        eventName: "sensor",
        listener: (event: SensorReading) => void,
    ): Promise<PluginListenerHandle>;
    addListener(
        eventName: "gnss",
        listener: (event: GnssStatusEvent) => void,
    ): Promise<PluginListenerHandle>;
}

export const DeviceStatsPlugin =
    registerPlugin<DeviceStatsPluginInterface>("DeviceStatsPlugin");
