import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SimpleRouter } from "../js/router";
import { detailCells, TrackStatsComponent } from "../components/map/track_stats/track_stats_component";
import type { TrackDetail } from "../services/map/trackDetail";
import type { TrackPoint } from "../services/map/trackStats";

const DETAIL: TrackDetail = {
    distanceM: 4200,
    elapsedS: 3130,
    movingS: 2790,
    avgSpeedMps: 1.5,
    maxSpeedMps: 9.8 / 3.6,
    gainM: 84,
    lossM: 70,
    minAltM: 48,
    maxAltM: 112,
    pointCount: 1042,
    altitudeCount: 1042,
    startedAt: 0,
    endedAt: 3130_000,
    profile: [],
};

const T = Date.UTC(2026, 0, 2, 3, 0, 0);

const point = (seq: number, alt: number | null): TrackPoint =>
    ({ seq, t: T + seq * 1000, lat: 45 + seq * 0.0001, lon: 0, alt, acc: 5, speed: null, segment: 0 });

const TRACK = {
    id: "e1",
    type: "track",
    params: {
        name: "Tour",
        state: "done",
        startedAt: T,
        endedAt: T + 3000,
        distanceM: 33,
        elapsedS: 3,
        movingS: 3,
        pointCount: 4,
        bbox: null,
    },
};

function stubLang(locale: "fr" | "en") {
    const store: Record<string, string> = { app_lang: locale };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

/** The page on `pathname`, its notes and the points of entry e1. */
function make(pathname: string, notes: unknown[], points: TrackPoint[]) {
    vi.stubGlobal("window", { location: { pathname } });
    const listPoints = vi.fn(async () => points);
    const c = new (TrackStatsComponent as any)();
    c.env = {
        router: new SimpleRouter(),
        noteService: { getNotes: vi.fn(async () => notes) },
        trackStore: { listPoints },
    };
    c.setup();
    return { c, listPoints };
}

beforeEach(() => stubLang("fr"));
afterEach(() => vi.unstubAllGlobals());

describe("track stats routes", () => {
    it("both stats routes resolve to the stats page", () => {
        const r = new SimpleRouter();
        expect(r.getComponent("/map/track/e1/stats").component).toBe(TrackStatsComponent);
        expect(r.getComponent("/note/n1/track/e1/stats").component).toBe(TrackStatsComponent);
        expect(r.getComponent("/map/track/e1").component).not.toBe(TrackStatsComponent);
    });
});

describe("detailCells", () => {
    it("detailCells lists the eight figures in the mockup's order", () => {
        expect(detailCells(DETAIL).map((c) => c.value)).toEqual([
            "4.20 km", "0:52:10", "0:46:30", "5.4 km/h", "9.8 km/h", "+84 m / −70 m", "48 / 112 m", "1042",
        ]);
        expect(detailCells(DETAIL).map((c) => c.label)).toEqual([
            "Distance", "Durée totale", "En mouvement", "Vitesse moyenne", "Vitesse max",
            "Dénivelé + / −", "Altitude min / max", "Points",
        ]);
    });

    it("detailCells without altitude leaves out the two altitude cells", () => {
        expect(detailCells({ ...DETAIL, gainM: null, lossM: null, minAltM: null, maxAltM: null })).toHaveLength(6);
    });

    it("an unknown speed reads a dash, without unit", () => {
        const values = detailCells({ ...DETAIL, avgSpeedMps: null, maxSpeedMps: null }).map((c) => c.value);
        expect(values[3]).toBe("–");
        expect(values[4]).toBe("–");
    });
});

describe("TrackStatsComponent.load", () => {
    it("on the note route, reads the entry's points and crumbs back to its note", async () => {
        const note = { id: "n1", title: "Sortie", entries: [TRACK] };
        const { c, listPoints } = make("/note/n1/track/e1/stats", [note], [
            point(0, 100), point(1, 104), point(2, null), point(3, 110),
        ]);
        await c.load();
        expect(listPoints).toHaveBeenCalledWith("e1");
        expect(c.state.missing).toBe(false);
        expect(c.state.title).toBe("Tour");
        expect(c.state.detail.pointCount).toBe(4);
        expect(c.state.detail.gainM).toBe(10);
        expect(c.breadcrumbs().map((b: { url: string }) => b.url)).toEqual(["/", "/notes", "/note/n1"]);
        expect(c.breadcrumbs()[2].label).toBe("Sortie");
        expect(c.chart()).not.toBeNull();
        expect(c.chartLabel()).toBe("Profil d'altitude : de 100 m à 110 m sur 0.03 km");
    });

    it("on the map route, crumbs back to the maps", async () => {
        const { c } = make("/map/track/e1/stats", [{ id: "n1", title: "Sortie", entries: [TRACK] }], [point(0, 100)]);
        await c.load();
        expect(c.breadcrumbs().map((b: { url: string }) => b.url)).toEqual(["/", "/map"]);
        // a single altitude draws no profile
        expect(c.chart()).toBeNull();
    });

    it("an entry that no longer exists says so and reads no point", async () => {
        const { c, listPoints } = make("/map/track/gone/stats", [{ id: "n1", title: "Sortie", entries: [TRACK] }], []);
        await c.load();
        expect(c.state.missing).toBe(true);
        expect(listPoints).not.toHaveBeenCalled();
    });

    it("a blank track name takes the note's title", async () => {
        const blank = { ...TRACK, params: { ...TRACK.params, name: "" } };
        const { c } = make("/map/track/e1/stats", [{ id: "n1", title: "Sortie", entries: [blank] }], []);
        await c.load();
        expect(c.state.title).toBe("Sortie");
    });
});
