import { xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { NoteListItemHandleComponent } from "./handle/note_list_item_handle_component";
import { Tag } from "../../../models/tag";

import DeleteIcon from "../../../assets/icon/delete.svg";
// @ts-ignore
import CloudSyncIcon from "../../../assets/icon/cloud_sync.svg";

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
 * label saying it instead.
 *
 * In edit mode its actions slide in: « ℹ » calls openWhere with the note's
 * id when the list passes openWhere (no prop, no button), then the delete
 * button calls deleteNote.
 */
export class NotesItemComponent extends EnhancedComponent {
    // Module-level constants exposed to the static template so the xml`...`
    // literal stays interpolation-free and AOT-precompilable.
    cloudSyncIcon = CloudSyncIcon;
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
			t-att-aria-label="t('aria.open_note_named', { title: props.note.title || t('label.untitled') }) + (props.pulled ? ', ' + t('note_pulled.badge_aria') : '')"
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
					<div
						class="notes-item__sync-badge"
						t-if="props.syncSynced > 0 || props.syncError > 0"
						t-att-aria-label="(props.syncSynced > 0 ? t('aria.sync_synced', { count: props.syncSynced }) : '') + (props.syncError > 0 ? ' ' + t('aria.sync_errors', { count: props.syncError }) : '')"
					>
						<img t-att-src="cloudSyncIcon" alt="" aria-hidden="true"/>
						<span
							t-if="props.syncSynced > 0"
							class="notes-item__sync-count--synced"
							t-esc="props.syncSynced"
							aria-hidden="true"
						/>
						<span
							t-if="props.syncError > 0"
							class="notes-item__sync-count--error"
							t-esc="props.syncError"
							aria-hidden="true"
						/>
					</div>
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
			.filter((t): t is Tag => t !== undefined);
	}

	formatDate(date: Date) {
		return new Date(date).toLocaleDateString();
	}
}
