/**
 * Pure helpers of the hardware guides: the addresses their buttons hand to
 * openInBrowser, and what an open failure shows. A device name or code
 * name enters an address only through encodeURIComponent; without one,
 * the repair guide's search falls back to iFixit's front page and the
 * free-system guide gives LineageOS's and Nura's device lists instead.
 */

/** iFixit's front page: the repair guide's link when the phone gives no name. */
export const IFIXIT_HOME = "https://www.ifixit.com/";

/**
 * iFixit's search for `query` (the phone's maker and model), or its front
 * page when the query is null or blank. The search page answers for any
 * text, a model iFixit has no guide for included.
 */
export function ifixitSearchUrl(query: string | null): string {
    const q = query?.trim() ?? "";
    return q === "" ? IFIXIT_HOME : `https://www.ifixit.com/Search?query=${encodeURIComponent(q)}`;
}

/** Trims a code name; null when absent or blank. */
function codeName(device: string | null): string | null {
    const d = device?.trim() ?? "";
    return d === "" ? null : d;
}

/**
 * The LineageOS wiki page of the code name, its case kept (the wiki tells
 * "abc" from "ABC") and a final slash; null without a code name. A missing
 * page means no official build.
 */
export function lineageDeviceUrl(device: string | null): string | null {
    const d = codeName(device);
    return d === null ? null : `https://wiki.lineageos.org/devices/${encodeURIComponent(d)}/`;
}

/** The search of the Nura wiki (formerly postmarketOS) for the code name; null without one. */
export function nuraSearchUrl(device: string | null): string | null {
    const d = codeName(device);
    return d === null ? null : `https://wiki.nura.eco/index.php?search=${encodeURIComponent(d)}`;
}

/** LineageOS's list of officially supported devices: the guide's LineageOS link without a code name. */
export const LINEAGE_DEVICES = "https://wiki.lineageos.org/devices/";

/** The Nura wiki's device list: the guide's Nura link without a code name. */
export const NURA_DEVICES = "https://wiki.nura.eco/wiki/Devices";

/**
 * The free-system guide's links that need no code name, in display order;
 * their labels are guide.free_os.links.<id>.
 */
export const FREE_OS_LISTS = [
    { id: "e_os", url: "https://doc.e.foundation/devices/" },
    { id: "ubuntu_touch", url: "https://devices.ubuntu-touch.io/" },
    { id: "replicant", url: "https://replicant.us/" },
    { id: "lk2nd", url: "https://github.com/msm8916-mainline/lk2nd" },
    { id: "platform_tools", url: "https://developer.android.com/tools/releases/platform-tools" },
    { id: "aosp_unlock", url: "https://source.android.com/docs/core/architecture/bootloader/locking_unlocking" },
] as const;

/** Why a link did not open: no app takes it, or any other rejection. */
export type LinkFailure = "no_app" | "failed";

/** The failure of an openInBrowser rejection: "no_app" for CardActions' code of that name, "failed" otherwise. */
export function linkFailure(e: unknown): LinkFailure {
    return (e as { code?: unknown } | null)?.code === "no_app" ? "no_app" : "failed";
}
