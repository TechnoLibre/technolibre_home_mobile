import { registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

/**
 * Bridge to the native HardwarePlugin: the torch, the cameras, the
 * vibrator, the audio devices and the hardware present.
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

/** Watch owner of the torch page. */
export const TORCH_PAGE_OWNER = "torch-page";
/** Watch owner of the Resources › Hardware section. */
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
}

export const HardwarePlugin = registerPlugin<HardwarePluginInterface>("HardwarePlugin");
