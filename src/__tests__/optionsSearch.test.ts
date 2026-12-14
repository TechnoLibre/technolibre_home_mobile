import { describe, expect, it } from "vitest";

import { foldText } from "../utils/foldText";
import { foldText as chatFoldText } from "../services/chat/chatBody";
import { isSearching, matchingRowIds } from "../services/options/optionsSearch";

interface Row { id: string; title: string; keywords: string; shown?: boolean }

const ROWS: Row[] = [
    { id: "keep-awake", title: "Mise en veille", keywords: "écran allumé veille sommeil" },
    { id: "qr", title: "QR code", keywords: "qr code générer scanner" },
    { id: "language", title: "Langue", keywords: "langue français anglais" },
    { id: "database", title: "Base de données", keywords: "base données sqlite", shown: false },
];

const search = (query: string) => matchingRowIds(ROWS, query, {
    title: (r) => r.title,
    keywords: (r) => r.keywords,
    isShown: (r) => r.shown !== false,
});

describe("foldText", () => {
    it("lowers the case and drops the accents", () => {
        expect(foldText("Écran ALLUMÉ")).toBe("ecran allume");
    });

    it("is the function the chat already folds its texts with", () => {
        expect(chatFoldText).toBe(foldText);
    });
});

describe("options search", () => {
    it("treats an empty or blank query as no search", () => {
        expect(isSearching("")).toBe(false);
        expect(isSearching("   ")).toBe(false);
        expect(isSearching(" qr ")).toBe(true);
    });

    it("keeps every shown row when nothing is searched", () => {
        expect(search("  ")).toEqual(["keep-awake", "qr", "language"]);
    });

    it("ignores case and accents, both ways", () => {
        expect(search("ECRAN")).toEqual(["keep-awake"]);
        expect(search("écran")).toEqual(["keep-awake"]);
        expect(search("Francais")).toEqual(["language"]);
    });

    it("finds a row by a keyword alone", () => {
        expect(search("scanner")).toEqual(["qr"]);
    });

    it("finds a row by part of its title", () => {
        expect(search("veil")).toEqual(["keep-awake"]);
    });

    it("needs every word of the query, in title or keywords", () => {
        expect(search("qr scanner")).toEqual(["qr"]);
        expect(search("qr langue")).toEqual([]);
    });

    it("never matches a hidden row", () => {
        expect(search("sqlite")).toEqual([]);
        expect(search("base")).toEqual([]);
    });
});
