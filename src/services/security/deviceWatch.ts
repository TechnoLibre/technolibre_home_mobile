import type { LocalNotifications } from "@capacitor/local-notifications";

import { RISKY_CHANGE_KINDS } from "../../plugins/securityPlugin";
import type { AlertTexts, DeviceChange, RiskyChangeKind, SecurityPluginInterface } from "../../plugins/securityPlugin";
import type { NewSecurityLogEntry, Translate } from "./securityLog";
import type { SecurityLogService } from "./securityLogService";

/**
 * The phone changes between two checks, from the native queue to the
 * security log. Native (DeviceWatch) compares the settings at each check,
 * keeps the changes in a queue and posts the alerts; this module writes
 * the queued changes in the log, each dated when it was found, then tells
 * native which ones to drop from the queue.
 */

/** The log entry of a phone change: kind device, risk for a risky change, info otherwise. */
export function deviceChangeEntry(c: DeviceChange): NewSecurityLogEntry {
    return {
        kind: "device",
        type: c.kind,
        severity: c.risky ? "risk" : "info",
        at: new Date(c.at).toISOString(),
        dedupeKey: `device:${c.id}`,
        detail: { packageName: c.packageName, label: c.label },
    };
}

/**
 * What the security alerts need from the user: `ask` while Android can
 * still ask for the notification permission, `settings` when it was
 * refused, the app's notifications are off or the alert channel is turned
 * off, `ok` otherwise. A read that fails reads `ok`: the notice never
 * shows on a guess.
 */
export async function alertNotice(
    plugin: Pick<SecurityPluginInterface, "getAlertState">,
    notifications: Pick<typeof LocalNotifications, "checkPermissions">,
): Promise<"ok" | "ask" | "settings"> {
    try {
        const { display } = await notifications.checkPermissions();
        if (display === "prompt" || display === "prompt-with-rationale") return "ask";
        if (display === "denied") return "settings";
        const state = await plugin.getAlertState();
        return !state.notificationsEnabled || state.channelBlocked ? "settings" : "ok";
    } catch (e) {
        console.warn("[security] alert state unreadable:", e instanceof Error ? e.name : typeof e);
        return "ok";
    }
}

/**
 * Writes the native queue of phone changes in the log, then acks them.
 * A change is acked once `add` resolves: written, already present, or
 * past the 90 days; a failed write leaves it in the queue for the next
 * sync. When the queue left changes out, one `changes_dropped` entry says
 * how many. Never throws; answers the number of entries written.
 */
export async function syncDeviceChanges(
    plugin: Pick<SecurityPluginInterface, "checkDeviceChanges" | "ackDeviceChanges">,
    log: SecurityLogService,
): Promise<number> {
    let written = 0;
    try {
        const { pending, dropped } = await plugin.checkDeviceChanges();
        const ids: string[] = [];
        for (const c of pending) {
            try {
                if (await log.add(deviceChangeEntry(c))) written++;
                ids.push(c.id);
            } catch (e) {
                console.warn("[security] phone change not logged:", e instanceof Error ? e.name : typeof e);
            }
        }
        let ackDropped = 0;
        if (dropped > 0) {
            try {
                const entry = await log.add({ kind: "device", type: "changes_dropped", severity: "review", detail: { count: dropped } });
                if (entry) written++;
                ackDropped = dropped;
            } catch (e) {
                console.warn("[security] dropped changes not logged:", e instanceof Error ? e.name : typeof e);
            }
        }
        if (ids.length || ackDropped) await plugin.ackDeviceChanges({ ids, dropped: ackDropped });
    } catch (e) {
        console.warn("[security] phone changes not read:", e instanceof Error ? e.name : typeof e);
    }
    return written;
}

/** The alerts' texts in the current language: the channel, the summary, one title per risky kind. */
export function alertTexts(t: Translate): AlertTexts {
    const titles = {} as Record<RiskyChangeKind, string>;
    for (const kind of RISKY_CHANGE_KINDS) titles[kind] = t(`security.log.type.${kind}`);
    return {
        channelName: t("security.alerts.channel_name"),
        channelDescription: t("security.alerts.channel_description"),
        summary: t("security.alerts.summary"),
        titles,
    };
}
