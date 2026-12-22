import { Capacitor } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";

import { getCurrentLocale, t } from "../../i18n";
import { SecurityPlugin } from "../../plugins/securityPlugin";
import type { SecurityPluginInterface } from "../../plugins/securityPlugin";
import { checkPassword, hibpEntry } from "./hibp";
import type { HibpResult } from "./hibp";
import type { SecurityLogService } from "./securityLogService";

/**
 * The leaked password check offered when a page saves a new password: one
 * question, and the check runs only on a yes. Nothing is asked off
 * Android, for an empty password, or when the build or the option leaves
 * the check out (getHibp, a failed read counting as out), so a build or a
 * phone without the check never contacts the third party.
 */

export interface OfferDeps {
    plugin: Pick<SecurityPluginInterface, "getHibp" | "pwnedRange">;
    confirm: (o: { title: string; message: string }) => Promise<boolean>;
    alert: (o: { title: string; message: string }) => Promise<void>;
    log: SecurityLogService | undefined;
    native: boolean;
}

/** A leak count as the app's locale writes it: « 3 861 493 » in French. */
export function formatCount(count: number): string {
    return count.toLocaleString(getCurrentLocale());
}

/** The text of a result: the leak count, not found, or why the check gave no answer. */
export function resultText(r: HibpResult): string {
    if (r.kind === "found") return t("security.hibp.found", { count: formatCount(r.count) });
    if (r.kind === "not_found") return t("security.hibp.not_found");
    return t(`security.hibp.error.${r.code}`);
}

/**
 * Offers to check `password`, saved for `account` (null when it belongs
 * to none). On a yes it checks, logs a found or not found result
 * (`source: "saved"`) and says it in a dialog. It never throws: a failed
 * dialog or check resolves `failed`, a failed log write is only warned,
 * so the caller's save goes on to leave its page.
 */
export async function offerPwnedCheck(
    o: { password: string; account: string | null },
    deps: OfferDeps,
): Promise<"skipped" | "declined" | "found" | "not_found" | "failed"> {
    if (!deps.native || !o.password) return "skipped";
    try {
        const state = await deps.plugin.getHibp();
        if (!state.inBuild || !state.option) return "skipped";
    } catch {
        return "skipped";
    }
    try {
        const yes = await deps.confirm({ title: t("security.hibp.offer.title"), message: t("security.hibp.offer.message") });
        if (!yes) return "declined";
        const r = await checkPassword(o.password, deps.plugin);
        const entry = hibpEntry(r, o.account, "saved");
        if (entry && deps.log) {
            try {
                await deps.log.add(entry);
            } catch (e) {
                console.warn("[security] leaked password check not logged:", e instanceof Error ? e.name : typeof e);
            }
        }
        await deps.alert({ title: t("security.hibp.title"), message: resultText(r) });
        return r.kind === "error" ? "failed" : r.kind;
    } catch (e) {
        console.warn("[security] leaked password check not offered:", e instanceof Error ? e.name : typeof e);
        return "failed";
    }
}

/** The dialogs, the plugin and the platform of the app, for a page's `env`. */
export function defaultOfferDeps(env: { securityLog?: SecurityLogService }): OfferDeps {
    return {
        plugin: SecurityPlugin,
        confirm: async (o) => (await Dialog.confirm(o)).value,
        alert: (o) => Dialog.alert(o),
        log: env.securityLog,
        native: Capacitor.isNativePlatform(),
    };
}
