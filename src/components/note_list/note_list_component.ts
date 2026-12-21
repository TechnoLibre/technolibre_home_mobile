import { onMounted, onPatched, onWillDestroy, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { Sortable } from "sortablejs";

import { Dialog } from "@capacitor/dialog";
import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { Note } from "../../models/note";
import { Tag } from "../../models/tag";
import { resolveRoute } from "../../services/note/noteConflict";
import { buildShareNote, deviceShareSourceDeps } from "../../services/share/noteShareSource";
import type { ShareNote } from "../../services/share/noteShareTypes";
import { LongPress } from "../../utils/longPress";

import { HeadingComponent } from "../heading/heading_component";
import { NotesItemComponent } from "./item/note_list_item_component";
import { NoteListControlsComponent } from "./controls/note_list_controls_component";
import { NoteShareSheetComponent } from "../note/share_sheet/note_share_sheet_component";
import { NoteDeleteDialogComponent } from "./delete_dialog/note_delete_dialog_component";
import { DataWhereDialogComponent, DataWhereTarget } from "../options/sync_data/data_where_dialog_component";
import { NoteSyncSheetComponent } from "../note/sync_sheet/note_sync_sheet_component";

// @ts-ignore
import NoteAddIcon from "../../assets/icon/note_add.svg";

const ENV = {
    // @ts-ignore
    TITLE: import.meta.env.VITE_TITLE ?? "TITLE",
    // @ts-ignore
    LABEL_NOTE: import.meta.env.VITE_LABEL_NOTE ?? "Note",
    // @ts-ignore
    LOGO_KEY: import.meta.env.VITE_LOGO_KEY ?? "techno",
    // @ts-ignore
    WEBSITE_URL: import.meta.env.VITE_WEBSITE_URL ?? "https://erplibre.ca",
};

/** How long a note named by `?highlight=` keeps its highlight once it is shown. */
export const HIGHLIGHT_MS = 2000;

/** The note id of a `?highlight=<id>` query (decoded), or null when it is absent or empty. */
export function highlightParam(search: string): string | null {
	return new URLSearchParams(search).get("highlight") || null;
}

/**
 * The notes list. `/notes?highlight=<encodeURIComponent(noteId)>` names a
 * note to reveal: once the notes are read, a known note switches the list
 * to the archived or the active notes, whichever holds it, is scrolled to
 * the middle of the screen and carries notes-item--highlight for
 * HIGHLIGHT_MS. The query is replaced in the history by the bare path at
 * setup, so going Back to the list does not reveal the note again. An
 * unknown id changes nothing.
 */
export class NoteListComponent extends EnhancedComponent {
    // Module-level constants exposed to the static template so the xml`...`
    // literal stays interpolation-free and AOT-precompilable.
    lABEL_NOTE = ENV.LABEL_NOTE;
    noteAddIcon = NoteAddIcon;

	static template = xml`
		<div id="note-list-component">
			<header id="notes-header">
				<h1 id="notes-heading"><t t-esc="lABEL_NOTE"/>s</h1>
				<a
					id="notes-add"
					role="button"
					href="#"
					t-att-aria-label="t('button.new_note')"
					t-on-click.stop.prevent="onNoteAddClick"
				>
					<img t-att-src="noteAddIcon" alt="" aria-hidden="true"/>
				</a>
				<div class="breadcrumb__options-wrap">
					<button
						type="button"
						class="breadcrumb__options-btn"
						t-att-title="t('nav.options')"
						t-att-aria-label="t('aria.options')"
						aria-haspopup="menu"
						t-att-aria-expanded="state.showOptionsMenu ? 'true' : 'false'"
						t-on-click.stop.prevent="toggleOptionsMenu"
					>⋮</button>
					<div
						t-if="state.showOptionsMenu"
						class="breadcrumb__options-menu"
						role="menu"
					>
						<button
							type="button"
							class="breadcrumb__options-item"
							role="menuitem"
							t-on-click.stop.prevent="onDebugClick"
						>🐛 Debug</button>
					</div>
				</div>
			</header>
			<NoteListControlsComponent
				editMode="state.editMode"
				showArchivedNotes="state.showArchivedNotes"
				sortByPriority="state.sortByPriority"
				onToggleNoteListClick.bind="onToggleNoteListClick"
				onToggleEditModeClick.bind="onToggleEditModeClick"
				onToggleSortClick.bind="onToggleSortClick"
				selectedCount="state.selection.size"
				onShareSelectedClick.bind="shareSelected"
				onCancelSelectionClick.bind="clearSelection"
			/>
			<div t-if="state.pulledOnly" class="notes-pulled-filter">
				<p class="notes-pulled-filter__label" t-esc="t('note_pulled.filter')"/>
				<button
					type="button"
					class="notes-pulled-filter__all"
					t-on-click.stop.prevent="showAllNotes"
					t-esc="t('note_pulled.show_all')"
				/>
			</div>
			<section
				id="notes"
				t-ref="notes"
				t-on-pointerdown="onPressDown"
				t-on-pointermove="onPressMove"
				t-on-pointerup="onPressUp"
				t-on-pointercancel="onPressCancel"
				t-on-click.capture="onNotesClick"
			>
				<t t-set="currentNoteList" t-value="getCurrentNoteList()"></t>
				<t t-set="pinned" t-value="getPinned(currentNoteList)"></t>
				<t t-set="unpinned" t-value="getUnpinned(currentNoteList)"></t>
				<div
					id="notes__pinned"
					t-att-class="{
						'active': pinned.length !== 0
					}"
				>
					<h2 t-if="pinned.length > 0" class="notes-section-heading" t-esc="t('heading.pinned_notes')"/>
					<ul class="notes-list" t-att-aria-label="t('heading.pinned_notes')" t-ref="pinned">
						<NotesItemComponent
							t-foreach="pinned"
							t-as="noteItem"
							t-key="noteItem.id"
							note="noteItem"
							editMode="state.editMode"
							selected="state.selection.has(noteItem.id)"
							highlighted="state.highlightId === noteItem.id"
							tagMap="state.tagMap"
							syncSynced="state.syncCounts[noteItem.id] ? state.syncCounts[noteItem.id].synced : 0"
							syncError="state.syncCounts[noteItem.id] ? state.syncCounts[noteItem.id].error : 0"
							syncPending="state.syncCounts[noteItem.id] ? state.syncCounts[noteItem.id].pending : 0"
							pulled="state.pulledIds.has(noteItem.id)"
							conflict="state.pulledOnly and state.conflictIds.has(noteItem.id)"
							resolveConflict.bind="resolveConflict"
							openNote.bind="openNote"
							editNote.bind="editNote"
							deleteNote.bind="deleteNote"
							openWhere.bind="openWhere"
							openSync.bind="openSync"
							onSort.bind="onSort"
						/>
					</ul>
				</div>
				<div
					id="notes__unpinned"
					t-att-class="{
						'active': unpinned.length !== 0
					}"
				>
					<h2 t-if="unpinned.length > 0 and pinned.length > 0" class="notes-section-heading" t-esc="t('heading.notes')"/>
					<ul class="notes-list" t-att-aria-label="t('heading.notes')" t-ref="unpinned">
						<NotesItemComponent
							t-foreach="unpinned"
							t-as="noteItem"
							t-key="noteItem.id"
							note="noteItem"
							editMode="state.editMode"
							selected="state.selection.has(noteItem.id)"
							highlighted="state.highlightId === noteItem.id"
							tagMap="state.tagMap"
							syncSynced="state.syncCounts[noteItem.id] ? state.syncCounts[noteItem.id].synced : 0"
							syncError="state.syncCounts[noteItem.id] ? state.syncCounts[noteItem.id].error : 0"
							syncPending="state.syncCounts[noteItem.id] ? state.syncCounts[noteItem.id].pending : 0"
							pulled="state.pulledIds.has(noteItem.id)"
							conflict="state.pulledOnly and state.conflictIds.has(noteItem.id)"
							resolveConflict.bind="resolveConflict"
							openNote.bind="openNote"
							editNote.bind="editNote"
							deleteNote.bind="deleteNote"
							openWhere.bind="openWhere"
							openSync.bind="openSync"
							onSort.bind="onSort"
						/>
					</ul>
				</div>
				<div id="notes-empty" t-if="currentNoteList.length === 0 and !state.pulledOnly">
					<p t-if="state.showArchivedNotes" t-esc="t('message.no_archived_notes')"/>
					<p t-else="">
						<a class="notes-empty__add-link" role="button" href="#" t-on-click.stop.prevent="onNoteAddClick" t-esc="t('message.add_first_note')"/>
					</p>
				</div>
			</section>
			<div
				t-if="state.debugDialog.visible"
				class="error-dialog-overlay"
				role="presentation"
				t-on-click.stop.prevent="closeDebugDialog"
			>
				<div class="error-dialog" role="dialog" aria-modal="true" t-on-click.stop="">
					<pre class="debug-dialog__message" t-esc="state.debugDialog.message"/>
					<div class="error-dialog__actions">
						<button type="button" class="error-dialog__btn error-dialog__btn--note" t-on-click.stop.prevent="createDebugNote">📝 Ajouter une note</button>
						<button type="button" class="error-dialog__btn error-dialog__btn--close" t-on-click.stop.prevent="closeDebugDialog">Fermer</button>
					</div>
				</div>
			</div>
			<NoteShareSheetComponent t-if="state.shareNotes" notes="state.shareNotes" onClose.bind="closeShareSheet"/>
			<NoteDeleteDialogComponent t-if="state.deleting" note="state.deleting" onDone.bind="onDeleteDone"/>
			<DataWhereDialogComponent t-if="state.where" target="state.where" onClose.bind="closeWhere"/>
			<NoteSyncSheetComponent
				t-if="state.syncSheet"
				noteId="state.syncSheet"
				onClose.bind="closeSyncSheet"
				onChanged.bind="onSyncSheetChanged"
			/>
		</div>
	`;

	static components = {
		HeadingComponent, NotesItemComponent, NoteListControlsComponent, NoteShareSheetComponent, NoteDeleteDialogComponent,
		DataWhereDialogComponent, NoteSyncSheetComponent,
	};

	pinnedSortable: any = undefined;
	unpinnedSortable: any = undefined;

	pinnedRef = useRef("pinned");
	unpinnedRef = useRef("unpinned");
	notesRef = useRef("notes");

	/** The note to scroll to once its item is in the DOM; null when none is waiting. */
	private pendingReveal: string | null = null;
	/** Clears the highlight HIGHLIGHT_MS after the reveal; cleared at unmount. */
	private highlightTimer: ReturnType<typeof setTimeout> | undefined = undefined;

	setup() {
		this.state = useState({
			notes: new Array<Note>(),
			showArchivedNotes: false,
			editMode: false,
			sortByPriority: false,
			syncCounts: {} as Record<string, { synced: number; error: number; pending: number }>,
			tagMap: {} as Record<string, Tag>,
			showOptionsMenu: false,
			debugDialog: { visible: false, message: "" },
			/** The ids of the selected notes; the list is in selection mode while it is not empty. */
			selection: new Set<string>(),
			/** The notes the share sheet is open on; null while it is closed. */
			shareNotes: null as ShareNote[] | null,
			/** The note the delete dialog is open on; null while it is closed. */
			deleting: null as Note | null,
			/** What the inspector of where the data lives is open on; null while it is closed. */
			where: null as DataWhereTarget | null,
			/** The note whose « Synchro de cette note » sheet is open over the list; null while it is closed. */
			syncSheet: null as string | null,
			/** The note carrying notes-item--highlight; null when none does. */
			highlightId: null as string | null,
			/** The ids of the notes a sync changed that were not opened since: they wear the « Mis à jour » badge. */
			pulledIds: new Set<string>(),
			/** The ids of the notes in conflict on a server (getConflictNoteIds): /notes/updated lists them first, marked. */
			conflictIds: new Set<string>(),
			/**
			 * On /notes/updated the list shows the badged notes and those in conflict only, archived or not (no
			 * location outside a page: the whole list).
			 */
			pulledOnly: globalThis.location?.pathname === "/notes/updated",
		});
		// The node test environment builds the list without a window: nothing to reveal there
		const highlight = typeof window === "undefined" ? null : highlightParam(window.location.search);
		if (highlight) window.history.replaceState(window.history.state, "", window.location.pathname);
		onMounted(this.onMounted.bind(this));
		onPatched(() => this.flushReveal());
		onWillUnmount(() => clearTimeout(this.highlightTimer));
		// Load tags first so tagMap is populated before notes render
		this.getTags().then(() => this.reload()).then(() => {
			if (highlight) this.reveal(highlight);
		});
		const onTags = () => this.getTags();
		const onReload = () => this.reload();
		this.eventBus.addEventListener(Events.TAGS_UPDATED, onTags);
		// A sync ended or a pull changed a note: the notes, their badges and their sync counts may have changed
		this.eventBus.addEventListener(Events.RELOAD_NOTES, onReload);
		this.eventBus.addEventListener(Events.NOTE_PULLED, onReload);
		onWillDestroy(() => {
			this.eventBus.removeEventListener(Events.TAGS_UPDATED, onTags);
			this.eventBus.removeEventListener(Events.RELOAD_NOTES, onReload);
			this.eventBus.removeEventListener(Events.NOTE_PULLED, onReload);
		});
	}

	/** Reads the notes, the badges of the pulled ones, the notes in conflict and the sync counts again. */
	reload(): Promise<unknown> {
		return Promise.all([this.getNotes(), this.getPulledIds(), this.getConflictIds(), this.getNoteSyncCounts()]);
	}

	private onMounted() {
		// The template renders both refs unconditionally: they are set once mounted.
		this.pinnedSortable = Sortable.create(this.pinnedRef.el!, {
			animation: 150,
			easing: "cubic-bezier(0.37, 0, 0.63, 1)",
			ghostClass: "sortable-ghost",
			handle: ".notes-item-handle-component",
			onSort: this.onSort.bind(this, this.pinnedRef)
		});

		this.unpinnedSortable = Sortable.create(this.unpinnedRef.el!, {
			animation: 150,
			easing: "cubic-bezier(0.37, 0, 0.63, 1)",
			ghostClass: "sortable-ghost",
			handle: ".notes-item-handle-component",
			onSort: this.onSort.bind(this, this.unpinnedRef)
		});
		this.flushReveal();
	}

	/**
	 * Marks the note to reveal: the list switches to the archived or the
	 * active notes, whichever holds it, and the note is highlighted. The
	 * scroll waits for the render that shows its item (flushReveal, from
	 * onMounted or onPatched). A note not in the list changes nothing.
	 */
	private reveal(noteId: string) {
		const note = this.state.notes.find((n: Note) => n.id === noteId);
		if (!note) return;
		this.state.showArchivedNotes = !!note.archived;
		this.state.highlightId = noteId;
		this.pendingReveal = noteId;
	}

	/**
	 * Scrolls to the pending note once its item is rendered, then starts the
	 * timer that drops its highlight. Owl mounts on the next animation frame
	 * and the notes may be read before it: the first render showing the item
	 * ends either by onMounted or by onPatched, so both call it. Items are
	 * matched on dataset.id, so no selector is built from the id. Without a
	 * pending note or its item, it does nothing.
	 */
	private flushReveal() {
		const noteId = this.pendingReveal;
		if (!noteId) return;
		const items = this.notesRef.el?.querySelectorAll<HTMLElement>(".notes-item[data-id]") ?? [];
		const item = Array.from(items).find((el) => el.dataset.id === noteId);
		if (!item) return;
		this.pendingReveal = null;
		item.scrollIntoView?.({ block: "center" });
		clearTimeout(this.highlightTimer);
		this.highlightTimer = setTimeout(() => {
			if (this.state.highlightId === noteId) this.state.highlightId = null;
		}, HIGHLIGHT_MS);
	}

	onSort(ref: { el: HTMLElement | null }) {
		this.reorderNotes(ref);
	}

	async getNotes() {
		try {
			this.state.notes = await this.noteService.getNotes();
		} catch (error: unknown) {
			if (error instanceof Error) {
				Dialog.alert({ message: error.message });
			}
		}
	}

	async getTags() {
		try {
			const tags = await this.tagService.getAllTags();
			this.state.tagMap = Object.fromEntries(tags.map((t) => [t.id, t]));
		} catch { /* tags are non-critical */ }
	}

	async getNoteSyncCounts() {
		try {
			this.state.syncCounts = await this.databaseService.getNoteSyncCounts();
		} catch { /* sync counts are non-critical */ }
	}

	async getPulledIds() {
		try {
			this.state.pulledIds = await this.databaseService.getPulledNoteIds();
		} catch { /* badges are non-critical: a database that cannot read them shows none */ }
	}

	async getConflictIds() {
		try {
			this.state.conflictIds = await this.databaseService.getConflictNoteIds();
		} catch { /* marks are non-critical: a database that cannot read them shows none */ }
	}

	/** « Résoudre » of a note in conflict: opens it on its conflict sheet (resolveRoute). */
	resolveConflict(noteId: string) {
		this.navigate(resolveRoute(noteId));
	}

	/** « Toutes les notes » of the /notes/updated filter: back to the whole list. */
	showAllNotes() {
		this.navigate("/notes");
	}

	toggleOptionsMenu() {
		this.state.showOptionsMenu = !this.state.showOptionsMenu;
	}

	onDebugClick() {
		this.state.showOptionsMenu = false;
		this.state.debugDialog = {
			visible: true,
			message: [
				`Vue       : Notes`,
				`Composant : note_list_component.ts`,
				`Route     : ${window.location.pathname}`,
			].join("\n"),
		};
	}

	closeDebugDialog() {
		this.state.debugDialog.visible = false;
	}

	async createDebugNote() {
		const message = this.state.debugDialog.message;
		this.state.debugDialog.visible = false;
		const note = this.noteService.getNewNote(this.noteService.getNewId());
		note.title = "Debug";
		const entry = this.noteService.entry.getNewTextEntry();
		(entry.params as { text: string }).text = message;
		note.entries = [entry];
		await this.noteService.crud.add(note);
		this.navigate(`/note/${encodeURIComponent(note.id)}`);
	}

	onNoteAddClick() {
		const newId = this.noteService.getNewId();
		this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: `/note/${newId}` });
	}

	onToggleEditModeClick() {
		this.state.editMode = !this.state.editMode;
	}

	onToggleNoteListClick() {
		this.state.showArchivedNotes = !this.state.showArchivedNotes;
	}

	onToggleSortClick() {
		this.state.sortByPriority = !this.state.sortByPriority;
	}

	getCurrentNoteList(): Array<Note> {
		if (this.state.pulledOnly) {
			return this.state.notes.filter((note: Note) => this.state.pulledIds.has(note.id) || this.state.conflictIds.has(note.id));
		}
		if (this.state.showArchivedNotes) {
			return this.state.notes.filter((note: Note) => note.archived);
		} else {
			return this.state.notes.filter((note: Note) => !note.archived);
		}
	}

	getPinned(noteList: Array<Note>): Array<Note> {
		return this.sectionOrder(noteList.filter(note => note.pinned));
	}

	getUnpinned(noteList: Array<Note>): Array<Note> {
		return this.sectionOrder(noteList.filter(note => !note.pinned));
	}

	/** A section's notes by priority when asked, then, on /notes/updated, those in conflict first, each group in that order. */
	private sectionOrder(notes: Array<Note>): Array<Note> {
		const sorted = this.state.sortByPriority ? this.sortNotesByPriority(notes) : notes;
		if (!this.state.pulledOnly) return sorted;
		const conflict = (note: Note) => this.state.conflictIds.has(note.id);
		return [...sorted.filter(conflict), ...sorted.filter((note) => !conflict(note))];
	}

	private sortNotesByPriority(notes: Array<Note>): Array<Note> {
		const order = (p: number | undefined) => p ?? 5;
		return [...notes].sort((a, b) => order(a.priority) - order(b.priority));
	}

	// ─── Selection ───────────────────────────────────────────────────────

	/** A long press on a note selects it; the click that ends it is swallowed (onNotesClick). */
	private press = new LongPress((noteId) => {
		this.endingClick = true;
		this.state.selection.add(noteId);
	});
	/** A long press ran out and its click has not come yet: that click is to be swallowed. */
	private endingClick = false;
	/** The selected notes are being resolved for the share sheet. */
	private sharing = false;

	/**
	 * A press starts in the list (touch, pen or the main mouse button): on a
	 * note, outside its drag handle and out of edit mode, it may become a
	 * long press. It calls no preventDefault, so the list still scrolls. Any
	 * new press means the click of the last long press is no longer to come.
	 */
	onPressDown(ev: PointerEvent) {
		this.endingClick = false;
		if (ev.button > 0 || this.state.editMode) return;
		const target = ev.target as Element | null;
		if (!target || target.closest(".notes-item-handle-component")) return;
		const id = (target.closest(".notes-item") as HTMLElement | null)?.dataset.id;
		if (id) this.press.down(id, ev.clientX, ev.clientY);
	}

	onPressMove(ev: PointerEvent) {
		this.press.move(ev.clientX, ev.clientY);
	}

	onPressUp() {
		this.press.up();
	}

	/** The press was taken by the system (pointercancel, a scroll): no click of it is to come. */
	onPressCancel() {
		this.press.cancel();
		this.endingClick = false;
	}

	/**
	 * The click that ends a long press opens nothing and toggles nothing,
	 * wherever it lands in the list: swallowed in the capture phase of the
	 * list, before the note's own click.
	 */
	onNotesClick(ev: Event) {
		if (!this.endingClick) return;
		this.endingClick = false;
		ev.preventDefault();
		ev.stopPropagation();
	}

	/** Adds the note to the selection, or takes it out; the last one out ends the selection mode. */
	toggleSelected(noteId: string) {
		if (this.state.selection.has(noteId)) this.state.selection.delete(noteId);
		else this.state.selection.add(noteId);
	}

	clearSelection() {
		this.state.selection.clear();
	}

	/** The selected notes in the order the list shows them: pinned, then the others. */
	private selectedNotes(): Note[] {
		const list = this.getCurrentNoteList();
		return [...this.getPinned(list), ...this.getUnpinned(list)].filter((note) => this.state.selection.has(note.id));
	}

	/**
	 * Opens the share sheet on the selected notes, each resolved by
	 * buildShareNote (tags, Odoo links, media sizes) in the list's order. A
	 * tap while they are resolved is ignored.
	 */
	async shareSelected() {
		if (this.sharing) return;
		this.sharing = true;
		try {
			const deps = deviceShareSourceDeps(this.env);
			const shareNotes: ShareNote[] = [];
			for (const note of this.selectedNotes()) shareNotes.push(await buildShareNote(note, deps));
			if (shareNotes.length > 0) this.state.shareNotes = shareNotes;
		} catch (e: any) {
			console.warn("note list: share sheet not opened", e);
			await Dialog.alert({ title: this.t("note_share.dialog_title"), message: String(e?.message ?? e) });
		} finally {
			this.sharing = false;
		}
	}

	closeShareSheet() {
		this.state.shareNotes = null;
	}

	/** A tap on a note opens it; in selection mode it toggles the note instead. */
	openNote(noteId: string) {
		if (this.state.selection.size > 0) {
			this.toggleSelected(noteId);
			return;
		}
		const encodedId = encodeURIComponent(noteId);
		this.eventBus.trigger(Events.ROUTER_NAVIGATION, {
			url: `/note/${encodedId}`
		});
	}

	editNote(noteId: string) {
		const encodedId = encodeURIComponent(noteId);
		this.eventBus.trigger(Events.ROUTER_NAVIGATION, {
			url: `/notes/edit/${encodedId}`
		});
	}

	/** Opens the delete dialog on the note; it asks how far the deletion goes (NoteDeleteDialogComponent). */
	deleteNote(noteId: string) {
		this.state.deleting = this.state.notes.find((note: Note) => note.id === noteId) ?? null;
	}

	/** The delete dialog closed: the list is read again when the note was deleted. */
	onDeleteDone(deleted: boolean) {
		this.state.deleting = null;
		if (deleted) this.getNotes();
	}

	/** Opens the inspector of where the note lives, on this phone and on each server. */
	openWhere(noteId: string): void {
		this.state.where = { kind: "note", noteId };
	}

	closeWhere(): void {
		this.state.where = null;
	}

	/**
	 * A tap on a note's cloud opens « Synchro de cette note » over the list,
	 * the note itself staying closed; in selection mode it toggles the note,
	 * as a tap on the row does.
	 */
	openSync(noteId: string): void {
		if (this.state.selection.size > 0) {
			this.toggleSelected(noteId);
			return;
		}
		this.state.syncSheet = noteId;
	}

	closeSyncSheet(): void {
		this.state.syncSheet = null;
	}

	/** The sheet changed the note's sync (stop, resume, pull): its cloud is read again. */
	onSyncSheetChanged(): Promise<void> {
		return this.getNoteSyncCounts();
	}

	private get notes(): Array<Note> {
		return this.state.notes;
	}

	private reorderNotes(ref: { el: HTMLElement | null }) {
		const noteList = ref?.el;

		if (!noteList) {
			return;
		}

		const noteItems = Array.from(noteList.getElementsByClassName("notes-item"));
		const ids = noteItems.map(item => { return (item as HTMLElement).dataset.id });

		const stateNoteEnumeration = this.notes
			.filter((note: Note) => ids.includes(note.id))
			.map((note: Note) => this.locateNote(note));
		
		const notesCopy = [...this.notes];

		let i = 0;
		for (const enumeration of stateNoteEnumeration) {
			const note = this.getNoteFromList(ids[i], notesCopy);

			if (!note) {
				return;
			}

			this.notes[enumeration.index] = note;

			i++;
		}

		this.noteService.setNotes(this.notes);
	}

	private locateNote(note: Note): { index: number, id: string } {
		const index = this.notes.findIndex((currentNote: Note) => {
			return currentNote.id === note.id
		});
		
		return { index, id: note.id };
	}

	private getNoteFromList(id: string | undefined, noteList: Array<Note>): Note | undefined {
		return noteList
			.filter((note: Note) => note.id === id)
			?.[0];
	}
}
