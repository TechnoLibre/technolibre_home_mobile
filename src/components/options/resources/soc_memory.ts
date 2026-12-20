import type { ChipInfo } from "../../../plugins/hardwarePlugin";

/**
 * The memory types a chip supports, for the chips whose maker publishes
 * them. Android gives no RAM type to apps: this table says what the CHIP
 * accepts, never which type the phone carries.
 *
 * Each entry comes from the Memory section of the chip maker's product
 * brief; the base Snapdragon 855's comes from the secondary source alone.
 * Platform code names (msmnile, kona, lahaina) are left out: no maker's
 * source ties them to a chip, so a phone that reports only such a name
 * finds no entry. Chips without a public chip-level sheet are left out as
 * well: a phone's own sheet gives the phone's RAM, not the chip's.
 */

export interface SocMemory {
    /** Commercial name of the chip, as its maker writes it. */
    name: string;
    /** Supported memory types, the maker's order. */
    types: readonly string[];
}

export const SOC_MEMORY: Readonly<Record<string, SocMemory>> = {
    MSM8996: { name: "Snapdragon 820 / 821", types: ["LPDDR4"] },
    MSM8998: { name: "Snapdragon 835", types: ["LPDDR4X"] },
    SDM670: { name: "Snapdragon 670", types: ["LPDDR4X"] },
    SDM845: { name: "Snapdragon 845", types: ["LPDDR4X"] },
    SM8150: { name: "Snapdragon 855 / 855+", types: ["LPDDR4X"] },
    SM8250: { name: "Snapdragon 865 / 865+ / 870", types: ["LPDDR5", "LPDDR4X"] },
    SM8350: { name: "Snapdragon 888", types: ["LPDDR5"] },
};

/** A Qualcomm part number inside a longer text: "Qualcomm Technologies, Inc MSM8998" → MSM8998. */
const PART = /\b(?:msm|sdm|sm|apq)\d{3,4}\b/i;

/**
 * The chip's part number, upper case: the first one found in Build.SOC_MODEL,
 * then the /proc/cpuinfo Hardware line, then ro.board.platform; null when
 * none of them carries one (a platform code name, another maker's chip).
 */
export function socKey(chip: Pick<ChipInfo, "socModel" | "cpuinfoHardware" | "boardPlatform">): string | null {
    for (const text of [chip.socModel, chip.cpuinfoHardware, chip.boardPlatform]) {
        const m = text ? PART.exec(text) : null;
        if (m) return m[0].toUpperCase();
    }
    return null;
}

/** The table's entry for `key`, or null. */
export function socMemory(key: string | null): SocMemory | null {
    return key !== null && Object.prototype.hasOwnProperty.call(SOC_MEMORY, key) ? SOC_MEMORY[key] : null;
}
