import { HardwarePlugin } from "../../../plugins/hardwarePlugin";
import type { BootState } from "../../../plugins/hardwarePlugin";
import { SecurityPlugin } from "../../../plugins/securityPlugin";
import type { DeviceCheck, SettingsScreen } from "../../../plugins/securityPlugin";
import { readBootLock } from "../guides/boot_state";
import { FREE_OS_GUIDE_ROUTE } from "../guides/guide_routes";

/**
 * Pure reading of getDeviceCheck and getBootState into the findings of the
 * device check: one per setting, each with a status, the text that
 * explains it and, where Android has one, the settings screen that fixes
 * it. A value Android does not give reads as unknown, never as OK.
 */

/** OK, to fix, or unknown: the three words a finding shows. */
export type CheckStatus = "ok" | "fix" | "unknown";

export type FindingId =
    | "screen_lock"
    | "encryption"
    | "patch"
    | "android"
    | "bootloader"
    | "developer"
    | "usb_debugging"
    | "wireless_debugging"
    | "unknown_sources"
    | "root";

/** The findings, in display order. */
export const FINDING_IDS: readonly FindingId[] = [
    "screen_lock",
    "encryption",
    "patch",
    "android",
    "bootloader",
    "developer",
    "usb_debugging",
    "wireless_debugging",
    "unknown_sources",
    "root",
];

/**
 * One line of the check. Its title is security.device.<id>.title; its text
 * is `textKey` with `textParams`. `fix` names the settings screen that
 * changes the setting, `link` an in-app page that explains more.
 */
export interface Finding {
    id: FindingId;
    status: CheckStatus;
    textKey: string;
    textParams?: Record<string, string | number>;
    fix?: { screen: SettingsScreen; packageName?: string };
    link?: { url: string; labelKey: string };
}

/** Days after which a security patch asks for an update. */
export const PATCH_WARN_DAYS = 90;
/** Days after which a security patch is a year old: the version is likely no longer followed. */
export const PATCH_ALERT_DAYS = 365;

/** The free-system guide, linked from the Android version and the bootloader. */
/** The free system guide a bootloader finding links to (Options › Sécurité & Appareil). */
export const FREE_OS_ROUTE = FREE_OS_GUIDE_ROUTE;

const DAY_MS = 86_400_000;

/**
 * Whole days from the security patch ("YYYY-MM-DD", read as UTC) to `now`,
 * 0 for a date in the future; null for an empty or unparsable date.
 */
export function patchAgeDays(patch: string | null, now: Date): number | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(patch?.trim() ?? "");
    if (!m) return null;
    const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (Number.isNaN(at)) return null;
    return Math.max(0, Math.floor((now.getTime() - at) / DAY_MS));
}

/** A switch that must stay off: on → fix, off → OK, null → unknown. */
function offSwitch(id: FindingId, value: boolean | null, screen: SettingsScreen): Finding {
    const key = `security.device.${id}`;
    if (value === true) return { id, status: "fix", textKey: `${key}.on`, fix: { screen } };
    if (value === false) return { id, status: "ok", textKey: `${key}.off` };
    return { id, status: "unknown", textKey: `${key}.unknown` };
}

function screenLock(c: DeviceCheck): Finding {
    const id = "screen_lock";
    if (c.screenLock === true) return { id, status: "ok", textKey: "security.device.screen_lock.ok" };
    if (c.screenLock === false) {
        return { id, status: "fix", textKey: "security.device.screen_lock.fix", fix: { screen: "screen_lock" } };
    }
    return { id, status: "unknown", textKey: "security.device.screen_lock.unknown" };
}

function encryption(c: DeviceCheck): Finding {
    const id = "encryption";
    const key = "security.device.encryption";
    switch (c.encryption) {
        case "per_user":
        case "active":
            return { id, status: "ok", textKey: `${key}.${c.encryption}` };
        case "default_key":
            return { id, status: "fix", textKey: `${key}.default_key`, fix: { screen: "screen_lock" } };
        case "inactive":
            return { id, status: "fix", textKey: `${key}.inactive`, fix: { screen: "security" } };
        case "unsupported":
            return { id, status: "fix", textKey: `${key}.unsupported` };
        default:
            return { id, status: "unknown", textKey: `${key}.unknown` };
    }
}

function patch(c: DeviceCheck, now: Date): Finding {
    const id = "patch";
    const days = patchAgeDays(c.securityPatch, now);
    if (days === null) return { id, status: "unknown", textKey: "security.device.patch.unknown" };
    const textParams = { date: c.securityPatch!.trim(), days, warn: PATCH_WARN_DAYS };
    if (days <= PATCH_WARN_DAYS) return { id, status: "ok", textKey: "security.device.patch.ok", textParams };
    const textKey = days > PATCH_ALERT_DAYS ? "security.device.patch.alert" : "security.device.patch.warn";
    return { id, status: "fix", textKey, textParams, fix: { screen: "system_update" } };
}

