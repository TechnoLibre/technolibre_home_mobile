import type { BootPropKey, BootState, ChipInfo } from "../../../../plugins/hardwarePlugin";

/**
 * Pure reading of getBootState and getChip for the free-system guide: the
 * bootloader's lock state, the flags of the boot chain, the age of the
 * security patch, and the hints the detected phone gives. A property that
 * is null or blank is one the app could not read (or that the phone does
 * not set): it reads as unknown, never as false.
 */

/**
 * The lock state of the bootloader.
 * locked_maker: verified with the maker's key (verifiedbootstate green);
 * locked_user: verified with a key the user installed (yellow);
 * locked: locked, the key not said (flash.locked or vbmeta.device_state);
 * unlocked: orange, flash.locked 0 or device_state unlocked;
 * unknown: verifiedbootstate holds another value and nothing else decides;
 * unreadable: no property readable.
 */
export type BootLock = "locked_maker" | "locked_user" | "locked" | "unlocked" | "unknown" | "unreadable";

export interface BootLockReading {
    lock: BootLock;
    /** The property that decided; null for unreadable. */
    from: BootPropKey | null;
    /** verifiedbootstate's value when it is not one of green, yellow, orange. */
    unknownValue: string | null;
}

/** A property's value trimmed, null when absent or blank. */
function prop(props: BootState["props"], key: BootPropKey): string | null {
    const v = props[key]?.trim();
    return v ? v : null;
}

/**
 * The lock state, read in this order: ro.boot.verifiedbootstate when it is
 * green, yellow or orange (the three values AVB defines); then
 * ro.boot.flash.locked, "0" unlocked and "1" locked; then
 * ro.boot.vbmeta.device_state, "unlocked" or "locked". Another
 * verifiedbootstate value (red is a warning screen, not a value of the
 * property) gives unknown when nothing after it decides.
 */
export function readBootLock(props: BootState["props"]): BootLockReading {
    const vbs = prop(props, "ro.boot.verifiedbootstate")?.toLowerCase() ?? null;
    const byVbs: Record<string, BootLock> = { green: "locked_maker", yellow: "locked_user", orange: "unlocked" };
    if (vbs && byVbs[vbs]) return { lock: byVbs[vbs], from: "ro.boot.verifiedbootstate", unknownValue: null };
    const flash = prop(props, "ro.boot.flash.locked");
    if (flash === "0") return { lock: "unlocked", from: "ro.boot.flash.locked", unknownValue: null };
    if (flash === "1") return { lock: "locked", from: "ro.boot.flash.locked", unknownValue: null };
    const state = prop(props, "ro.boot.vbmeta.device_state")?.toLowerCase();
    if (state === "unlocked") return { lock: "unlocked", from: "ro.boot.vbmeta.device_state", unknownValue: null };
    if (state === "locked") return { lock: "locked", from: "ro.boot.vbmeta.device_state", unknownValue: null };
    if (vbs) return { lock: "unknown", from: "ro.boot.verifiedbootstate", unknownValue: vbs };
    return { lock: "unreadable", from: null, unknownValue: null };
}

/** The flags of the boot chain; null for a property not readable or not set. */
export interface BootFlags {
    /** ro.oem_unlock_supported: the phone supports `fastboot flashing unlock`. */
    unlockSupported: boolean | null;
    /** sys.oem_unlock_allowed: « Déverrouillage OEM » is on in the developer options. */
    unlockAllowed: boolean | null;
    /** The active slot of an A/B phone ("_a", "_b"); null when no slot is set or readable. */
    slot: string | null;
    treble: boolean | null;
    dynamicPartitions: boolean | null;
}

/** "1"/"true" → true, "0"/"false" → false, anything else → null. */
function flag(value: string | null): boolean | null {
    if (value === "1" || value === "true") return true;
    if (value === "0" || value === "false") return false;
    return null;
}

export function readBootFlags(props: BootState["props"]): BootFlags {
    return {
        unlockSupported: flag(prop(props, "ro.oem_unlock_supported")),
        unlockAllowed: flag(prop(props, "sys.oem_unlock_allowed")),
        slot: prop(props, "ro.boot.slot_suffix"),
        treble: flag(prop(props, "ro.treble.enabled")),
        dynamicPartitions: flag(prop(props, "ro.boot.dynamic_partitions")),
    };
}

/**
 * True when the security patch ("YYYY-MM-DD", Build.VERSION.SECURITY_PATCH)
 * is more than one year before `now`; false for a newer one, an empty or
 * unparsable date.
 */
export function patchOverAYear(patch: string | null, now: Date): boolean {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(patch?.trim() ?? "");
    if (!m) return false;
    const yearAfter = Date.UTC(Number(m[1]) + 1, Number(m[2]) - 1, Number(m[3]));
    return now.getTime() > yearAfter;
}

/**
 * True for a Google Pixel phone from the Pixel 2 on, where AVB documents
 * the avb_custom_key partition: a system that supports it can relock the
 * bootloader with its own key (state yellow). The first Pixel, the Pixel
 * XL and the Pixel C tablet predate it.
 */
export function hasCustomKeySlot(manufacturer: string | null, model: string | null): boolean {
    if (manufacturer?.trim().toLowerCase() !== "google") return false;
    const m = model?.trim().toLowerCase() ?? "";
    return /^pixel\b/.test(m) && !["pixel", "pixel xl", "pixel c"].includes(m);
}

/** Qualcomm chips the lk2nd README names, lower case; it lists more. */
export const LK2ND_CHIPS = ["msm8916", "msm8226", "msm8974", "msm8939"] as const;

/**
 * The chip of LK2ND_CHIPS the phone names (in SOC_MODEL, ro.board.platform,
 * the cpuinfo Hardware line or Build.HARDWARE), upper case; null when none.
 * A token glued to other letters or digits does not count.
 */
export function lk2ndChip(chip: ChipInfo | null): string | null {
    if (!chip) return null;
    const re = new RegExp(`(?:^|[^a-z0-9])(${LK2ND_CHIPS.join("|")})(?![a-z0-9])`);
    for (const source of [chip.socModel, chip.boardPlatform, chip.cpuinfoHardware, chip.hardware]) {
        const m = re.exec(source?.toLowerCase() ?? "");
        if (m) return m[1].toUpperCase();
    }
    return null;
}
