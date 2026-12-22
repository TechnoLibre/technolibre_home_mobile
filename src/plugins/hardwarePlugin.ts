import { registerPlugin } from "@capacitor/core";
import type { PermissionState, PluginListenerHandle } from "@capacitor/core";
import type { BatteryPlugged } from "./deviceStatsPlugin";

/**
 * Bridge to the native HardwarePlugin: the torch, the cameras, the
 * vibrator, the audio devices, the hardware present, the screen and sound
 * settings, the microphones with their level meter, the buttons with
 * their live test, the USB port and the speaker test.
 *
 * The torch state comes only from `torch` events, which Android sends at
 * the watch's start (current state and level) and at each change, whoever
 * makes it. Each page passes its own owner to the start and stop of a
 * watch: the native callback stays registered while one owner remains, so
 * a page's late stop never ends the next page's watch. Leaving a page, or
 * the app's pause, never switches the torch.
 *
 * The vibrator plays one pulse (vibrate), three pulses (vibratePattern),
 * or vibrates from startVibration until stopVibration. Native code ends
 * that hold by itself after 30 s and at the app's pause, so a missed stop
 * never leaves the motor running; a stop while no hold runs does nothing.
 *
 * openCameraPreview shows the live preview of one camera in a native
 * screen; CAMERA is asked by that call only, when not granted, and the
 * promise settles when the screen is left.
 *
 * The device sheet — getDisplay, getBatteryHardware, getChip, getMemory,
 * getBootState — is read once per call, without permission, and rejects
 * `read_failed` when native cannot read it. A null field is a value
 * Android does not give on this phone or this version; a boot property is
 * null both when absent and when the app may not read it.
 *
 * openDeveloperSettings opens Android's developer options screen and
 * resolves once it is started, without waiting for the user to come back.
 *
 * The screen settings (getScreenSettings) read like the device sheet. The
 * brightness is written only with Android's « modify system settings »
 * access, which the user grants in the screen openWriteSettings opens;
 * the app comes back through its resume, where the page reads again. The
 * screen watch, by owner like the others, sends `screenSettings` with the
 * whole reading after each change and `ambientLight` from the light
 * sensor, four times per second at most; it pauses with the app.
 *
 * The sound settings (getSoundSettings) read the same way: each volume
 * stream, the ringer mode, Do Not Disturb, the microphone mute. The
 * writes — setStreamVolume, setRingerMode, setMicrophoneMute — reject
 * `dnd_denied` when Android asks for the Do Not Disturb access, which the
 * user grants in the screen openDndAccessSettings opens. The sound watch,
 * by owner, sends `soundSettings` with the whole reading after each
 * change, whoever makes it (volume keys, quick settings, this page).
 *
 * listMicrophones gives each microphone Android describes (Android 9+),
 * or below that the input devices that carry one. startMicMeter runs one
 * level meter on an input device: `micLevel` ten times per second, with
 * the RMS and peak levels in dBFS, until stopMicMeter, the app's pause,
 * another start, or its own end after two minutes or a failed read
 * (`micMeterEnded`). Each run has a number its events carry, so an event
 * of an older run is told apart. The meter needs RECORD_AUDIO, which the
 * page asks with requestPermissions({ permissions: ["microphone"] });
 * startMicMeter never asks and rejects `mic_denied` without it. Nothing
 * of the sound is kept.
 *
 * getButtons says which keys of BUTTON_KEYS the phone has and lists its
 * input devices. startKeyTest runs the live button test: `keyPress` for
 * each key the activity dispatches, except Back (Capacitor's backButton)
 * and the keys that write a character, and `screenPower` when the screen
 * goes off or on, the only trace of the power key an app gets. No key is
 * consumed: the volume still changes. The test runs through the app's
 * pause, which the power key causes, until stopKeyTest, another start, or
 * its own end after ten minutes (`keyTestEnded`); its events carry its
 * number like the meter's.
 *
 * getUsbPort reads, like the device sheet, the power source and charge
 * with the instant and average currents and the voltage, USB debugging,
 * the USB data link with its functions, and the USB devices and
 * accessories plugged in. It has no
 * watch: the page reads it again at its refresh rate. No serial number
 * is read.
 *
 * The speaker test plays one sound of TEST_SOUNDS (playTestSound) or runs
 * the microphone loop (startLoopback), which records LOOP_SECONDS and
 * plays them back; native caps every sound at a quarter of full scale.
 * One run at a time: a start stops the previous one, as do
 * stopSpeakerTest and the app's pause. Each run has a number its
 * `speakerTest` events carry, like the meter's: the phases (recording,
 * playing), then done or failed. The loop needs RECORD_AUDIO, which the
 * page asks; startLoopback never asks and rejects `mic_denied` without it,
 * and `mic_busy` while a level meter runs. The recording stays in memory
 * and is cleared after its playback.
 *
 * setImmersive hides the status and navigation bars ({on: true}), a swipe
 * from an edge showing them for a moment, or shows them again; it resolves
 * once applied. Nothing native shows them back by itself: the page that
 * hides them shows them again when it closes.
 */

