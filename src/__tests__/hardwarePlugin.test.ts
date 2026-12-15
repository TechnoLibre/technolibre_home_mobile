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
} from "../plugins/hardwarePlugin";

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
});
