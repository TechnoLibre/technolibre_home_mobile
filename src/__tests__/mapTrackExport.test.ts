import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fs, share, zip, viewFile, log } = vi.hoisted(() => ({
    fs: { rmdir: vi.fn(), mkdir: vi.fn(), copy: vi.fn(), getUri: vi.fn(), writeFile: vi.fn() },
    share: vi.fn(),
    zip: vi.fn(),
    viewFile: vi.fn(),
    /** What the fakes did, in order: « list:<id> », « write:<path> », « written:<path> », « zip ». */
    log: [] as string[],
}));
vi.mock("@capacitor/filesystem", () => ({
    Filesystem: fs,
    Directory: { Data: "DATA", Cache: "CACHE" },
    Encoding: { UTF8: "utf8" },
}));
vi.mock("@capacitor/share", () => ({ Share: { share } }));
vi.mock("../plugins/noteSharePlugin", () => ({
    NoteShare: { zip, viewFile },
    NOTE_SHARE_CANCELLED: "CANCELLED",
    NOTE_SHARE_NO_APP: "no_app",
}));

import {
    GPX_MIME,
    openTrackInMapApp,
    shareAllTracksZip,
    shareTrackFile,
    shareTrackText,
    TRACK_FILE_EXT,
} from "../services/map/trackExport";
import { trackGeoJsonFile, trackKml } from "../services/map/trackFormats";
import { trackGpx } from "../services/map/trackGpx";
import type { TrackPoint } from "../services/map/trackStats";
import type { Note, NoteEntryTrackParams } from "../models/note";

const T = Date.UTC(2026, 0, 2, 3, 0, 0);

/** `n` points one second apart from `t0`, around lat 45, lon 0. */
function points(n: number, t0 = T): TrackPoint[] {
    return Array.from({ length: n }, (_, i) => ({
        seq: i, t: t0 + i * 1000, lat: 45 + i / 1000, lon: i / 1000, alt: null, acc: 5, speed: null, segment: 0,
    }));
}

/** A note holding one track entry `entryId`. */
function trackNote(id: string, entryId: string, params: Partial<NoteEntryTrackParams>, archived = false): Note {
    const p: NoteEntryTrackParams = {
        name: "", state: "done", startedAt: 0, endedAt: 1, distanceM: 0, elapsedS: 0, movingS: 0, pointCount: 0, bbox: null,
        ...params,
    };
    return {
        id, title: `Note ${id}`, done: false, archived, pinned: false, tags: [],
        entries: [{ id: entryId, type: "track", params: p }],
    };
}

