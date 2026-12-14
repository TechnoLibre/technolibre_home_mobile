import { describe, expect, it } from "vitest";

import { gpxFileNames, trackGpx } from "../services/map/trackGpx";
import type { TrackPoint } from "../services/map/trackStats";

const T = Date.UTC(2026, 0, 2, 3, 0, 0);

const point = (seq: number, t: number, lat: number, lon: number, alt: number | null, segment: number): TrackPoint =>
    ({ seq, t, lat, lon, alt, acc: 5, speed: null, segment });

const POINTS: TrackPoint[] = [
    point(0, T, 45, 0, 100.5, 0),
    point(1, T + 1000, 45.001, 0.001, null, 0),
    point(2, T + 60000, 45.01, 0.01, 101, 1),
];

const HEADER = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<gpx version="1.1" creator="ERPLibre" xmlns="http://www.topografix.com/GPX/1/1">\n';

describe("trackGpx", () => {
    it("writes GPX 1.1, one trkseg per segment, ele only when known", () => {
        expect(trackGpx("Tour", POINTS)).toBe(
            HEADER
            + "  <metadata>\n"
            + "    <name>Tour</name>\n"
            + "    <time>2026-01-02T03:00:00.000Z</time>\n"
            + "  </metadata>\n"
            + "  <trk>\n"
            + "    <name>Tour</name>\n"
            + "    <trkseg>\n"
            + '      <trkpt lat="45" lon="0"><ele>100.5</ele><time>2026-01-02T03:00:00.000Z</time></trkpt>\n'
            + '      <trkpt lat="45.001" lon="0.001"><time>2026-01-02T03:00:01.000Z</time></trkpt>\n'
            + "    </trkseg>\n"
            + "    <trkseg>\n"
            + '      <trkpt lat="45.01" lon="0.01"><ele>101</ele><time>2026-01-02T03:01:00.000Z</time></trkpt>\n'
            + "    </trkseg>\n"
            + "  </trk>\n"
            + "</gpx>\n",
        );
    });

    it("escapes the five XML characters", () => {
        const gpx = trackGpx(`a&b<c>"d'e`, POINTS);
        const names = gpx.match(/<name>[^<]*<\/name>/g);
        expect(names).toEqual([
            "<name>a&amp;b&lt;c&gt;&quot;d&apos;e</name>",
            "<name>a&amp;b&lt;c&gt;&quot;d&apos;e</name>",
        ]);
    });

    it("writes no time and no trkseg without points", () => {
        expect(trackGpx("Tour", [])).toBe(
            HEADER
            + "  <metadata>\n"
            + "    <name>Tour</name>\n"
            + "  </metadata>\n"
            + "  <trk>\n"
            + "    <name>Tour</name>\n"
            + "  </trk>\n"
            + "</gpx>\n",
        );
    });

    it("writes 100 000 points", () => {
        const many: TrackPoint[] = [];
        for (let i = 0; i < 100_000; i++) many.push(point(i, T + i * 1000, 45 + i / 1e6, i / 1e6, 100, 0));
        let gpx = "";
        expect(() => { gpx = trackGpx("Tour", many); }).not.toThrow();
        expect(gpx.match(/<trkpt /g)!.length).toBe(100_000);
    });

    it("names files after the tracks, unique, ending in .gpx", () => {
        expect(gpxFileNames(["Tour", "tour", "a/b: c"])).toEqual(["Tour.gpx", "tour (2).gpx", "a_b_ c.gpx"]);
    });
});
