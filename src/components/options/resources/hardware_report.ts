/**
 * The hardware report of Options › Ressources › Rapport matériel: what the
 * page reads, gathered once, kept through a whitelist per section, and
 * written as text and as JSON.
 *
 * Every section names the fields it copies: a field the bridge types gain
 * later stays out until its list names it. Nothing that identifies the
 * phone or its owner is named: no serial number, IMEI, MAC or address,
 * Wi-Fi name, Android ID, account, boot property or position, no numeric
 * id of a USB, audio or input device, no microphone id or address. A name
 * a person can set stays out too: an audio device's product name but for
 * the built-in kinds, an input device's name but for a built-in one, a
 * microphone's description but for a built-in one (below Android 9 it is
 * the product name), a USB accessory's description and version.
 */
import { getCurrentLocale, t } from "../../../i18n";
import { DeviceStatsPlugin } from "../../../plugins/deviceStatsPlugin";
import type { BatteryInfo, NetworksInfo, SensorInfo, StorageInfo } from "../../../plugins/deviceStatsPlugin";
import { BUTTON_KEYS, HardwarePlugin, PRESENCE_KEYS } from "../../../plugins/hardwarePlugin";
import type {
    AudioDevice,
    AudioDevicesResult,
    AudioKind,
    BatteryHardware,
    ButtonsResult,
    CameraInfo,
    ChipInfo,
    DisplayInfo,
    InputDeviceInfo,
    MemoryInfo,
    Microphone,
    MicrophonesResult,
    PresencesResult,
    ScreenSettings,
    SoundSettings,
    UsbPortInfo,
    VibratorInfo,
} from "../../../plugins/hardwarePlugin";
import { SECTION_IDS } from "./resources_view";
import type { SectionId } from "./resources_view";

/** Route of the report page, opened from the top of Ressources. */
export const REPORT_ROUTE = "/options/resources/report";

export type ReportSectionId = Exclude<SectionId, "gps">;

/** The report's sections: the page's, in its order, but Localisation, whose position stays out. */
export const REPORT_SECTIONS: readonly ReportSectionId[] = SECTION_IDS.filter(
    (id): id is ReportSectionId => id !== "gps",
);

/** The JSON's `format`, and its `version`, raised when a field changes meaning. */
export const REPORT_FORMAT = "erplibre-hardware-report";
export const REPORT_VERSION = 1;

/** Every read the report is built from; null for a read that failed. */
export interface ReportReads {
    chip: ChipInfo | null;
    memory: MemoryInfo | null;
    storage: StorageInfo | null;
    battery: BatteryInfo | null;
    batteryHw: BatteryHardware | null;
    usb: UsbPortInfo | null;
    display: DisplayInfo | null;
    screen: ScreenSettings | null;
    sound: SoundSettings | null;
    microphones: MicrophonesResult | null;
    audio: AudioDevicesResult | null;
    buttons: ButtonsResult | null;
    vibrator: VibratorInfo | null;
    cameras: CameraInfo[] | null;
    sensors: SensorInfo[] | null;
    presences: PresencesResult | null;
    networks: NetworksInfo | null;
}

/** A section: named fields, or one item per camera or sensor. */
export type ReportSection = Record<string, unknown> | Record<string, unknown>[];

export interface HardwareReport {
    format: string;
    version: number;
    /** ISO 8601, in UTC. */
    createdAt: string;
    /** Every section of REPORT_SECTIONS, in its order; null when its reads failed. */
    sections: Record<ReportSectionId, ReportSection | null>;
}

// ── Whitelists ───────────────────────────────────────────────────────────────