/** A store answering listPoints from `byId`, logging each call. */
function fakeStore(byId: Record<string, TrackPoint[]>) {
    return {
        listPoints: vi.fn(async (entryId: string) => {
            log.push(`list:${entryId}`);
            return byId[entryId] ?? [];
        }),
    };
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    log.length = 0;
    Object.values(fs).forEach((f) => f.mockReset());
    fs.rmdir.mockResolvedValue(undefined);
    fs.mkdir.mockResolvedValue(undefined);
    fs.writeFile.mockImplementation(async ({ path }: { path: string }) => {
        log.push(`write:${path}`);
        await new Promise((r) => setTimeout(r, 5));
        log.push(`written:${path}`);
        return { uri: "" };
    });
    fs.getUri.mockImplementation(async ({ path }: { path: string }) => ({ uri: `file:///cache/${path}` }));
    share.mockReset().mockResolvedValue({});
    viewFile.mockReset().mockResolvedValue(undefined);
    zip.mockReset().mockImplementation(async () => {
        log.push("zip");
        return { path: "/cache/share/traces-2026-01-02.zip", bytes: 10 };
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("shareTrackFile gpx", () => {
    it("shares one .gpx through the share sheet", async () => {
        const pts = points(3);
        const outcome = await shareTrackFile("e1", "Tour", "gpx", fakeStore({ e1: pts }));
        expect(outcome).toBe("shared");
        expect(fs.writeFile).toHaveBeenCalledTimes(1);
        expect(fs.writeFile.mock.calls[0][0].path).toBe("share/Tour.gpx");
        expect(fs.writeFile.mock.calls[0][0].data).toBe(trackGpx("Tour", pts));
        expect(share).toHaveBeenCalledWith({
            title: "Tour",
            files: ["file:///cache/share/Tour.gpx"],
            dialogTitle: "Exporter…",
        });
    });

    it("a track with no point shares nothing", async () => {
        expect(await shareTrackFile("e1", "Tour", "gpx", fakeStore({}))).toBe("empty");
        expect(fs.writeFile).not.toHaveBeenCalled();
        expect(share).not.toHaveBeenCalled();
    });

    it("a closed chooser is no error", async () => {
        share.mockRejectedValue(new Error("Share canceled"));
        expect(await shareTrackFile("e1", "Tour", "gpx", fakeStore({ e1: points(2) }))).toBe("cancelled");
    });
});

describe("shareTrackFile", () => {
    it("names the three formats and the GPX MIME type", () => {
        expect(TRACK_FILE_EXT).toEqual({ gpx: ".gpx", kml: ".kml", geojson: ".geojson" });
        expect(GPX_MIME).toBe("application/gpx+xml");
    });

    it("shareTrackFile kml stages <name>.kml and shares it", async () => {
        const pts = points(3);
        expect(await shareTrackFile("e1", "Tour", "kml", fakeStore({ e1: pts }))).toBe("shared");
        expect(fs.writeFile).toHaveBeenCalledWith(expect.objectContaining({ path: "share/Tour.kml" }));
        expect(fs.writeFile.mock.calls[0][0].data).toBe(trackKml("Tour", pts));
        expect(share).toHaveBeenCalledWith({
            title: "Tour",
            files: ["file:///cache/share/Tour.kml"],
            dialogTitle: "Exporter…",
        });
    });

    it("shareTrackFile geojson stages <name>.geojson", async () => {
        const pts = points(2);
        expect(await shareTrackFile("e1", "a/b", "geojson", fakeStore({ e1: pts }))).toBe("shared");
        expect(fs.writeFile.mock.calls[0][0].path).toBe("share/a_b.geojson");
        expect(fs.writeFile.mock.calls[0][0].data).toBe(trackGeoJsonFile("a/b", pts));
    });

    it("a track without point shares nothing, a closed chooser is cancelled", async () => {
        expect(await shareTrackFile("e1", "Tour", "kml", fakeStore({}))).toBe("empty");
        expect(share).not.toHaveBeenCalled();
        share.mockRejectedValue(new Error("Share canceled"));
        expect(await shareTrackFile("e1", "Tour", "geojson", fakeStore({ e1: points(2) }))).toBe("cancelled");
    });
});

describe("shareTrackText", () => {
    it("shares the text with the summary chooser title", async () => {
        expect(await shareTrackText("Tour", "Tour\nDistance : 1.00 km")).toBe("shared");
        expect(share).toHaveBeenCalledWith({
            title: "Tour",
            text: "Tour\nDistance : 1.00 km",
            dialogTitle: "Partager un résumé",
        });
    });

    it("a closed chooser is cancelled, another failure is thrown", async () => {
        share.mockRejectedValueOnce(new Error("Share canceled"));
        expect(await shareTrackText("Tour", "x")).toBe("cancelled");
        share.mockRejectedValueOnce(new Error("boom"));
        await expect(shareTrackText("Tour", "x")).rejects.toThrow("boom");
    });
});

describe("openTrackInMapApp", () => {
    it("openTrackInMapApp hands the GPX to ACTION_VIEW with application/gpx+xml", async () => {
        const pts = points(3);
        expect(await openTrackInMapApp("e1", "Tour", fakeStore({ e1: pts }))).toBe("opened");
        expect(fs.writeFile.mock.calls[0][0].path).toBe("share/Tour.gpx");
        expect(fs.writeFile.mock.calls[0][0].data).toBe(trackGpx("Tour", pts));
        expect(viewFile).toHaveBeenCalledWith({
            path: expect.stringMatching(/\/share\/Tour\.gpx$/),
            mimeType: "application/gpx+xml",
        });
        expect(viewFile.mock.calls[0][0].path).toBe("/cache/share/Tour.gpx");
    });

    it("openTrackInMapApp answers no_app when Android finds no app", async () => {
        viewFile.mockRejectedValueOnce(Object.assign(new Error("no app"), { code: "no_app" }));
        expect(await openTrackInMapApp("e1", "Tour", fakeStore({ e1: points(3) }))).toBe("no_app");
    });

    it("any other refusal is thrown", async () => {
        viewFile.mockRejectedValueOnce(new Error("outside"));
        await expect(openTrackInMapApp("e1", "Tour", fakeStore({ e1: points(3) }))).rejects.toThrow("outside");
    });

    it("openTrackInMapApp of a track without point opens nothing", async () => {
        expect(await openTrackInMapApp("e1", "Tour", fakeStore({}))).toBe("empty");
        expect(viewFile).not.toHaveBeenCalled();
        expect(fs.writeFile).not.toHaveBeenCalled();
    });
});

describe("shareAllTracksZip", () => {
    it("zips every finished track under its own name", async () => {
        const a = points(3);
        const b = points(2, T + 3_600_000);
        // The later track comes first and is archived: the zip still holds it, after the older one.
        const notes = [
            trackNote("n2", "b1", { name: "Tour", startedAt: 2000 }, true),
            trackNote("n1", "a1", { name: "Tour", startedAt: 1000 }),
            trackNote("n3", "c1", { name: "Live", state: "recording", startedAt: 1200, endedAt: null }),
            trackNote("n4", "d1", { name: "Empty", startedAt: 1500 }),
        ];
        const store = fakeStore({ a1: a, b1: b, c1: points(2) });
        const count = await shareAllTracksZip(notes, store, new Date(2026, 0, 2, 12));
        expect(count).toBe(2);
        expect(fs.writeFile.mock.calls.map((c) => c[0])).toEqual([
            { path: "share/Tour.gpx", data: trackGpx("Tour", a), directory: "CACHE", encoding: "utf8" },
            { path: "share/Tour (2).gpx", data: trackGpx("Tour", b), directory: "CACHE", encoding: "utf8" },
        ]);
        expect(store.listPoints).not.toHaveBeenCalledWith("c1");
        // One track at a time: the first file is written before the next track's points are read.
        expect(log.indexOf("written:share/Tour.gpx")).toBeLessThan(log.indexOf("list:b1"));
        expect(log.indexOf("zip")).toBeGreaterThan(log.indexOf("written:share/Tour (2).gpx"));
        expect(zip).toHaveBeenCalledTimes(1);
        expect(zip).toHaveBeenCalledWith({
            id: `tracks-gpx-${new Date(2026, 0, 2, 12).getTime()}`,
            out: "/cache/share/traces-2026-01-02.zip",
            files: [
                { path: "/cache/share/Tour.gpx", name: "Tour.gpx" },
                { path: "/cache/share/Tour (2).gpx", name: "Tour (2).gpx" },
            ],
            texts: [],
        });
        expect(share).toHaveBeenCalledWith(expect.objectContaining({
            files: ["file:///cache/share/traces-2026-01-02.zip"],
            dialogTitle: "Exporter toutes les traces",
        }));
    });

    it("no finished track zips nothing", async () => {
        const notes = [
            trackNote("n3", "c1", { name: "Live", state: "recording", endedAt: null }),
            trackNote("n4", "d1", { name: "Empty" }),
        ];
        expect(await shareAllTracksZip(notes, fakeStore({ c1: points(2) }), new Date(2026, 0, 2, 12))).toBe(0);
        expect(fs.writeFile).not.toHaveBeenCalled();
        expect(zip).not.toHaveBeenCalled();
        expect(share).not.toHaveBeenCalled();
    });
});
