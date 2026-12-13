import { describe, expect, it } from "vitest";

import { SlideUnlock, UNLOCK_RATIO } from "../utils/slideUnlock";

describe("SlideUnlock", () => {
    it("unlocks at 95 % of the travel", () => {
        expect(UNLOCK_RATIO).toBe(0.95);
    });

    it("a full slide unlocks", () => {
        const s = new SlideUnlock();
        s.start(10, 200);
        expect(s.move(210)).toBe(1);
        expect(s.end()).toBe(true);
        expect(s.progress).toBe(0);
    });

    it("a slide short of UNLOCK_RATIO does not unlock and resets", () => {
        const s = new SlideUnlock();
        s.start(10, 200);
        expect(s.move(10 + 189)).toBeCloseTo(0.945, 10);
        expect(s.end()).toBe(false);
        expect(s.progress).toBe(0);
    });

    it("exactly UNLOCK_RATIO unlocks", () => {
        const s = new SlideUnlock();
        s.start(10, 200);
        s.move(10 + 190);
        expect(s.end()).toBe(true);
    });

    it("a tap (no move) does not unlock", () => {
        const s = new SlideUnlock();
        s.start(10, 200);
        expect(s.end()).toBe(false);
    });

    it("moving back below the start clamps to 0", () => {
        const s = new SlideUnlock();
        s.start(100, 200);
        expect(s.move(20)).toBe(0);
        expect(s.progress).toBe(0);
    });

    it("moving past the end clamps to 1", () => {
        const s = new SlideUnlock();
        s.start(0, 200);
        expect(s.move(500)).toBe(1);
    });

    it("no travel never unlocks", () => {
        const s = new SlideUnlock();
        s.start(10, 0);
        expect(s.move(500)).toBe(0);
        expect(s.end()).toBe(false);
    });

    it("move before start is 0", () => {
        const s = new SlideUnlock();
        expect(s.move(500)).toBe(0);
        expect(s.end()).toBe(false);
    });

    it("cancel resets", () => {
        const s = new SlideUnlock();
        s.start(0, 200);
        s.move(200);
        s.cancel();
        expect(s.progress).toBe(0);
        expect(s.move(200)).toBe(0);
        expect(s.end()).toBe(false);
    });
});
