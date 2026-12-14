import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    FAVORITES_KEY,
    cycleMode,
    moveItem,
    nextMode,
    orderedFavorites,
    placeShown,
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

const TITLES: Record<string, Record<string, string>> = {
    fr: { nfc: "Cartes NFC", qr: "QR code", sync: "Synchronisation Odoo", "keep-awake": "Écran allumé", language: "Langue" },
    en: { nfc: "NFC cards", qr: "QR codes", sync: "Odoo sync", "keep-awake": "Screen on", language: "Language" },
};
const ROWS = ["nfc", "qr", "sync", "keep-awake", "language"].map((id) => ({ id }));
const order = (state: FavoritesState, locale = "fr") =>
    orderedFavorites(state, ROWS, { title: (r) => TITLES[locale][r.id], isShown: () => true, locale }).map((r) => r.id);
const titleOf = (locale: string) => (id: string) => TITLES[locale][id];

describe("favourites sort modes", () => {
    it("cycles pin order, then by name, then by hand, then pin order", () => {
        expect(nextMode("pinned")).toBe("alpha");
        expect(nextMode("alpha")).toBe("manual");
        expect(nextMode("manual")).toBe("pinned");
    });

    it("sorts by translated title, an accented capital among its letter", () => {
        const s: FavoritesState = { pinned: ["sync", "keep-awake", "nfc", "language"], mode: "alpha", manual: [] };
        expect(order(s, "fr")).toEqual(["nfc", "keep-awake", "language", "sync"]);
        expect(order(s, "en")).toEqual(["language", "nfc", "sync", "keep-awake"]);
    });

    it("starts the order by hand from the order by name of the moment", () => {
        const s = cycleMode({ pinned: ["sync", "keep-awake", "nfc"], mode: "alpha", manual: ["sync", "nfc", "keep-awake"] }, titleOf("fr"), "fr");
        expect(s.mode).toBe("manual");
        expect(s.manual).toEqual(["nfc", "keep-awake", "sync"]);
        expect(order(s)).toEqual(["nfc", "keep-awake", "sync"]);
    });

    it("leaves the order by hand alone when cycling to the other modes", () => {
        const s = cycleMode({ pinned: ["sync", "nfc"], mode: "pinned", manual: ["nfc", "sync"] }, titleOf("fr"), "fr");
        expect(s).toEqual({ pinned: ["sync", "nfc"], mode: "alpha", manual: ["nfc", "sync"] });
    });

    it("adds a pin at the end of the order by hand", () => {
        const s = togglePin({ pinned: ["sync", "nfc"], mode: "manual", manual: ["nfc", "sync"] }, "qr");
        expect(s.manual).toEqual(["nfc", "sync", "qr"]);
        expect(order(s)).toEqual(["nfc", "sync", "qr"]);
    });

    it("shows a pin missing from the order by hand at its end", () => {
        expect(order({ pinned: ["sync", "qr", "nfc"], mode: "manual", manual: ["nfc", "sync"] })).toEqual(["nfc", "sync", "qr"]);
    });
});

describe("moving a favourite by hand", () => {
    it("moves an item forward and back", () => {
        expect(moveItem(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
        expect(moveItem(["a", "b", "c", "d"], 3, 1)).toEqual(["a", "d", "b", "c"]);
    });

    it("changes nothing for the same index, and keeps to the bounds", () => {
        const list = ["a", "b", "c"];
        expect(moveItem(list, 1, 1)).toEqual(["a", "b", "c"]);
        expect(moveItem(list, 0, -1)).toEqual(["a", "b", "c"]);
        expect(moveItem(list, 2, 9)).toEqual(["a", "b", "c"]);
        expect(moveItem(list, 1, 9)).toEqual(["a", "c", "b"]);
        expect(moveItem(list, 7, 0)).toEqual(["a", "b", "c"]);
        expect(list).toEqual(["a", "b", "c"]);
    });

    it("puts the new order of the shown favourites back, hidden ones keeping their place", () => {
        expect(placeShown(["a", "hidden", "b", "c"], ["c", "a", "b"])).toEqual(["c", "hidden", "a", "b"]);
    });
});
