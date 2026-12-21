import { t } from "../../../i18n";
import { countFindings, readFindings } from "./device_check";
import type { CheckCounts } from "./findings";

/**
 * The counts of the device check, kept in memory for DEVICE_COUNTS_TTL_MS:
 * the home page's device card shows its « À corriger » at each display
 * without asking the system each time. Options › Sécurité, which reads the
 * check itself, stores what it read (rememberDeviceCounts), so the card
 * shows what that page has just shown. A setting changed in Android's
 * Settings shows on the card once the counts are older than the TTL.
 */

/** How long counts read are kept before the check runs again. */
export const DEVICE_COUNTS_TTL_MS = 5 * 60_000;

let kept: { at: number; counts: CheckCounts | null } | null = null;
let reading: Promise<CheckCounts | null> | null = null;

/** Keeps counts read at `now` (null for a check that could not run). */
export function rememberDeviceCounts(counts: CheckCounts | null, now: number = Date.now()): void {
	kept = { at: now, counts };
}

/**
 * The counts of the device check: the kept ones while younger than
 * DEVICE_COUNTS_TTL_MS, else those of a new read, which calls sharing it
 * wait for. Null when the check cannot run (getDeviceCheck rejects, or a
 * platform without it). `read` replaces the plugins' read in the tests.
 */
export async function cachedDeviceCounts(
	now: number = Date.now(),
	read: () => Promise<CheckCounts | null> = async () => {
		const findings = await readFindings(new Date(now), (key, params) => t(key, params));
		return findings ? countFindings(findings) : null;
	},
): Promise<CheckCounts | null> {
	if (kept && now - kept.at >= 0 && now - kept.at < DEVICE_COUNTS_TTL_MS) return kept.counts;
	if (!reading) {
		reading = read()
			.catch(() => null)
			.then((counts) => {
				rememberDeviceCounts(counts, now);
				return counts;
			})
			.finally(() => {
				reading = null;
			});
	}
	return reading;
}

/** Forgets the kept counts: the next call reads again. */
export function forgetDeviceCounts(): void {
	kept = null;
}
