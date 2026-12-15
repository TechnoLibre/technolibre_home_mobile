import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockOnMounted, mockOnWillUnmount, env } = vi.hoisted(() => ({
    // Capture the callbacks so the test runs them under controlled conditions.
    mockOnMounted: vi.fn(),
    mockOnWillUnmount: vi.fn(),
    env: { eventBus: new EventTarget() as EventTarget | undefined },
}));

vi.mock("@odoo/owl", () => ({
    onMounted: (cb: () => void) => mockOnMounted(cb),
    onWillUnmount: (cb: () => void) => mockOnWillUnmount(cb),
    useEnv: () => env,
}));

import { useFeatureSection } from "../utils/featureSection";
import { Events } from "../constants/events";

describe("useFeatureSection", () => {
    beforeEach(() => {
        mockOnMounted.mockReset();
        mockOnWillUnmount.mockReset();
        env.eventBus = new EventTarget();
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    function runMount(): void {
        const cb = mockOnMounted.mock.calls.at(-1)![0];
        cb();
    }

    function stubBrowser({
        hash,
        sectionId,
        rafImmediate = true,
    }: {
        hash: string;
        sectionId: string;
        rafImmediate?: boolean;
    }) {
        const scrollIntoView = vi.fn();
        const focus = vi.fn();
        const header = { focus };
        const el = sectionId ? { scrollIntoView, querySelector: vi.fn(() => header) } : null;
        vi.stubGlobal("window", { location: { hash } });
        vi.stubGlobal("document", {
            getElementById: vi.fn((id: string) => (id === sectionId ? el : null)),
        });
        vi.stubGlobal("requestAnimationFrame", (cb: any) => {
            if (rafImmediate) cb();
            return 1;
        });
        return { scrollIntoView, focus, el };
    }

    const reveal = (id: string) =>
        env.eventBus!.dispatchEvent(new CustomEvent(Events.OPTIONS_REVEAL, { detail: { id } }));

    it("does nothing when the hash does not match", () => {
        const expand = vi.fn();
        stubBrowser({ hash: "#other", sectionId: "target" });
        useFeatureSection("target", expand);
        runMount();
        expect(expand).not.toHaveBeenCalled();
    });

    it("calls autoExpand and scrolls when the hash matches", () => {
        const expand = vi.fn();
        const { scrollIntoView } = stubBrowser({ hash: "#target", sectionId: "target" });
        useFeatureSection("target", expand);
        runMount();
        expect(expand).toHaveBeenCalledTimes(1);
        expect(scrollIntoView).toHaveBeenCalledWith({
            behavior: "smooth", block: "start",
        });
    });

    it("strips the leading # when comparing", () => {
        const expand = vi.fn();
        stubBrowser({ hash: "#sync", sectionId: "sync" });
        useFeatureSection("sync", expand);
        runMount();
        expect(expand).toHaveBeenCalled();
    });

    it("scrolls even when autoExpand throws", () => {
        const expand = vi.fn(() => { throw new Error("nope"); });
        const { scrollIntoView } = stubBrowser({ hash: "#sync", sectionId: "sync" });
        useFeatureSection("sync", expand);
        expect(() => runMount()).not.toThrow();
        expect(scrollIntoView).toHaveBeenCalled();
    });

    it("does nothing when window is undefined (SSR / vitest node env)", () => {
        // Don't stub window — ensure it's undefined.
        vi.stubGlobal("window", undefined);
        const expand = vi.fn();
        useFeatureSection("x", expand);
        expect(() => runMount()).not.toThrow();
        expect(expand).not.toHaveBeenCalled();
    });

    it("unfolds, scrolls to and focuses its row when OPTIONS_REVEAL names it", () => {
        const expand = vi.fn();
        const { scrollIntoView, focus, el } = stubBrowser({ hash: "", sectionId: "sync" });
        useFeatureSection("sync", expand);
        runMount();
        expect(expand).not.toHaveBeenCalled();
        reveal("sync");
        expect(expand).toHaveBeenCalledTimes(1);
        expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
        expect(el!.querySelector).toHaveBeenCalledWith('[role="button"], a[href], button');
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    });

    it("scrolls and focuses on the second frame, not the first", () => {
        const { scrollIntoView, focus } = stubBrowser({ hash: "", sectionId: "sync", rafImmediate: false });
        const frames: Array<() => void> = [];
        vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
            frames.push(cb);
            return frames.length;
        });
        useFeatureSection("sync", vi.fn());
        runMount();
        reveal("sync");
        frames.shift()!();
        expect(scrollIntoView).not.toHaveBeenCalled();
        expect(focus).not.toHaveBeenCalled();
        frames.shift()!();
        expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    });

    it("ignores OPTIONS_REVEAL for another row", () => {
        const expand = vi.fn();
        stubBrowser({ hash: "", sectionId: "sync" });
        useFeatureSection("sync", expand);
        runMount();
        reveal("graphic");
        expect(expand).not.toHaveBeenCalled();
    });

    it("stops listening once unmounted", () => {
        const expand = vi.fn();
        stubBrowser({ hash: "", sectionId: "sync" });
        useFeatureSection("sync", expand);
        runMount();
        mockOnWillUnmount.mock.calls.at(-1)![0]();
        reveal("sync");
        expect(expand).not.toHaveBeenCalled();
    });

    it("works without an event bus, from the hash alone", () => {
        env.eventBus = undefined;
        const expand = vi.fn();
        stubBrowser({ hash: "#sync", sectionId: "sync" });
        useFeatureSection("sync", expand);
        expect(() => runMount()).not.toThrow();
        expect(expand).toHaveBeenCalledTimes(1);
    });
});
