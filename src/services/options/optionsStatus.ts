import { getCurrentLocale, t } from "../../i18n";
import { StorageConstants } from "../../constants/storage";
import { StorageUtils } from "../../utils/storageUtils";
import { loadSyncConfigs } from "../../models/syncConfig";
import { relativeTime } from "../../utils/relativeTime";
import { readLastSyncRun } from "../lastSyncRun";
import { KEEP_AWAKE_STORAGE_KEY } from "../../components/options/keep_awake/options_keep_awake_component";
import type { OptionsContext } from "../../components/options/optionsRegistry";

/**
 * The short states the Options rows show beside their title. Each reader
 * returns the translated state, or null when it cannot tell: a failure
 * never reaches the page as an error.
 */

/** The current interface language, as the language screen names it. */
export async function languageStatus(): Promise<string | null> {
	return t(`language.${getCurrentLocale()}`);
}

/**
 * The developer row's state. The row shows only while developer mode is
 * on, so the state is always « Actif ».
 */
export async function devModeStatus(): Promise<string | null> {
	return t("options.status.dev_mode_on");
}

/** Whether the user turned biometry on (the flag the app reads at start). */
export async function biometryStatus(): Promise<string | null> {
	try {
		const r = await StorageUtils.getValueByKey<boolean>(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY);
		return t(r.isValid && r.value === true ? "options.status.biometry_on" : "options.status.biometry_off");
	} catch {
		return null;
	}
}

/**
 * Whether the screen is kept on, as the keep-awake panel stored it. The
 * state names the screen (« Écran allumé » / « Veille normale ») rather
 * than saying yes or no, which beside the row's title « Mise en veille »
 * would read as the opposite.
 */
export async function keepAwakeStatus(): Promise<string | null> {
	try {
		const on = localStorage.getItem(KEEP_AWAKE_STORAGE_KEY) === "true";
		return t(on ? "options.status.keep_awake_on" : "options.status.keep_awake_off");
	} catch {
		return null;
	}
}

/** How many Odoo servers the app knows: the applications that have a database. */
export async function serversStatus(ctx: OptionsContext): Promise<string | null> {
	try {
		const count = (await loadSyncConfigs(ctx.appService)).length;
		if (count === 0) return t("options.status.servers_none");
		return count === 1 ? t("options.status.servers_one") : t("options.status.servers_other", { count });
	} catch {
		return null;
	}
}

/**
 * How long ago the app last synced (« il y a 5 min »): the newer of the
 * end of the last sync of a server without error (readLastSyncRun), which
 * a sync that changes nothing writes too, and the newest `last_synced_at`
 * of the notes, written by a push of one note outside a full sync. Null
 * when neither is known; a time that cannot be read is left out.
 */
export async function lastSyncStatus(ctx: OptionsContext): Promise<string | null> {
	const note = await ctx.databaseService.getLastNoteSyncedAt().catch(() => null);
	const times = [readLastSyncRun(), note].filter((t): t is string => !!t && !Number.isNaN(Date.parse(t)));
	if (times.length === 0) return null;
	const last = times.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
	return relativeTime(last, getCurrentLocale());
}
