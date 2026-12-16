import type { Note, NoteEntry } from "../../models/note";

/** The note fields an editor and a pull can both change, the entries aside. */
const FIELDS = ["title", "done", "archived", "pinned", "priority", "tags"] as const;

function same(a: unknown, b: unknown): boolean {
	return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * The note an editor saves when the stored one may have changed under it
 * (a pull, while the editor held the note): since is the note as the
 * editor last read or wrote it, mine the editor's, stored the one saved
 * now. A field the editor did not change since takes the stored value; one
 * it changed keeps its own. Entries go the same way one by one, by id: an
 * entry the editor left as it was takes the stored version, or goes when
 * the stored note dropped it; one the editor changed, added or kept stays
 * as it has it, and one it deleted stays deleted. The editor's entries keep
 * their objects, so an entry being typed in is the same one.
 *
 * The order is the stored note's unless the editor moved entries since:
 * an entry only the editor holds comes in after the one before it on the
 * editor, past any the stored note added there. When the editor moved
 * entries, its own move being the latest, its order stays and an entry only
 * the stored note added comes in after the one before it there.
 */
export function mergeLocalEdit(since: Note, mine: Note, stored: Note): Note {
	const merged: Note = { ...mine };
	for (const field of FIELDS) {
		if (same(mine[field], since[field]) && !same(stored[field], since[field])) {
			(merged as any)[field] = stored[field];
		}
	}
	merged.entries = mergeEntries(since.entries ?? [], mine.entries ?? [], stored.entries ?? []);
	return merged;
}

/** True when the entries mine shares with since are not in since's order. */
function moved(since: NoteEntry[], mine: NoteEntry[]): boolean {
	const sinceIds = new Set(since.map((e) => e.id));
	const mineIds = new Set(mine.map((e) => e.id));
	return !same(
		since.filter((e) => mineIds.has(e.id)).map((e) => e.id),
		mine.filter((e) => sinceIds.has(e.id)).map((e) => e.id),
	);
}

/**
 * Inserts entry into result after the last of preceding found in result,
 * first when none is, then past the entries pass accepts.
 */
function insertAfter(result: NoteEntry[], entry: NoteEntry, preceding: NoteEntry[], pass: (e: NoteEntry) => boolean) {
	const previous = [...preceding].reverse().find((e) => result.some((r) => r.id === e.id));
	let at = previous ? result.findIndex((r) => r.id === previous.id) + 1 : 0;
	while (at < result.length && pass(result[at])) at++;
	result.splice(at, 0, entry);
}

function mergeEntries(since: NoteEntry[], mine: NoteEntry[], stored: NoteEntry[]): NoteEntry[] {
	const sinceById = new Map(since.map((e) => [e.id, e]));
	const storedById = new Map(stored.map((e) => [e.id, e]));
	const mineById = new Map(mine.map((e) => [e.id, e]));
	const addedByStored = (e: NoteEntry) => !mineById.has(e.id) && !sinceById.has(e.id);
	// The version kept of an entry the editor holds; null when it left it
	// as it was and the stored note dropped it
	const kept = (entry: NoteEntry): NoteEntry | null => {
		const before = sinceById.get(entry.id);
		if (before === undefined || !same(entry, before)) return entry;
		const theirs = storedById.get(entry.id);
		if (theirs === undefined) return null;
		return same(theirs, before) ? entry : theirs;
	};
	const result: NoteEntry[] = [];
	if (moved(since, mine)) {
		for (const entry of mine) {
			const version = kept(entry);
			if (version) result.push(version);
		}
		stored.forEach((entry, index) => {
			if (addedByStored(entry)) insertAfter(result, entry, stored.slice(0, index), () => false);
		});
		return result;
	}
	for (const entry of stored) {
		const own = mineById.get(entry.id);
		if (own) result.push(kept(own)!);
		else if (addedByStored(entry)) result.push(entry);
	}
	mine.forEach((entry, index) => {
		if (storedById.has(entry.id)) return;
		const version = kept(entry);
		if (version) insertAfter(result, version, mine.slice(0, index), addedByStored);
	});
	return result;
}
