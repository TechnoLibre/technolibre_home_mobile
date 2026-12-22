import { describe, it, expect, vi, beforeEach } from "vitest";

const native = vi.hoisted(() => ({
    getTorch: vi.fn(),
    setTorch: vi.fn(),
    startTorchWatch: vi.fn(),
    stopTorchWatch: vi.fn(),
    listCameras: vi.fn(),
    getVibrator: vi.fn(),
    vibrate: vi.fn(),
    vibratePattern: vi.fn(),
    startVibration: vi.fn(),
    stopVibration: vi.fn(),
    listAudioDevices: vi.fn(),
    startAudioWatch: vi.fn(),
    stopAudioWatch: vi.fn(),
    getPresences: vi.fn(),
    openCameraPreview: vi.fn(),
    getDisplay: vi.fn(),
    getBatteryHardware: vi.fn(),
    getChip: vi.fn(),
    getMemory: vi.fn(),
    getBootState: vi.fn(),
    openDeveloperSettings: vi.fn(),
    getScreenSettings: vi.fn(),
    setScreenBrightness: vi.fn(),
    openWriteSettings: vi.fn(),
    startScreenWatch: vi.fn(),
    stopScreenWatch: vi.fn(),
    getSoundSettings: vi.fn(),
    setStreamVolume: vi.fn(),
    setRingerMode: vi.fn(),
    setMicrophoneMute: vi.fn(),
    openDndAccessSettings: vi.fn(),
    startSoundWatch: vi.fn(),
    stopSoundWatch: vi.fn(),
    listMicrophones: vi.fn(),
    startMicMeter: vi.fn(),
    stopMicMeter: vi.fn(),
    getButtons: vi.fn(),
    startKeyTest: vi.fn(),
    stopKeyTest: vi.fn(),
    getUsbPort: vi.fn(),
    playTestSound: vi.fn(),
    startLoopback: vi.fn(),
    stopSpeakerTest: vi.fn(),
    setImmersive: vi.fn(),
    addListener: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
    registerPlugin: () => native,
}));

import {
    HardwarePlugin,
    PRESENCE_KEYS,
    VIBRATE_TEST_MS,
    AMPLITUDE_MAX,
    TORCH_PAGE_OWNER,
    HARDWARE_SECTION_OWNER,
    previewFailure,
    BOOT_PROP_KEYS,
    LOOP_SECONDS,
    TEST_SOUNDS,
} from "../plugins/hardwarePlugin";
import type { HardwarePluginInterface } from "../plugins/hardwarePlugin";
import { BATTERY_HW, CHIP, DISPLAY, MEMORY, SCREEN, SOUND, bootState, buttons, mics, usbPort } from "./fixtures/hardwareMock";

