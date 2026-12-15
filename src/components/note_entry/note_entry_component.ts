import { xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";

import { NoteEntryAudioComponent } from "./audio/note_entry_audio_component";
import { NoteEntryDateComponent } from "./date/note_entry_date_component";
import { NoteEntryFileComponent } from "./file/note_entry_file_component";
import { NoteEntryGeolocationComponent } from "./geolocation/note_entry_geolocation_component";
import { NoteEntryPhotoComponent } from "./photo/note_entry_photo_component";
import { NoteEntryTextComponent } from "./text/note_entry_text_component";
import { NoteEntryTrackComponent } from "./track/note_entry_track_component";
import { NoteEntryVideoComponent } from "./video/note_entry_video_component";
import { NoteEntryDragComponent } from "./drag/note_entry_drag_component";
import { NoteEntryDeleteComponent } from "./delete/note_entry_delete_component";

/** The entry types whose « i » panel describes a file. */
const INFO_TYPES: ReadonlySet<string> = new Set(["photo", "video", "file", "audio"]);

export class NoteEntryComponent extends EnhancedComponent {
	static template = xml`
		<div
			class="note-entry-component"
			t-att-data-id="props.id"
			t-attf-class="note-entry-{{props.type}}-component{{props.pulled ? ' note-entry-component--pulled' : ''}}"
		>
			<NoteEntryDeleteComponent id="props.id" editMode="props.editMode" deleteEntry.bind="props.deleteEntry" copyNotice="props.copyNotice" />
			<button
				t-if="hasInfo"
				type="button"
				class="note-entry__info"
				t-att-aria-label="t('aria.entry_info')"
				t-on-click.stop.prevent="onClickInfo"
			>i</button>
			<div
				class="note-entry__content"
			>
				<t
					t-component="getComponent()"
					id="props.id"
					params="props.params"
					fileInfo="props.fileInfo"
					editMode="props.editMode"
					deleteEntry.bind="props.deleteEntry"
					noteId="props.noteId"
					noteTitle="props.noteTitle"
				/>
			</div>
			<NoteEntryDragComponent editMode="props.editMode" />
		</div>
	`;

	static components = {
		NoteEntryDragComponent,
		NoteEntryDeleteComponent,
		NoteEntryAudioComponent,
		NoteEntryDateComponent,
		NoteEntryFileComponent,
		NoteEntryGeolocationComponent,
		NoteEntryPhotoComponent,
		NoteEntryTextComponent,
		NoteEntryTrackComponent,
		NoteEntryVideoComponent
	};

	/** In edit mode, a photo, video, file or audio entry has an « i » button. */
	get hasInfo(): boolean {
		return !!this.props.editMode && INFO_TYPES.has(this.props.type);
	}

	/** Asks the note to open the entry's « i » panel. */
	onClickInfo() {
		this.eventBus.trigger(Events.OPEN_ENTRY_INFO, { entryId: this.props.id });
	}

	getComponent() {
		switch (this.props.type) {
			case "audio":
				return NoteEntryAudioComponent;
			case "date":
				return NoteEntryDateComponent;
			case "file":
				return NoteEntryFileComponent;
			case "geolocation":
				return NoteEntryGeolocationComponent;
			case "photo":
				return NoteEntryPhotoComponent;
			case "text":
				return NoteEntryTextComponent;
			case "track":
				return NoteEntryTrackComponent;
			case "video":
				return NoteEntryVideoComponent;
		}
	}
}
