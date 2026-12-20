export const Events: Record<string, string> = {
	ROUTER_NAVIGATION: "routernav",
	TAG_MANAGER: "tag_manager",
	DATE_PICKER: "date_picker",
	GEOLOCATION: "geolocation",
	FOCUS_LAST_ENTRY: "focus_last_entry",
	OPEN_CAMERA: "open_camera",
	CLOSE_CAMERA: "close_camera",
	SET_AUDIO_RECORDING: "set_audio_recording",
	SET_VIDEO_RECORDING: "set_video_recording",
	SET_PHOTO: "set_photo",
	/** Ask to pick a new file for a file entry — detail { entryId }. */
	RELINK_ENTRY: "relink_entry",
	/** Open the « i » panel of a file entry — detail { entryId }. */
	OPEN_ENTRY_INFO: "open_entry_info",
	RELOAD_NOTES: "reload_notes",
	SET_INTENT: "set_intent",
	SCROLL_TO_LAST_ENTRY: "scroll_to_last_entry",
	/** A pull changed a note — detail { noteId }. */
	NOTE_PULLED: "note_pulled",
	/**
	 * A sync run (background flush, network restore, a pull woken by ntfy or the poll timer) changed notes or put
	 * them in a new conflict — detail { noteIds, conflictNoteIds }, each note once per list.
	 */
	NOTES_PULLED_RUN: "notes_pulled_run",
	DEV_MODE_UNLOCKED: "dev_mode_unlocked",
	/** Developer mode was turned off (lockDevMode): the developer rows and page hide their tools. */
	DEV_MODE_LOCKED: "dev_mode_locked",
	ADD_TRANSCRIPTION_TEXT: "add_transcription_text",
	SET_ENTRY_TRANSCRIPTION: "set_entry_transcription",
	SET_ENTRY_TRANSLATION: "set_entry_translation",
	/** `{ entryId, params }`: new params of a track entry, for the note showing it. */
	SET_TRACK_PARAMS: "set_track_params",
	/** `{ entryId }`: a track entry was just closed (done); a flush queues its upload. */
	TRACK_FINISHED: "track_finished",
	/** `{}`: rows were queued in the outbox outside a sync (a note deleted everywhere); a flush sends them. */
	OUTBOX_QUEUED: "outbox_queued",
	NOTE_TAGS_UPDATED: "note_tags_updated",
	TAGS_UPDATED: "tags_updated",
	STREAMDECK_NOTE_PAGE_ACTIVE: "streamdeck_note_page_active",
	STREAMDECK_ADD_AUDIO: "streamdeck_add_audio",
	STREAMDECK_ADD_VIDEO: "streamdeck_add_video",
	STREAMDECK_ADD_LOCATION: "streamdeck_add_location",
	/** Fired by ApplicationsGalleryComponent on mount/unmount with
	 *  the current image list so the controller can paint deck thumbs. */
	STREAMDECK_GALLERY_PAGE_ACTIVE: "streamdeck_gallery_page_active",
	/** Controller → component: open the image at the given index in
	 *  fullscreen on the mobile. */
	STREAMDECK_GALLERY_OPEN: "streamdeck_gallery_open",
	/** Controller → component: close fullscreen / navigate back. */
	STREAMDECK_GALLERY_BACK: "streamdeck_gallery_back",
	/** deckSleepCoupling → controller and Options › Sleep: keep deck lit
	 *  during phone sleep instead of dimming brightness to 0 on hidden. */
	STREAMDECK_KEEP_AWAKE: "streamdeck_keep_awake",
	/** deckSleepCoupling → Options › Stream Deck: both power options as
	 *  the plugin now stores them, after a write from another section. */
	STREAMDECK_POWER_OPTIONS: "streamdeck_power_options",
	/** The chat cache changed — the screens reread conversations and counters. */
	CHAT_CHANGED: "chatchanged",
	/** receiveLaunchTag → NfcReceivedNoticeComponent: a card's records wait
	 *  for the received screen while another screen is shown. */
	NFC_RECEIVED_WAITING: "nfc_received_waiting",
	/** A state an Options row shows may have changed (a setting, a sync that ended): the page reads its states again. */
	OPTIONS_STATUS_CHANGED: "options_status_changed",
	/** Options page → a row component: unfold the row named by detail { id }, scroll to it, focus its header. */
	OPTIONS_REVEAL: "options_reveal",
	/** An Options section → the other sections: the section named by detail { id } just opened; every other open one closes. */
	OPTIONS_FOLD_OPENED: "options_fold_opened",
	/** A track entry → its note screen: open the inspector of where the data lives, detail a DataWhereTarget. */
	OPEN_DATA_WHERE: "open_data_where",
	/** A track entry left a note for another (moveTrackEntry) — detail { fromNoteId, toNoteId, entryId }. */
	TRACK_ENTRY_MOVED: "track_entry_moved",
}