export type TorchState = "on" | "off" | "unavailable";

export interface TorchInfo {
    present: boolean;
    cameraId: string | null;
    /** Highest strength, non-null only on API 33+ with more than one level. */
    maxLevel: number | null;
    defaultLevel: number | null;
}

export interface TorchEvent {
    cameraId: string;
    state: TorchState;
    /** The strength Android reports while on; null when off, unavailable or not adjustable. */
    level: number | null;
}

export type CameraFacing = "back" | "front" | "external" | "unknown";
export type HardwareLevel = "legacy" | "limited" | "full" | "level_3" | "external" | "unknown";
export type CameraCapability =
    | "raw"
    | "depth"
    | "logical_multi_camera"
    | "motion_tracking"
    | "ultra_high_resolution"
    | "monochrome";

export interface CameraInfo {
    id: string;
    facing: CameraFacing;
    megapixels: number | null;
    focalLengthsMm: number[];
    apertures: number[];
    horizontalFovDeg: number | null;
    flash: boolean;
    ois: boolean;
    level: HardwareLevel;
    capabilities: CameraCapability[];
    /** Cameras behind a logical camera (API 28+). */
    physicalIds: string[];
    /** False for a camera without ordinary output streams (depth-only). */
    previewable: boolean;
}

export interface VibratorInfo {
    present: boolean;
    amplitudeControl: boolean;
    /** Number of vibrators (API 31+). */
    count: number | null;
    /** Supported effects among click, double_click, tick, heavy_click (API 30+). */
    effects: string[] | null;
}

export type AudioKind =
    | "speaker"
    | "earpiece"
    | "builtin_mic"
    | "wired"
    | "bluetooth"
    | "usb"
    | "hdmi"
    | "telephony"
    | "hearing_aid"
    | "other";

export interface AudioDevice {
    id: number;
    kind: AudioKind;
    /** Android's AudioDeviceInfo type. */
    type: number;
    productName: string;
    input: boolean;
    output: boolean;
    channelCounts: number[];
    sampleRates: number[];
}

export interface AudioDevicesResult {
    devices: AudioDevice[];
    lowLatency: boolean;
    pro: boolean;
}

export const PRESENCE_KEYS = [
    "fingerprint",
    "face",
    "iris",
    "infrared",
    "uwb",
    "bluetooth_le",
    "wifi_rtt",
    "wifi_aware",
    "usb_host",
    "usb_accessory",
    "nfc",
] as const;
export type PresenceKey = (typeof PRESENCE_KEYS)[number];

export interface VendorSensor {
    name: string;
    vendor: string;
    typeName: string;
}

export interface PresencesResult {
    presences: Record<PresenceKey, boolean>;
    vendorSensors: VendorSensor[];
}

// ── Device sheet ────────────────────────────────────────────────────────────

export type HdrType = "hdr10" | "hdr10_plus" | "hlg" | "dolby_vision";
export type CutoutSide = "top" | "bottom" | "left" | "right";
export type Multitouch = "five_plus" | "two_distinct" | "two" | "single" | "none";

export interface DisplayInfo {
    /** Real size, smaller side first; follows `wm size` and a folding screen's partition. */
    widthPx: number;
    heightPx: number;
    /** Size of the current display mode, smaller side first; null when the mode gives none. */
    nativeWidthPx: number | null;
    nativeHeightPx: number | null;
    /** Logical density bucket (420, 560…), not the physical density. */
    densityDpi: number;
    density: number;
    xdpi: number;
    ydpi: number;
    /** Computed diagonal in inches; null when xdpi/ydpi are not believable. */
    diagonalIn: number | null;
    refreshRateHz: number;
    /** Supported refresh rates, rounded to the hertz, ascending. */
    refreshRatesHz: number[];
    hdrTypes: HdrType[];
    /** Null below Android 8. */
    wideColorGamut: boolean | null;
    /** Null below Android 10; `sides` empty on a screen without a cutout. */
    cutout: { sides: CutoutSide[] } | null;
    /** Null below Android 12. */
    roundedCorners: boolean | null;
    naturalOrientation: "portrait" | "landscape";
    multitouch: Multitouch;
}

