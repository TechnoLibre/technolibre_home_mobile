import { describe, expect, it } from "vitest";
import {
    DASHBOARD_MEASURES,
    NO_VALUE,
    compassWarning,
    dashboardMeasureIds,
    maxSpeedMps,
    measureCells,
    shownSpeedMps,
    type MeasureCell,
    type MeasureInput,
} from "../services/map/measures";
import type { MeasureId } from "../services/map/mapProfiles";
import type { TrackPoint, TrackStats } from "../services/map/trackStats";

function input(partial: Partial<MeasureInput> = {}): MeasureInput {
    return {
        speedMps: null,
        headingDeg: null,
        altitudeM: null,
        trip: null,
        ...partial,
    };
}

function stats(partial: Partial<TrackStats> = {}): TrackStats {
    return {
        distanceM: 0,
        elapsedS: 0,
        movingS: 0,
        avgSpeedMps: null,
        paceSPerKm: null,
        bbox: null,
        startedAt: null,
        endedAt: null,
        ...partial,
    };
}

function byId(cells: MeasureCell[]): Record<string, MeasureCell> {
    return Object.fromEntries(cells.map((c) => [c.id, c]));
}

function points(speeds: (number | null)[], acc = 5): TrackPoint[] {
    return speeds.map((speed, i) => ({
        seq: i + 1,
        t: 1_000 * i,
        lat: 0,
        lon: 0,
        alt: null,
        acc,
        speed,
        segment: 0,
    }));
}

const WALK: MeasureId[] = ["speed", "heading", "altitude", "distance", "elapsed"];

describe("measureCells", () => {
    it("keeps the profile's order", () => {
        const cells = measureCells(
            ["heading", "speed", "altitude"],
            input({ speedMps: 1, headingDeg: 10, altitudeM: 5 }),
        );
        expect(cells.map((c) => c.id)).toEqual(["heading", "speed", "altitude"]);
    });

    it("formats speed, heading and altitude", () => {
        const cells = measureCells(
            ["speed", "heading", "altitude"],
            input({ speedMps: 10, headingDeg: 123.4, altitudeM: 99.6 }),
        );
        const c = byId(cells);
        expect(c.speed).toMatchObject({ value: "36", unit: "km/h" });
        expect(c.heading).toMatchObject({
            value: "123°",
            unit: "",
            cardinal: "SE",
            headingDeg: 123,
        });
        expect(c.altitude).toMatchObject({ value: "100", unit: "m" });
        expect(c.speed.cardinal).toBeNull();
        expect(c.speed.headingDeg).toBeNull();
        for (const cell of cells) {
            expect(cell.labelKey).toBe(`map.measure.${cell.id}`);
        }
    });

    it("rounds 359.6° to 0° N", () => {
        const [cell] = measureCells(["heading"], input({ headingDeg: 359.6 }));
        expect(cell).toMatchObject({ value: "0°", cardinal: "N", headingDeg: 0 });
    });

    it("shows — for unknown values", () => {
        const cells = measureCells(["speed", "heading", "altitude"], input());
        for (const cell of cells) {
            expect(cell.value).toBe(NO_VALUE);
        }
        expect(NO_VALUE).toBe("—");
        const c = byId(cells);
        expect(c.speed.unit).toBe("km/h");
        expect(c.altitude.unit).toBe("m");
        expect(c.heading.cardinal).toBeNull();
        expect(c.heading.headingDeg).toBeNull();
    });

    it("leaves the trip measures out without a recording", () => {
        const cells = measureCells(WALK, input({ speedMps: 1, trip: null }));
        expect(cells.map((c) => c.id)).toEqual(["speed", "heading", "altitude"]);
    });

    it("formats the trip measures", () => {
        const ids: MeasureId[] = ["distance", "elapsed", "moving", "avgSpeed", "maxSpeed"];
        const trip = {
            stats: stats({
                distanceM: 12345,
                elapsedS: 3725,
                movingS: 3600,
                avgSpeedMps: 3.43,
            }),
            maxSpeedMps: 8.33,
        };
        const c = byId(measureCells(ids, input({ trip })));
        expect(c.distance).toMatchObject({ value: "12.35", unit: "km" });
        expect(c.elapsed).toMatchObject({ value: "1:02:05", unit: "" });
        expect(c.moving).toMatchObject({ value: "1:00:00", unit: "" });
        expect(c.avgSpeed).toMatchObject({ value: "12.3", unit: "km/h" });
        expect(c.maxSpeed).toMatchObject({ value: "30.0", unit: "km/h" });

        const unknown = byId(
            measureCells(ids, input({
                trip: { stats: stats({ avgSpeedMps: null }), maxSpeedMps: null },
            })),
        );
        expect(unknown.avgSpeed).toMatchObject({ value: NO_VALUE, unit: "km/h" });
        expect(unknown.maxSpeed).toMatchObject({ value: NO_VALUE, unit: "km/h" });
    });
});

