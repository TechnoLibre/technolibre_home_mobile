import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    FAVORITES_KEY,
    orderedFavorites,
    readFavorites,
    togglePin,
    writeFavorites,
    type FavoritesState,
} from "../services/options/optionsFavorites";

const KNOWN = ["nfc", "qr", "sync", "database", "language"];
let store: Map<string, string>;

beforeEach(() => {
    store = new Map();
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
    });
});

afterEach(() => vi.unstubAllGlobals());

const EMPTY: FavoritesState = { pinned: [], mode: "pinned", manual: [] };

describe("favourites storage", () => {
    it("reads nothing stored as no favourite", () => {
        expect(readFavorites(KNOWN)).toEqual(EMPTY);
    });

    it("reads unreadable JSON as no favourite", () => {
        store.set(FAVORITES_KEY, "{not json");
        expect(readFavorites(KNOWN)).toEqual(EMPTY);
        store.set(FAVORITES_KEY, "42");
        expect(readFavorites(KNOWN)).toEqual(EMPTY);
    });

    it("reads an unknown mode as the pin order", () => {
        store.set(FAVORITES_KEY, JSON.stringify({ pinned: ["qr"], mode: "random", manual: [] }));
        expect(readFavorites(KNOWN)).toEqual({ pinned: ["qr"], mode: "pinned", manual: [] });
    });

    it("keeps the known modes", () => {
        for (const mode of ["pinned", "alpha", "manual"]) {
            store.set(FAVORITES_KEY, JSON.stringify({ pinned: ["qr"], mode, manual: ["qr"] }));
            expect(readFavorites(KNOWN).mode).toBe(mode);
        }
    });

    it("drops values that are not strings, ids the registry no longer has, and repeats", () => {
        store.set(FAVORITES_KEY, JSON.stringify({
            pinned: ["qr", 3, null, "gone", "qr", "sync"],
            mode: "manual",
            manual: ["sync", { id: "x" }, "gone", "qr", "sync"],
        }));
        expect(readFavorites(KNOWN)).toEqual({ pinned: ["qr", "sync"], mode: "manual", manual: ["sync", "qr"] });
    });

    it("reads lists that are not arrays as empty", () => {
        store.set(FAVORITES_KEY, JSON.stringify({ pinned: "qr", mode: "alpha", manual: {} }));
        expect(readFavorites(KNOWN)).toEqual({ pinned: [], mode: "alpha", manual: [] });
    });

    it("keeps a known row even when it does not show now (developer only)", () => {
        store.set(FAVORITES_KEY, JSON.stringify({ pinned: ["database"], mode: "pinned", manual: [] }));
        expect(readFavorites(KNOWN).pinned).toEqual(["database"]);
    });

    it("writes what it reads back", () => {
        const state: FavoritesState = { pinned: ["sync", "nfc"], mode: "pinned", manual: [] };
        writeFavorites(state);
        expect(JSON.parse(store.get(FAVORITES_KEY)!)).toEqual(state);
        expect(readFavorites(KNOWN)).toEqual(state);
    });

    it("survives a storage that refuses to write", () => {
        vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); } });
        expect(() => writeFavorites(EMPTY)).not.toThrow();
    });
});

describe("pinning", () => {
    it("pins at the end, so the oldest pin comes first", () => {
        let s = togglePin(EMPTY, "sync");
        s = togglePin(s, "nfc");
        expect(s.pinned).toEqual(["sync", "nfc"]);
    });

    it("unpins a pinned row", () => {
        const s = togglePin(togglePin(EMPTY, "sync"), "sync");
        expect(s.pinned).toEqual([]);
    });

    it("leaves the given state untouched", () => {
        const before: FavoritesState = { pinned: ["qr"], mode: "pinned", manual: [] };
        togglePin(before, "nfc");
        expect(before.pinned).toEqual(["qr"]);
    });

    it("orders the favourites by pin, keeping only those shown", () => {
        const s: FavoritesState = { pinned: ["sync", "database", "nfc"], mode: "pinned", manual: [] };
        const rows = KNOWN.map((id) => ({ id }));
        const shown = (id: string) => id !== "database";
        expect(orderedFavorites(s, rows, { title: (r) => r.id, isShown: (r) => shown(r.id), locale: "fr" }).map((r) => r.id))
            .toEqual(["sync", "nfc"]);
    });
});
