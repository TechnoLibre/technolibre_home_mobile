/** localStorage key of the Options rows used last, most recent first. */
export const RECENTS_KEY = "options.recents";

/** How many uses are kept. */
export const RECENTS_MAX = 12;

/**
 * The stored recents, read tolerantly: unreadable JSON or a value that is
 * not a list reads as none; non-strings, ids outside `known` and repeats
 * are dropped; at most RECENTS_MAX are kept.
 */
export function readRecents(known: Iterable<string>): string[] {
	const ids = new Set(known);
	try {
		const raw = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? "null");
		if (!Array.isArray(raw)) return [];
		const out: string[] = [];
		for (const v of raw) {
			if (typeof v === "string" && ids.has(v) && !out.includes(v)) out.push(v);
		}
		return out.slice(0, RECENTS_MAX);
	} catch {
		return [];
	}
}

/**
 * Stores a use of row `id`: it moves to the front, once, and the list keeps
 * RECENTS_MAX ids. An id outside `known` is not stored. A storage that
 * refuses leaves the previous list.
 */
export function recordUse(id: string, known: Iterable<string>): void {
	const ids = new Set(known);
	if (!ids.has(id)) return;
	const next = [id, ...readRecents(ids).filter((r) => r !== id)].slice(0, RECENTS_MAX);
	try {
		localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
	} catch {
		// Not kept: the previous recents apply next time
	}
}

/** The first `count` recents that are not favourites and show now, most recent first. */
export function shownRecents(
	recents: string[],
	favorites: string[],
	isShown: (id: string) => boolean,
	count: number,
): string[] {
	const pinned = new Set(favorites);
	return recents.filter((id) => !pinned.has(id) && isShown(id)).slice(0, count);
}
