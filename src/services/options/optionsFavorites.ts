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

/**
 * A new state where `id` is pinned last (and placed last in the order by
 * hand, in manual mode), or unpinned from both lists when it was pinned.
 */
export function togglePin(state: FavoritesState, id: string): FavoritesState {
	if (state.pinned.includes(id)) {
		return {
			...state,
			pinned: state.pinned.filter((p) => p !== id),
			manual: state.manual.filter((p) => p !== id),
		};
	}
	const manual = state.mode === "manual" && !state.manual.includes(id) ? [...state.manual, id] : state.manual;
	return { ...state, pinned: [...state.pinned, id], manual };
}

/** The mode after `mode` on the sort button: pin order, by name, by hand, pin order. */
export function nextMode(mode: FavoritesMode): FavoritesMode {
	return MODES[(MODES.indexOf(mode) + 1) % MODES.length];
}

/** `ids` sorted by title in the locale's collation, case and accents aside (« Écran » files under E). */
function byTitle(ids: string[], titleOf: (id: string) => string, locale: string): string[] {
	const collator = new Intl.Collator(locale, { sensitivity: "base" });
	return [...ids].sort((a, b) => collator.compare(titleOf(a), titleOf(b)));
}

/**
 * The state with the next sort mode. Entering manual mode writes the order
 * by name of the moment as the order by hand, replacing an earlier one.
 */
export function cycleMode(state: FavoritesState, titleOf: (id: string) => string, locale: string): FavoritesState {
	const mode = nextMode(state.mode);
	if (mode !== "manual") return { ...state, mode };
	return { ...state, mode, manual: byTitle(state.pinned, titleOf, locale) };
}

/** A copy of `list` with the item at `from` moved to `to`, kept within bounds; unchanged for a `from` outside it. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
	const out = [...list];
	if (from < 0 || from >= out.length) return out;
	const target = Math.max(0, Math.min(out.length - 1, to));
	const [item] = out.splice(from, 1);
	out.splice(target, 0, item);
	return out;
}

/**
 * The order by hand once the shown favourites take the order `shown`: the
 * slots they held in `manual` receive them in that order, and a hidden
 * favourite keeps its slot. Shown ids missing from `manual` go last.
 */
export function placeShown(manual: string[], shown: string[]): string[] {
	const moving = new Set(shown);
	const queue = [...shown];
	const out = manual.map((id) => (moving.has(id) ? queue.shift()! : id));
	return [...out, ...queue];
}

/**
 * The pinned rows that show, in the state's mode: pin order, by translated
 * title, or by hand (pins missing from the order by hand come last).
 */
export function orderedFavorites<R extends { id: string }>(
	state: FavoritesState,
	rows: R[],
	read: FavoritesReaders<R>,
): R[] {
	const byId = new Map(rows.map((r) => [r.id, r]));
	let ids = state.pinned;
	if (state.mode === "alpha") {
		ids = byTitle(ids.filter((id) => byId.has(id)), (id) => read.title(byId.get(id)!), read.locale);
	} else if (state.mode === "manual") {
		const pinned = new Set(state.pinned);
		const placed = state.manual.filter((id) => pinned.has(id));
		ids = [...placed, ...state.pinned.filter((id) => !placed.includes(id))];
	}
	return ids
		.map((id) => byId.get(id))
		.filter((r): r is R => r !== undefined && read.isShown(r));
}
