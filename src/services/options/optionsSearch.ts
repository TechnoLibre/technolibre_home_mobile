import { foldText } from "../../utils/foldText";

/** How the search reads a row: its title and keywords in the current language, and whether it shows at all. */
export interface SearchReaders<R> {
	title: (row: R) => string;
	keywords: (row: R) => string;
	isShown: (row: R) => boolean;
}

/** The words of a query, folded; none for a blank query. */
function terms(query: string): string[] {
	return foldText(query).split(/\s+/).filter((w) => w.length > 0);
}

/** True when the query holds at least one non-blank character. */
export function isSearching(query: string): boolean {
	return terms(query).length > 0;
}

/**
 * Ids of the shown rows matching the query, in row order. Each word of the
 * query must occur, folded (no case, no accents), in the row's title or
 * keywords; a blank query matches every shown row. A row that does not
 * show (developer only, unavailable) never matches.
 */
export function matchingRowIds<R extends { id: string }>(rows: R[], query: string, read: SearchReaders<R>): string[] {
	const words = terms(query);
	return rows
		.filter((row) => read.isShown(row))
		.filter((row) => {
			if (words.length === 0) return true;
			const haystack = foldText(`${read.title(row)} ${read.keywords(row)}`);
			return words.every((w) => haystack.includes(w));
		})
		.map((row) => row.id);
}
