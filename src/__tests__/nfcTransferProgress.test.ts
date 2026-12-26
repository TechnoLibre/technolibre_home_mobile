import { describe, expect, it } from "vitest";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import {
    RATE_WINDOW_MS,
    etaSeconds,
    formatEta,
    percent,
    pushSample,
    rate,
    type RateSample,
} from "../services/nfcTransfer/progress";

/** A translation function over one dictionary, with {param} replaced as i18n's t does. */
function tOf(dict: Record<string, string>) {
    return (key: string, params?: Record<string, string | number>): string => {
        let text = dict[key] ?? key;
        for (const [k, v] of Object.entries(params ?? {})) text = text.replaceAll(`{${k}}`, String(v));
        return text;
    };
}

describe("rate samples", () => {
    it("keeps only the samples of the last 3 s", () => {
        let samples: RateSample[] = [];
        for (let at = 0; at <= 5000; at += 1000) samples = pushSample(samples, { at, done: at * 10 });
        expect(RATE_WINDOW_MS).toBe(3000);
        expect(samples.map((s) => s.at)).toEqual([2000, 3000, 4000, 5000]);
    });

    it("starts over when the count goes back", () => {
        let samples: RateSample[] = [];
        samples = pushSample(samples, { at: 0, done: 5000 });
        samples = pushSample(samples, { at: 1000, done: 100 });
        expect(samples).toEqual([{ at: 1000, done: 100 }]);
    });
});

describe("rate", () => {
    it("is bytes per second over the window", () => {
        let samples: RateSample[] = [];
        samples = pushSample(samples, { at: 1000, done: 0 });
        samples = pushSample(samples, { at: 2000, done: 10_000 });
        samples = pushSample(samples, { at: 3000, done: 20_000 });
        expect(rate(samples, 3000)).toBe(10_000);
    });

    it("is null below 2 samples or over less than 500 ms", () => {
        expect(rate([], 0)).toBeNull();
        expect(rate([{ at: 0, done: 0 }], 100)).toBeNull();
        expect(rate([{ at: 0, done: 0 }, { at: 400, done: 4000 }], 400)).toBeNull();
        expect(rate([{ at: 0, done: 0 }, { at: 500, done: 4000 }], 500)).toBe(8000);
    });

    it("reads only the samples still inside the window at now", () => {
        const samples = [{ at: 0, done: 0 }, { at: 1000, done: 1000 }];
        expect(rate(samples, 4500)).toBeNull();
    });
});

describe("etaSeconds", () => {
    it("rounds up", () => {
        expect(etaSeconds(0, 10_001, 1000)).toBe(11);
        expect(etaSeconds(0, 10_000, 1000)).toBe(10);
    });

    it("is null without a rate, 0 at the end", () => {
        expect(etaSeconds(0, 1000, null)).toBeNull();
        expect(etaSeconds(0, 1000, 0)).toBeNull();
        expect(etaSeconds(1000, 1000, 10)).toBe(0);
    });
});

describe("formatEta", () => {
    it.each([
        ["fr", fr],
        ["en", en],
    ] as Array<[string, Record<string, string>]>)("writes seconds, minutes and hours in %s", (_lang, dict) => {
        const t = tOf(dict);
        expect(formatEta(12, t)).toBe("12 s");
        expect(formatEta(185, t)).toBe("3 min 05 s");
        expect(formatEta(60, t)).toBe("1 min 00 s");
        expect(formatEta(3900, t)).toBe("1 h 05 min");
    });

    it("uses the dictionaries' own keys", () => {
        for (const key of ["nfc_transfer.eta_seconds", "nfc_transfer.eta_minutes", "nfc_transfer.eta_hours"]) {
            expect(fr[key], key).toBeTruthy();
            expect(en[key], key).toBeTruthy();
        }
    });
});

describe("percent", () => {
    it("is an integer from 0 to 100, 100 only at the end", () => {
        expect(percent(0, 1000)).toBe(0);
        expect(percent(333, 1000)).toBe(33);
        expect(percent(999, 1000)).toBe(99);
        expect(percent(999_999, 1_000_000)).toBe(99);
        expect(percent(1000, 1000)).toBe(100);
    });

    it("is 0 for an unknown total", () => {
        expect(percent(10, 0)).toBe(0);
    });
});
