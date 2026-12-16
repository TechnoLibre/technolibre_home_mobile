import { afterEach, describe, expect, it, vi } from "vitest";
import { EventBus } from "@odoo/owl";

vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn() } }));

import { Events } from "../constants/events";
import { CoalescedRead, DATA_MAP_EVENTS, SignalHooks, watchDataMapSignals } from "../services/dataMapRefresh";
import { clockTime } from "../components/options/sync_data/options_sync_data_component";

/** A promise with its resolve and reject at hand. */
function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

/** Lets every settled promise run its callbacks. */
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Hooks whose registration stays pending until the test settles it; each
 * captures the callback it was given.
 */
function pendingHooks() {
    const resume = deferred<() => void>();
    const network = deferred<() => void>();
    const captured: { resume: (() => void) | null; network: (() => void) | null } = { resume: null, network: null };
    const hooks: SignalHooks = {
        resume: (cb) => { captured.resume = cb; return resume.promise; },
        network: (cb) => { captured.network = cb; return network.promise; },
    };
    return { hooks, captured, resume, network };
}

describe("watchDataMapSignals", () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it("lists the three eventBus events", () => {
        expect(DATA_MAP_EVENTS).toEqual([Events.OPTIONS_STATUS_CHANGED, Events.RELOAD_NOTES, Events.NOTE_PULLED]);
    });

    it("each of the three events, resume and network call onSignal once", async () => {
        const bus = new EventBus();
        const onSignal = vi.fn();
        const p = pendingHooks();
        watchDataMapSignals(bus, onSignal, p.hooks);
        p.resume.resolve(vi.fn());
        p.network.resolve(vi.fn());
        await flush();
        for (const name of DATA_MAP_EVENTS) bus.trigger(name, {});
        p.captured.resume!();
        p.captured.network!();
        expect(onSignal).toHaveBeenCalledTimes(5);
    });

    it("stop removes every listener", async () => {
        const bus = new EventBus();
        const onSignal = vi.fn();
        const p = pendingHooks();
        const resumeStop = vi.fn();
        const networkStop = vi.fn();
        const stop = watchDataMapSignals(bus, onSignal, p.hooks);
        p.resume.resolve(resumeStop);
        p.network.resolve(networkStop);
        await flush();
        stop();
        for (const name of DATA_MAP_EVENTS) bus.trigger(name, {});
        p.captured.resume!();
        p.captured.network!();
        expect(onSignal).not.toHaveBeenCalled();
        expect(resumeStop).toHaveBeenCalledTimes(1);
        expect(networkStop).toHaveBeenCalledTimes(1);
    });

    it("stop before the device hooks resolve still removes them", async () => {
        const bus = new EventBus();
        const onSignal = vi.fn();
        const p = pendingHooks();
        const resumeStop = vi.fn();
        const networkStop = vi.fn();
        const stop = watchDataMapSignals(bus, onSignal, p.hooks);
        stop();
        p.resume.resolve(resumeStop);
        p.network.resolve(networkStop);
        await flush();
        expect(resumeStop).toHaveBeenCalledTimes(1);
        expect(networkStop).toHaveBeenCalledTimes(1);
        p.captured.resume!();
        p.captured.network!();
        expect(onSignal).not.toHaveBeenCalled();
    });

    it("a second stop calls no hook stop again", async () => {
        const bus = new EventBus();
        const p = pendingHooks();
        const resumeStop = vi.fn();
        const stop = watchDataMapSignals(bus, vi.fn(), p.hooks);
        p.resume.resolve(resumeStop);
        p.network.resolve(vi.fn());
        await flush();
        stop();
        stop();
        expect(resumeStop).toHaveBeenCalledTimes(1);
    });

    it("a hook that rejects leaves the events working", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const bus = new EventBus();
        const onSignal = vi.fn();
        const p = pendingHooks();
        const stop = watchDataMapSignals(bus, onSignal, p.hooks);
        p.resume.reject(new Error("no plugin"));
        p.network.resolve(vi.fn());
        await flush();
        expect(warn).toHaveBeenCalledTimes(1);
        bus.trigger(Events.RELOAD_NOTES);
        expect(onSignal).toHaveBeenCalledTimes(1);
        stop();
    });
});

describe("CoalescedRead", () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it("CoalescedRead folds the calls made during a read into one more read", async () => {
        const first = deferred<void>();
        const second = deferred<void>();
        const read = vi.fn()
            .mockImplementationOnce(() => first.promise)
            .mockImplementationOnce(() => second.promise)
            .mockImplementation(async () => undefined);
        const r = new CoalescedRead(read);
        const p1 = r.run();
        const p2 = r.run();
        const p3 = r.run();
        expect(read).toHaveBeenCalledTimes(1);
        first.resolve();
        await flush();
        expect(read).toHaveBeenCalledTimes(2);
        second.resolve();
        await Promise.all([p1, p2, p3]);
        expect(read).toHaveBeenCalledTimes(2);
        await r.run();
        expect(read).toHaveBeenCalledTimes(3);
    });

    it("the promise of the first call waits for the read it folded in", async () => {
        const first = deferred<void>();
        const second = deferred<void>();
        const read = vi.fn()
            .mockImplementationOnce(() => first.promise)
            .mockImplementationOnce(() => second.promise);
        const r = new CoalescedRead(read);
        let done = false;
        void r.run().then(() => { done = true; });
        void r.run();
        first.resolve();
        await flush();
        expect(done).toBe(false);
        second.resolve();
        await flush();
        expect(done).toBe(true);
    });

    it("CoalescedRead survives a read that throws", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const read = vi.fn()
            .mockImplementationOnce(async () => { throw new Error("locked"); })
            .mockImplementation(async () => undefined);
        const r = new CoalescedRead(read);
        await expect(r.run()).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalled();
        await r.run();
        expect(read).toHaveBeenCalledTimes(2);
    });
});

describe("clockTime", () => {
    it("clockTime gives hours and minutes in the language's format", () => {
        const at = new Date(2026, 0, 2, 14, 5).getTime();
        expect(clockTime(at, "fr")).toBe("14:05");
        expect(clockTime(at, "en")).toMatch(/^2:05\sPM$/u);
    });
});
