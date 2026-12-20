import { describe, expect, it } from "vitest";
import {
    HDR_NAMES,
    chipName,
    clusterWhat,
    diagonal,
    fmtAbis,
    fmtGhz,
    fmtHdr,
    fmtPixels,
    fmtRefreshRates,
    gib,
    phoneName,
    resolution,
} from "../components/options/resources/hardware_info_view";
import { SOC_MEMORY, socKey, socMemory } from "../components/options/resources/soc_memory";
import { CHIP, DISPLAY } from "./fixtures/hardwareMock";
import type { ChipInfo } from "../plugins/hardwarePlugin";

function chip(over: Partial<ChipInfo> = {}): ChipInfo {
    return { ...CHIP, ...over };
}

describe("soc_memory", () => {
    it("holds the seven chips of the makers' briefs, LPDDR types only", () => {
        expect(Object.keys(SOC_MEMORY)).toEqual(["MSM8996", "MSM8998", "SDM670", "SDM845", "SM8150", "SM8250", "SM8350"]);
        for (const entry of Object.values(SOC_MEMORY)) {
            expect(entry.types.length).toBeGreaterThan(0);
            for (const type of entry.types) expect(type).toMatch(/^LPDDR\dX?$/);
        }
        expect(SOC_MEMORY.SM8250.types).toEqual(["LPDDR5", "LPDDR4X"]);
    });

    it("finds the part number in SOC_MODEL, then /proc/cpuinfo, then the platform", () => {
        expect(socKey({ socModel: "SM8350", cpuinfoHardware: "x MSM8998", boardPlatform: "sdm845" })).toBe("SM8350");
        expect(socKey({ socModel: null, cpuinfoHardware: "Qualcomm Technologies, Inc MSM8998", boardPlatform: "sdm845" }))
            .toBe("MSM8998");
        expect(socKey({ socModel: null, cpuinfoHardware: null, boardPlatform: "sdm845" })).toBe("SDM845");
    });

    it("a platform code name or another maker's chip has no part number", () => {
        expect(socKey({ socModel: null, cpuinfoHardware: null, boardPlatform: "kona" })).toBeNull();
        expect(socKey({ socModel: "X100", cpuinfoHardware: null, boardPlatform: "x100" })).toBeNull();
        expect(socKey({ socModel: null, cpuinfoHardware: null, boardPlatform: null })).toBeNull();
        // A part number glued to other letters is not one
        expect(socKey({ socModel: null, cpuinfoHardware: "prism8150", boardPlatform: null })).toBeNull();
    });

    it("looks a key up in the table only", () => {
        expect(socMemory("MSM8998")).toEqual({ name: "Snapdragon 835", types: ["LPDDR4X"] });
        expect(socMemory("SM6150")).toBeNull();
        expect(socMemory("toString")).toBeNull();
        expect(socMemory(null)).toBeNull();
    });
});

describe("chipName", () => {
    it("puts the commercial name before a known part number", () => {
        expect(chipName(CHIP)).toEqual({
            name: "Snapdragon 835 (MSM8998)",
            source: "cpuinfo",
            memory: SOC_MEMORY.MSM8998,
        });
    });

    it("takes SOC_MANUFACTURER and SOC_MODEL first, when the model is set", () => {
        expect(chipName(chip({ socManufacturer: "QTI", socModel: "SM8350" }))!.source).toBe("soc");
        expect(chipName(chip({ socManufacturer: "QTI", socModel: "SM8350" }))!.name).toBe("Snapdragon 888 (SM8350)");
        expect(chipName(chip({ socManufacturer: "Acme", socModel: "X100", cpuinfoHardware: null, boardPlatform: null })))
            .toEqual({ name: "Acme X100", source: "soc", memory: null });
        expect(chipName(chip({ socManufacturer: "QTI", socModel: null }))!.source).toBe("cpuinfo");
    });

    it("falls back to the platform, then Build.HARDWARE, raw when unknown", () => {
        expect(chipName(chip({ cpuinfoHardware: null, boardPlatform: "kona" })))
            .toEqual({ name: "kona", source: "platform", memory: null });
        expect(chipName(chip({ cpuinfoHardware: " ", boardPlatform: null })))
            .toEqual({ name: "x1chip", source: "hardware", memory: null });
        expect(chipName(chip({ cpuinfoHardware: null, boardPlatform: null, hardware: null }))).toBeNull();
    });
});

describe("Matériel device-sheet formats", () => {
    it("frequencies and clusters", () => {
        expect(fmtGhz(2_457_600)).toBe("2.46 GHz");
        expect(fmtGhz(1_900_800)).toBe("1.9 GHz");
        expect(clusterWhat({ count: 4, maxKhz: 2_457_600, name: "Kryo 2xx Gold" })).toBe("2.46 GHz Kryo 2xx Gold");
        expect(clusterWhat({ count: 4, maxKhz: null, name: "Cortex-A55" })).toBe("Cortex-A55");
        expect(clusterWhat({ count: 4, maxKhz: 1_800_000, name: null })).toBe("1.8 GHz");
        expect(clusterWhat({ count: 8, maxKhz: null, name: null })).toBeNull();
    });

    it("ABIs, pixels, refresh rates and HDR", () => {
        expect(fmtAbis(["arm64-v8a", "armeabi-v7a"])).toBe("arm64-v8a · armeabi-v7a");
        expect(fmtAbis([])).toBeNull();
        expect(fmtPixels(1440, 2880)).toBe("1440 × 2880");
        expect(fmtRefreshRates([90, 60, 59.94, 60])).toBe("60 · 90 Hz");
        expect(fmtRefreshRates([])).toBeNull();
        expect(fmtHdr(["hdr10", "hdr10_plus", "hlg", "dolby_vision"])).toBe("HDR10 · HDR10+ · HLG · Dolby Vision");
        expect(fmtHdr([])).toBeNull();
        expect(Object.keys(HDR_NAMES).sort()).toEqual(["dolby_vision", "hdr10", "hdr10_plus", "hlg"]);
    });

    it("the resolution is the mode's, the shown area only when it differs", () => {
        expect(resolution(DISPLAY)).toEqual({ native: "1440 × 2880", shown: null });
        expect(resolution({ ...DISPLAY, widthPx: 1080, heightPx: 2160 }))
            .toEqual({ native: "1440 × 2880", shown: "1080 × 2160" });
        expect(resolution({ ...DISPLAY, nativeWidthPx: null, nativeHeightPx: null, widthPx: 1080, heightPx: 2160 }))
            .toEqual({ native: "1080 × 2160", shown: null });
    });

    it("the diagonal in inches and centimetres", () => {
        expect(diagonal(5.99)).toEqual({ inches: "6.0", cm: "15.2" });
        expect(diagonal(6.67)).toEqual({ inches: "6.7", cm: "16.9" });
    });

    it("sizes in GB", () => {
        expect(gib(4 * 2 ** 30)).toBe("4");
        expect(gib(1.5 * 2 ** 30)).toBe("1.5");
        expect(gib(3.7 * 2 ** 30, 2)).toBe("3.7");
        expect(gib(3.654 * 2 ** 30, 2)).toBe("3.65");
    });

    it("the phone's name never repeats its maker", () => {
        expect(phoneName("Acme", "X1")).toBe("Acme X1");
        expect(phoneName("acme", "Acme X1")).toBe("Acme X1");
        expect(phoneName(null, "X1")).toBe("X1");
        expect(phoneName("Acme", null)).toBe("Acme");
        expect(phoneName(null, null)).toBeNull();
    });
});