/** Where the design capacity stands: read, absent or AOSP's placeholder, or unreadable. */
export type DesignCapacitySource = "profile" | "not_set" | "unreadable";

export interface BatteryHardware {
    /** "Li-ion", "Li-poly"…; null when the battery does not say. */
    technology: string | null;
    present: boolean | null;
    /** Same labels as DeviceStatsPlugin.getBattery's health. */
    health: string | null;
    levelPct: number | null;
    chargeCounterUah: number | null;
    /** Charge cycles, Android 14 and later only. */
    cycleCount: number | null;
    /** True on Android 14 and later, where Android may give cycleCount; it can still be null there. */
    cycleCountReadable: boolean;
    /** From the manufacturer's power profile, when `designCapacitySource` is "profile". */
    designCapacityMah: number | null;
    designCapacitySource: DesignCapacitySource;
    /** Charge counter ÷ level, from estimateMinLevelPct up; an estimate, never a measure. */
    estimatedFullMah: number | null;
    /** The charge level, in %, from which native gives estimatedFullMah. */
    estimateMinLevelPct: number;
    /** estimatedFullMah as a percentage of designCapacityMah; null unless both are known. */
    estimatedHealthPct: number | null;
}

export interface CpuCore {
    id: number;
    minKhz: number | null;
    maxKhz: number | null;
    /** Core name from the kernel's part table ("Cortex-A55", "Kryo 2xx Gold"); null when unknown. */
    name: string | null;
}

export interface CoreCluster {
    count: number;
    maxKhz: number | null;
    name: string | null;
}

export interface ChipInfo {
    /** Android 12 and later only. */
    socManufacturer: string | null;
    socModel: string | null;
    /** `Hardware` line of /proc/cpuinfo, which only some vendor kernels write. */
    cpuinfoHardware: string | null;
    /** `ro.board.platform`. */
    boardPlatform: string | null;
    hardware: string | null;
    board: string | null;
    /** Code name of the phone, the key of the free-system projects' device pages. */
    device: string | null;
    product: string | null;
    model: string | null;
    manufacturer: string | null;
    brand: string | null;
    /** Bootloader version, not its lock state. */
    bootloader: string | null;
    abis: string[];
    cores: CpuCore[];
    /** Cores grouped by highest frequency and name, fastest first. */
    clusters: CoreCluster[];
    glEs: string | null;
    vulkan: string | null;
    /** Kernel version alone. */
    kernel: string | null;
    securityPatch: string | null;
    release: string | null;
    sdk: number;
}

/** ActivityManager.MemoryInfo and the app's memory classes. Android gives no memory type. */
export interface MemoryInfo {
    totalBytes: number;
    availBytes: number;
    thresholdBytes: number;
    lowMemory: boolean;
    /** Size as sold, Android 14 and later only. */
    advertisedBytes: number | null;
    /** advertisedBytes, or totalBytes rounded up to a sold size. */
    installedBytes: number | null;
    installedSource: "advertised" | "estimate" | null;
    lowRamDevice: boolean;
    memoryClassMb: number;
    largeMemoryClassMb: number;
}

/** The system properties native reads, in its order; nothing else of the property list. */
export const BOOT_PROP_KEYS = [
    "ro.boot.verifiedbootstate",
    "ro.boot.flash.locked",
    "ro.boot.vbmeta.device_state",
    "ro.boot.veritymode",
    "ro.oem_unlock_supported",
    "sys.oem_unlock_allowed",
    "ro.bootloader",
    "ro.board.platform",
    "ro.soc.model",
    "ro.boot.slot_suffix",
    "ro.treble.enabled",
    "ro.boot.dynamic_partitions",
] as const;
export type BootPropKey = (typeof BOOT_PROP_KEYS)[number];

export interface BootState {
    /** Each whitelisted property; null when absent or not readable by the app. */
    props: Record<BootPropKey, string | null>;
    /** How the properties were read; "none" when no way worked. */
    source: "reflection" | "getprop" | "none";
    /** Developer options on; null when unreadable. */
    developerOptions: boolean | null;
}

// ── Screen settings ─────────────────────────────────────────────────────────

/** Android's dark theme setting: on, off, by time of day (auto) or on a schedule (custom, Android 11+). */
export type DarkThemeMode = "on" | "off" | "auto" | "custom";

