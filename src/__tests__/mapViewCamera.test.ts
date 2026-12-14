import { describe, it, expect, vi } from "vitest";

import { MapViewComponent } from "../components/map/map_view/map_view_component";

const POS = { lat: 46.5, lon: -71.25, acc: 8 };
const line = (id: string, coords: number[][], live = false) => ({
    id,
    live,
    geojson: { type: "LineString", coordinates: coords },
});
const CAR = { icon: "car", pitch: 60, align: "heading", followZoom: null };
const WALK = { icon: "arrow", pitch: 0, align: "north", followZoom: null };
const DONE = line("t1", [[-71.3, 46.4], [-71.2, 46.6]]);
const LIVE = line("live", [[-71.26, 46.49], [-71.25, 46.5]], true);

function fakeMap(zoom = 12) {
    return {
        easeTo: vi.fn(),
        fitBounds: vi.fn(),
        resetNorth: vi.fn(),
        getZoom: () => zoom,
        getBearing: () => 0,
        getPitch: () => 0,
    };
}

/** A component without Owl mounting; `syncCamera` only reads props and the map. */
function make(props: Record<string, unknown>) {
    const c = new (MapViewComponent as any)();
    c.props = props;
    return c;
}

describe("MapViewComponent camera", () => {
    it("fits the lines when the set of line ids changes without follow", () => {
        const map = fakeMap();
        const c = make({ follow: false, position: null, lines: [DONE] });
        c.syncCamera(map);
        c.syncCamera(map);
        expect(map.fitBounds).toHaveBeenCalledTimes(1);

        c.props = { ...c.props, lines: [DONE, LIVE] };
        c.syncCamera(map);
        expect(map.fitBounds).toHaveBeenCalledTimes(2);
    });

    it("eases to each new position while following, without fitting", () => {
        const map = fakeMap();
        const c = make({ follow: true, position: POS, lines: [DONE] });
        c.syncCamera(map);
        c.syncCamera(map);
        c.props = { ...c.props, position: { ...POS, lat: 46.51 } };
        c.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledTimes(2);
        expect(map.fitBounds).not.toHaveBeenCalled();
    });

    it("does not fit when follow ends on the same lines it was following", () => {
        const map = fakeMap();
        const c = make({ follow: true, position: POS, lines: [DONE] });
        c.syncCamera(map);
        // A live line appears while following, at the same position.
        c.props = { ...c.props, lines: [DONE, LIVE] };
        c.syncCamera(map);
        // The user drags: the parent turns follow off.
        c.props = { ...c.props, follow: false };
        c.syncCamera(map);
        expect(map.fitBounds).not.toHaveBeenCalled();
    });

    it("fits when the lines change after follow has ended", () => {
        const map = fakeMap();
        const c = make({ follow: true, position: POS, lines: [DONE] });
        c.syncCamera(map);
        c.props = { ...c.props, follow: false };
        c.syncCamera(map);
        c.props = { ...c.props, lines: [DONE, LIVE] };
        c.syncCamera(map);
        expect(map.fitBounds).toHaveBeenCalledTimes(1);
    });

    it("tilts and turns to the heading when following", () => {
        const map = fakeMap();
        const camera = { ...CAR, followZoom: 17 };
        const c = make({ follow: true, position: { ...POS, heading: 90 }, lines: [], camera });
        c.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledWith(expect.objectContaining({
            center: [POS.lon, POS.lat], zoom: 17, pitch: 60, bearing: 90,
        }));
    });

    it("stays north for a north-aligned profile", () => {
        const map = fakeMap();
        const c = make({ follow: true, position: { ...POS, heading: 90 }, lines: [], camera: WALK });
        c.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledWith(expect.objectContaining({ pitch: 0, bearing: 0 }));
    });

    it("keeps today's camera without a camera prop", () => {
        const map = fakeMap();
        const c = make({ follow: true, position: { ...POS, heading: 90 }, lines: [] });
        c.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledWith(expect.objectContaining({ zoom: 16, pitch: 0, bearing: 0 }));
    });

    it("reaches the profile's follow zoom", () => {
        const map = fakeMap();
        const c = make({ follow: true, position: POS, lines: [], camera: { ...WALK, followZoom: 18 } });
        c.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledWith(expect.objectContaining({ zoom: 18 }));
    });

    it("sets the profile's follow zoom exactly, below the current zoom too", () => {
        const map = fakeMap(16);
        const c = make({ follow: true, position: POS, lines: [], camera: { ...CAR, followZoom: 14 } });
        c.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledWith(expect.objectContaining({ zoom: 14 }));
    });

    it("keeps the current zoom for a profile without a follow zoom", () => {
        const map = fakeMap(12);
        const c = make({ follow: true, position: POS, lines: [], camera: WALK });
        c.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledWith(expect.objectContaining({ zoom: 12 }));
    });

    it("zooms in to at least 16 without a camera prop, never out", () => {
        const low = fakeMap(12);
        make({ follow: true, position: POS, lines: [] }).syncCamera(low);
        expect(low.easeTo).toHaveBeenCalledWith(expect.objectContaining({ zoom: 16 }));
        const high = fakeMap(18);
        make({ follow: true, position: POS, lines: [] }).syncCamera(high);
        expect(high.easeTo).toHaveBeenCalledWith(expect.objectContaining({ zoom: 18 }));
    });

    it("eases again when only the heading changes", () => {
        const map = fakeMap();
        const c = make({ follow: true, position: { ...POS, heading: 90 }, lines: [], camera: CAR });
        c.syncCamera(map);
        c.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledTimes(1);
        c.props = { ...c.props, position: { ...POS, heading: 120 } };
        c.syncCamera(map);
        expect(map.easeTo).toHaveBeenCalledTimes(2);
        expect(map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: 120 }));
    });

    it("does not touch bearing or pitch when not following", () => {
        // fitBounds turns the map north unless told the bearing to keep.
        const map = { ...fakeMap(), getBearing: () => 37 };
        const c = make({ follow: false, position: { ...POS, heading: 90 }, lines: [DONE], camera: CAR });
        c.syncCamera(map);
        expect(map.easeTo).not.toHaveBeenCalled();
        expect(map.resetNorth).not.toHaveBeenCalled();
        expect(map.fitBounds).toHaveBeenCalledTimes(1);
        const options = map.fitBounds.mock.calls[0][1];
        expect(options).not.toHaveProperty("pitch");
        expect(options).toHaveProperty("bearing", 37);
    });

    it("northRequest resets the bearing once", () => {
        const map = fakeMap();
        const c = make({ follow: false, position: POS, lines: [], camera: CAR, northRequest: 3 });
        c.syncCamera(map);
        expect(map.resetNorth).not.toHaveBeenCalled();
        c.props = { ...c.props, northRequest: 4 };
        c.syncCamera(map);
        c.syncCamera(map);
        expect(map.resetNorth).toHaveBeenCalledTimes(1);
    });

    it("holds north after a northRequest while following, until align changes", () => {
        const map = fakeMap();
        const c = make({
            follow: true, position: { ...POS, heading: 90 }, lines: [], camera: CAR, northRequest: 0,
        });
        c.syncCamera(map);
        c.props = { ...c.props, northRequest: 1, position: { ...POS, heading: 100 } };
        c.syncCamera(map);
        expect(map.resetNorth).toHaveBeenCalledTimes(1);
        expect(map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: 0, pitch: 60 }));

        c.props = { ...c.props, camera: { ...CAR, align: "north" } };
        c.syncCamera(map);
        c.props = { ...c.props, camera: CAR, position: { ...POS, heading: 110 } };
        c.syncCamera(map);
        expect(map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: 110 }));
    });

    it("releases the north hold when follow ends", () => {
        const map = fakeMap();
        const c = make({
            follow: true, position: { ...POS, heading: 90 }, lines: [], camera: CAR, northRequest: 0,
        });
        c.syncCamera(map);
        c.props = { ...c.props, northRequest: 1 };
        c.syncCamera(map);
        c.props = { ...c.props, follow: false };
        c.syncCamera(map);
        c.props = { ...c.props, follow: true, position: { ...POS, heading: 95 } };
        c.syncCamera(map);
        expect(map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: 95 }));
    });
});
