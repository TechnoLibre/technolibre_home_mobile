/**
 * The time the last sync of a server ended without error, kept on the
 * device, for any server and for each one: SyncService.syncAll writes
 * them, the Options page reads the first as the state of its sync row, the
 * home page's sync card the second. A sync that changes nothing writes
 * them too, which no `last_synced_at` of a note or a link would show.
 */

/** localStorage key of that time, an ISO 8601 string. */
export const LAST_SYNC_RUN_KEY = "sync.lastRunAt";

/** localStorage key of the same time per server: a JSON object, sync config id → ISO 8601 string. */
export const LAST_SYNC_RUNS_KEY = "sync.lastRunAtByServer";

/**
 * Stores `at` (ISO 8601), and as the time of `configId` when given; a
 * storage that fails keeps the previous times.
 */
export function recordSyncRun(at: string, configId?: string): void {
	try {
		localStorage.setItem(LAST_SYNC_RUN_KEY, at);
		if (configId) localStorage.setItem(LAST_SYNC_RUNS_KEY, JSON.stringify({ ...readLastSyncRuns(), [configId]: at }));
	} catch {
		// no storage here: the state falls back on the notes' sync time
	}
}

/**
 * The stored time of each server, by sync config id; empty when none is
 * stored or the value cannot be read. A value that is not a string is
 * left out.
 */
export function readLastSyncRuns(): Record<string, string> {
	try {
		const value: unknown = JSON.parse(localStorage.getItem(LAST_SYNC_RUNS_KEY) ?? "{}");
		if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
		return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === "string"));
	} catch {
		return {};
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