/** The version's status follows the patch: followed while its patch is under a year old. */
function android(c: DeviceCheck, now: Date): Finding {
    const id = "android";
    const textParams = { release: c.release, sdk: c.sdk };
    const days = patchAgeDays(c.securityPatch, now);
    if (days === null) return { id, status: "unknown", textKey: "security.device.android.unknown", textParams };
    if (days <= PATCH_ALERT_DAYS) return { id, status: "ok", textKey: "security.device.android.ok", textParams };
    return {
        id,
        status: "fix",
        textKey: "security.device.android.old",
        textParams,
        fix: { screen: "system_update" },
        link: { url: FREE_OS_ROUTE, labelKey: "security.device.free_os" },
    };
}

/** Read from the boot properties; relocking needs a computer, so no settings screen fixes it. */
function bootloader(boot: BootState | null): Finding {
    const id = "bootloader";
    const key = "security.device.bootloader";
    if (!boot) return { id, status: "unknown", textKey: `${key}.unknown` };
    const lock = readBootLock(boot.props).lock;
    switch (lock) {
        case "locked_maker":
        case "locked_user":
        case "locked":
            return { id, status: "ok", textKey: `${key}.${lock}` };
        case "unlocked":
            return {
                id,
                status: "fix",
                textKey: `${key}.unlocked`,
                link: { url: FREE_OS_ROUTE, labelKey: "security.device.free_os" },
            };
        default:
            return { id, status: "unknown", textKey: `${key}.unknown` };
    }
}

/**
 * From Android 11, the wireless debugging switch; below, Android has none
 * to read, but with ADB off nothing listens on the network either.
 */
function wireless(c: DeviceCheck): Finding {
    const id = "wireless_debugging";
    if (c.sdk >= 30) return offSwitch(id, c.wirelessDebugging, "developer");
    if (c.usbDebugging === false) return { id, status: "ok", textKey: "security.device.wireless_debugging.no_adb" };
    return { id, status: "unknown", textKey: "security.device.wireless_debugging.old" };
}

function unknownSources(c: DeviceCheck): Finding {
    const id = "unknown_sources";
    const key = "security.device.unknown_sources";
    const u = c.unknownSources;
    if (!u.readable) return { id, status: "unknown", textKey: `${key}.unknown`, fix: { screen: "unknown_sources" } };
    if (u.scope === "global") {
        if (u.allowed === true) return { id, status: "fix", textKey: `${key}.global_on`, fix: { screen: "unknown_sources" } };
        if (u.allowed === false) return { id, status: "ok", textKey: `${key}.global_off` };
        return { id, status: "unknown", textKey: `${key}.unknown`, fix: { screen: "unknown_sources" } };
    }
    if (u.apps.length) {
        const apps = u.apps.map((a) => a.label || a.packageName).join(", ");
        return {
            id,
            status: "fix",
            textKey: u.complete ? `${key}.apps` : `${key}.apps_partial`,
            textParams: { apps },
            fix: u.apps.length === 1
                ? { screen: "unknown_sources", packageName: u.apps[0].packageName }
                : { screen: "unknown_sources" },
        };
    }
    if (u.complete) return { id, status: "ok", textKey: `${key}.none` };
    return { id, status: "unknown", textKey: `${key}.partial`, fix: { screen: "unknown_sources" } };
}

/** Hints only: no settings screen fixes a rooted phone. */
function root(c: DeviceCheck, hint: (key: string, params?: Record<string, string>) => string): Finding {
    const id = "root";
    const hints: string[] = [];
    if (c.root.suPaths.length) hints.push(hint("security.device.root.hint_su", { paths: c.root.suPaths.join(", ") }));
    if (c.root.testKeys) hints.push(hint("security.device.root.hint_test_keys"));
    if (!hints.length) return { id, status: "ok", textKey: "security.device.root.none" };
    return { id, status: "fix", textKey: "security.device.root.found", textParams: { hints: hints.join(" · ") } };
}

/**
 * The findings of FINDING_IDS, in that order. `boot` is null when the boot
 * state could not be read; `t` translates the root hints, which go into
 * their finding's text.
 */
export function buildFindings(
    c: DeviceCheck,
    boot: BootState | null,
    now: Date,
    t: (key: string, params?: Record<string, string>) => string,
): Finding[] {
    return [
        screenLock(c),
        encryption(c),
        patch(c, now),
        android(c, now),
        bootloader(boot),
        offSwitch("developer", c.developerOptions, "developer"),
        offSwitch("usb_debugging", c.usbDebugging, "developer"),
        wireless(c),
        unknownSources(c),
        root(c, t),
    ];
}

export interface CheckCounts {
    ok: number;
    fix: number;
    unknown: number;
}

export function countFindings(findings: readonly Finding[]): CheckCounts {
    const counts: CheckCounts = { ok: 0, fix: 0, unknown: 0 };
    for (const f of findings) counts[f.status]++;
    return counts;
}

/**
 * Reads both plugins and builds the findings: null when getDeviceCheck
 * rejects; a rejected boot state leaves the bootloader unknown.
 */
export async function readFindings(
    now: Date,
    t: (key: string, params?: Record<string, string>) => string,
): Promise<Finding[] | null> {
    const [check, boot] = await Promise.all([
        SecurityPlugin.getDeviceCheck().catch((e: unknown) => {
            console.warn("[security] device check unavailable:", e);
            return null;
        }),
        HardwarePlugin.getBootState().catch((e: unknown) => {
            console.warn("[security] boot state unavailable:", e);
            return null;
        }),
    ]);
    return check ? buildFindings(check, boot, now, t) : null;
}
