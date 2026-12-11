// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

const recorder = vi.hoisted(() => ({
    initialize: vi.fn(async () => {}),
    startRecording: vi.fn(async () => {}),
    stopRecording: vi.fn(async () => ({ videoUrl: "file:///v.mp4" })),
    destroy: vi.fn(async () => {}),
    flipCamera: vi.fn(async () => {}),
}));

vi.mock("@capacitor/core", () => ({
    Capacitor: { getPlatform: () => "android", isNativePlatform: () => true },
    registerPlugin: () => ({
        isEnabled: async () => ({ enabled: false }),
        setEnabled: async ({ enabled }: { enabled: boolean }) => ({ enabled }),
        startScan: async () => {},
        stopScan: async () => {},
        addListener: async () => ({ remove: async () => {} }),
    }),
}));
vi.mock("@capacitor/camera", () => ({
    Camera: { requestPermissions: async () => ({ camera: "granted" }) },
}));
vi.mock("@capacitor/screen-orientation", () => ({
    ScreenOrientation: { orientation: async () => ({ type: "portrait-primary" }) },
}));
vi.mock("capacitor-plugin-safe-area", () => ({
    SafeArea: { getSafeAreaInsets: async () => ({ insets: { top: 0, bottom: 0, left: 0, right: 0 } }) },
}));
vi.mock("@capacitor-community/video-recorder", () => ({
    VideoRecorder: recorder,
    VideoRecorderCamera: { BACK: 1, FRONT: 0 },
    VideoRecorderQuality: { HIGHEST: 0 },
}));

// jsdom has no canvas: the OCR overlay draws nothing
HTMLCanvasElement.prototype.getContext = (() => null) as any;

import { mount } from "@odoo/owl";
import { VideoCameraComponent } from "../components/video_camera/video_camera_component";

describe("VideoCameraComponent rotation", () => {
    const apps: Array<{ destroy: () => void }> = [];

    afterEach(() => {
        apps.splice(0).forEach((a) => a.destroy());
        vi.clearAllMocks();
    });

    async function mounted() {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const eventBus = { trigger: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() };
        const camera: any = await mount(VideoCameraComponent as any, host, {
            props: { entryId: "e1" },
            env: { eventBus },
            translateFn: (key: string) => key,
        } as any);
        await vi.waitFor(() => expect(recorder.initialize).toHaveBeenCalledTimes(1));
        return { camera, app: camera.__owl__.app };
    }

    const rotate = () => window.dispatchEvent(new Event("orientationchange"));

    it("reopens the camera on rotation while the screen is open", async () => {
        const { app } = await mounted();
        apps.push(app);
        rotate();
        await vi.waitFor(() => expect(recorder.initialize).toHaveBeenCalledTimes(2));
        expect(recorder.destroy).toHaveBeenCalledTimes(1);
    });

    it("opens no camera on a rotation after the screen closed", async () => {
        const { app } = await mounted();
        app.destroy();
        await vi.waitFor(() => expect(recorder.destroy).toHaveBeenCalledTimes(1));
        rotate();
        await new Promise((r) => setTimeout(r, 20));
        expect(recorder.initialize).toHaveBeenCalledTimes(1);
    });

    it("keeps a recording through a rotation", async () => {
        const { camera, app } = await mounted();
        apps.push(app);
        await camera.onRecordButtonClick();
        expect(recorder.startRecording).toHaveBeenCalledTimes(1);
        rotate();
        await new Promise((r) => setTimeout(r, 20));
        expect(recorder.destroy).not.toHaveBeenCalled();
        expect(recorder.initialize).toHaveBeenCalledTimes(1);
    });
});
