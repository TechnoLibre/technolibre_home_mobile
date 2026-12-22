import { vi } from "vitest";
import type { Mock } from "vitest";
import { BOOT_PROP_KEYS, BUTTON_KEYS, PRESENCE_KEYS } from "../../plugins/hardwarePlugin";
import type {
    AudioDevice,
    AudioDevicesResult,
    BatteryHardware,
    BootPropKey,
    BootState,
    ButtonKey,
    ButtonsResult,
    CameraInfo,
    ChipInfo,
    DisplayInfo,
    MemoryInfo,
    Microphone,
    MicrophonesResult,
    PresenceKey,
    PresencesResult,
    ScreenSettings,
    UsbPortInfo,
    SoundSettings,
    TorchInfo,
    VibratorInfo,
} from "../../plugins/hardwarePlugin";

/**
 * A HardwarePlugin mock for the tests that mount the Matériel section:
 * every method is a vi.fn resolving the fixtures below, and `addListener`
 * keeps each listener and its handle so a test can emit an event and count
 * the handles still registered.
 */

export function camera(over: Partial<CameraInfo> = {}): CameraInfo {
    return {
        id: "0", facing: "back", megapixels: 12.19, focalLengthsMm: [4.38], apertures: [1.8],
        horizontalFovDeg: 65.04, flash: true, ois: true, level: "full", capabilities: ["raw"],
        physicalIds: [], previewable: true, ...over,
    };
}

export const CAMERAS: CameraInfo[] = [
    camera(),
    camera({
        id: "1", facing: "front", megapixels: 8, focalLengthsMm: [2.2], apertures: [2.4],
        horizontalFovDeg: 78, flash: false, ois: false, level: "limited", capabilities: [],
    }),
];

export function audioDevice(over: Partial<AudioDevice> = {}): AudioDevice {
    return {
        id: 2, kind: "speaker", type: 2, productName: "Phone X1", input: false, output: true,
        channelCounts: [2], sampleRates: [44100, 48000], ...over,
    };
}

export const AUDIO: AudioDevicesResult = {
    devices: [
        audioDevice(),
        audioDevice({ id: 3, kind: "builtin_mic", type: 15, input: true, output: false, channelCounts: [1] }),
    ],
    lowLatency: true,
    pro: false,
};

export const TORCH: TorchInfo = { present: true, cameraId: "0", maxLevel: null, defaultLevel: null };
export const VIBRATOR: VibratorInfo = { present: true, amplitudeControl: true, count: 1, effects: ["click", "tick"] };

export function presences(vendorSensors: PresencesResult["vendorSensors"] = []): PresencesResult {
    const all = Object.fromEntries(PRESENCE_KEYS.map((k, i) => [k, i % 2 === 0])) as Record<PresenceKey, boolean>;
    return { presences: all, vendorSensors };
}

// Device sheet of an invented phone: names and numbers match no real device.

export const DISPLAY: DisplayInfo = {
    widthPx: 1440, heightPx: 2880, nativeWidthPx: 1440, nativeHeightPx: 2880,
    densityDpi: 560, density: 3.5, xdpi: 538.4, ydpi: 537.9, diagonalIn: 5.99,
    refreshRateHz: 60, refreshRatesHz: [60, 90], hdrTypes: ["hdr10", "hlg"],
    wideColorGamut: true, cutout: { sides: [] }, roundedCorners: null,
    naturalOrientation: "portrait", multitouch: "five_plus",
};

export const BATTERY_HW: BatteryHardware = {
    technology: "Li-ion", present: true, health: "good", levelPct: 80, chargeCounterUah: 2_400_000,
    cycleCount: null, cycleCountReadable: false, designCapacityMah: 3500, designCapacitySource: "profile",
    estimatedFullMah: 3000, estimatedHealthPct: 86, estimateMinLevelPct: 50,
};

export const CHIP: ChipInfo = {
    socManufacturer: null, socModel: null, cpuinfoHardware: "Qualcomm Technologies, Inc MSM8998",
    boardPlatform: "msm8998", hardware: "x1chip", board: "x1board", device: "x1", product: "x1",
    model: "Phone X1", manufacturer: "Example", brand: "example", bootloader: "x1-1.0",
    abis: ["arm64-v8a", "armeabi-v7a", "armeabi"],
    cores: [0, 1, 2, 3, 4, 5, 6, 7].map((id) => ({
        id, minKhz: 300_000, maxKhz: id < 4 ? 1_900_800 : 2_457_600,
        name: id < 4 ? "Kryo 2xx Silver" : "Kryo 2xx Gold",
    })),
    clusters: [
        { count: 4, maxKhz: 2_457_600, name: "Kryo 2xx Gold" },
        { count: 4, maxKhz: 1_900_800, name: "Kryo 2xx Silver" },
    ],
    glEs: "3.2", vulkan: "1.1", kernel: "4.4.0", securityPatch: "2024-01-05", release: "11", sdk: 30,
};