const SYSTEM_FIELDS = [
    "manufacturer", "brand", "model", "device", "product", "release", "sdk", "securityPatch", "kernel", "abis",
] as const satisfies readonly (keyof ChipInfo)[];
const CHIP_FIELDS = [
    "socManufacturer", "socModel", "cpuinfoHardware", "boardPlatform", "hardware", "board", "bootloader",
    "clusters", "cores", "glEs", "vulkan",
] as const satisfies readonly (keyof ChipInfo)[];
const MEMORY_FIELDS = [
    "totalBytes", "availBytes", "installedBytes", "installedSource", "lowRamDevice",
] as const satisfies readonly (keyof MemoryInfo)[];
const STORAGE_FIELDS = ["freeBytes", "totalBytes"] as const satisfies readonly (keyof StorageInfo)[];
const BATTERY_FIELDS = [
    "levelPct", "charging", "plugged", "temperatureC", "voltageMv", "health", "thermal",
] as const satisfies readonly (keyof BatteryInfo)[];
const BATTERY_HW_FIELDS = [
    "technology", "cycleCount", "designCapacityMah", "estimatedFullMah", "estimatedHealthPct",
] as const satisfies readonly (keyof BatteryHardware)[];
const USB_FIELDS = [
    "plugged", "status", "currentUa", "currentAverageUa", "voltageMv", "adb", "developerOptions", "data",
    "hostSupported", "accessorySupported",
] as const satisfies readonly (keyof UsbPortInfo)[];
const DISPLAY_FIELDS = [
    "widthPx", "heightPx", "nativeWidthPx", "nativeHeightPx", "densityDpi", "density", "xdpi", "ydpi",
    "diagonalIn", "refreshRateHz", "refreshRatesHz", "hdrTypes", "wideColorGamut", "cutout", "roundedCorners",
    "naturalOrientation", "multitouch",
] as const satisfies readonly (keyof DisplayInfo)[];
const SCREEN_FIELDS = [
    "brightness", "brightnessMax", "autoBrightness", "screenOffTimeoutMs", "autoRotate", "darkTheme",
    "darkThemeMode", "fontScale", "refreshRateHz",
] as const satisfies readonly (keyof ScreenSettings)[];
const SOUND_FIELDS = [
    "streams", "ringerMode", "interruptionFilter", "micMuted", "volumeFixed",
] as const satisfies readonly (keyof SoundSettings)[];
const MIC_FIELDS = [
    "kind", "place", "location", "directionality", "sensitivityDb", "maxSplDb", "minSplDb",
] as const satisfies readonly (keyof Microphone)[];
const AUDIO_DEVICE_FIELDS = [
    "kind", "type", "input", "output", "channelCounts", "sampleRates",
] as const satisfies readonly (keyof AudioDevice)[];
const INPUT_DEVICE_FIELDS = [
    "keyboardType", "sources", "keys", "external",
] as const satisfies readonly (keyof InputDeviceInfo)[];
const VIBRATOR_FIELDS = [
    "present", "amplitudeControl", "count", "effects",
] as const satisfies readonly (keyof VibratorInfo)[];
const CAMERA_FIELDS = [
    "id", "facing", "megapixels", "focalLengthsMm", "apertures", "horizontalFovDeg", "flash", "ois", "level",
    "capabilities",
] as const satisfies readonly (keyof CameraInfo)[];
const SENSOR_FIELDS = ["typeName", "name", "vendor", "unit"] as const satisfies readonly (keyof SensorInfo)[];

/** The audio kinds whose product name is the phone's own, never a name a person sets. */
const BUILT_IN_AUDIO: readonly AudioKind[] = ["speaker", "earpiece", "builtin_mic"];

/**
 * A new object holding `keys` of `obj`, in the keys' order, and nothing
 * else; every key is null when `obj` is null (its read failed).
 */
function pick<T extends object, K extends keyof T & string>(obj: T | null, keys: readonly K[]): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const k of keys) out[k] = obj === null ? null : obj[k];
    return out;
}

// ── Sections ─────────────────────────────────────────────────────────────────

function chipSection(chip: ChipInfo | null, memory: MemoryInfo | null): ReportSection | null {
    if (chip === null && memory === null) return null;
    return {
        ...pick(chip, CHIP_FIELDS),
        // The core's id is its index, and every id stays out of the report
        clusters: chip === null ? null : chip.clusters.map((c) => pick(c, ["count", "maxKhz", "name"])),
        cores: chip === null ? null : chip.cores.map((c) => pick(c, ["minKhz", "maxKhz", "name"])),
        ...pick(memory, MEMORY_FIELDS),
    };
}

function batterySection(battery: BatteryInfo | null, hw: BatteryHardware | null): ReportSection | null {
    if (battery === null && hw === null) return null;
    return { ...pick(battery, BATTERY_FIELDS), ...pick(hw, BATTERY_HW_FIELDS) };
}

function usbSection(usb: UsbPortInfo | null): ReportSection | null {
    if (usb === null) return null;
    return {
        ...pick(usb, USB_FIELDS),
        data: usb.data === null ? null : pick(usb.data, ["link", "hostConnected", "functions"]),
        devices: usb.devices === null ? null
            : usb.devices.map((d) => pick(d, ["vendorId", "productId", "product", "manufacturer", "classes"])),
        accessories: usb.accessories === null ? null
            : usb.accessories.map((a) => pick(a, ["manufacturer", "model"])),
    };
}

/** The display's own fields, then the screen settings under `settings`: both have a refreshRateHz. */
function displaySection(display: DisplayInfo | null, screen: ScreenSettings | null): ReportSection | null {
    if (display === null && screen === null) return null;
    return {
        ...pick(display, DISPLAY_FIELDS),
        cutout: display?.cutout ? { sides: [...display.cutout.sides] } : null,
        settings: screen === null ? null : pick(screen, SCREEN_FIELDS),
    };
}

