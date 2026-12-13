import { describe, it, expect, vi } from "vitest";

import { MapViewComponent } from "../components/map/map_view/map_view_component";

const POS = { lat: 46.5, lon: -71.25, acc: 8 };
const line = (id: string, coords: number[][], live = false) => ({
    id,
    live,
    geojson: { type: "LineString", coordinates: coords },
});
const DONE = line("t1", [[-71.3, 46.4], [-71.2, 46.6]]);
const LIVE = line("live", [[-71.26, 46.49], [-71.25, 46.5]], true);

function fakeMap() {
    return { easeTo: vi.fn(), fitBounds: vi.fn(), getZoom: () => 12 };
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
});
