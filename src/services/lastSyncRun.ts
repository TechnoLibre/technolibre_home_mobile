/**
 * The time the last sync of a server ended without error, kept on the
 * device: SyncService.syncAll writes it, the Options page reads it as the
 * state of its sync row. A sync that changes nothing writes it too, which
 * no `last_synced_at` of a note or a link would show.
 */

/** localStorage key of that time, an ISO 8601 string. */
export const LAST_SYNC_RUN_KEY = "sync.lastRunAt";

/** Stores `at` (ISO 8601); a storage that fails keeps the previous time. */
export function recordSyncRun(at: string): void {
	try {
		localStorage.setItem(LAST_SYNC_RUN_KEY, at);
	} catch {
		// no storage here: the state falls back on the notes' sync time
	}
}

/** The stored time, or null when no sync ended without error on this device or it cannot be read. */
export function readLastSyncRun(): string | null {
	try {
		return localStorage.getItem(LAST_SYNC_RUN_KEY);
	} catch {
		return null;
	}
}
