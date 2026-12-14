import { describe, it, expect, vi } from "vitest";

import { MapViewComponent, isFatalMapError } from "../components/map/map_view/map_view_component";

/** A component without Owl mounting, with the state `setup` would give it. */
function make() {
    const c = new (MapViewComponent as any)();
    c.props = { lines: [], position: null, follow: false };
    c.state = { noWebgl: false, error: null };
    return c;
}

describe("isFatalMapError", () => {
    it("never counts a single tile, before or after the style loads", () => {
        const e = { error: new Error("Not Found (404)"), tile: {}, sourceId: "base" };
        expect(isFatalMapError(e, false)).toBe(false);
        expect(isFatalMapError(e, true)).toBe(false);
    });

    it("counts any other error before the style has loaded", () => {
        expect(isFatalMapError({ error: new Error("style") }, false)).toBe(true);
    });

    it("counts a style source failing outside any tile", () => {
        expect(isFatalMapError({ error: new Error("tilejson"), sourceId: "base" }, true)).toBe(true);
    });

    it("ignores the view's own sources, sprites and glyphs once the style is shown", () => {
        expect(isFatalMapError({ error: new Error("data"), sourceId: "erplibre-line-1" }, true)).toBe(false);
        expect(isFatalMapError({ error: new Error("sprite") }, true)).toBe(false);
    });
});

describe("MapViewComponent errors", () => {
    it("shows a failure to create the map in the frame", async () => {
        const c = make();
        c.createMap = vi.fn().mockRejectedValue(new Error("Failed to initialize WebGL"));
        await c.start();
        expect(c.state.error).toBe("Failed to initialize WebGL");
    });

    it("shows nothing once unmounted", async () => {
        const c = make();
        c.destroyed = true;
        c.createMap = vi.fn().mockRejectedValue(new Error("late"));
        await c.start();
        expect(c.state.error).toBeNull();
    });

    it("shows a fatal error event and keeps quiet on a missing tile", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const c = make();
        c.overlaysReady = true;
        c.onMapError({ error: new Error("Not Found (404)"), tile: {}, sourceId: "base" });
        expect(c.state.error).toBeNull();

        c.overlaysReady = false;
        c.onMapError({ error: new Error("Forbidden (403)") });
        expect(c.state.error).toBe("Forbidden (403)");
        warn.mockRestore();
    });

    it("shows an empty detail for an error without a message", () => {
        const c = make();
        c.onMapError({});
        expect(c.state.error).toBe("");
    });

    it("clears the error when a style loads", () => {
        const c = make();
        c.state.error = "Forbidden (403)";
        const map = { addSource: vi.fn(), addLayer: vi.fn(), addImage: vi.fn(), hasImage: () => false };
        c.onStyleLoad(map);
        expect(c.state.error).toBeNull();
        expect(c.overlaysReady).toBe(true);
        expect(map.addSource).toHaveBeenCalledTimes(1);
    });
});