function micItem(m: Microphone): Record<string, unknown> {
    return { ...pick(m, MIC_FIELDS), ...(m.kind === "builtin_mic" ? { description: m.description } : {}) };
}

function audioItem(d: AudioDevice): Record<string, unknown> {
    return { ...pick(d, AUDIO_DEVICE_FIELDS), ...(BUILT_IN_AUDIO.includes(d.kind) ? { productName: d.productName } : {}) };
}

function audioSection(
    sound: SoundSettings | null,
    mics: MicrophonesResult | null,
    audio: AudioDevicesResult | null,
): ReportSection | null {
    if (sound === null && mics === null && audio === null) return null;
    return {
        ...pick(sound, SOUND_FIELDS),
        streams: sound === null ? null : sound.streams.map((s) => pick(s, ["key", "volume", "min", "max", "muted"])),
        microphones: mics === null ? null : mics.microphones.map(micItem),
        devices: audio === null ? null : audio.devices.map(audioItem),
        lowLatency: audio === null ? null : audio.lowLatency,
        pro: audio === null ? null : audio.pro,
    };
}

function inputItem(d: InputDeviceInfo): Record<string, unknown> {
    return { ...pick(d, INPUT_DEVICE_FIELDS), ...(d.external === false ? { name: d.name } : {}) };
}

function buttonsSection(buttons: ButtonsResult | null, vibrator: VibratorInfo | null): ReportSection | null {
    if (buttons === null && vibrator === null) return null;
    return {
        keys: buttons === null ? null : Object.fromEntries(BUTTON_KEYS.map((k) => [k, buttons.keys[k] ?? null])),
        devices: buttons === null ? null : buttons.devices.map(inputItem),
        ...pick(vibrator, VIBRATOR_FIELDS),
    };
}

function othersSection(p: PresencesResult | null): ReportSection | null {
    if (p === null) return null;
    return {
        presences: Object.fromEntries(PRESENCE_KEYS.map((k) => [k, p.presences[k] ?? null])),
        vendorSensors: p.vendorSensors.map((v) => pick(v, ["name", "vendor", "typeName"])),
    };
}

function networksSection(n: NetworksInfo | null): ReportSection | null {
    if (n === null) return null;
    return {
        wifi: pick(n.wifi, ["present", "enabled", "connected", "rssiDbm", "level", "linkSpeedMbps", "frequencyMhz", "band"]),
        cellular: pick(n.cellular, ["present", "simReady", "typeName", "generation", "level", "dbm"]),
        bluetooth: pick(n.bluetooth, ["present", "enabled", "connectedCount"]),
        nfc: pick(n.nfc, ["present", "enabled"]),
    };
}

/** The report of `reads`, dated `now`. */
export function buildReport(reads: ReportReads, now: Date): HardwareReport {
    const r = reads;
    return {
        format: REPORT_FORMAT,
        version: REPORT_VERSION,
        createdAt: now.toISOString(),
        sections: {
            system: r.chip === null ? null : pick(r.chip, SYSTEM_FIELDS),
            chip: chipSection(r.chip, r.memory),
            storage: r.storage === null ? null : pick(r.storage, STORAGE_FIELDS),
            battery: batterySection(r.battery, r.batteryHw),
            usb: usbSection(r.usb),
            display: displaySection(r.display, r.screen),
            audio: audioSection(r.sound, r.microphones, r.audio),
            buttons: buttonsSection(r.buttons, r.vibrator),
            cameras: r.cameras === null ? null : r.cameras.map((c) => pick(c, CAMERA_FIELDS)),
            sensors: r.sensors === null ? null : r.sensors.map((s) => pick(s, SENSOR_FIELDS)),
            others: othersSection(r.presences),
            networks: networksSection(r.networks),
        },
    };
}

// ── Text and JSON ────────────────────────────────────────────────────────────

/** The report as indented JSON, ending with a newline. */
export function reportJson(r: HardwareReport): string {
    return JSON.stringify(r, null, 2) + "\n";
}

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isScalar(v: unknown): boolean {
    return v === null || typeof v !== "object";
}

/** One value on one line: null as « — », a string with its line breaks as spaces. */
function scalar(v: unknown): string {
    if (v === null || v === undefined) return "—";
    if (typeof v === "string") return v.replace(/\s+/g, " ").trim();
    if (typeof v === "object") return JSON.stringify(v);
    return String(v);
}

/**
 * The lines of `key: value` at `indent`: a list of scalars joined by « , »
 * on the key's line, a nested object or a list of objects on the lines
 * below, two spaces further in.
 */
