import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fileOrder, naturalCompare, sortedBy } from "../services/media/naturalOrder";

// The same fixture is read by the Java NaturalOrderTest: both sides must sort it identically.
interface OrderFixture {
    files: string[];
    texts: string[];
}

const FIXTURE: OrderFixture = JSON.parse(readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "fixtures", "mediaNaturalOrder.json"), "utf-8"));

const rotated = (items: string[]): string[] => [...items.slice(7), ...items.slice(0, 7)];

describe("natural order", () => {
    it("fileOrder sorts the shared fixture's files", () => {
        const files = FIXTURE.files;
        expect([...files].reverse().sort(fileOrder)).toEqual(files);
        expect(rotated(files).sort(fileOrder)).toEqual(files);
    });

    it("naturalCompare sorts the shared fixture's texts", () => {
        const texts = FIXTURE.texts;
        expect([...texts].reverse().sort(naturalCompare)).toEqual(texts);
        expect(rotated(texts).sort(naturalCompare)).toEqual(texts);
    });

    it("2 comes before 10 and leading zeros tie-break by code unit", () => {
        expect(fileOrder("2 - Deux.mp3", "10 - Dix.mp3")).toBeLessThan(0);
        expect(fileOrder("01 x.mp3", "1 x.mp3")).toBeLessThan(0);
        expect(naturalCompare("a", "a")).toBe(0);
    });

    it("long digit runs compare without overflow", () => {
        expect(fileOrder("99999999999999999999.mp3", "00000000000000000000123.mp3")).toBeGreaterThan(0);
    });

    it("accents fold: an accented initial sorts beside its letter", () => {
        expect(naturalCompare("Été", "Europe")).toBeLessThan(0);
        expect(naturalCompare("Été", "zebra")).toBeLessThan(0);
        expect(fileOrder("eclair.mp3", "Éclair.mp3")).toBeLessThan(0);
        expect(fileOrder("Éclair.mp3", "Intro.MP3")).toBeLessThan(0);
    });

    it("sortedBy keeps equal keys in input order", () => {
        const items = [{ k: "a", i: 1 }, { k: "a", i: 2 }];
        expect(sortedBy(items, (x) => x.k, naturalCompare).map((x) => x.i)).toEqual([1, 2]);
    });
});
