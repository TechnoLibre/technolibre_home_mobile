import type { ChipInfo, CoreCluster, DisplayInfo, HdrType } from "../../../plugins/hardwarePlugin";
import { socKey, socMemory } from "./soc_memory";
import type { SocMemory } from "./soc_memory";

/**
 * Pure helpers of the Puce, Mémoire vive, Caractéristiques and Batterie
 * cards of Ressources: they turn the device sheet into the numbers and
 * names the cards print. Units and sentences stay with the component, which
 * passes these strings to t(). Decimals use a point, like the other
 * measures of Ressources.
 */

const SEP = " · ";
const GIB = 2 ** 30;

/** `n` with at most `digits` decimals, trailing zeros dropped: 1.90 → "1.9". */
function trimmed(n: number, digits: number): string {
    return String(Number(n.toFixed(digits)));
}

/** Which field the chip's name was read from. */
export type ChipSource = "soc" | "cpuinfo" | "platform" | "hardware";

export interface ChipName {
    /** « Snapdragon 835 (MSM8998) » when the part is known, else the text Android gave. */
    name: string;
    source: ChipSource;
    /** The table's entry for the chip's part number, or null. */
    memory: SocMemory | null;
}

/**
 * The chip's name, from the first field that has one: Build.SOC_MANUFACTURER
 * and SOC_MODEL (Android 12+), the Hardware line of /proc/cpuinfo,
 * ro.board.platform, then Build.HARDWARE. A part number found in the
 * table puts the commercial name first; null when every field is empty.
 */
export function chipName(chip: ChipInfo): ChipName | null {
    // A maker without a model names no chip
    const soc = chip.socModel ? [chip.socManufacturer, chip.socModel].filter((s) => !!s).join(" ") : null;
    const candidates: [string | null, ChipSource][] = [
        [soc, "soc"],
        [chip.cpuinfoHardware, "cpuinfo"],
        [chip.boardPlatform, "platform"],
        [chip.hardware, "hardware"],
    ];
    const found = candidates.find(([text]) => !!text && text.trim() !== "");
    if (!found) return null;
    const key = socKey(chip);
    const memory = socMemory(key);
    const raw = found[0]!.trim();
    return { name: memory ? `${memory.name} (${key})` : raw, source: found[1], memory };
}

/** Frequency in kHz as GHz: 2 457 600 → "2.46 GHz". */
export function fmtGhz(khz: number): string {
    return `${trimmed(khz / 1_000_000, 2)} GHz`;
}

/**
 * What one cluster's cores are, after « N × »: "2.46 GHz Kryo 2xx Gold",
 * the frequency or the name alone when the other is unknown, null when
 * neither is.
 */
export function clusterWhat(c: CoreCluster): string | null {
    const parts = [c.maxKhz !== null ? fmtGhz(c.maxKhz) : null, c.name].filter((p): p is string => !!p);
    return parts.length ? parts.join(" ") : null;
}

/** The ABIs, most preferred first: "arm64-v8a · armeabi-v7a". */
export function fmtAbis(abis: string[]): string | null {
    return abis.length ? abis.join(SEP) : null;
}

/** "1440 × 2880". */
export function fmtPixels(w: number, h: number): string {
    return `${w} × ${h}`;
}

/**
 * The resolution printed as the screen's: the current mode's size, which
 * `adb shell wm size` does not change, else the real size of the display.
 * `shown` is the real size when it differs from the mode's, else null.
 */
export function resolution(d: DisplayInfo): { native: string; shown: string | null } {
    if (d.nativeWidthPx === null || d.nativeHeightPx === null) {
        return { native: fmtPixels(d.widthPx, d.heightPx), shown: null };
    }
    const differs = d.nativeWidthPx !== d.widthPx || d.nativeHeightPx !== d.heightPx;
    return {
        native: fmtPixels(d.nativeWidthPx, d.nativeHeightPx),
        shown: differs ? fmtPixels(d.widthPx, d.heightPx) : null,
    };
}

/** Diagonal in inches and centimetres, one decimal each: 5.99 → {inches: "6.0", cm: "15.2"}. */
export function diagonal(inches: number): { inches: string; cm: string } {
    return { inches: inches.toFixed(1), cm: (inches * 2.54).toFixed(1) };
}

/** Refresh rates rounded to the hertz, ascending and once each: "60 · 90 Hz"; null for none. */
export function fmtRefreshRates(hz: number[]): string | null {
    if (hz.length === 0) return null;
    const rates = [...new Set(hz.map((r) => Math.round(r)))].sort((a, b) => a - b);
    return `${rates.join(SEP)} Hz`;
}

/** Bytes as gibibytes, `digits` decimals at most: 4 GiB → "4", 1.5 GiB → "1.5". */
export function gib(bytes: number, digits = 1): string {
    return trimmed(bytes / GIB, digits);
}

/** The HDR formats' own names, which no language translates. */
export const HDR_NAMES: Readonly<Record<HdrType, string>> = {
    hdr10: "HDR10",
    hdr10_plus: "HDR10+",
    hlg: "HLG",
    dolby_vision: "Dolby Vision",
};

/** "HDR10 · HLG"; null for none. */
export function fmtHdr(types: HdrType[]): string | null {
    return types.length ? types.map((h) => HDR_NAMES[h]).join(SEP) : null;
}

/**
 * The phone's name: maker then model ("Acme" and "X1" → "Acme X1"), the
 * model alone when it already starts with the maker ("Acme X1" stays
 * "Acme X1"), null when Android gives neither.
 */
export function phoneName(manufacturer: string | null, model: string | null): string | null {
    if (!model) return manufacturer || null;
    if (!manufacturer || model.toLowerCase().startsWith(manufacturer.toLowerCase())) return model;
    return `${manufacturer} ${model}`;
}