export interface ScreenSettings {
    /** System brightness, 0 to brightnessMax; a phone with a wider scale reports more. Null when unreadable. */
    brightness: number | null;
    /** Top of the scale apps write: 255. */
    brightnessMax: number;
    autoBrightness: boolean | null;
    screenOffTimeoutMs: number | null;
    autoRotate: boolean | null;
    /** Dark theme in effect for the system now. */
    darkTheme: boolean | null;
    darkThemeMode: DarkThemeMode | null;
    /** Android's text size factor, 1 at the default size. */
    fontScale: number | null;
    refreshRateHz: number | null;
    /** The phone has a light sensor: `ambientLight` events can come. */
    lightSensor: boolean;
    /** The app may write the brightness (« modify system settings » granted). */
    canWrite: boolean;
}

export interface AmbientLightEvent {
    lux: number;
}

/** Why setScreenBrightness failed: the access is missing, or Android refused. */
export type BrightnessFailure = "no_permission" | "failed";

/** Reads a setScreenBrightness rejection: `no_permission` stays, anything else is a refusal. */
export function brightnessFailure(e: unknown): BrightnessFailure {
    return (e as { code?: unknown } | null)?.code === "no_permission" ? "no_permission" : "failed";
}

// ── Sound settings ──────────────────────────────────────────────────────────

/** The volume streams, in the section's order; `accessibility` only from Android 8. */
export const SOUND_STREAMS = ["music", "ring", "alarm", "notification", "voice_call", "system", "accessibility"] as const;
export type SoundStreamKey = (typeof SOUND_STREAMS)[number];

export interface SoundStream {
    key: SoundStreamKey;
    volume: number | null;
    /** Lowest index, Android 9 and later; null below, where it is 0 for most streams. */
    min: number | null;
    max: number | null;
    muted: boolean | null;
}

export const RINGER_MODES = ["normal", "vibrate", "silent"] as const;
export type RingerMode = (typeof RINGER_MODES)[number];

/** Do Not Disturb: off (all), priority only, alarms only, total silence (none). */
export type InterruptionFilter = "all" | "priority" | "none" | "alarms";

export interface SoundSettings {
    /** The streams this Android has, in SOUND_STREAMS order. */
    streams: SoundStream[];
    ringerMode: RingerMode | null;
    interruptionFilter: InterruptionFilter | null;
    /** The app holds the Do Not Disturb access, which silent mode may need. */
    dndAccess: boolean | null;
    /** The phone's microphone is muted, for every app and calls. */
    micMuted: boolean | null;
    /** The phone has a fixed volume: no stream can be set. */
    volumeFixed: boolean | null;
}

/** Why a sound write failed: the Do Not Disturb access is missing, Android kept the state, or refused. */
export type SoundFailure = "dnd" | "not_applied" | "failed";

/** Reads a sound write rejection: `dnd_denied` → dnd, `not_applied` stays, anything else is a refusal. */
export function soundFailure(e: unknown): SoundFailure {
    const code = (e as { code?: unknown } | null)?.code;
    if (code === "dnd_denied") return "dnd";
    if (code === "not_applied") return "not_applied";
    return "failed";
}

// ── Microphones ────────────────────────────────────────────────────────────

/** MicrophoneInfo's location: the main body, a movable part of it, a peripheral. */
export type MicLocation = "mainbody" | "mainbody_movable" | "peripheral";

/** Where a microphone sits, as native reads it from its location, position and orientation. */
export const MIC_PLACES = ["bottom", "top", "front", "back", "side", "body", "movable", "peripheral", "unknown"] as const;
export type MicPlace = (typeof MIC_PLACES)[number];

export type MicDirectionality = "omni" | "bi_directional" | "cardioid" | "hyper_cardioid" | "super_cardioid";

/** A point in metres (position) or a direction (orientation) on the phone held in portrait. */
export interface MicPoint {
    x: number;
    y: number;
    z: number;
}

export interface Microphone {
    /** MicrophoneInfo's id, or the input device's below Android 9. */
    id: number;
    /** The input device startMicMeter takes for it; null when Android ties it to none. */
    deviceId: number | null;
    /** Android's AudioDeviceInfo type. */
    type: number;
    kind: AudioKind;
    /** What the manufacturer calls it (often in English), or the product name; may be empty. */
    description: string;
    address: string | null;
    location: MicLocation | null;
    place: MicPlace;
    /** From the phone's bottom-left-back corner, in metres. */
    position: MicPoint | null;
    /** The direction it faces: x right, y top, z out of the screen. */
    orientation: MicPoint | null;
    directionality: MicDirectionality | null;
    /** dBFS for a 1 kHz tone at 94 dB SPL. */
    sensitivityDb: number | null;
    /** Loudest and softest sound it takes, in dB SPL. */
    maxSplDb: number | null;
    minSplDb: number | null;
}

