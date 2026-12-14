import { describe, expect, it } from "vitest";
import {
    HeadingSmoother,
    cardinal8,
    displayDeg,
    selectHeading,
} from "../services/map/heading";

describe("heading", () => {
    it("uses the GPS course when moving", () => {
        expect(
            selectHeading(
                {
                    speedMps: 2,
                    courseDeg: 90,
                    compassMagneticDeg: 10,
                    declinationDeg: -14,
                },
                null,
            ),
        ).toEqual({ trueDeg: 90, source: "gps" });
    });

    it("ignores the course below 1.4 m/s", () => {
        expect(
            selectHeading(
                {
                    speedMps: 1.3,
                    courseDeg: 90,
                    compassMagneticDeg: 10,
                    declinationDeg: -14,
                },
                null,
            ),
        ).toEqual({ trueDeg: 356, source: "compass" });
    });

    it("uses the magnetic value when the declination is unknown", () => {
        expect(
            selectHeading(
                {
                    speedMps: null,
                    courseDeg: null,
                    compassMagneticDeg: 10,
                    declinationDeg: null,
                },
                null,
            ),
        ).toEqual({ trueDeg: 10, source: "compass" });
    });

    it("keeps the last heading, then none", () => {
        const none = {
            speedMps: null,
            courseDeg: null,
            compassMagneticDeg: null,
            declinationDeg: null,
        };
        expect(selectHeading(none, 42)).toEqual({
            trueDeg: 42,
            source: "last",
        });
        expect(selectHeading(none, null)).toEqual({
            trueDeg: null,
            source: "none",
        });
    });

    it("displays magnetic north", () => {
        expect(displayDeg(356, -14, "magnetic")).toBe(10);
        expect(displayDeg(356, -14, "true")).toBe(356);
        expect(displayDeg(356, null, "magnetic")).toBe(356);
    });

    it("names the 8 directions", () => {
        expect(cardinal8(0)).toBe("N");
        expect(cardinal8(22.4)).toBe("N");
        expect(cardinal8(22.6)).toBe("NE");
        expect(cardinal8(359)).toBe("N");
        expect(cardinal8(225)).toBe("SW");
    });

    it("smooths across north", () => {
        const a = new HeadingSmoother(1000);
        expect(a.push(350, 0)).toBeCloseTo(350, 6);
        const v = a.push(10, 100000);
        expect(Math.abs(v - 10)).toBeLessThan(0.5);

        const b = new HeadingSmoother(1000);
        b.push(350, 0);
        const w = b.push(10, 1);
        expect(w).toBeGreaterThanOrEqual(349);
        expect(w).toBeLessThanOrEqual(351);
    });

    it("does not move when dt is not positive, and resets", () => {
        const s = new HeadingSmoother(1000);
        s.push(90, 100);
        expect(s.push(180, 100)).toBeCloseTo(90, 6);
        s.reset();
        expect(s.push(180, 0)).toBeCloseTo(180, 6);
    });
});