const GIB = 2 ** 30;

export const MEMORY: MemoryInfo = {
    totalBytes: Math.round(3.7 * GIB), availBytes: Math.round(1.5 * GIB), thresholdBytes: 226 * 2 ** 20,
    lowMemory: false, advertisedBytes: null, installedBytes: 4 * GIB, installedSource: "estimate",
    lowRamDevice: false, memoryClassMb: 256, largeMemoryClassMb: 512,
};

export function bootState(over: Partial<Record<BootPropKey, string | null>> = {}): BootState {
    const props = Object.fromEntries(BOOT_PROP_KEYS.map((k) => [k, null])) as Record<BootPropKey, string | null>;
    return {
        props: { ...props, "ro.boot.verifiedbootstate": "green", "ro.boot.flash.locked": "1", ...over },
        source: "reflection",
        developerOptions: false,
    };
}

export const SCREEN: ScreenSettings = {
    brightness: 102, brightnessMax: 255, autoBrightness: false, screenOffTimeoutMs: 30_000,
    autoRotate: true, darkTheme: true, darkThemeMode: "auto", fontScale: 1.15, refreshRateHz: 90,
    lightSensor: true, canWrite: true,
};

export const SOUND: SoundSettings = {
    streams: [
        { key: "music", volume: 7, min: 0, max: 15, muted: false },
        { key: "ring", volume: 5, min: 0, max: 7, muted: false },
        { key: "alarm", volume: 6, min: 1, max: 7, muted: false },
        { key: "notification", volume: 5, min: 0, max: 7, muted: false },
        { key: "voice_call", volume: 4, min: 1, max: 5, muted: false },
        { key: "system", volume: 0, min: 0, max: 7, muted: true },
        { key: "accessibility", volume: 7, min: 1, max: 15, muted: false },
    ],
    ringerMode: "normal", interruptionFilter: "all", dndAccess: true, micMuted: false, volumeFixed: false,
};

/** A copy of SOUND whose streams can be changed without touching the fixture. */
export function sound(over: Partial<SoundSettings> = {}): SoundSettings {
    return { ...SOUND, streams: SOUND.streams.map((s) => ({ ...s })), ...over };
}

/** A built-in microphone of an invented phone, at the bottom edge. */
export function mic(over: Partial<Microphone> = {}): Microphone {
    return {
        id: 11, deviceId: 21, type: 15, kind: "builtin_mic", description: "built-in mic", address: "bottom",
        location: "mainbody", place: "bottom", position: { x: 0.035, y: 0.004, z: 0.005 },
        orientation: { x: 0, y: -1, z: 0 }, directionality: "omni", sensitivityDb: -37.5,
        maxSplDb: 132.5, minSplDb: 28, ...over,
    };
}

/** Two built-in microphones (bottom, back) and a wired headset one. */
export function mics(over: Partial<MicrophonesResult> = {}): MicrophonesResult {
    return {
        microphones: [
            mic(),
            mic({ id: 12, deviceId: 22, address: "back", place: "back", position: { x: 0.05, y: 0.08, z: 0.001 },
                orientation: { x: 0, y: 0, z: -1 }, directionality: "cardioid" }),
            mic({ id: 13, deviceId: 23, type: 3, kind: "wired", description: "headset mic", address: null,
                location: "peripheral", place: "peripheral", position: null, orientation: null,
                directionality: null, sensitivityDb: null, maxSplDb: null, minSplDb: null }),
        ],
        source: "microphones",
        ...over,
    };
}

/**
 * The keys and input devices of an invented phone: volume up and down and
 * power on two built-in devices, a touchscreen, the other keys absent.
 */
export function buttons(over: Partial<ButtonsResult> = {}): ButtonsResult {
    const present: ButtonKey[] = ["volume_up", "volume_down", "power"];
    const keys = Object.fromEntries(BUTTON_KEYS.map((k) => [k, present.includes(k)])) as Record<ButtonKey, boolean>;
    return {
        keys,
        devices: [
            { id: 2, name: "x1-pwrkey", keyboardType: "non_alphabetic", sources: ["keyboard"], keys: ["power"], external: false },
            { id: 3, name: "x1-keys", keyboardType: "non_alphabetic", sources: ["keyboard"],
                keys: ["volume_up", "volume_down"], external: false },
            { id: 4, name: "x1-touch", keyboardType: "none", sources: ["touchscreen"], keys: [], external: false },
        ],
        ...over,
    };
}

/**
 * The USB port of an invented phone charging from a computer in file
 * transfer, USB debugging on, with an OTG hub and keyboard behind it.
 */