describe("dashboardMeasureIds", () => {
    it("puts the profile's measures first on the dashboard", () => {
        expect(
            dashboardMeasureIds(["speed", "heading", "distance", "elapsed", "avgSpeed"]),
        ).toEqual([
            "speed", "distance", "elapsed", "avgSpeed",
            "altitude", "moving", "maxSpeed",
        ]);
        expect(dashboardMeasureIds(["heading"])).toEqual([...DASHBOARD_MEASURES]);
        expect(dashboardMeasureIds([])).toEqual([...DASHBOARD_MEASURES]);
        expect(DASHBOARD_MEASURES).not.toContain("heading");
    });
});

describe("shownSpeedMps", () => {
    it("shows 0 once a speed was seen", () => {
        expect(shownSpeedMps(null, false)).toBeNull();
        expect(shownSpeedMps(null, true)).toBe(0);
        expect(shownSpeedMps(3, false)).toBe(3);
    });
});

describe("maxSpeedMps", () => {
    it("top speed ignores spikes and bad points", () => {
        expect(maxSpeedMps(points([10, 10, 80, 10, 12]))).toBe(12);

        const noisy = [
            ...points([10, 10, 80, 10, 12]),
            ...points([200]).map((p) => ({ ...p, seq: 6 })),
            ...points([60], 100).map((p) => ({ ...p, seq: 7 })),
        ];
        expect(maxSpeedMps(noisy)).toBe(12);

        expect(maxSpeedMps(points([10, null, 10, 80, 10, 12]))).toBe(12);
        expect(maxSpeedMps(points([10, null, 12]))).toBeNull();
    });

    it("never counts an implausible speed nor an imprecise point", () => {
        // Three in a row would win the median if they counted.
        expect(maxSpeedMps(points([95, 95, 95, 10, 10, 10]))).toBe(10);
        expect(maxSpeedMps(points([90, 90, 90]))).toBe(90);
        expect(maxSpeedMps(points([30, 30, 30], 51))).toBeNull();
        expect(maxSpeedMps(points([30, 30, 30], 50))).toBe(30);
        expect(maxSpeedMps(points([-1, -1, -1, 2, 2, 2]))).toBe(2);
        expect(maxSpeedMps(points([NaN, Infinity, 4, 4, 4]))).toBe(4);
    });

    it("reads the points in seq order", () => {
        // In seq order: 10, 10, 80, 10, 12 -> 12. Read in array order
        // (80, 10, 10, 10, 12) every window's median would be 10.
        const sorted = points([10, 10, 80, 10, 12]);
        const shuffled = [sorted[2], sorted[0], sorted[1], sorted[3], sorted[4]];
        expect(maxSpeedMps(shuffled)).toBe(12);
        expect(shuffled[0].seq).toBe(3);
    });
});

describe("compassWarning", () => {
    it("warns of a weak compass only when it gives the heading", () => {
        expect(compassWarning("low", "compass")).toBe(true);
        expect(compassWarning("unreliable", "compass")).toBe(true);
        expect(compassWarning("medium", "compass")).toBe(false);
        expect(compassWarning("unknown", "compass")).toBe(false);
        expect(compassWarning("low", "gps")).toBe(false);
        expect(compassWarning(null, "compass")).toBe(false);
    });
});
