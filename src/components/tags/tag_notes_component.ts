import { onMounted, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { Note } from "../../models/note";
import { Tag } from "../../models/tag";
import { NotesItemComponent } from "../note_list/item/note_list_item_component";
import { NoteDeleteDialogComponent } from "../note_list/delete_dialog/note_delete_dialog_component";

interface TagNotesState {
    tag: Tag | null;
    childTags: Tag[];
    notes: Note[];
    tagMap: Record<string, Tag>;
    loaded: boolean;
    showOptionsMenu: boolean;
    debugDialog: { visible: boolean; message: string };
    /** The note the delete dialog is open on; null while it is closed. */
    deleting: Note | null;
}

export class TagNotesComponent extends EnhancedComponent {
    declare state: TagNotesState;

    static components = { NotesItemComponent, NoteDeleteDialogComponent };

    static template = xml`
        <div id="tag-notes-component">

            <!-- Header -->
            <nav class="tag-notes__breadcrumb">
                <a href="#" t-on-click.stop.prevent="onBackClick"><t t-esc="t('nav.home')"/></a>
                <span class="tag-notes__sep">›</span>
                <span
                    t-if="state.tag"
                    class="tag-notes__current-tag"
                    t-att-style="'background-color:' + state.tag.color"
                    t-esc="state.tag.name"
                />
                <div class="breadcrumb__options-wrap tag-notes__options">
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
                        ><t t-esc="t('button.debug')"/></button>
                    </div>
                </div>
            </nav>

            <t t-if="state.loaded">

                <!-- Child tag navigation -->
                <div t-if="state.childTags.length > 0" id="tag-notes__children">
                    <p class="tag-notes__section-label"><t t-esc="t('label.subtags')"/></p>
                    <div class="tag-notes__child-chips">
                        <button
                            t-foreach="state.childTags"
                            t-as="child"
                            t-key="child.id"
                            class="tag-notes__child-chip"
                            t-att-style="'color:' + child.color + ';border-color:' + child.color"
                            t-on-click.stop.prevent="() => this.onChildTagClick(child.id)"
                        >
                            <t t-esc="child.name" />
                            <span class="tag-notes__child-chip-arrow">›</span>
                        </button>
                    </div>
                </div>

                <!-- Filtered notes -->
                <div id="tag-notes__list">
                    <p class="tag-notes__section-label">
                        <t t-esc="state.notes.length" />
                        note<t t-if="state.notes.length !== 1">s</t>
                    </p>
                    <ul class="tag-notes__note-list" t-if="state.notes.length > 0">
                        <NotesItemComponent
                            t-foreach="state.notes"
                            t-as="note"
                            t-key="note.id"
                            note="note"
                            editMode="false"
                            tagMap="state.tagMap"
                            syncSynced="0"
                            syncError="0"
                            openNote.bind="openNote"
                            editNote.bind="openNote"
                            deleteNote.bind="deleteNote"
                            onSort.bind="noop"
                        />
                    </ul>
                    <p t-else="" class="tag-notes__empty">
                        Aucune note pour ce tag.
                    </p>
                </div>

            </t>
            <t t-else="">
                <p class="tag-notes__loading"><t t-esc="t('label.loading')"/></p>
            </t>

        </div>
        <div
            t-if="state.debugDialog.visible"
            class="error-dialog-overlay"
            role="presentation"
            t-on-click.stop.prevent="closeDebugDialog"
        >
            <div class="error-dialog" role="dialog" aria-modal="true" t-on-click.stop="">
                <pre class="debug-dialog__message" t-esc="state.debugDialog.message"/>
                <div class="error-dialog__actions">
                    <button type="button" class="error-dialog__btn error-dialog__btn--note" t-on-click.stop.prevent="createDebugNote">📝 <t t-esc="t('button.add_note')"/></button>
                    <button type="button" class="error-dialog__btn error-dialog__btn--close" t-on-click.stop.prevent="closeDebugDialog"><t t-esc="t('button.close')"/></button>
                </div>
            </div>
        </div>
        <NoteDeleteDialogComponent t-if="state.deleting" note="state.deleting" onDone.bind="onDeleteDone"/>
    `;

    setup() {
        this.state = useState<TagNotesState>({
            tag: null,
            childTags: [],
            notes: [],
            tagMap: {},
            loaded: false,
            showOptionsMenu: false,
            debugDialog: { visible: false, message: "" },
            deleting: null,
        });
        onMounted(() => this.load());
    }

    private getTagId(): string {
        const params = this.router.getRouteParams(window.location.pathname);
        return decodeURIComponent(params?.get("id") ?? "");
    }

    async load() {
        const tagId = this.getTagId();
        if (!tagId) {
            this.state.loaded = true;
            return;
        }

        const allTags = await this.tagService.getAllTags();
        this.state.tagMap = Object.fromEntries(allTags.map((t) => [t.id, t]));

        const [tag, childTags, descendantIds] = await Promise.all([
            this.tagService.getTagById(tagId),
            this.tagService.getChildTags(tagId),
            this.tagService.getAllDescendantIds(tagId),
        ]);

        this.state.tag = tag;
        this.state.childTags = childTags;

        // Notes that carry this tag OR any descendant tag
        const relevantIds = new Set([tagId, ...descendantIds]);
        const allNotes = await this.noteService.getNotes();
        this.state.notes = allNotes.filter(
            (n) => !n.archived && n.tags.some((id) => relevantIds.has(id))
        );

        this.state.loaded = true;
    }

    toggleOptionsMenu() {
        this.state.showOptionsMenu = !this.state.showOptionsMenu;
    }

    onDebugClick() {
        this.state.showOptionsMenu = false;
        const tagName = this.state.tag?.name ?? "";
        const viewPath = tagName ? `Accueil › ${tagName}` : "Accueil";
        this.state.debugDialog = {
            visible: true,
            message: [
                `Vue       : ${viewPath}`,
                `Composant : tag_notes_component.ts`,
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

    onBackClick() {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/" });
    }

    onChildTagClick(tagId: string) {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: `/tags/${tagId}` });
    }

    openNote(noteId: string) {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {
            url: `/note/${encodeURIComponent(noteId)}`,
        });
    }

    /** Opens the delete dialog on the note; it asks how far the deletion goes (NoteDeleteDialogComponent). */
    deleteNote(noteId: string) {
        this.state.deleting = this.state.notes.find((n) => n.id === noteId) ?? null;
    }

    /** The delete dialog closed: a deleted note leaves the list. */
    onDeleteDone(deleted: boolean) {
        const noteId = this.state.deleting?.id;
        this.state.deleting = null;
        if (deleted) this.state.notes = this.state.notes.filter((n) => n.id !== noteId);
    }

    noop() {}
}