export interface MicrophonesResult {
    microphones: Microphone[];
    /** "microphones": Android 9+'s full description; "devices": the input list only. */
    source: "microphones" | "devices";
}

export interface MicMeterStart {
    /** Number of this run, carried by its events. */
    meter: number;
    /** The input device asked for; null when Android picks. */
    deviceId: number | null;
}

export interface MicLevelEvent {
    meter: number;
    rmsDb: number;
    peakDb: number;
    /** The input Android records from, once known; null before. */
    routedDeviceId: number | null;
}

export interface MicMeterEndedEvent {
    meter: number;
    reason: "time_limit" | "read_failed";
}

/** Lowest level the meter reports, in dBFS (silence). */
export const MIC_DB_FLOOR = -90;

/** Why a meter did not start: the permission, the device, or Android. */
export type MicFailure = "denied" | "blocked" | "unknown_device" | "paused" | "unavailable";

/** Reads a startMicMeter rejection: `mic_denied`, `unknown_device` and `paused` stay, anything else is unavailable. */
export function micFailure(e: unknown): MicFailure {
    const code = (e as { code?: unknown } | null)?.code;
    if (code === "mic_denied") return "denied";
    if (code === "unknown_device") return "unknown_device";
    if (code === "paused") return "paused";
    return "unavailable";
}

/**
 * A refused RECORD_AUDIO request, from its states before and after:
 * blocked when Android no longer asks, denied when the next test asks
 * again. Capacitor reports "denied" also after a first dialog dismissed,
 * so "denied" after a request made from "prompt" still asks again.
 */
export function micRefusal(before: PermissionState, after: PermissionState): "denied" | "blocked" {
    return after === "denied" && before !== "prompt" ? "blocked" : "denied";
}

// ── Buttons ────────────────────────────────────────────────────────────────

/** The keys getButtons checks and the key test names, in the page's order; native's BUTTON_KEYS. */
export const BUTTON_KEYS = [
    "volume_up", "volume_down", "volume_mute", "power",
    "camera", "focus", "headsethook", "media_play_pause",
    "media_next", "media_previous", "assist", "voice_assist",
    "menu", "search", "back",
] as const;
export type ButtonKey = (typeof BUTTON_KEYS)[number];

/** The InputDevice sources native names, in its order. */
export const INPUT_SOURCES = [
    "keyboard", "dpad", "gamepad", "touchscreen", "mouse", "stylus", "bluetooth_stylus", "trackball",
    "mouse_relative", "touchpad", "touch_navigation", "rotary_encoder", "joystick", "hdmi", "sensor",
] as const;
export type InputSource = (typeof INPUT_SOURCES)[number];

export interface InputDeviceInfo {
    id: number;
    /** The driver's name, often in English; may be empty. */
    name: string;
    /** None, keys without letters, or a full keyboard; null for a type Android added later. */
    keyboardType: "none" | "non_alphabetic" | "alphabetic" | null;
    sources: InputSource[];
    /** The keys of BUTTON_KEYS this device has. */
    keys: ButtonKey[];
    /** Plugged rather than built in; null before Android 10. */
    external: boolean | null;
}

export interface ButtonsResult {
    /** Whether some input device has each key; null for all when Android does not answer. */
    keys: Record<ButtonKey, boolean | null>;
    /** The input devices, the virtual keyboard left out. */
    devices: InputDeviceInfo[];
}

export interface KeyTestStart {
    /** Number of this test, carried by its events. */
    test: number;
}

export interface KeyPressEvent {
    test: number;
    keyCode: number;
    /** The key of BUTTON_KEYS, or null for another key. */
    key: ButtonKey | null;
    action: "down" | "up";
    /** 0 for a press, then 1, 2… while the key is held. */
    repeat: number;
}

export interface ScreenPowerEvent {
    test: number;
    screen: "off" | "on";
}

export interface KeyTestEndedEvent {
    test: number;
    reason: "time_limit";
}

/** Longest key test, in minutes: native ends it by itself after this. */
export const KEY_TEST_MAX_MIN = 10;

