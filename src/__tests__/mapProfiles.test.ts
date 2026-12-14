import { describe, it, expect } from "vitest";
import { BUILTIN_PROFILES, applyPatch, cleanPatch } from "../services/map/mapProfiles";

describe("mapProfiles", () => {
    it("ships walk, bike and car", () => {
        expect(BUILTIN_PROFILES.map((p) => p.id)).toEqual(["walk", "bike", "car"]);
        const [walk, bike, car] = BUILTIN_PROFILES;
        expect(walk).toMatchObject({
            icon: "arrow", pitch: 0, align: "north", followZoom: 16, switchSpeedKmh: null,
            measures: ["speed", "heading", "altitude", "distance", "elapsed"],
            nameKey: "map.profile.name_walk", builtin: true,
        });
        expect(bike).toMatchObject({
            icon: "bike", pitch: 30, align: "heading", followZoom: 16, switchSpeedKmh: 12,
            measures: ["speed", "heading", "distance", "elapsed", "avgSpeed"],
            nameKey: "map.profile.name_bike",
        });
        expect(car).toMatchObject({
            icon: "car", pitch: 60, align: "heading", followZoom: 17, switchSpeedKmh: 25,
            measures: ["speed", "heading", "altitude", "distance", "avgSpeed"],
            nameKey: "map.profile.name_car",
        });
    });

    it("ignores invalid override fields", () => {
        expect(cleanPatch({
            pitch: 75, align: "up", icon: "rocket", followZoom: 3.5,
            measures: ["speed", "speed", "x"], switchSpeedKmh: 0,
        })).toEqual({ measures: ["speed"] });
        expect(cleanPatch("not an object")).toEqual({});
    });

    it("keeps valid fields, nulls included", () => {
        expect(cleanPatch({ pitch: 45, followZoom: null, switchSpeedKmh: 30, align: "north", icon: "boat" }))
            .toEqual({ pitch: 45, followZoom: null, switchSpeedKmh: 30, align: "north", icon: "boat" });
    });

    it("applies a patch over the built-in", () => {
        const car = applyPatch(BUILTIN_PROFILES[2], { pitch: 45 });
        expect(car.pitch).toBe(45);
        expect(car.icon).toBe("car");
    });
});
