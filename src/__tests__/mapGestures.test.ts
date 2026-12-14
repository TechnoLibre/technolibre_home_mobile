import { describe, it, expect } from "vitest";
import {
    GestureRecognizer,
    type Gesture,
    type GestureEvent,
} from "../services/map/gestures";

type T = { id: number; x: number; y: number };

function ev(type: GestureEvent["type"], touches: T[], tMs: number): GestureEvent {
    return { type, touches, tMs };
}

function run(r: GestureRecognizer, events: GestureEvent[]): Gesture[] {
    return events.map((e) => r.push(e)).filter((g) => g !== null) as Gesture[];
}

const three = (dx: number, dy: number): T[] => [
    { id: 1, x: 100 + dx, y: 200 + dy },
    { id: 2, x: 150 + dx, y: 200 + dy },
    { id: 3, x: 200 + dx, y: 200 + dy },
];

describe("GestureRecognizer", () => {
    it("3-finger vertical up 40 px tilts +20 deg then ends", () => {
        const r = new GestureRecognizer();
        const out = run(r, [
            ev("start", three(0, 0), 0),
            ev("move", three(0, -10), 20),
            ev("move", three(0, -30), 40),
            ev("move", three(0, -40), 60),
            ev("end", [], 80),
        ]);
        const moves = out.filter((g) => g.kind === "tilt" && g.phase === "move");
        const sum = moves.reduce(
            (s, g) => s + (g.kind === "tilt" ? g.deltaDeg : 0),
            0,
        );
        expect(sum).toBeCloseTo(20, 5);
        const last = out[out.length - 1];
        expect(last).toEqual({ kind: "tilt", deltaDeg: 0, phase: "end" });
        expect(out.some((g) => g.kind === "profile")).toBe(false);
    });

    it("3-finger drag down lowers tilt", () => {
        const r = new GestureRecognizer();
        const out = run(r, [
            ev("start", three(0, 0), 0),
            ev("move", three(0, 40), 50),
        ]);
        const sum = out.reduce(
            (s, g) => s + (g.kind === "tilt" ? g.deltaDeg : 0),
            0,
        );
        expect(sum).toBeCloseTo(-20, 5);
    });

    it("3-finger left 60 px steps the profile once", () => {
        const r = new GestureRecognizer();
        const out = run(r, [
            ev("start", three(0, 0), 0),
            ev("move", three(-30, 0), 20),
            ev("move", three(-60, 0), 40),
            ev("move", three(-90, 0), 60),
            ev("end", [], 80),
        ]);
        expect(out).toEqual([{ kind: "profile", step: 1 }]);
    });

    it("3-finger right steps the profile back", () => {
        const r = new GestureRecognizer();
        const out = run(r, [
            ev("start", three(0, 0), 0),
            ev("move", three(60, 0), 40),
            ev("end", [], 80),
        ]);
        expect(out).toEqual([{ kind: "profile", step: -1 }]);
    });

    it("one step per swipe across successive swipes", () => {
        const r = new GestureRecognizer();
        const out = run(r, [
            ev("start", three(0, 0), 0),
            ev("move", three(-60, 0), 40),
            ev("move", three(-120, 0), 60),
            ev("end", [], 80),
            ev("start", three(0, 0), 100),
            ev("move", three(-60, 0), 140),
            ev("end", [], 180),
        ]);
        expect(out).toEqual([
            { kind: "profile", step: 1 },
            { kind: "profile", step: 1 },
        ]);
    });

    it("2-finger tap toggles align", () => {
        const r = new GestureRecognizer();
        const two: T[] = [
            { id: 1, x: 100, y: 100 },
            { id: 2, x: 160, y: 100 },
        ];
        const out = run(r, [
            ev("start", two, 0),
            ev("move", [{ ...two[0], x: 102 }, two[1]], 50),
            ev("end", [], 120),
        ]);
        expect(out).toEqual([{ kind: "toggleAlign" }]);
    });

    it("3-finger tap recenters", () => {
        const r = new GestureRecognizer();
        const out = run(r, [
            ev("start", three(0, 0), 0),
            ev("end", [], 100),
        ]);
        expect(out).toEqual([{ kind: "recenter" }]);
    });

    it("short pinch is not a tap", () => {
        const r = new GestureRecognizer();
        const out = run(r, [
            ev("start", [
                { id: 1, x: 100, y: 100 },
                { id: 2, x: 200, y: 100 },
            ], 0),
            ev("move", [
                { id: 1, x: 100, y: 100 },
                { id: 2, x: 215, y: 100 },
            ], 60),
            ev("end", [], 120),
        ]);
        expect(out).toEqual([]);
    });

    it("slow 2-finger touch is not a tap", () => {
        const r = new GestureRecognizer();
        const two: T[] = [
            { id: 1, x: 100, y: 100 },
            { id: 2, x: 160, y: 100 },
        ];
        const out = run(r, [ev("start", two, 0), ev("end", [], 400)]);
        expect(out).toEqual([]);
    });

    it("third finger joins late and is recognized as 3-finger", () => {
        const r = new GestureRecognizer();
        const two: T[] = [
            { id: 1, x: 100, y: 200 },
            { id: 2, x: 150, y: 200 },
        ];
        const out = run(r, [
            ev("start", two, 0),
            ev("move", [{ ...two[0], x: 130 }, { ...two[1], x: 180 }], 40),
            ev("start", [
                { id: 1, x: 130, y: 200 },
                { id: 2, x: 180, y: 200 },
                { id: 3, x: 230, y: 200 },
            ], 80),
        ]);
        expect(out).toEqual([]);
        expect(r.claims()).toBe(true);
        const out2 = run(r, [
            ev("move", [
                { id: 1, x: 130, y: 160 },
                { id: 2, x: 180, y: 160 },
                { id: 3, x: 230, y: 160 },
            ], 120),
            ev("end", [], 160),
        ]);
        expect(out2[0]).toEqual({ kind: "tilt", deltaDeg: 20, phase: "move" });
        expect(out2[out2.length - 1]).toEqual({
            kind: "tilt",
            deltaDeg: 0,
            phase: "end",
        });
    });

    it("fingers lifted one by one emit no stray tap", () => {
        const r = new GestureRecognizer();
        const t3 = three(0, 0);
        const out = run(r, [
            ev("start", t3, 0),
            ev("move", three(-60, 0), 40),
            ev("end", t3.slice(0, 2), 400),
            ev("end", t3.slice(0, 1), 450),
            ev("end", [], 500),
        ]);
        expect(out).toEqual([{ kind: "profile", step: 1 }]);
        expect(r.claims()).toBe(false);
    });

    it("lifting a 3-finger tap one by one gives a single recenter", () => {
        const r = new GestureRecognizer();
        const t3 = three(0, 0);
        const out = run(r, [
            ev("start", t3, 0),
            ev("end", t3.slice(0, 2), 80),
            ev("end", t3.slice(0, 1), 100),
            ev("end", [], 120),
        ]);
        expect(out).toEqual([{ kind: "recenter" }]);
    });

    it("1-finger gestures are never claimed", () => {
        const r = new GestureRecognizer();
        const out = run(r, [
            ev("start", [{ id: 1, x: 0, y: 0 }], 0),
            ev("move", [{ id: 1, x: 5, y: 5 }], 50),
            ev("end", [], 100),
        ]);
        expect(out).toEqual([]);
        expect(r.claims()).toBe(false);
    });

    it("claims while 3 fingers are down and clears after", () => {
        const r = new GestureRecognizer();
        r.push(ev("start", three(0, 0), 0));
        expect(r.claims()).toBe(true);
        r.push(ev("end", [], 50));
        expect(r.claims()).toBe(false);
    });

    it("cancel ends an active tilt", () => {
        const r = new GestureRecognizer();
        r.push(ev("start", three(0, 0), 0));
        r.push(ev("move", three(0, -30), 20));
        expect(r.push(ev("cancel", [], 40))).toEqual({
            kind: "tilt",
            deltaDeg: 0,
            phase: "end",
        });
        expect(r.claims()).toBe(false);
    });

    describe("finger set changes re-anchor without emitting", () => {
        const fourth = (dx: number, dy: number): T[] => [
            ...three(dx, dy),
            { id: 4, x: 150 + dx, y: 370 + dy },
        ];
        const tiltDeltas = (out: Gesture[]) =>
            out.filter((g) => g && g.kind === "tilt" && g.phase === "move");

        it("a 4th finger landing during a tilt emits no jump", () => {
            const r = new GestureRecognizer();
            run(r, [ev("start", three(0, 0), 0), ev("move", three(0, -30), 20)]);
            const out = run(r, [
                ev("start", fourth(0, -30), 40),
                ev("move", fourth(0, -40), 60),
            ]);
            const d = tiltDeltas(out) as { deltaDeg: number }[];
            expect(d).toHaveLength(1);
            expect(d[0].deltaDeg).toBeCloseTo(5, 5);
        });

        it("a 4th finger lifting during a tilt emits no jump", () => {
            const r = new GestureRecognizer();
            run(r, [
                ev("start", three(0, 0), 0),
                ev("start", fourth(0, 0), 5),
                ev("move", fourth(0, -30), 20),
            ]);
            const out = run(r, [ev("end", three(0, -30), 40)]);
            expect(tiltDeltas(out)).toHaveLength(0);
            const more = run(r, [ev("move", three(0, -40), 60)]);
            const d = tiltDeltas(more) as { deltaDeg: number }[];
            expect(d).toHaveLength(1);
            expect(d[0].deltaDeg).toBeCloseTo(5, 5);
        });

        it("a finger bouncing before the axis is decided steps no profile", () => {
            const r = new GestureRecognizer();
            const out = run(r, [
                ev("start", three(0, 0), 0),
                ev("end", three(0, 0).slice(0, 2), 20),
                ev("start", [...three(0, 0).slice(0, 2), { id: 3, x: 280, y: 200 }], 40),
                ev("move", [...three(0, 0).slice(0, 2), { id: 3, x: 282, y: 200 }], 60),
            ]);
            expect(out.filter((g) => g.kind === "profile")).toHaveLength(0);
        });
    });
});