describe("HardwarePlugin TS bridge", () => {
    beforeEach(() => {
        for (const fn of Object.values(native)) fn.mockReset();
    });

    it("lists the presence keys in the order the page shows them", () => {
        expect([...PRESENCE_KEYS]).toEqual([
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
        ]);
    });

    it("tests the vibrator 300 ms, amplitude up to 255", () => {
        expect(VIBRATE_TEST_MS).toBe(300);
        expect(AMPLITUDE_MAX).toBe(255);
    });

    it("passes the vibration calls and their amplitude to native", async () => {
        native.vibrate.mockResolvedValue(undefined);
        native.vibratePattern.mockResolvedValue(undefined);
        native.startVibration.mockResolvedValue(undefined);
        native.stopVibration.mockResolvedValue(undefined);
        await HardwarePlugin.vibrate({ ms: 300, amplitude: 40 });
        await HardwarePlugin.vibratePattern({ amplitude: 40 });
        await HardwarePlugin.startVibration({ amplitude: 40 });
        await HardwarePlugin.stopVibration();
        expect(native.vibrate).toHaveBeenCalledWith({ ms: 300, amplitude: 40 });
        expect(native.vibratePattern).toHaveBeenCalledWith({ amplitude: 40 });
        expect(native.startVibration).toHaveBeenCalledWith({ amplitude: 40 });
        expect(native.stopVibration).toHaveBeenCalledTimes(1);
    });

    it("lets a no_vibrator rejection through to the caller", async () => {
        native.startVibration.mockRejectedValue({ code: "no_vibrator" });
        await expect(HardwarePlugin.startVibration({})).rejects.toEqual({ code: "no_vibrator" });
    });

    it("gives the torch page and the hardware section distinct watch owners", () => {
        expect(TORCH_PAGE_OWNER).not.toBe(HARDWARE_SECTION_OWNER);
    });

    it("passes setTorch's state and level to native", async () => {
        native.setTorch.mockResolvedValue(undefined);
        await HardwarePlugin.setTorch({ on: true, level: 2 });
        expect(native.setTorch).toHaveBeenCalledWith({ on: true, level: 2 });
    });

    it("passes openCameraPreview's id and labels to native", async () => {
        native.openCameraPreview.mockResolvedValue(undefined);
        await HardwarePlugin.openCameraPreview({ cameraId: "2", labels: { title: "T", back: "B" } });
        expect(native.openCameraPreview).toHaveBeenCalledWith({
            cameraId: "2",
            labels: { title: "T", back: "B" },
        });
    });

    it("reads a preview rejection as blocked, denied or unavailable", () => {
        expect(previewFailure({ code: "CAMERA_BLOCKED" })).toBe("blocked");
        expect(previewFailure({ code: "CAMERA_DENIED" })).toBe("denied");
        expect(previewFailure({ code: "UNAVAILABLE" })).toBe("unavailable");
        expect(previewFailure(new Error("x"))).toBe("unavailable");
    });

    it("lists the boot properties native reads, in its order", () => {
        // Same list as HardwareMath.BOOT_PROPS, which a JUnit test checks against this file.
        expect([...BOOT_PROP_KEYS]).toEqual([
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
        ]);
    });

    it("reads the device sheet with no argument and returns native's answer", async () => {
        native.getDisplay.mockResolvedValue(DISPLAY);
        native.getBatteryHardware.mockResolvedValue(BATTERY_HW);
        native.getChip.mockResolvedValue(CHIP);
        native.getMemory.mockResolvedValue(MEMORY);
        native.getBootState.mockResolvedValue(bootState());
        await expect(HardwarePlugin.getDisplay()).resolves.toEqual(DISPLAY);
        await expect(HardwarePlugin.getBatteryHardware()).resolves.toEqual(BATTERY_HW);
        await expect(HardwarePlugin.getChip()).resolves.toEqual(CHIP);
        await expect(HardwarePlugin.getMemory()).resolves.toEqual(MEMORY);
        await expect(HardwarePlugin.getBootState()).resolves.toEqual(bootState());
        for (const fn of [native.getDisplay, native.getBatteryHardware, native.getChip,
            native.getMemory, native.getBootState]) {
            expect(fn).toHaveBeenCalledTimes(1);
            expect(fn).toHaveBeenCalledWith();
        }
    });

    it("lets a read_failed rejection through to the caller", async () => {
        native.getDisplay.mockRejectedValue({ code: "read_failed" });
        native.getMemory.mockRejectedValue({ code: "read_failed" });
        await expect(HardwarePlugin.getDisplay()).rejects.toEqual({ code: "read_failed" });
        await expect(HardwarePlugin.getMemory()).rejects.toEqual({ code: "read_failed" });
    });

    it("gives the boot state one entry per whitelisted property, unreadable as null", () => {
        const state = bootState({ "sys.oem_unlock_allowed": "1" });
        expect(Object.keys(state.props).sort()).toEqual([...BOOT_PROP_KEYS].sort());
        expect(state.props["sys.oem_unlock_allowed"]).toBe("1");
        expect(state.props["ro.boot.veritymode"]).toBeNull();
    });

    it("types every device sheet method on the bridge", () => {
        const names: (keyof HardwarePluginInterface)[] = [
            "getDisplay", "getBatteryHardware", "getChip", "getMemory", "getBootState",
        ];
        for (const n of names) expect(typeof HardwarePlugin[n]).toBe("function");
    });

    it("opens the developer options with no argument, a no_settings rejection reaching the caller", async () => {
        native.openDeveloperSettings.mockResolvedValue(undefined);
        await expect(HardwarePlugin.openDeveloperSettings()).resolves.toBeUndefined();
        expect(native.openDeveloperSettings).toHaveBeenCalledWith();
        native.openDeveloperSettings.mockRejectedValue({ code: "no_settings" });
        await expect(HardwarePlugin.openDeveloperSettings()).rejects.toEqual({ code: "no_settings" });
    });

    it("reads the screen settings and passes a brightness write and its rejections through", async () => {
        native.getScreenSettings.mockResolvedValue({ ...SCREEN });
        await expect(HardwarePlugin.getScreenSettings()).resolves.toEqual(SCREEN);
        expect(native.getScreenSettings).toHaveBeenCalledWith();
        native.setScreenBrightness.mockResolvedValue(undefined);
        await HardwarePlugin.setScreenBrightness({ value: 128, auto: false });
        expect(native.setScreenBrightness).toHaveBeenCalledWith({ value: 128, auto: false });
        native.setScreenBrightness.mockRejectedValue({ code: "no_permission" });
        await expect(HardwarePlugin.setScreenBrightness({ auto: true })).rejects.toEqual({ code: "no_permission" });
        native.openWriteSettings.mockRejectedValue({ code: "no_settings" });
        await expect(HardwarePlugin.openWriteSettings()).rejects.toEqual({ code: "no_settings" });
    });

    it("passes the screen watch's owner", async () => {
        native.startScreenWatch.mockResolvedValue(undefined);
        native.stopScreenWatch.mockResolvedValue(undefined);
        await HardwarePlugin.startScreenWatch({ owner: HARDWARE_SECTION_OWNER });
        await HardwarePlugin.stopScreenWatch({ owner: HARDWARE_SECTION_OWNER });
        expect(native.startScreenWatch).toHaveBeenCalledWith({ owner: "hardware-section" });
        expect(native.stopScreenWatch).toHaveBeenCalledWith({ owner: "hardware-section" });
    });

    it("reads the sound settings and passes each sound write and its rejections through", async () => {
        native.getSoundSettings.mockResolvedValue(SOUND);
        await expect(HardwarePlugin.getSoundSettings()).resolves.toEqual(SOUND);
        native.setStreamVolume.mockResolvedValue(undefined);
        await HardwarePlugin.setStreamVolume({ stream: "ring", value: 3 });
        expect(native.setStreamVolume).toHaveBeenCalledWith({ stream: "ring", value: 3 });
        native.setRingerMode.mockRejectedValue({ code: "dnd_denied" });
        await expect(HardwarePlugin.setRingerMode({ mode: "silent" })).rejects.toEqual({ code: "dnd_denied" });
        native.setMicrophoneMute.mockRejectedValue({ code: "not_applied" });
        await expect(HardwarePlugin.setMicrophoneMute({ muted: true })).rejects.toEqual({ code: "not_applied" });
        native.openDndAccessSettings.mockRejectedValue({ code: "no_settings" });
        await expect(HardwarePlugin.openDndAccessSettings()).rejects.toEqual({ code: "no_settings" });
    });

    it("passes the sound watch's owner", async () => {
        native.startSoundWatch.mockResolvedValue(undefined);
        native.stopSoundWatch.mockResolvedValue(undefined);
        await HardwarePlugin.startSoundWatch({ owner: HARDWARE_SECTION_OWNER });
        await HardwarePlugin.stopSoundWatch({ owner: HARDWARE_SECTION_OWNER });
        expect(native.startSoundWatch).toHaveBeenCalledWith({ owner: "hardware-section" });
        expect(native.stopSoundWatch).toHaveBeenCalledWith({ owner: "hardware-section" });
    });

    it("lists the microphones and passes the meter's device and rejections through", async () => {
        native.listMicrophones.mockResolvedValue(mics());
        await expect(HardwarePlugin.listMicrophones()).resolves.toEqual(mics());
        native.startMicMeter.mockResolvedValue({ meter: 3, deviceId: 22 });
        await expect(HardwarePlugin.startMicMeter({ deviceId: 22 })).resolves.toEqual({ meter: 3, deviceId: 22 });
        expect(native.startMicMeter).toHaveBeenCalledWith({ deviceId: 22 });
        native.startMicMeter.mockRejectedValue({ code: "mic_denied" });
        await expect(HardwarePlugin.startMicMeter({})).rejects.toEqual({ code: "mic_denied" });
        native.stopMicMeter.mockResolvedValue(undefined);
        await HardwarePlugin.stopMicMeter();
        expect(native.stopMicMeter).toHaveBeenCalled();
    });

    it("reads the buttons and starts and stops the key test", async () => {
        native.getButtons.mockResolvedValue(buttons());
        await expect(HardwarePlugin.getButtons()).resolves.toEqual(buttons());
        native.startKeyTest.mockResolvedValue({ test: 4 });
        await expect(HardwarePlugin.startKeyTest()).resolves.toEqual({ test: 4 });
        native.startKeyTest.mockRejectedValue({ code: "unavailable" });
        await expect(HardwarePlugin.startKeyTest()).rejects.toEqual({ code: "unavailable" });
        native.stopKeyTest.mockResolvedValue(undefined);
        await HardwarePlugin.stopKeyTest();
        expect(native.stopKeyTest).toHaveBeenCalled();
    });

    it("reads the USB port, and rejects what native rejects", async () => {
        native.getUsbPort.mockResolvedValue(usbPort());
        await expect(HardwarePlugin.getUsbPort()).resolves.toEqual(usbPort());
        native.getUsbPort.mockRejectedValue({ code: "read_failed" });
        await expect(HardwarePlugin.getUsbPort()).rejects.toEqual({ code: "read_failed" });
    });

    it("exports the speaker test sounds in native order", () => {
        expect(TEST_SOUNDS).toEqual(["left", "right", "both", "earpiece", "sweep"]);
        expect(LOOP_SECONDS).toBe(3);
    });

    it("plays a test sound, runs the loop and stops, and rejects what native rejects", async () => {
        native.playTestSound.mockResolvedValue({ run: 5 });
        await expect(HardwarePlugin.playTestSound({ sound: "left" })).resolves.toEqual({ run: 5 });
        expect(native.playTestSound).toHaveBeenCalledWith({ sound: "left" });
        native.playTestSound.mockRejectedValue({ code: "no_earpiece" });
        await expect(HardwarePlugin.playTestSound({ sound: "earpiece" })).rejects.toEqual({ code: "no_earpiece" });
        native.startLoopback.mockResolvedValue({ run: 6 });
        await expect(HardwarePlugin.startLoopback()).resolves.toEqual({ run: 6 });
        native.startLoopback.mockRejectedValue({ code: "mic_busy" });
        await expect(HardwarePlugin.startLoopback()).rejects.toEqual({ code: "mic_busy" });
        native.stopSpeakerTest.mockResolvedValue(undefined);
        await HardwarePlugin.stopSpeakerTest();
        expect(native.stopSpeakerTest).toHaveBeenCalled();
    });

    it("passes setImmersive's switch to native and lets missing_value through", async () => {
        native.setImmersive.mockResolvedValue(undefined);
        await HardwarePlugin.setImmersive({ on: true });
        await HardwarePlugin.setImmersive({ on: false });
        expect(native.setImmersive.mock.calls).toEqual([[{ on: true }], [{ on: false }]]);
        native.setImmersive.mockRejectedValue({ code: "missing_value" });
        await expect(HardwarePlugin.setImmersive({ on: true })).rejects.toEqual({ code: "missing_value" });
    });
});
