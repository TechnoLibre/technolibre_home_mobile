import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TrackDetail } from "../services/map/trackDetail";
import {
    KML_NAMESPACE,
    osmLink,
    trackCoordinatesText,
    trackGeoJsonFile,
    trackKml,
    trackShareText,
} from "../services/map/trackFormats";
import { haversineM } from "../services/map/trackStats";
import type { TrackPoint } from "../services/map/trackStats";

const T = Date.UTC(2026, 0, 2, 3, 0, 0);

const point = (seq: number, t: number, lat: number, lon: number, alt: number | null, segment: number): TrackPoint =>
    ({ seq, t, lat, lon, alt, acc: 5, speed: null, segment });

/** The fixture of mapTrackGpx.test.ts: two points in segment 0, one in segment 1. */
const POINTS: TrackPoint[] = [
    point(0, T, 45, 0, 100.5, 0),
    point(1, T + 1000, 45.001, 0.001, null, 0),
    point(2, T + 60000, 45.01, 0.01, 101, 1),
];

/** A point of segment 0, `seq` seconds after T, without altitude. */
const pt = (seq: number, lat: number, lon: number): TrackPoint => point(seq, T + seq * 1000, lat, lon, null, 0);

const DETAIL: TrackDetail = {
    distanceM: 4200,
    elapsedS: 3130,
    movingS: 2790,
    avgSpeedMps: 1.5,
    maxSpeedMps: 3,
    gainM: 84,
    lossM: 70,
    minAltM: 100,
    maxAltM: 160,
    pointCount: 900,
    altitudeCount: 900,
    startedAt: T,
    endedAt: T + 3_130_000,
    profile: [],
};

let lang = "fr";