// ── USB port ───────────────────────────────────────────────────────────────

/** The USB functions the data link may carry, in the page's order; native's USB_FUNCTIONS. */
export const USB_FUNCTIONS = [
    "mtp", "ptp", "rndis", "ncm", "midi", "accessory", "uvc", "audio_source", "adb",
] as const;
export type UsbFunction = (typeof USB_FUNCTIONS)[number];

/** The USB class names native gives, in its USB_CLASSES order, then `other` for a code it lacks. */
export const USB_CLASSES = [
    "audio", "communication", "hid", "physical", "image", "printer", "mass_storage", "hub", "cdc_data",
    "smart_card", "content_security", "video", "healthcare", "audio_video", "diagnostic", "wireless",
    "application", "vendor", "other",
] as const;
export type UsbClass = (typeof USB_CLASSES)[number];

/** BatteryManager's charge status. */
export type BatteryStatus = "charging" | "discharging" | "not_charging" | "full" | "unknown";

/** The USB data link, from the broadcast Android keeps for the system. */
export interface UsbDataState {
    /** A computer has set the phone up, is seen but not set up yet, or none is. */
    link: "configured" | "connected" | "disconnected";
    /** The phone is the host of a device (OTG); null when Android does not say. */
    hostConnected: boolean | null;
    /** The functions on, in USB_FUNCTIONS order. */
    functions: UsbFunction[];
}

/** A USB device plugged into the phone, the phone being the host. */
export interface UsbDeviceInfo {
    id: number;
    /** Names the device gives itself, often in English; null when it gives none. */
    product: string | null;
    manufacturer: string | null;
    /** Four lower-case hex digits each. */
    vendorId: string;
    productId: string;
    /** Its classes, each once: its own, then its interfaces'. */
    classes: UsbClass[];
}

/** A USB accessory driving the phone (Android Open Accessory). */
export interface UsbAccessoryInfo {
    manufacturer: string | null;
    model: string | null;
    description: string | null;
    version: string | null;
}

export interface UsbPortInfo {
    plugged: BatteryPlugged;
    status: BatteryStatus;
    /** The instantaneous current in µA, its sign the maker's; null when the phone does not measure it. */
    currentUa: number | null;
    /** The current averaged by the phone over its own window, in µA, its sign the maker's; null like currentUa. */
    currentAverageUa: number | null;
    /**
     * Native read a value under 10 000 as mA and multiplied it by 1 000.
     * Such a value is either mA or a very small µA current, and the unit
     * cannot be told from it alone; null when its current's read failed.
     */
    currentScaled: boolean | null;
    /** The same for currentAverageUa. */
    currentAverageScaled: boolean | null;
    voltageMv: number | null;
    /** USB debugging and the developer options are on; null when unreadable. */
    adb: boolean | null;
    developerOptions: boolean | null;
    /** null when the phone keeps no USB state to read. */
    data: UsbDataState | null;
    /** The phone can be a USB host (OTG), or be driven by an accessory; null when unknown. */
    hostSupported: boolean | null;
    accessorySupported: boolean | null;
    /** null without a UsbManager. */
    devices: UsbDeviceInfo[] | null;
    accessories: UsbAccessoryInfo[] | null;
}

// ── Speaker test ───────────────────────────────────────────────────────────

/** The sounds playTestSound takes, in the card's order; native's SpeakerMath.SOUNDS. */
export const TEST_SOUNDS = ["left", "right", "both", "earpiece", "sweep"] as const;
export type TestSound = (typeof TEST_SOUNDS)[number];

/** A run's phase: recording and playing while it runs, done or failed at its end. */
export type SpeakerPhase = "recording" | "playing" | "done" | "failed";

export interface SpeakerTestEvent {
    run: number;
    phase: SpeakerPhase;
    /** Why a run failed; null for every other phase. */
    reason: "write_failed" | "read_failed" | "route_failed" | null;
}

/** Length of the loop's recording, in seconds: native's SpeakerMath.LOOP_MS. */
export const LOOP_SECONDS = 3;

/** Why a speaker test did not start: the microphone permission, the phone, or Android. */
export type SpeakerFailure = "denied" | "blocked" | "no_earpiece" | "busy" | "mic_busy" | "paused" | "unavailable";

/**
 * Reads a playTestSound or startLoopback rejection: `mic_denied` → denied;
 * `no_earpiece`, `busy`, `mic_busy` and `paused` stay; anything else is
 * unavailable. `blocked` comes from micRefusal only.
 */
