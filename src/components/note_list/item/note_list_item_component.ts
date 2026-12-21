import { xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { NoteListItemHandleComponent } from "./handle/note_list_item_handle_component";
import { Tag } from "../../../models/tag";

import { t } from "../../../i18n";

import DeleteIcon from "../../../assets/icon/delete.svg";

/** What the cloud of a linked note shows: its mark, whether it is red, and its spoken text. */
export interface CloudBadge {
    mark: string;
    error: boolean;
    label: string;
}

/**
 * The cloud of a note from its counts over the live servers: synced,
 * in error (a conflict included) and waiting to be sent. Null when all
 * three are 0, i.e. the note has no link and shows no cloud.
 *
 * Any error wins: the cloud is red, marked « ! » and the error count.
 * Else a pending server marks it « ↑ », never ✓ nor a number, so a note
 * not yet sent never reads as synced. Else it reads ✓ for one synced
 * server and the count for two or more. The label names every non-zero
 * count, the one the mark shows first.
 */
export function cloudBadge(synced: number, error: number, pending = 0): CloudBadge | null {
    if (synced === 0 && error === 0 && pending === 0) return null;
    const errors = t("note_list.cloud_errors", { count: error });
    const syncedText = synced === 1
        ? t("note_list.cloud_synced_one")
        : t("note_list.cloud_synced_other", { count: synced });
    const pendingText = t("note_list.cloud_pending", { count: pending });
    if (error > 0) {
        let label = errors;
        if (synced > 0) label += ", " + syncedText;
        if (pending > 0) label += ", " + pendingText;
        return { mark: "!" + error, error: true, label };
    }
    if (pending > 0) {
        let label = pendingText;
        if (synced > 0) label += ", " + syncedText;
        return { mark: "↑", error: false, label };
    }
    return { mark: synced === 1 ? "✓" : String(synced), error: false, label: syncedText };
}

/**
 * A note of a list, as a button that calls openNote. selected marks it in
 * the list's selection mode (notes-item--selected, aria-pressed);
 * highlighted marks it while the list reveals it from its URL
 * (notes-item--highlight: a blue border, the hover background). Its
 * contextmenu is prevented, so a long press selects the note and never
 * opens the system menu.
 *
 * pulled shows the « Mis à jour » badge in the date row, for a note a sync
 * changed that was not opened since; the badge is aria-hidden, the li's
 * label saying it instead. conflict shows « En conflit » the same way,
 * followed by a « Résoudre » button of its own, which calls
 * resolveConflict with the note's id and never reaches the row.
 *
 * A linked note shows its cloud (cloudBadge of syncSynced, syncError and
 * syncPending, the last one read as 0 when absent): an inline SVG filled
 * with currentColor, so it takes the theme's text colour, or the error
 * colour when a server is in error. It is a button of its own: a tap
 * calls openSync with the note's id and never reaches the row, nor does
 * Enter or Space on it. Its mark is aria-hidden, its aria-label saying it.
 *
 * In edit mode its actions slide in: « ℹ » calls openWhere with the note's
 * id when the list passes openWhere (no prop, no button), then the delete
 * button calls deleteNote.
 */
export class NotesItemComponent extends EnhancedComponent {
    // Module-level constants exposed to the static template so the xml`...`
    // literal stays interpolation-free and AOT-precompilable.
    cloudBadge = cloudBadge;
    deleteIcon = DeleteIcon;

	static template = xml`
		<li
			class="notes-item"
			t-att-data-id="props.note.id"
			t-att-class="{
				'notes-item--done': props.note.done,
				'notes-item--selected': props.selected,
				'notes-item--highlight': props.highlighted,
				'has-tags': resolvedTags().length !== 0,
				'notes-item--priority-1': props.note.priority === 1,
				'notes-item--priority-2': props.note.priority === 2,
				'notes-item--priority-3': props.note.priority === 3,
				'notes-item--priority-4': props.note.priority === 4,
			}"
			role="button"
			tabindex="0"
			t-att-aria-label="t('aria.open_note_named', { title: props.note.title || t('label.untitled') }) + (props.pulled ? ', ' + t('note_pulled.badge_aria') : '') + (props.conflict ? ', ' + t('note_list.in_conflict_aria') : '')"
			t-att-aria-pressed="props.selected ? 'true' : false"
			t-on-click="() => this.props.openNote(props.note.id)"
			t-on-keydown="(ev) => (ev.key === 'Enter' || ev.key === ' ') ? this.props.openNote(props.note.id) : null"
			t-on-contextmenu.prevent=""
		>
			<NoteListItemHandleComponent
				editMode="props.editMode"
			/>
			<t t-set="resolvedTagList" t-value="resolvedTags()" />
			<div
				class="notes-item__tags"
				t-if="resolvedTagList.length !== 0"
				t-on-click.stop.prevent=""
			>
				<div
					t-foreach="resolvedTagList"
					t-as="rt"
					t-key="rt.id"
					class="notes-item__tag"
					t-att-style="'background-color:' + rt.color"
				>
					<t t-esc="rt.name"></t>
				</div>
			</div>
			<div class="notes-item__data">
				<p class="notes-item__title">
					<t t-esc="props.note.title"></t>
				</p>
				<div class="notes-item__date-row">
					<p
						class="notes-item__date"
						t-att-class="{
							'no-date': !props.note.date
						}"
					>
						<t t-if="props.note.date" t-esc="formatDate(props.note.date)"></t>
						<t t-else="" t-esc="'Sans date'"></t>
					</p>
					<span
						class="notes-item__pulled-badge"
						t-if="props.pulled"
						aria-hidden="true"
						t-esc="t('note_pulled.badge')"
					/>
					<span t-if="props.conflict" class="notes-item__conflict">
						<span class="notes-item__conflict-badge" aria-hidden="true" t-esc="t('note_list.in_conflict')"/>
						<button
							type="button"
							class="notes-item__conflict-resolve"
							t-att-aria-label="t('note_list.resolve_named', { title: props.note.title || t('label.untitled') })"
							t-on-click.stop.prevent="() => props.resolveConflict and props.resolveConflict(props.note.id)"
							t-on-keydown.stop=""
							t-esc="t('note_pulled.resolve')"
						/>
					</span>
					<t t-set="cloud" t-value="cloudBadge(props.syncSynced, props.syncError, props.syncPending or 0)"/>
					<button
						t-if="cloud"
						type="button"
						class="notes-item__sync-badge"
						t-att-class="{ 'notes-item__sync-badge--error': cloud.error }"
						t-att-aria-label="cloud.label"
						t-on-click.stop.prevent="() => props.openSync and props.openSync(props.note.id)"
						t-on-keydown.stop=""
					>
						<svg class="notes-item__cloud" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
							<path fill="currentColor" d="M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z"/>
						</svg>
						<span class="notes-item__cloud-mark" aria-hidden="true" t-esc="cloud.mark"/>
					</button>
				</div>
			</div>
			<div
				class="notes-item__actions"
				t-att-class="{
					'active': props.editMode,
					'notes-item__actions--where': !!props.openWhere
				}"
			>
				<button
					t-if="props.openWhere"
					type="button"
					class="notes-item__action notes-item__where"
					t-att-aria-label="t('data_map.where.open_named', { title: props.note.title || t('label.untitled') })"
					t-on-click.stop.prevent="() => this.props.openWhere(props.note.id)"
				>
					<span class="notes-item__where-icon" aria-hidden="true">ℹ</span>
				</button>
				<button
					type="button"
					class="notes-item__action notes-item__delete"
					t-att-aria-label="t('aria.delete_named', { title: props.note.title || t('label.untitled') })"
					t-on-click.stop.prevent="() => this.props.deleteNote(props.note.id)"
				>
					<img t-att-src="deleteIcon" alt="" aria-hidden="true"/>
				</button>
			</div>
		</li>
	`;

	static components = { NoteListItemHandleComponent };

	/** Resolve tag IDs to Tag objects using the reactive tagMap prop. */
	resolvedTags(): Tag[] {
		const tagMap: Record<string, Tag> = this.props.tagMap ?? {};
		return this.props.note.tags
			.map((id: string) => tagMap[id])
			.filter((t: Tag | undefined): t is Tag => t !== undefined);
	}

	formatDate(date: Date) {
		return new Date(date).toLocaleDateString();
	}
}
