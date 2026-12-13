/** localStorage key of the Options favourites. */
export const FAVORITES_KEY = "options.favorites";

/** How the favourites row is sorted: pin order, title, or by hand. */
export type FavoritesMode = "pinned" | "alpha" | "manual";

const MODES: FavoritesMode[] = ["pinned", "alpha", "manual"];

/**
 * The stored favourites: `pinned` holds the pinned row ids, oldest pin
 * first; `manual` holds the order set by hand, used in `manual` mode.
 */
export interface FavoritesState {
	pinned: string[];
	mode: FavoritesMode;
	manual: string[];
}

/** How the ordering reads a row: its translated title, and whether it shows. */
export interface FavoritesReaders<R> {
	title: (row: R) => string;
	isShown: (row: R) => boolean;
	locale: string;
}

/** The strings of `value` that are known ids, each once, in order; [] when it is not an array. */
function knownIds(value: unknown, known: Set<string>): string[] {
	if (!Array.isArray(value)) return [];
	const out: string[] = [];
	for (const v of value) {
		if (typeof v === "string" && known.has(v) && !out.includes(v)) out.push(v);
	}
	return out;
}

/**
 * The stored favourites, read tolerantly: unreadable JSON is no favourite,
 * an unknown mode is the pin order, values that are not strings and ids
 * outside `known` (the registry's row ids) are dropped. A known row that
 * does not show now (developer only, unavailable) stays stored.
 */
export function readFavorites(known: Iterable<string>): FavoritesState {
	const ids = new Set(known);
	try {
		const raw = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "null");
		if (!raw || typeof raw !== "object") return { pinned: [], mode: "pinned", manual: [] };
		const mode: FavoritesMode = MODES.includes(raw.mode) ? raw.mode : "pinned";
		return { pinned: knownIds(raw.pinned, ids), mode, manual: knownIds(raw.manual, ids) };
	} catch {
		return { pinned: [], mode: "pinned", manual: [] };
	}
}

/** Stores the favourites; a storage that refuses leaves the previous value. */
export function writeFavorites(state: FavoritesState): void {
	try {
		localStorage.setItem(FAVORITES_KEY, JSON.stringify(state));
	} catch {
		// Not kept: the previous favourites apply next time
	}
}

/** A new state where `id` is pinned last, or unpinned (from both lists) when it was pinned. */
export function togglePin(state: FavoritesState, id: string): FavoritesState {
	if (state.pinned.includes(id)) {
		return {
			...state,
			pinned: state.pinned.filter((p) => p !== id),
			manual: state.manual.filter((p) => p !== id),
		};
	}
	return { ...state, pinned: [...state.pinned, id] };
}

/** The pinned rows that show, in the order of the state's mode. */
export function orderedFavorites<R extends { id: string }>(
	state: FavoritesState,
	rows: R[],
	read: FavoritesReaders<R>,
): R[] {
	const byId = new Map(rows.map((r) => [r.id, r]));
	return state.pinned
		.map((id) => byId.get(id))
		.filter((r): r is R => r !== undefined && read.isShown(r));
}