export function speakerFailure(e: unknown): SpeakerFailure {
    const code = (e as { code?: unknown } | null)?.code;
    if (code === "mic_denied") return "denied";
    if (code === "no_earpiece" || code === "busy" || code === "mic_busy" || code === "paused") return code;
    return "unavailable";
}

/** Watch owner of the torch page. */
export const TORCH_PAGE_OWNER = "torch-page";
/** Watch owner of the hardware sections of Resources, whichever section is open. */
export const HARDWARE_SECTION_OWNER = "hardware-section";
/** Duration of the vibrator test. */
export const VIBRATE_TEST_MS = 300;
/** Highest vibration amplitude. */
export const AMPLITUDE_MAX = 255;

/** Why a camera preview did not open. */
export type PreviewFailure = "denied" | "blocked" | "unavailable";

/**
 * Reads an openCameraPreview rejection: `CAMERA_BLOCKED` (Android no
 * longer asks, only the system settings grant it) → blocked,
 * `CAMERA_DENIED` → denied, anything else → unavailable.
 */
export function previewFailure(e: unknown): PreviewFailure {
    const code = (e as { code?: unknown } | null)?.code;
    if (code === "CAMERA_BLOCKED") return "blocked";
    if (code === "CAMERA_DENIED") return "denied";
    return "unavailable";
}

/** The permission aliases HardwarePlugin declares. */
export type HardwarePermission = "camera" | "microphone";

