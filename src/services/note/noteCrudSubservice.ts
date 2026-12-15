import { NoNoteMatchError } from "../../js/errors";
import { Note } from "../../models/note";
import type { PerServerSyncStatus } from "../databaseService";
import { NoteService } from "./noteService";
import { mergeLocalEdit } from "./noteEditMerge";
import { cleanupRemovedEntries } from "./noteFileCleanup";

/**
 * How far a deletion reaches: "local" removes the note from this phone
 * only, its records in Odoo kept; "everywhere" also deletes them there.
 */
export type NoteDeleteMode = "everywhere" | "local";

/** Runs on a note about to be deleted; a rejection does not stop the deletion. */
export type BeforeNoteDelete = (note: Note, mode: NoteDeleteMode) => Promise<void>;

/**
 * Marks each server of configIds pending after an edit, except one in
 * conflict: its conflict is settled by the user's choice, and a pending
 * mark there would hide it and let the next sync push over it.
 */
function markPending(perServer: Record<string, PerServerSyncStatus>, configIds: string[]): void {
	for (const id of configIds) if (perServer[id] !== "conflict") perServer[id] = "pending";
}

export class NoteCrudSubservice {
	private _noteService: NoteService;
	private _beforeDelete: BeforeNoteDelete[] = [];

	constructor(newNoteService: NoteService) {
		this._noteService = newNoteService;
	}

	/**
	 * Adds a note.
	 *
	 * @param note - The note to add
	 *
	 * @returns True if the addition succeeded, otherwise false
	 */
	public async add(note: Note): Promise<boolean> {
		await this._noteService.db.addNote(note);
		return true;
	}

	/**
	 * Registers `hook`, run on every note before `delete` or `clear` removes
	 * it, in registration order, with the deletion's mode; data held outside
	 * the note (track points, a running recording, its Odoo copies) is
	 * released there.
	 */
	public onBeforeDelete(hook: BeforeNoteDelete): void {
		this._beforeDelete.push(hook);
	}

	private async runBeforeDelete(note: Note, mode: NoteDeleteMode): Promise<void> {
		for (const hook of this._beforeDelete) {
			try {
				await hook(note, mode);
			} catch (e) {
				console.warn("[note] before-delete hook failed:", e);
			}
		}
	}

	/**
	 * Frees, once notes are deleted, what their entries held on the device
	 * that no note left uses (see cleanupRemovedEntries). Never rejects.
	 */
	private async cleanupDeleted(notes: Note[]): Promise<void> {
		try {
			const left = await this._noteService.getNotes();
			await cleanupRemovedEntries(
				this._noteService.fileCleanup,
				notes.flatMap((n) => n.entries ?? []),
				left,
				{ removedNoteIds: notes.map((n) => n.id) },
			);
		} catch (e) {
			console.warn("[note] file cleanup failed:", e);
		}
	}

	/**
	 * Clears the list of notes, each deleted in mode "local", then frees
	 * their files.
	 */
	public async clear(): Promise<boolean> {
		const notes = await this._noteService.getNotes();
		for (const note of notes) {
			await this.runBeforeDelete(note, "local");
			await this._noteService.db.deleteNote(note.id);
		}
		await this.cleanupDeleted(notes);
		return true;
	}

	/**
	 * Deletes a note, then frees its files that no other note uses.
	 *
	 * @param noteId - The id of the target note
	 *
	 * @param mode - Handed to every before-delete hook; "local" by default
	 *
	 * @returns True if the deletion succeeded, otherwise false
	 *
	 * @throws NoNoteMatchError
	 * Thrown if the list of matches is empty.
	 */
	public async delete(noteId: string, mode: NoteDeleteMode = "local"): Promise<boolean> {
		const matches: Array<Note> = await this._noteService.matches(noteId);

		const matchingNote = matches?.[0];

		if (!matchingNote) {
			throw new NoNoteMatchError();
		}

		await this.runBeforeDelete(matchingNote, mode);
		await this._noteService.db.deleteNote(matchingNote.id);
		await this.cleanupDeleted([matchingNote]);
		return true;
	}