beforeEach(() => {
    lang = "fr";
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? lang : null),
        setItem: () => {},
        removeItem: () => {},
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("trackKml", () => {
    it("trackKml writes KML 2.2, a LineString per piece, a Point for a one-point piece", () => {
        expect(KML_NAMESPACE).toBe("http://www.opengis.net/kml/2.2");
        expect(trackKml("Tour", POINTS)).toBe(
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            + '<kml xmlns="http://www.opengis.net/kml/2.2">\n'
            + "  <Document>\n"
            + "    <name>Tour</name>\n"
            + "    <Placemark>\n"
            + "      <name>Tour</name>\n"
            + "      <TimeSpan><begin>2026-01-02T03:00:00.000Z</begin><end>2026-01-02T03:01:00.000Z</end></TimeSpan>\n"
            + "      <MultiGeometry>\n"
            + "        <LineString><coordinates>0,45,100.5 0.001,45.001</coordinates></LineString>\n"
            + "        <Point><coordinates>0.01,45.01,101</coordinates></Point>\n"
            + "      </MultiGeometry>\n"
            + "    </Placemark>\n"
            + "  </Document>\n"
            + "</kml>\n");
        expect(trackKml("a<b", [])).toContain("<name>a&lt;b</name>");
    });

    it("writes no TimeSpan without a point", () => {
        expect(trackKml("Tour", [])).not.toContain("TimeSpan");
    });
});

describe("trackGeoJsonFile", () => {
    it("trackGeoJsonFile: one Feature, LineString for one drawn piece, properties name/dates/distance", () => {
        const text = trackGeoJsonFile("Tour", POINTS);
        expect(text.startsWith('{\n  "type": "FeatureCollection"')).toBe(true);
        expect(text.endsWith("}\n")).toBe(true);
        expect(JSON.parse(text)).toEqual({
            type: "FeatureCollection",
            features: [{
                type: "Feature",
                properties: {
                    name: "Tour", startedAt: "2026-01-02T03:00:00.000Z", endedAt: "2026-01-02T03:01:00.000Z",
                    distanceM: Math.round(haversineM(POINTS[0], POINTS[1])),
                },
                geometry: { type: "LineString", coordinates: [[0, 45, 100.5], [0.001, 45.001]] },
            }],
        });
    });

    it("trackGeoJsonFile: two drawn pieces make a MultiLineString", () => {
        const points = [
            point(0, T, 45, 0, null, 0),
            point(1, T + 1000, 45.001, 0.001, 102, 0),
            point(2, T + 60000, 45.01, 0.01, null, 1),
            point(3, T + 61000, 45.011, 0.011, null, 1),
        ];
        const geometry = JSON.parse(trackGeoJsonFile("Tour", points)).features[0].geometry;
        expect(geometry).toEqual({
            type: "MultiLineString",
            coordinates: [
                [[0, 45], [0.001, 45.001, 102]],
                [[0.01, 45.01], [0.011, 45.011]],
            ],
        });
    });

    it("trackGeoJsonFile: a single point is a Point", () => {
        const feature = JSON.parse(trackGeoJsonFile("Tour", [POINTS[0]])).features[0];
        expect(feature.geometry).toEqual({ type: "Point", coordinates: [0, 45, 100.5] });
        expect(feature.properties.distanceM).toBe(0);
    });

    it("trackGeoJsonFile: no point gives a null geometry and null dates", () => {
        const feature = JSON.parse(trackGeoJsonFile("Tour", [])).features[0];
        expect(feature.geometry).toBeNull();
        expect(feature.properties).toEqual({ name: "Tour", startedAt: null, endedAt: null, distanceM: 0 });
    });
});

describe("trackCoordinatesText", () => {
    it("osmLink writes the OpenStreetMap link with 5 decimals", () => {
        expect(osmLink(45.1, 0.6)).toBe(
            "https://www.openstreetmap.org/?mlat=45.10000&mlon=0.60000#map=17/45.10000/0.60000");
    });

    it("trackCoordinatesText: start and end, 5 decimals, OpenStreetMap link (fr)", () => {
        expect(trackCoordinatesText([pt(0, 45.123456, 0.654321), pt(1, 45.1, 0.6)])).toBe(
            "Départ : 45.12346, 0.65432 — https://www.openstreetmap.org/?mlat=45.12346&mlon=0.65432#map=17/45.12346/0.65432\n"
            + "Arrivée : 45.10000, 0.60000 — https://www.openstreetmap.org/?mlat=45.10000&mlon=0.60000#map=17/45.10000/0.60000");
        expect(trackCoordinatesText([])).toBeNull();
    });

    it("takes the first and last point by seq, not by array order", () => {
        lang = "en";
        expect(trackCoordinatesText([pt(1, 45.1, 0.6), pt(0, 45.2, 0.7)])).toBe(
            "Start: 45.20000, 0.70000 — https://www.openstreetmap.org/?mlat=45.20000&mlon=0.70000#map=17/45.20000/0.70000\n"
            + "End: 45.10000, 0.60000 — https://www.openstreetmap.org/?mlat=45.10000&mlon=0.60000#map=17/45.10000/0.60000");
    });
});

describe("trackShareText", () => {
    it("trackShareText fr and en", () => {
        expect(trackShareText("Tour", "2 janv. 2026", DETAIL)).toBe(
            "Tour\n2 janv. 2026\nDistance : 4.20 km\nDurée : 0:52:10 (en mouvement 0:46:30)\n"
            + "Vitesse moyenne : 5.4 km/h\nDénivelé : +84 m / −70 m");
        lang = "en";
        expect(trackShareText("Tour", "Jan 2, 2026", DETAIL)).toBe(
            "Tour\nJan 2, 2026\nDistance: 4.20 km\nDuration: 0:52:10 (moving 0:46:30)\n"
            + "Average speed: 5.4 km/h\nElevation: +84 m / −70 m");
    });

    it("trackShareText leaves out the speed and elevation lines it cannot know", () => {
        expect(trackShareText("Tour", "d", { ...DETAIL, avgSpeedMps: null, gainM: null, lossM: null }).split("\n"))
            .toHaveLength(4);
    });
});
