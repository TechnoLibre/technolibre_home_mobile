import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockIsAvailable, mockStart, mockStop, mockDeclination } = vi.hoisted(() => ({
    mockIsAvailable: vi.fn(),
    mockStart: vi.fn(),
    mockStop: vi.fn(),
    mockDeclination: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
    registerPlugin: () => ({
        isAvailable: mockIsAvailable,
        start: mockStart,
        stop: mockStop,
        declination: mockDeclination,
    }),
}));

import { Compass } from "../plugins/compassPlugin";

describe("Compass TS bridge", () => {
    beforeEach(() => {
        mockIsAvailable.mockReset();
        mockStart.mockReset();
        mockStop.mockReset();
        mockDeclination.mockReset();
    });

    it("forwards start, stop and declination", async () => {
        mockStart.mockResolvedValue(undefined);
        mockStop.mockResolvedValue(undefined);
        mockDeclination.mockResolvedValue({ declinationDeg: -3.5 });
        await Compass.start();
        await Compass.stop();
        const position = { lat: 10, lon: 20, alt: 0, timeMs: 1_700_000_000_000 };
        const r = await Compass.declination(position);
        expect(mockStart).toHaveBeenCalledTimes(1);
        expect(mockStop).toHaveBeenCalledTimes(1);
        expect(mockDeclination).toHaveBeenCalledWith(position);
        expect(r.declinationDeg).toBe(-3.5);
    });

    it("isAvailable returns whether a rotation sensor exists", async () => {
        mockIsAvailable.mockResolvedValue({ available: false });
        expect((await Compass.isAvailable()).available).toBe(false);
    });
});
