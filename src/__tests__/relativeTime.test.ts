import { describe, expect, it } from "vitest";

import { relativeTime } from "../utils/relativeTime";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000).toISOString();
/** The text with its no-break spaces (« 5 min » kept together) read as spaces. */
const rt = (then: string | Date, locale: string) => relativeTime(then, locale, NOW)?.replace(/\s/g, " ") ?? null;

describe("relativeTime", () => {
    it("says now under a minute, and for a time ahead of now", () => {
        expect(rt(ago(30), "fr")).toBe("maintenant");
        expect(rt(ago(-600), "fr")).toBe("maintenant");
        expect(rt(ago(30), "en")).toBe("now");
    });

    it("counts in the largest whole unit, abridged up to days", () => {
        expect(rt(ago(5 * 60 + 59), "fr")).toBe("il y a 5 min");
        expect(rt(ago(2 * 3600), "fr")).toBe("il y a 2 h");
        expect(rt(ago(86400), "fr")).toBe("hier");
        expect(rt(ago(3 * 86400), "fr")).toBe("il y a 3 j");
        expect(rt(ago(2 * 3600), "en")).toBe("2 hr. ago");
    });

    it("counts days as calendar days, « hier » being the day before today", () => {
        // Local times: a day is midnight to midnight wherever the tests run.
        const at = (day: number, hour: number, minute = 0) => new Date(2026, 5, day, hour, minute);
        const local = (then: Date, now: Date) => relativeTime(then, "fr", now)?.replace(/\s/g, " ");
        expect(local(at(14, 23, 50), at(16, 0, 10))).toBe("avant-hier");
        expect(local(at(15, 1), at(16, 7))).toBe("hier");
        expect(local(at(15, 22), at(16, 7))).toBe("il y a 9 h");
        expect(local(at(12, 8), at(16, 7))).toBe("il y a 4 j");
    });

    it("spells out months and years", () => {
        expect(rt(ago(65 * 86400), "fr")).toBe("il y a 2 mois");
        expect(rt(ago(800 * 86400), "fr")).toBe("il y a 2 ans");
        expect(rt(ago(800 * 86400), "en")).toBe("2 years ago");
    });

    it("takes a Date as well as a string, and gives null for a date that does not parse", () => {
        expect(rt(new Date(ago(120)), "fr")).toBe("il y a 2 min");
        expect(rt("not a date", "fr")).toBeNull();
    });
});