function valueLines(key: string, v: unknown, indent: string): string[] {
    if (Array.isArray(v)) {
        if (v.every(isScalar)) return [`${indent}${key}: ${v.map(scalar).join(", ")}`.trimEnd()];
        return [`${indent}${key}:`, ...itemLines(v, `${indent}  `)];
    }
    if (isRecord(v)) return [`${indent}${key}:`, ...objectLines(v, `${indent}  `)];
    return [`${indent}${key}: ${scalar(v)}`];
}

function objectLines(o: Record<string, unknown>, indent: string): string[] {
    return Object.entries(o).flatMap(([k, v]) => valueLines(k, v, indent));
}

/** One block per item: its first line marked « - » at `indent`, the others aligned under it. */
function itemLines(items: readonly unknown[], indent: string): string[] {
    const inner = `${indent}  `;
    return items.flatMap((item) => {
        const lines = isRecord(item) ? objectLines(item, inner) : [`${inner}${scalar(item)}`];
        if (lines.length === 0) return [`${indent}-`];
        return [`${indent}- ${lines[0].slice(inner.length)}`, ...lines.slice(1)];
    });
}

function sectionLines(s: ReportSection | null): string[] {
    if (s === null) return [t("resources.unavailable")];
    return Array.isArray(s) ? itemLines(s, "") : objectLines(s, "");
}

/**
 * The report as text: the title, the date in the app's language, a blank
 * line, then each section under « == <title> == », sections apart by a
 * blank line; it ends with a newline.
 */
export function reportText(r: HardwareReport): string {
    const lines = [
        t("resources.report.title"),
        t("resources.report.created", { date: new Date(r.createdAt).toLocaleString(getCurrentLocale()) }),
        "",
    ];
    for (const id of REPORT_SECTIONS) {
        lines.push(`== ${t(`resources.section.${id}`)} ==`, ...sectionLines(r.sections[id]), "");
    }
    return lines.join("\n");
}

/** The files' name without extension: the app's language word and the local date, « rapport-materiel-2026-01-05 ». */
export function reportFileBase(now: Date): string {
    const pad = (n: number): string => String(n).padStart(2, "0");
    return `${t("resources.report.file")}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// ── Reading ──────────────────────────────────────────────────────────────────

/** `read()`'s value, or null and one log line when it rejects. */
async function attempt<T>(kind: string, read: () => Promise<T>): Promise<T | null> {
    try {
        return await read();
    } catch (e) {
        console.warn(`[report] ${kind} unavailable:`, e);
        return null;
    }
}

/**
 * Reads everything the report holds, all reads at once, each on its own:
 * one that rejects gives null for its part and logs once. Device.getId and
 * the boot properties are never read.
 */
export async function readReport(): Promise<ReportReads> {
    const chip = attempt("chip", () => HardwarePlugin.getChip());
    const memory = attempt("memory", () => HardwarePlugin.getMemory());
    const storage = attempt("storage", () => DeviceStatsPlugin.getStorage());
    const battery = attempt("battery", () => DeviceStatsPlugin.getBattery());
    const batteryHw = attempt("battery hardware", () => HardwarePlugin.getBatteryHardware());
    const usb = attempt("usb", () => HardwarePlugin.getUsbPort());
    const display = attempt("display", () => HardwarePlugin.getDisplay());
    const screen = attempt("screen", () => HardwarePlugin.getScreenSettings());
    const sound = attempt("sound", () => HardwarePlugin.getSoundSettings());
    const microphones = attempt("microphones", () => HardwarePlugin.listMicrophones());
    const audio = attempt("audio", () => HardwarePlugin.listAudioDevices());
    const buttons = attempt("buttons", () => HardwarePlugin.getButtons());
    const vibrator = attempt("vibrator", () => HardwarePlugin.getVibrator());
    const cameras = attempt("cameras", async () => (await HardwarePlugin.listCameras()).cameras);
    const sensors = attempt("sensors", async () => (await DeviceStatsPlugin.listSensors()).sensors);
    const presences = attempt("presences", () => HardwarePlugin.getPresences());
    const networks = attempt("networks", () => DeviceStatsPlugin.getNetworks());
    return {
        chip: await chip,
        memory: await memory,
        storage: await storage,
        battery: await battery,
        batteryHw: await batteryHw,
        usb: await usb,
        display: await display,
        screen: await screen,
        sound: await sound,
        microphones: await microphones,
        audio: await audio,
        buttons: await buttons,
        vibrator: await vibrator,
        cameras: await cameras,
        sensors: await sensors,
        presences: await presences,
        networks: await networks,
    };
}
