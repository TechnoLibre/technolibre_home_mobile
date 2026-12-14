import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RECENTS_KEY, readRecents, recordUse, shownRecents } from "../services/options/optionsRecents";

const KNOWN = Array.from({ length: 20 }, (_, i) => `row-${i}`).concat(["nfc", "qr", "sync", "chat", "language"]);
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

describe("options recents storage", () => {
    it("reads nothing, unreadable JSON or a non-list as no recent", () => {
        expect(readRecents(KNOWN)).toEqual([]);
        store.set(RECENTS_KEY, "{oops");
        expect(readRecents(KNOWN)).toEqual([]);
        store.set(RECENTS_KEY, JSON.stringify({ ids: ["qr"] }));
        expect(readRecents(KNOWN)).toEqual([]);
    });

    it("drops non-strings, unknown ids and repeats", () => {
        store.set(RECENTS_KEY, JSON.stringify(["qr", 4, "gone", "qr", "nfc"]));
        expect(readRecents(KNOWN)).toEqual(["qr", "nfc"]);
    });

    it("puts the last use first, once", () => {
        recordUse("nfc", KNOWN);
        recordUse("qr", KNOWN);
        recordUse("nfc", KNOWN);
        expect(readRecents(KNOWN)).toEqual(["nfc", "qr"]);
        expect(JSON.parse(store.get(RECENTS_KEY)!)).toEqual(["nfc", "qr"]);
    });

    it("keeps twelve at most", () => {
        for (let i = 0; i < 15; i++) recordUse(`row-${i}`, KNOWN);
        const recents = readRecents(KNOWN);
        expect(recents).toHaveLength(12);
        expect(recents[0]).toBe("row-14");
        expect(recents.at(-1)).toBe("row-3");
    });

    it("ignores an id the registry does not know", () => {
        recordUse("gone", KNOWN);
        expect(store.has(RECENTS_KEY)).toBe(false);
    });

    it("survives a storage that refuses to write", () => {
        vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); } });
        expect(() => recordUse("qr", KNOWN)).not.toThrow();
    });
});

describe("options recents shown", () => {
    it("shows the first four that are neither favourites nor hidden", () => {
        const recents = ["sync", "nfc", "qr", "chat", "language", "row-1"];
        const shown = (id: string) => id !== "chat";
        expect(shownRecents(recents, ["nfc"], shown, 4)).toEqual(["sync", "qr", "language", "row-1"]);
    });

    it("shows fewer when fewer qualify", () => {
        expect(shownRecents(["qr", "nfc"], ["qr"], () => true, 4)).toEqual(["nfc"]);
        expect(shownRecents([], [], () => true, 4)).toEqual([]);
    });
});
