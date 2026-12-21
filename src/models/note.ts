import type { Bbox } from "../services/map/trackStats";
import type { TrackHold } from "../services/map/trackOdoo";

export interface Note {
	id: string;
	title: string;
	date?: string;
	done: boolean;
	archived: boolean;
	pinned: boolean;
	priority?: 1 | 2 | 3 | 4;
	tags: Array<string>;
	entries: Array<NoteEntry>;
}

export interface NoteEntryAudioParams {
	path: string;
	/** Text produced by Whisper transcription, stored on the entry itself. */
	transcription?: string;
	/** Translation of the transcription text. */
	transcriptionTranslation?: string;
	/** Target language of the transcription translation ("fr" | "en"). */
	transcriptionTranslationLang?: string;
}

export interface NoteEntryDateParams {
	/** La date en format ISO */
	date: string
}

/**
 * A file the entry points to. path is a content:// URI for a linked file,
 * or an app-owned path for a copy. linked is true when path is the user's
 * original (never deleted by the app); copiedAt and originalUri are set on
 * an app copy only.
 */
export interface NoteFileRef {
	path: string;
	linked?: boolean;
	name?: string;
	mimeType?: string;
	size?: number;
	addedAt?: string;
	copiedAt?: string;
	originalUri?: string;
}

export interface NoteEntryPhotoParams extends NoteFileRef {
	/** Where the image came from. "camera" → re-edit reopens the
	 *  device camera; "gallery" → re-edit reopens the gallery picker.
	 *  Undefined is treated as "camera" for legacy entries created
	 *  before this field existed. */
	source?: "camera" | "gallery";
}

export interface NoteEntryTextParams {
	text: string;
	readonly: boolean;
	/** Translation of the text content. */
	translation?: string;
	/** Target language of the translation ("fr" | "en"). */
	translationLang?: string;
}

export interface NoteEntryVideoParams extends NoteFileRef {
	/** Where the video came from: the camera or a picked file. */
	source?: "camera" | "gallery";
	thumbnailPath?: string;
	/** Epoch ms of the last thumbnail write, appended to the poster URL as ?v= so the WebView reads the new image. */
	thumbnailVersion?: number;
	/** Text produced by Whisper transcription, stored on the entry itself. */
	transcription?: string;
	/** Translation of the transcription text. */
	transcriptionTranslation?: string;
	/** Target language of the transcription translation ("fr" | "en"). */
	transcriptionTranslationLang?: string;
}

export interface NoteEntryGeolocationParams {
	text: string;
	latitude: number;
	longitude: number;
	timestamp: number;
}

/** Any file; name and mimeType are always known. */
export interface NoteEntryFileParams extends NoteFileRef {
	name: string;
	mimeType: string;
}

/**
 * Summary of a recorded GPS track. The points themselves live in the
 * `track_points` table under the entry id; these figures are refreshed from
 * them while recording, so a note shows its track without reading the points.
 */
export interface NoteEntryTrackParams {
	name: string;
	state: "recording" | "paused" | "done";
	/** Epoch milliseconds when the recording started. */
	startedAt: number;
	/** Epoch milliseconds when the recording stopped; null until then. */
	endedAt: number | null;
	distanceM: number;
	/** Time inside segments, user pauses excluded. */
	elapsedS: number;
	/** Elapsed time minus stops. */
	movingS: number;
	pointCount: number;
	bbox: Bbox | null;
	/**
	 * Holds the track back from Odoo. Absent: sent as usual. "keep": the
	 * copy Odoo holds stays as it is, still tied to its task or opportunity,
	 * and is never updated. "remove": the copy is deleted from Odoo.
	 */
	odooHold?: TrackHold;
}

export type NoteEntryType = "audio" | "date" | "file" | "geolocation" | "photo" | "text" | "track" | "video";
export type NoteEntryParams = NoteEntryAudioParams |
	NoteEntryDateParams |
	NoteEntryFileParams |
	NoteEntryGeolocationParams |
	NoteEntryPhotoParams |
	NoteEntryTextParams |
	NoteEntryTrackParams |
	NoteEntryVideoParams;

export interface NoteEntry {
	id: string;
	type: NoteEntryType;
	params: NoteEntryParams;
}
