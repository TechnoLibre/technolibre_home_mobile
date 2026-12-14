import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fs, share, zip, log } = vi.hoisted(() => ({
    fs: { rmdir: vi.fn(), mkdir: vi.fn(), copy: vi.fn(), getUri: vi.fn(), writeFile: vi.fn() },
    share: vi.fn(),
    zip: vi.fn(),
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
    NoteShare: { zip },
    NOTE_SHARE_CANCELLED: "CANCELLED",
}));

import { shareAllTracksZip, shareTrackGpx } from "../services/map/trackExport";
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
    zip.mockReset().mockImplementation(async () => {
        log.push("zip");
        return { path: "/cache/share/traces-2026-01-02.zip", bytes: 10 };
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("shareTrackGpx", () => {
    it("shares one .gpx through the share sheet", async () => {
        const pts = points(3);
        const outcome = await shareTrackGpx("e1", "Tour", fakeStore({ e1: pts }));
        expect(outcome).toBe("shared");
        expect(fs.writeFile).toHaveBeenCalledTimes(1);
        expect(fs.writeFile.mock.calls[0][0].path).toBe("share/Tour.gpx");
        expect(fs.writeFile.mock.calls[0][0].data).toBe(trackGpx("Tour", pts));
        expect(share).toHaveBeenCalledWith({
            title: "Tour",
            files: ["file:///cache/share/Tour.gpx"],
            dialogTitle: "Exporter en GPX",
        });
    });

    it("a track with no point shares nothing", async () => {
        expect(await shareTrackGpx("e1", "Tour", fakeStore({}))).toBe("empty");
        expect(fs.writeFile).not.toHaveBeenCalled();
        expect(share).not.toHaveBeenCalled();
    });

    it("a closed chooser is no error", async () => {
        share.mockRejectedValue(new Error("Share canceled"));
        expect(await shareTrackGpx("e1", "Tour", fakeStore({ e1: points(2) }))).toBe("cancelled");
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
