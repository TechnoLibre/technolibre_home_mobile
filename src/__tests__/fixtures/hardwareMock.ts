import { vi } from "vitest";
import type { Mock } from "vitest";
import { PRESENCE_KEYS } from "../../plugins/hardwarePlugin";
import type {
    AudioDevice,
    AudioDevicesResult,
    CameraInfo,
    PresenceKey,
    PresencesResult,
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