	/**
	 * Edits a note. Its modification date moves to now when the note
	 * written differs from the one stored (NoteService.touchIfChanged).
	 *
	 * @param noteId - The id of the target note
	 *
	 * @param newNote - The new version of the target note
	 *
	 * @returns True if the edit succeeded, otherwise false
	 *
	 * @throws NoNoteMatchError
	 * Thrown if the list of matches is empty.
	 */
	public async edit(noteId: string, newNote: Note): Promise<boolean> {
		const matches: Array<Note> = await this._noteService.matches(noteId);

		const noteToEdit = matches?.[0];

		if (!noteToEdit) {
			throw new NoNoteMatchError();
		}

		// Saved under the note's sync lock, together with the pending mark for
		// each server it is linked on: a push or pull settling at the same
		// time either sees this edit or runs after it. A note whose sync is
		// stopped is saved without any mark: no push would clear it. A server
		// in conflict stays so (markPending): nothing goes there before the
		// user's choice.
		const db = this._noteService.db;
		try {
			const configIds = await this.pendingTargets(noteId);
			await db.updateNotePerServerStatus(noteId, async (perServer) => {
				await db.updateNote(noteId, Object.assign({}, newNote));
				markPending(perServer, configIds);
			});
			if (configIds.length > 0) await db.refreshNoteSyncStatus(noteId);
		} catch {
			// Sync tables not yet migrated: save the note alone
			await db.updateNote(noteId, Object.assign({}, newNote));
		}
		await this._noteService.touchIfChanged(noteId, noteToEdit, newNote);

		return true;
	}

	/**
	 * The servers an edit of the note marks pending: those of its live
	 * links, none while its sync is stopped (getNoteSyncStop).
	 */
	private async pendingTargets(noteId: string): Promise<string[]> {
		const db = this._noteService.db;
		if (await db.getNoteSyncStop(noteId)) return [];
		return db.getLiveLinkConfigIds(noteId);
	}

	/**
	 * Saves an editor's note over the stored one, merged three ways under
	 * the note's sync lock (see mergeLocalEdit): since is the note as the
	 * editor last read or wrote it, so what a pull wrote meanwhile is kept
	 * wherever the editor changed nothing. Marks the note pending on its
	 * servers as edit does. Returns copies taken as it wrote: the editor's
	 * note then (mine) and the note written (saved), which the editor may
	 * have gone on changing since. The modification date moves to now when
	 * saved differs from the note stored until then.
	 *
	 * @throws NoNoteMatchError
	 * Thrown if the note is not stored.
	 */
	public async editSince(noteId: string, mine: Note, since: Note): Promise<{ mine: Note; saved: Note }> {
		const db = this._noteService.db;
		let result: { mine: Note; saved: Note } | null = null;
		let before: Note | null = null;
		const write = async () => {
			const stored = await db.getNoteById(noteId);
			if (!stored) throw new NoNoteMatchError();
			before = stored;
			const saved = mergeLocalEdit(since, mine, stored);
			result = { mine: JSON.parse(JSON.stringify(mine)), saved: JSON.parse(JSON.stringify(saved)) };
			await db.updateNote(noteId, Object.assign({}, saved));
		};
		try {
			const configIds = await this.pendingTargets(noteId);
			await db.updateNotePerServerStatus(noteId, async (perServer) => {
				await write();
				markPending(perServer, configIds);
			});
			if (configIds.length > 0) await db.refreshNoteSyncStatus(noteId);
		} catch (e: unknown) {
			if (e instanceof NoNoteMatchError) throw e;
			// Sync tables not yet migrated: save the note alone
			await write();
		}
		await this._noteService.touchIfChanged(noteId, before!, result!.saved);
		return result!;
	}
}
