// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the stats page on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<h1 class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});

import { mount } from "@odoo/owl";
import { TrackStatsComponent } from "../components/map/track_stats/track_stats_component";
import { SimpleRouter } from "../js/router";
import type { TrackPoint } from "../services/map/trackStats";

const T = Date.UTC(2026, 0, 2, 3, 0, 0);

const point = (seq: number, alt: number | null): TrackPoint =>
    ({ seq, t: T + seq * 1000, lat: 45 + seq * 0.0001, lon: 0, alt, acc: 5, speed: 1.5, segment: 0 });

const NOTE = {
    id: "n1",
    title: "Sortie",
    entries: [{
        id: "e1",
        type: "track",
        params: {
            name: "Tour", state: "done", startedAt: T, endedAt: T + 3000,
            distanceM: 33, elapsedS: 3, movingS: 3, pointCount: 4, bbox: null,
        },
    }],
};

let host: HTMLElement;
let app: { destroy(): void } | null;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function mountAt(pathname: string, points: TrackPoint[]): Promise<void> {
    window.history.pushState({}, "", pathname);
    const env = {
        router: new SimpleRouter(),
        noteService: { getNotes: vi.fn(async () => [NOTE]) },
        trackStore: { listPoints: vi.fn(async () => points) },
    };
    const c: any = await mount(TrackStatsComponent as any, host, { props: {}, env } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    for (let i = 0; i < 3; i++) await flush();
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.unstubAllGlobals();
});

describe("Track statistics page", () => {
    it("renders the grid, the profile drawing and the noise note", async () => {
        await mountAt("/note/n1/track/e1/stats", [point(0, 100), point(1, 104), point(2, null), point(3, 110)]);
        expect(host.querySelector(".heading-stub")!.textContent).toBe("Tour");
        const labels = [...host.querySelectorAll(".track-stats-component__label")].map((e) => e.textContent);
        expect(labels).toHaveLength(8);
        expect(labels[5]).toBe("Dénivelé + / −");
        const svg = host.querySelector("svg.track-stats-component__svg")!;
        expect(svg.getAttribute("role")).toBe("img");
        expect(svg.getAttribute("viewBox")).toBe("0 0 334 150");
        expect(svg.getAttribute("aria-label")).toBe("Profil d'altitude : de 100 m à 110 m sur 0.03 km");
        expect(host.querySelector(".track-stats-component__line")!.getAttribute("d")).toMatch(/^M0 150 L/);
        expect(host.querySelector(".track-stats-component__no-altitude")).toBeNull();
        expect(host.querySelector(".track-stats-component__note")!.textContent).toContain("moins de 3 m");
    });

    it("says there is no altitude instead of drawing the profile", async () => {
        await mountAt("/map/track/e1/stats", [point(0, null), point(1, null)]);
        expect(host.querySelector("svg")).toBeNull();
        expect(host.querySelector(".track-stats-component__no-altitude")!.textContent)
            .toBe("Les points de cette trace n'ont pas d'altitude : ni dénivelé ni profil.");
        expect(host.querySelectorAll(".track-stats-component__label")).toHaveLength(6);
    });

    it("says the track no longer exists", async () => {
        await mountAt("/map/track/gone/stats", []);
        expect(host.querySelector(".track-stats-component__missing")!.textContent).toBe("Cette trace n'existe plus.");
        expect(host.querySelector(".track-stats-component__grid")).toBeNull();
    });
});
