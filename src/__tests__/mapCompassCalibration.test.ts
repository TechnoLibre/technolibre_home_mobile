import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The Capacitor App listeners the screen registered, by event name. */
const appListeners = vi.hoisted(() => new Map<string, () => void>());
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (name: string, fn: () => void) => {
            appListeners.set(name, fn);
            return { remove: vi.fn(async () => undefined) };
        }),
    },
}));

import { App } from "@capacitor/app";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { accuracyLevel, HINT_DELAY_MS, MapCompassComponent } from "../components/map/compass/map_compass_component";

/** The page as the screen reads it: `hidden` is flipped by the tests. */
let doc: { hidden: boolean; addEventListener: any; removeEventListener: any };
/** The compass `heading` listener the screen registered last. */
let compassCb: ((e: unknown) => void) | null;
let compass: Record<string, any>;
let handle: { remove: any };

/** A compass event of the given accuracy. */
function reading(accuracy: string) {
    return { magneticDeg: 10, accuracy, accuracyRad: 0.1 };
}

function make() {
    const c = new (MapCompassComponent as any)();
    c.env = {};
    c.state = { accuracy: "unknown", missing: false, still: false, hint: false };
    return c;
}

beforeEach(() => {
    doc = { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal("document", doc);
    compassCb = null;
    handle = { remove: vi.fn(async () => undefined) };
    compass = {
        isAvailable: vi.fn(async () => ({ available: true })),
        start: vi.fn(async () => undefined),
        stop: vi.fn(async () => undefined),
        declination: vi.fn(async () => ({ declinationDeg: 0 })),
        addListener: vi.fn(async (_name: string, cb: (e: unknown) => void) => {
            compassCb = cb;
            return handle;
        }),
    };
    __setPluginMock("Compass", compass);
    appListeners.clear();
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    __clearPluginMocks();
});

describe("compass calibration screen", () => {
    it("maps each accuracy to its level", () => {
        expect(accuracyLevel("unknown")).toBe(0);
        expect(accuracyLevel("unreliable")).toBe(1);
        expect(accuracyLevel("low")).toBe(2);
        expect(accuracyLevel("medium")).toBe(3);
        expect(accuracyLevel("high")).toBe(4);
    });

    it("says it is good once the accuracy is high", async () => {
        const c = make();
        await c.start();
        expect(compass.addListener).toHaveBeenCalledWith("heading", expect.any(Function));
        expect(compass.start).toHaveBeenCalledTimes(1);
        expect(c.done()).toBe(false);
        compassCb!(reading("medium"));
        expect(c.state.accuracy).toBe("medium");
        expect(c.done()).toBe(false);
        compassCb!(reading("high"));
        expect(c.state.accuracy).toBe("high");
        expect(c.done()).toBe(true);
    });

    it("writes the accuracy only when it changes", async () => {
        const c = make();
        await c.start();
        let writes = 0;
        let value = c.state.accuracy;
        Object.defineProperty(c.state, "accuracy", {
            get: () => value,
            set: (v) => {
                writes++;
                value = v;
            },
        });
        compassCb!(reading("low"));
        compassCb!(reading("low"));
        compassCb!(reading("low"));
        expect(writes).toBe(1);
    });

    it("stops the compass when hidden during its start", async () => {
        const c = make();
        compass.start.mockImplementationOnce(async () => {
            doc.hidden = true;
        });
        await c.start();
        expect(handle.remove).toHaveBeenCalledTimes(1);
        expect(compass.stop).toHaveBeenCalledTimes(1);
        doc.hidden = false;
        c.visibilityChanged();
        await vi.waitFor(() => expect(compass.start).toHaveBeenCalledTimes(2));
    });

    it("stops when hidden and starts again when visible", async () => {
        const c = make();
        await c.start();
        doc.hidden = true;
        c.visibilityChanged();
        expect(handle.remove).toHaveBeenCalledTimes(1);
        expect(compass.stop).toHaveBeenCalledTimes(1);
        doc.hidden = false;
        c.visibilityChanged();
        await vi.waitFor(() => expect(compass.start).toHaveBeenCalledTimes(2));
    });

    it("stops on App pause and starts again on resume", async () => {
        const c = make();
        await c.init();
        expect(doc.addEventListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
        expect(compass.start).toHaveBeenCalledTimes(1);
        appListeners.get("pause")!();
        expect(handle.remove).toHaveBeenCalledTimes(1);
        expect(compass.stop).toHaveBeenCalledTimes(1);
        // Paused, a visible page starts nothing until the resume.
        c.visibilityChanged();
        await Promise.resolve();
        expect(compass.start).toHaveBeenCalledTimes(1);
        appListeners.get("resume")!();
        await vi.waitFor(() => expect(compass.start).toHaveBeenCalledTimes(2));
    });

    it("does not start on resume while the page is hidden", async () => {
        const c = make();
        await c.init();
        appListeners.get("pause")!();
        doc.hidden = true;
        appListeners.get("resume")!();
        await Promise.resolve();
        expect(compass.start).toHaveBeenCalledTimes(1);
    });

    it("says there is no compass", async () => {
        const c = make();
        compass.isAvailable.mockResolvedValueOnce({ available: false });
        await c.start();
        expect(c.state.missing).toBe(true);
        expect(compass.start).not.toHaveBeenCalled();
        expect(compass.addListener).not.toHaveBeenCalled();
    });

    it("says there is no compass when the sensor refuses to start", async () => {
        const c = make();
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        compass.start.mockRejectedValueOnce(new Error("no_sensor"));
        await c.start();
        expect(c.state.missing).toBe(true);
        expect(handle.remove).toHaveBeenCalledTimes(1);
    });

    it("stops the compass when it leaves", async () => {
        const c = make();
        await c.init();
        c.teardown();
        expect(handle.remove).toHaveBeenCalledTimes(1);
        expect(compass.stop).toHaveBeenCalledTimes(1);
        expect(doc.removeEventListener).toHaveBeenCalledWith(
            "visibilitychange",
            doc.addEventListener.mock.calls[0][1],
        );
        const appHandles = vi.mocked(App.addListener).mock.results.slice(-2);
        for (const r of appHandles) expect((await r.value).remove).toHaveBeenCalledTimes(1);
        await c.start();
        expect(compass.start).toHaveBeenCalledTimes(1);
    });

    it("stops the compass when it leaves during its start", async () => {
        const c = make();
        compass.start.mockImplementationOnce(async () => {
            c.teardown();
        });
        await c.start();
        expect(handle.remove).toHaveBeenCalledTimes(1);
        expect(compass.stop).toHaveBeenCalledTimes(1);
    });

    it("starts once when asked twice", async () => {
        const c = make();
        await Promise.all([c.start(), c.start()]);
        await c.start();
        expect(compass.start).toHaveBeenCalledTimes(1);
    });
});

/** Lets the awaits of `start` run without moving the fake clock. */
async function settle() {
    for (let i = 0; i < 20; i++) await Promise.resolve();
}

describe("compass calibration hint", () => {
    it("waits 15 seconds on the screen before the hint", () => {
        expect(HINT_DELAY_MS).toBe(15_000);
    });

    it("adds the hint after 15 s below high, and drops it at high", async () => {
        vi.useFakeTimers();
        const c = make();
        await c.start();
        compassCb!(reading("low"));
        vi.advanceTimersByTime(HINT_DELAY_MS - 1);
        expect(c.state.hint).toBe(false);
        compassCb!(reading("medium"));
        vi.advanceTimersByTime(1);
        expect(c.state.hint).toBe(true);
        compassCb!(reading("high"));
        expect(c.state.hint).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("never shows the hint when high comes within 15 s", async () => {
        vi.useFakeTimers();
        const c = make();
        await c.start();
        vi.advanceTimersByTime(5_000);
        compassCb!(reading("high"));
        vi.advanceTimersByTime(HINT_DELAY_MS * 2);
        expect(c.state.hint).toBe(false);
    });

    it("counts 15 s again once the accuracy falls back from high", async () => {
        vi.useFakeTimers();
        const c = make();
        await c.start();
        compassCb!(reading("high"));
        compassCb!(reading("medium"));
        vi.advanceTimersByTime(HINT_DELAY_MS - 1);
        expect(c.state.hint).toBe(false);
        vi.advanceTimersByTime(1);
        expect(c.state.hint).toBe(true);
    });

    it("clears the timer when the screen leaves", async () => {
        vi.useFakeTimers();
        const c = make();
        await c.init();
        expect(vi.getTimerCount()).toBe(1);
        c.teardown();
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(HINT_DELAY_MS * 2);
        expect(c.state.hint).toBe(false);
    });

    it("counts only while the page is shown", async () => {
        vi.useFakeTimers();
        const c = make();
        await c.start();
        vi.advanceTimersByTime(10_000);
        doc.hidden = true;
        c.visibilityChanged();
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(HINT_DELAY_MS * 2);
        expect(c.state.hint).toBe(false);
        doc.hidden = false;
        c.visibilityChanged();
        await settle();
        expect(compass.start).toHaveBeenCalledTimes(2);
        vi.advanceTimersByTime(HINT_DELAY_MS - 1);
        expect(c.state.hint).toBe(false);
        vi.advanceTimersByTime(1);
        expect(c.state.hint).toBe(true);
    });

    it("stops counting while the App is paused", async () => {
        vi.useFakeTimers();
        const c = make();
        await c.init();
        appListeners.get("pause")!();
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(HINT_DELAY_MS * 2);
        expect(c.state.hint).toBe(false);
    });

    it("gives no hint without a compass", async () => {
        vi.useFakeTimers();
        const c = make();
        compass.isAvailable.mockResolvedValueOnce({ available: false });
        await c.start();
        vi.advanceTimersByTime(HINT_DELAY_MS * 2);
        expect(c.state.hint).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });
});