export function usbPort(over: Partial<UsbPortInfo> = {}): UsbPortInfo {
    return {
        plugged: "usb",
        status: "charging",
        currentUa: 1_200_000,
        currentAverageUa: 1_100_000,
        currentScaled: false,
        currentAverageScaled: false,
        voltageMv: 4_200,
        adb: true,
        developerOptions: true,
        data: { link: "configured", hostConnected: false, functions: ["mtp", "adb"] },
        hostSupported: true,
        accessorySupported: true,
        devices: [
            { id: 1002, product: "X1 Keys", manufacturer: "Example Co", vendorId: "1a2b", productId: "0c0d",
                classes: ["hid"] },
            { id: 1001, product: null, manufacturer: null, vendorId: "0f0f", productId: "0001", classes: [] },
        ],
        accessories: [],
        ...over,
    };
}

type Handle = { remove: Mock };

export interface HardwareMock {
    hw: Record<string, Mock>;
    /** Calls the listener the page registered for `name`. */
    emit(name: string, event: unknown): void;
    /** Listener handles of `name` still registered. */
    live(name: string): number;
}

export function makeHardwareMock(): HardwareMock {
    const handles = new Map<string, Handle[]>();
    const listeners = new Map<string, (e: unknown) => void>();
    const done = vi.fn(async () => undefined);
    const hw: Record<string, Mock> = {
        getTorch: vi.fn(async () => ({ ...TORCH })),
        setTorch: done,
        startTorchWatch: vi.fn(async () => undefined),
        stopTorchWatch: vi.fn(async () => undefined),
        listCameras: vi.fn(async () => ({ cameras: CAMERAS.map((c) => ({ ...c })) })),
        getVibrator: vi.fn(async () => ({ ...VIBRATOR })),
        vibrate: vi.fn(async () => undefined),
        vibratePattern: vi.fn(async () => undefined),
        startVibration: vi.fn(async () => undefined),
        stopVibration: vi.fn(async () => undefined),
        listAudioDevices: vi.fn(async () => ({ ...AUDIO, devices: [...AUDIO.devices] })),
        startAudioWatch: vi.fn(async () => undefined),
        stopAudioWatch: vi.fn(async () => undefined),
        getPresences: vi.fn(async () => presences()),
        openCameraPreview: vi.fn(async () => undefined),
        getDisplay: vi.fn(async () => ({ ...DISPLAY })),
        getBatteryHardware: vi.fn(async () => ({ ...BATTERY_HW })),
        getChip: vi.fn(async () => ({ ...CHIP })),
        getMemory: vi.fn(async () => ({ ...MEMORY })),
        getBootState: vi.fn(async () => bootState()),
        openDeveloperSettings: vi.fn(async () => undefined),
        getScreenSettings: vi.fn(async () => ({ ...SCREEN })),
        setScreenBrightness: vi.fn(async () => undefined),
        openWriteSettings: vi.fn(async () => undefined),
        startScreenWatch: vi.fn(async () => undefined),
        stopScreenWatch: vi.fn(async () => undefined),
        getSoundSettings: vi.fn(async () => sound()),
        setStreamVolume: vi.fn(async () => undefined),
        setRingerMode: vi.fn(async () => undefined),
        setMicrophoneMute: vi.fn(async () => undefined),
        openDndAccessSettings: vi.fn(async () => undefined),
        startSoundWatch: vi.fn(async () => undefined),
        stopSoundWatch: vi.fn(async () => undefined),
        listMicrophones: vi.fn(async () => mics()),
        startMicMeter: vi.fn(async (o: { deviceId?: number }) => ({ meter: 1, deviceId: o.deviceId ?? null })),
        stopMicMeter: vi.fn(async () => undefined),
        getButtons: vi.fn(async () => buttons()),
        startKeyTest: vi.fn(async () => ({ test: 1 })),
        stopKeyTest: vi.fn(async () => undefined),
        getUsbPort: vi.fn(async () => usbPort()),
        playTestSound: vi.fn(async () => ({ run: 1 })),
        startLoopback: vi.fn(async () => ({ run: 1 })),
        stopSpeakerTest: vi.fn(async () => undefined),
        setImmersive: vi.fn(async () => undefined),
        checkPermissions: vi.fn(async () => ({ camera: "granted", microphone: "granted" })),
        requestPermissions: vi.fn(async () => ({ camera: "granted", microphone: "granted" })),
        addListener: vi.fn(async (name: string, fn: (e: unknown) => void) => {
            listeners.set(name, fn);
            const h: Handle = { remove: vi.fn(async () => undefined) };
            handles.set(name, [...(handles.get(name) ?? []), h]);
            return h;
        }),
    };
    return {
        hw,
        emit(name, event) {
            const fn = listeners.get(name);
            if (!fn) throw new Error(`no listener ${name}`);
            fn(event);
        },
        live(name) {
            return (handles.get(name) ?? []).filter((h) => h.remove.mock.calls.length === 0).length;
        },
    };
}
