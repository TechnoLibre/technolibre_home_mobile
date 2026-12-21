import { describe, it, expect, vi } from "vitest";

vi.mock("../components/map/map_view/positionIcons", () => ({
    iconImageId: (id: string) => `erplibre-icon-${id}`,
    loadIcon: vi.fn((id: string) => Promise.resolve({ icon: id })),
}));

import {
    ICON_LAYER,
    MapViewComponent,
    positionData,
} from "../components/map/map_view/map_view_component";

const POS = { lat: 46.5, lon: -71.25, acc: 8 };

function make(props: Record<string, unknown> = {}) {
    const c = new (MapViewComponent as any)();
    c.props = { lines: [], position: null, follow: false, ...props };
    c.state = { noWebgl: false, error: null };
    return c;
}

function pointOf(data: any): any {
    return data.features.find((f: any) => f.geometry.type === "Point");
}

/** Lets the resolved `loadIcon` promises run their `then`. */
function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("MapViewComponent position icon", () => {
    it("draws the dot without a heading", () => {
        expect(pointOf(positionData(POS, "car")).properties).toEqual({});
        expect(pointOf(positionData({ ...POS, heading: null }, "car")).properties).toEqual({});
    });

    it("draws the icon with a heading", () => {
        expect(pointOf(positionData({ ...POS, heading: 90 }, "car")).properties).toEqual({
            icon: "erplibre-icon-car",
            heading: 90,
        });
    });

    it("re-adds icons after a style load", async () => {
        const images = new Set<string>();
        const map = {
            addSource: vi.fn(),
            addLayer: vi.fn(),
            addImage: vi.fn((id: string, _image: unknown, _options: { pixelRatio: number }) => images.add(id)),
            hasImage: (id: string) => images.has(id),
        };
        const c = make();
        c.map = map;
        // The lines, position and camera that `sync` handles are covered elsewhere.
        c.sync = vi.fn();
        c.onStyleLoad(map);
        await flush();
        expect(map.addImage).toHaveBeenCalledTimes(7);
        for (const call of map.addImage.mock.calls) expect(call[2]).toEqual({ pixelRatio: 2 });

        // A new style drops the images: the next style.load adds them again.
        images.clear();
        c.onStyleLoad(map);
        await flush();
        expect(map.addImage).toHaveBeenCalledTimes(14);

        const icon = map.addLayer.mock.calls.map((call) => call[0]).find((l: any) => l.id === ICON_LAYER);
        expect(icon).toMatchObject({
            type: "symbol",
            source: "erplibre-position",
            layout: {
                "icon-image": ["get", "icon"],
                "icon-rotate": ["get", "heading"],
                "icon-rotation-alignment": "map",
                "icon-pitch-alignment": "map",
                "icon-allow-overlap": true,
                "icon-ignore-placement": true,
                "icon-size": 1,
            },
        });
        const dot = map.addLayer.mock.calls.map((call) => call[0]).find((l: any) => l.id === "erplibre-position-dot");
        expect(JSON.stringify(dot.filter)).toContain('["!",["has","heading"]]');
        expect(JSON.stringify(icon.filter)).toContain('["has","heading"]');
    });

    it("redraws the position when only the heading or the icon changes", () => {
        const source = { setData: vi.fn() };
        const map = { getSource: () => source };
        const c = make({ camera: { icon: "car", pitch: 60, align: "heading", followZoom: null } });
        c.syncPosition(map, { ...POS, heading: 90 });
        c.syncPosition(map, { ...POS, heading: 90 });
        expect(source.setData).toHaveBeenCalledTimes(1);
        c.syncPosition(map, { ...POS, heading: 95 });
        expect(source.setData).toHaveBeenCalledTimes(2);
        c.props = { ...c.props, camera: { icon: "bike", pitch: 30, align: "heading", followZoom: null } };
        c.syncPosition(map, { ...POS, heading: 95 });
        expect(source.setData).toHaveBeenCalledTimes(3);
    });

    it("marks the root with data-position while a position is drawn", () => {
        const source = { setData: vi.fn() };
        const map = { getSource: () => source };
        const c = make();
        const root = { dataset: {} as Record<string, string> };
        c.rootRef = { el: root };
        c.syncPosition(map, POS);
        expect(root.dataset.position).toBe("1");
        c.syncPosition(map, null);
        expect(root.dataset.position).toBeUndefined();
        expect(source.setData).toHaveBeenCalledTimes(2);
    });

    for (const event of ["rotatestart", "pitchstart", "zoomstart"]) {
        it(`ignores programmatic ${event}`, () => {
            const handlers: Record<string, (e: unknown) => void> = {};
            const map = { on: (name: string, fn: (e: unknown) => void) => { handlers[name] = fn; } };
            const onUserPan = vi.fn();
            const c = make({ onUserPan });
            c.listen(map);
            handlers[event]({ originalEvent: undefined });
            expect(onUserPan).not.toHaveBeenCalled();
            handlers[event]({ originalEvent: {} });
            expect(onUserPan).toHaveBeenCalledTimes(1);
        });
    }

    it("leaves follow on any drag", () => {
        const handlers: Record<string, (e: unknown) => void> = {};
        const map = { on: (name: string, fn: (e: unknown) => void) => { handlers[name] = fn; } };
        const onUserPan = vi.fn();
        const c = make({ onUserPan });
        c.listen(map);
        handlers.dragstart({});
        expect(onUserPan).toHaveBeenCalledTimes(1);
    });

    it("reports bearing and pitch with each frame and on the root", () => {
        const onMove = vi.fn();
        const c = make({ onMove });
        const root = { dataset: {} as Record<string, string> };
        c.rootRef = { el: root };
        const map = {
            getCenter: () => ({ lng: -71.25, lat: 46.5 }),
            getZoom: () => 16,
            getBearing: () => 89.6,
            getPitch: () => 59.7,
            getBounds: () => ({ getWest: () => -71.3, getSouth: () => 46.4, getEast: () => -71.2, getNorth: () => 46.6 }),
        };
        c.reportFrame(map);
        expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ zoom: 16, bearing: 89.6, pitch: 59.7 }));
        expect(root.dataset).toEqual({ pitch: "60", bearing: "90" });
    });
});
