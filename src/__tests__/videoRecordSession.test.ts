import { describe, it, expect, vi, beforeEach } from "vitest";

import { VideoRecordSession } from "../services/videoRecordSession";
import type { RecorderPort, KeepAwakePort } from "../services/videoRecordSession";

function fakes(awakeBefore = false) {
    const calls: string[] = [];
    let awake = awakeBefore;
    const recorder: RecorderPort = {
        initialize: vi.fn(async () => { calls.push("initialize"); }),
        startRecording: vi.fn(async () => { calls.push("start"); }),
        stopRecording: vi.fn(async () => { calls.push("stop"); return { videoUrl: "file:///v.mp4" }; }),
        destroy: vi.fn(async () => { calls.push("destroy"); }),
    };
    const keepAwake: KeepAwakePort = {
        isEnabled: vi.fn(async () => ({ enabled: awake })),
        setEnabled: vi.fn(async ({ enabled }) => { awake = enabled; calls.push(`awake:${enabled}`); return { enabled }; }),
    };
    return { recorder, keepAwake, calls, awake: () => awake };
}

/** A promise with its resolver, to hold a native call pending. */
function deferred<T = void>() {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
}

describe("VideoRecordSession", () => {
    let f: ReturnType<typeof fakes>;
    let session: VideoRecordSession;

    beforeEach(() => {
        f = fakes();
        session = new VideoRecordSession(f.recorder, f.keepAwake);
    });

    it("never destroys a recorder that was not initialized", async () => {
        // A refused camera permission closes the screen before initialize:
        // the native destroy() would dereference a camera that does not exist.
        await session.destroy();
        expect(f.recorder.destroy).not.toHaveBeenCalled();
    });

    it("destroys once after initialize, then not again", async () => {
        await session.initialize({});
        await session.destroy();
        await session.destroy();
        expect(f.recorder.destroy).toHaveBeenCalledTimes(1);
    });

    it("destroys a camera whose initialize is still pending", async () => {
        // The native initialize resolves only once the camera opens; a close
        // before that must still release the camera it created.
        const opening = deferred();
        (f.recorder.initialize as any).mockReturnValue(opening.promise);
        const init = session.initialize({});
        await session.destroy();
        expect(f.recorder.destroy).toHaveBeenCalledTimes(1);
        opening.resolve();
        await init;
    });

    it("keeps the screen on while recording and turns it back off on stop", async () => {
        await session.initialize({});
        expect(await session.start()).toBe(true);
        expect(f.awake()).toBe(true);
        const result = await session.stop();
        expect(result?.videoUrl).toBe("file:///v.mp4");
        expect(f.awake()).toBe(false);
        // startRecording goes out before the keep-awake round trips
        expect(f.calls).toEqual(["initialize", "start", "awake:true", "stop", "awake:false"]);
    });

    it("leaves the screen on after recording when it already was", async () => {
        f = fakes(true);
        session = new VideoRecordSession(f.recorder, f.keepAwake);
        await session.initialize({});
        await session.start();
        await session.stop();
        expect(f.awake()).toBe(true);
        expect(f.keepAwake.setEnabled).not.toHaveBeenCalledWith({ enabled: false });
    });

    it("restores the screen when destroyed during a recording", async () => {
        await session.initialize({});
        await session.start();
        await session.destroy();
        expect(f.awake()).toBe(false);
        expect(f.recorder.destroy).toHaveBeenCalledTimes(1);
    });

    it("does not start before initialize", async () => {
        expect(await session.start()).toBe(false);
        expect(f.recorder.startRecording).not.toHaveBeenCalled();
        expect(f.keepAwake.setEnabled).not.toHaveBeenCalled();
    });

    it("stop with nothing recording gives null without calling the native stop", async () => {
        // The native stop on a camera that does not record never answers.
        await session.initialize({});
        expect(await session.stop()).toBeNull();
        expect(f.recorder.stopRecording).not.toHaveBeenCalled();
    });

    it("a stop during start waits for the start, keeping the native order", async () => {
        await session.initialize({});
        const starting = session.start();
        const stopping = session.stop();
        await starting;
        expect((await stopping)?.videoUrl).toBe("file:///v.mp4");
        expect(f.calls.indexOf("start")).toBeLessThan(f.calls.indexOf("stop"));
        expect(f.awake()).toBe(false);
    });

    it("a destroy while the keep-awake is read never leaves the screen on", async () => {
        const reading = deferred<{ enabled: boolean }>();
        (f.keepAwake.isEnabled as any).mockReturnValue(reading.promise);
        await session.initialize({});
        const starting = session.start();
        await Promise.resolve();
        await Promise.resolve();
        await session.destroy();
        reading.resolve({ enabled: false });
        await starting;
        expect(f.awake()).toBe(false);
        expect(f.keepAwake.setEnabled).not.toHaveBeenCalled();
    });

    it("a destroy while startRecording is pending never holds the screen on", async () => {
        await session.initialize({});
        const starting = session.start();
        await session.destroy();
        expect(await starting).toBe(false);
        expect(session.isRecording).toBe(false);
        expect(f.keepAwake.setEnabled).not.toHaveBeenCalled();
        expect(f.awake()).toBe(false);
    });

    it("records even when the keep-awake plugin fails", async () => {
        (f.keepAwake.isEnabled as any).mockRejectedValue(new Error("no plugin"));
        (f.keepAwake.setEnabled as any).mockRejectedValue(new Error("no plugin"));
        await session.initialize({});
        await session.start();
        expect(f.recorder.startRecording).toHaveBeenCalled();
        expect((await session.stop())?.videoUrl).toBe("file:///v.mp4");
    });
});
