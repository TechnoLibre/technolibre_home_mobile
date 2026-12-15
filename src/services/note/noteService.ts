import { v4 as uuidv4, validate, version } from "uuid";
import { Note } from "../../models/note";
import { NoNoteMatchError } from "../../js/errors";
import { EventBus } from "@odoo/owl";
import { NoteIntentSubservice } from "./noteIntentSubservice";
import { NoteEntrySubservice } from "./noteEntrySubservice";
import { NoteCrudSubservice } from "./noteCrudSubservice";
import { DatabaseService } from "../databaseService";
import { copiesFreed, deviceCleanupIO, type CleanupIO } from "./noteFileCleanup";

/** JSON of value with every object's keys sorted, so two equal notes give the same text whatever their key order. */
function canonicalJson(value: unknown): string {
	return JSON.stringify(value, (_key, v) =>
		v && typeof v === "object" && !Array.isArray(v)
			? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
			: v);
}

/**
 * Whether a and b store the same row: the fields updateNote writes, an
 * absent date or priority being the same as null and the flags compared
 * as booleans.
 */
export function sameStoredNote(a: Note, b: Note): boolean {
	const row = (n: Note) => canonicalJson([
		n.title, n.date ?? null, !!n.done, !!n.archived, !!n.pinned, n.tags, n.entries, n.priority ?? null,
	]);
	return row(a) === row(b);
}

export interface GetNoteListResult {
	noteList: Array<Note>;
}

export interface GetMatchesResult extends GetNoteListResult {
	matches: Array<Note>;
}

export class NoteService {
	private _db: DatabaseService;
	private _eventBus: EventBus;
	private _intent: NoteIntentSubservice;
	private _entry: NoteEntrySubservice;
	private _crud: NoteCrudSubservice;
	/** Per note id, the note screens holding it open (markOpen minus markClosed). */
	private _open = new Map<string, number>();
	/**
	 * What crud.delete and crud.clear use to free a deleted note's files
	 * (cleanupRemovedEntries); setNotes, which only reorders the notes,
	 * frees nothing.
	 */
	public fileCleanup: CleanupIO = deviceCleanupIO;

	constructor(newEventBus: EventBus, db: DatabaseService) {
		this._db = db;
		this._eventBus = newEventBus;
		this._intent = new NoteIntentSubservice(this);
		this._entry = new NoteEntrySubservice(this);
		this._crud = new NoteCrudSubservice(this);
	}

	public get db(): DatabaseService {
		return this._db;
	}

	public get eventBus(): EventBus {
		return this._eventBus;
	}

	public get intent(): NoteIntentSubservice {
		return this._intent;
	}

	public get entry(): NoteEntrySubservice {
		return this._entry;
	}

	public get crud(): NoteCrudSubservice {
		return this._crud;
	}

	/**
	 * Returns all of the current notes.
	 *
	 * @returns The current list of notes
	 */
	public async getNotes(): Promise<Array<Note>> {
		return this._db.getAllNotes();
	}

	/**
	 * Writes the order of the note list: a listed note without a stored row
	 * is added, then the listed notes move last in the given order
	 * (DatabaseService.reorderNotes). Nothing is deleted: notes left out of
	 * the list keep their place ahead of the listed ones, each note keeps its
	 * links, queued sync operations and stored content, and no before-delete
	 * hook runs. A note new to the list is stamped now (addNote); a
	 * reordered row keeps every column, its dates included.
	 *
	 * @param newNotes - The notes in the order the list shows them
	 */
	public async setNotes(newNotes: Array<Note>): Promise<boolean> {
		const stored = new Set((await this._db.getAllNotes()).map((n) => n.id));
		for (const note of newNotes) {
			if (!stored.has(note.id)) await this._db.addNote(note);
		}
		await this._db.reorderNotes(newNotes.map((n) => n.id));
		return true;
	}