export interface HardwarePluginInterface {
    getTorch(): Promise<TorchInfo>;
    /** Rejects `no_flash`, or `torch_unavailable` while a camera holds the flash. */
    setTorch(o: { on: boolean; level?: number }): Promise<void>;
    startTorchWatch(o: { owner: string }): Promise<void>;
    stopTorchWatch(o: { owner: string }): Promise<void>;
    listCameras(): Promise<{ cameras: CameraInfo[] }>;
    getVibrator(): Promise<VibratorInfo>;
    /** One pulse of `ms`; rejects `no_vibrator`. */
    vibrate(o: { ms?: number; amplitude?: number }): Promise<void>;
    /** Three short pulses, played once; rejects `no_vibrator`. */
    vibratePattern(o: { amplitude?: number }): Promise<void>;
    /** Vibrates until stopVibration, 30 s at most; rejects `no_vibrator`. */
    startVibration(o: { amplitude?: number }): Promise<void>;
    /** Ends startVibration's vibration; resolves and does nothing when none runs. */
    stopVibration(): Promise<void>;
    listAudioDevices(): Promise<AudioDevicesResult>;
    startAudioWatch(o: { owner: string }): Promise<void>;
    stopAudioWatch(o: { owner: string }): Promise<void>;
    getPresences(): Promise<PresencesResult>;
    /** Rejects `read_failed` when the system gives no display. */
    getDisplay(): Promise<DisplayInfo>;
    getBatteryHardware(): Promise<BatteryHardware>;
    getChip(): Promise<ChipInfo>;
    /** Rejects `read_failed` without an ActivityManager. */
    getMemory(): Promise<MemoryInfo>;
    getBootState(): Promise<BootState>;
    /** Opens Android's developer options; rejects `no_settings` when no settings screen opens. */
    openDeveloperSettings(): Promise<void>;
    /** Rejects `read_failed` when the settings cannot be read. */
    getScreenSettings(): Promise<ScreenSettings>;
    /**
     * Writes the automatic mode, then the level (clamped to 0-255, or to
     * the current level on a wider scale). Rejects
     * `missing_value` without either, `no_permission` without the access,
     * `write_failed` when Android refuses.
     */
    setScreenBrightness(o: { value?: number; auto?: boolean }): Promise<void>;
    /** Opens the app's « modify system settings » page; rejects `no_settings`. */
    openWriteSettings(): Promise<void>;
    startScreenWatch(o: { owner: string }): Promise<void>;
    stopScreenWatch(o: { owner: string }): Promise<void>;
    /** Rejects `read_failed` without an AudioManager. */
    getSoundSettings(): Promise<SoundSettings>;
    /**
     * Sets one stream, clamped to its bounds, without Android's volume
     * panel. Rejects `missing_value`, `unknown_stream`, `dnd_denied`,
     * `not_applied` when the level reads back unchanged (Android drops
     * some writes without an error) or `write_failed`.
     */
    setStreamVolume(o: { stream: SoundStreamKey; value: number }): Promise<void>;
    /** Rejects `missing_value`, `dnd_denied` (silent mode without the access) or `write_failed`. */
    setRingerMode(o: { mode: RingerMode }): Promise<void>;
    /** Mutes the phone's microphone; rejects `not_applied` when Android keeps its state. */
    setMicrophoneMute(o: { muted: boolean }): Promise<void>;
    /** Opens Android's Do Not Disturb access list; rejects `no_settings`. */
    openDndAccessSettings(): Promise<void>;
    startSoundWatch(o: { owner: string }): Promise<void>;
    stopSoundWatch(o: { owner: string }): Promise<void>;
    /** Rejects `read_failed` without an AudioManager. */
    listMicrophones(): Promise<MicrophonesResult>;
    /**
     * Runs the level meter on `deviceId`, or on the input Android picks;
     * stops any other run first. Rejects `mic_denied`, `unknown_device`,
     * `paused` or `unavailable`.
     */
    startMicMeter(o: { deviceId?: number }): Promise<MicMeterStart>;
    /** Stops the running meter, without `micMeterEnded`; resolves when none runs. */
    stopMicMeter(): Promise<void>;
    /** Rejects `read_failed` when native cannot read them. */
    getButtons(): Promise<ButtonsResult>;
    /** Runs the live button test, stopping any other first; rejects `unavailable`. */
    startKeyTest(): Promise<KeyTestStart>;
    /** Stops the running test, without `keyTestEnded`; resolves when none runs. */
    stopKeyTest(): Promise<void>;
    /** Rejects `read_failed` when native cannot read it. */
    getUsbPort(): Promise<UsbPortInfo>;
    /**
     * Plays one test sound, stopping any other run first. Rejects
     * `missing_value`, `paused`, `no_earpiece`, `busy` (a call or another
     * app holds the audio) or `unavailable`.
     */
    playTestSound(o: { sound: TestSound }): Promise<{ run: number }>;
    /** Records LOOP_SECONDS, then plays them back; rejects `mic_denied`, `mic_busy`, `paused` or `unavailable`. */
    startLoopback(): Promise<{ run: number }>;
    /** Stops the running speaker test, without an event; resolves when none runs. */
    stopSpeakerTest(): Promise<void>;
    /** Hides the system bars (`on`) or shows them; rejects `missing_value` without a boolean. */
    setImmersive(o: { on: boolean }): Promise<void>;
    /** Capacitor's: the state of RECORD_AUDIO under `microphone`, of CAMERA under `camera`. */
    checkPermissions(): Promise<Record<HardwarePermission, PermissionState>>;
    /** Capacitor's: asks the aliased permissions Android still asks for, then resolves their state. */
    requestPermissions(o: { permissions: HardwarePermission[] }): Promise<Record<HardwarePermission, PermissionState>>;
    /**
     * Resolves when the preview screen is left; rejects `CAMERA_DENIED`,
     * `CAMERA_BLOCKED` or `UNAVAILABLE` (no id, or a camera CameraX cannot open).
     */
    openCameraPreview(o: {
        cameraId: string;
        labels?: { title: string; back: string };
    }): Promise<void>;
    addListener(e: "torch", l: (ev: TorchEvent) => void): Promise<PluginListenerHandle>;
    addListener(
        e: "audioDevices",
        l: (ev: { devices: AudioDevice[] }) => void,
    ): Promise<PluginListenerHandle>;
    addListener(e: "screenSettings", l: (ev: ScreenSettings) => void): Promise<PluginListenerHandle>;
    addListener(e: "ambientLight", l: (ev: AmbientLightEvent) => void): Promise<PluginListenerHandle>;
    addListener(e: "soundSettings", l: (ev: SoundSettings) => void): Promise<PluginListenerHandle>;
    addListener(e: "micLevel", l: (ev: MicLevelEvent) => void): Promise<PluginListenerHandle>;
    addListener(e: "micMeterEnded", l: (ev: MicMeterEndedEvent) => void): Promise<PluginListenerHandle>;
    addListener(e: "keyPress", l: (ev: KeyPressEvent) => void): Promise<PluginListenerHandle>;
    addListener(e: "screenPower", l: (ev: ScreenPowerEvent) => void): Promise<PluginListenerHandle>;
    addListener(e: "keyTestEnded", l: (ev: KeyTestEndedEvent) => void): Promise<PluginListenerHandle>;
    addListener(e: "speakerTest", l: (ev: SpeakerTestEvent) => void): Promise<PluginListenerHandle>;
}

export const HardwarePlugin = registerPlugin<HardwarePluginInterface>("HardwarePlugin");
