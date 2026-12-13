import { describe, it, expect, vi } from "vitest";

// @capacitor/geolocation has no vitest alias; map_component imports it.
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: {
        requestPermissions: vi.fn(),
        watchPosition: vi.fn(),
        clearWatch: vi.fn(),
    },
}));

import { Geolocation } from "@capacitor/geolocation";
import { clearPositionWatch } from "../components/map/map_component";

describe("clearPositionWatch", () => {
    it("clears the watch by its id", async () => {
        vi.mocked(Geolocation.clearWatch).mockResolvedValueOnce(undefined);
        await clearPositionWatch("watch-1");
        expect(Geolocation.clearWatch).toHaveBeenCalledWith({ id: "watch-1" });
    });

    it("resolves when the plugin no longer knows the watch", async () => {
        // A watch whose position request was dismissed never started natively.
        vi.mocked(Geolocation.clearWatch).mockRejectedValueOnce(new Error("WatchId not found."));
        await expect(clearPositionWatch("watch-2")).resolves.toBeUndefined();
    });
});