	/**
	 * Moves the modification date of noteId to now when after, the note just
	 * written, differs from before, the note stored until then
	 * (sameStoredNote). A local save calls it; a pull and a migration
	 * write through the database alone and never move it. A failure is
	 * logged: the note itself is saved already.
	 */
	public async touchIfChanged(noteId: string, before: Note, after: Note): Promise<void> {
		if (sameStoredNote(before, after)) return;
		try {
			await this._db.touchNoteModified(noteId, new Date().toISOString());
		} catch (e) {
			console.warn("[note] modification date not written:", e);
		}
	}

	/**
	 * Returns all the notes that match the provided note id.
	 *
	 * @param noteId - The id of the target note
	 *
	 * @returns The list of notes that match the provided note id
	 */
	public async matches(noteId: string): Promise<Array<Note>> {
		const notes = await this._db.getAllNotes();
		return notes.filter(note => noteId === note.id);
	}

	/**
	 * Returns the note that matches the provided note id.
	 *
	 * @param noteId - The id of the target note
	 *
	 * @returns The note that matches the provided note id
	 *
	 * @throws NoNoteMatchError
	 * Thrown if the list of matches is empty.
	 */
	public async getMatch(noteId: string): Promise<Note> {
		const matches = await this.matches(noteId);

		if (matches.length === 0) {
			throw new NoNoteMatchError();
		}

		return matches[0];
	}

	/**
	 * The app copies deleting noteId would delete, and their size: those no
	 * other note points to. Nothing for a note not stored.
	 */
	public async copiesFreedBy(noteId: string): Promise<{ count: number; bytes: number }> {
		const notes = await this.getNotes();
		const note = notes.find((n) => n.id === noteId);
		if (!note) return { count: 0, bytes: 0 };
		return copiesFreed(this.fileCleanup, note.entries ?? [], notes.filter((n) => n.id !== noteId));
	}

	/**
	 * Counts a note screen holding noteId open. The screen calls it where it
	 * starts listening for SET_ENTRY_TRANSCRIPTION, and markClosed where it
	 * stops: while the count is above zero, isOpen answers true and the boot
	 * transcription writer leaves the note to that screen.
	 */
	public markOpen(noteId: string): void {
		this._open.set(noteId, (this._open.get(noteId) ?? 0) + 1);
	}

	/** Undoes one markOpen of noteId; a note with no screen left is forgotten. */
	public markClosed(noteId: string): void {
		const count = (this._open.get(noteId) ?? 0) - 1;
		if (count > 0) this._open.set(noteId, count);
		else this._open.delete(noteId);
	}

	/** Whether a note screen holds noteId open: more markOpen than markClosed. */
	public isOpen(noteId: string): boolean {
		return (this._open.get(noteId) ?? 0) > 0;
	}

	/**
	 * Returns all tags.
	 *
	 * @returns The list of all tags
	 */
	public async getTags(): Promise<Array<string>> {
		const tags: Set<string> = new Set<string>();
		const notes = await this.getNotes();
		for (const note of notes) {
			for (const tag of note.tags) {
				tags.add(tag);
			}
		}
		return Array.from(tags).sort();
	}

	/**
	 * Returns a new unique id.
	 *
	 * @returns a new v4 UUID
	 */
	public getNewId(): string {
		return uuidv4();
	}

	/**
	 * Returns a new note.
	 *
	 * @param noteId - The id of the note
	 *
	 * @returns a new (empty) note
	 */
	public getNewNote(noteId?: string): Note {
		return {
			id: noteId || "",
			title: "",
			done: false,
			archived: false,
			pinned: false,
			tags: [],
			entries: []
		};
	}

	/**
	 * Returns whether or not the provided id is valid.
	 *
	 * @param noteId - The id to validate
	 *
	 * @returns True if the id is valid, otherwise false
	 */
	public isValidId(noteId: string): boolean {
		return validate(noteId) && version(noteId) === 4;
	}
}
