import { NoteEntry } from "../../models/note";
import type { PickKind, PickedFile } from "../../plugins/noteFilePlugin";
import { fileRefFromPicked } from "./noteFileEntry";
import { NoteService } from "./noteService";

export class NoteEntrySubservice {
  private _noteService: NoteService;

  constructor(newNoteService: NoteService) {
    this._noteService = newNoteService;
  }
  
  public getNewAudioEntry(): NoteEntry {
		return {
			id: this._noteService.getNewId(),
			type: "audio",
			params: {
				path: ""
			}
		}
	}

	public getNewDateEntry(): NoteEntry {
		return {
			id: this._noteService.getNewId(),
			type: "date",
			params: {
				date: ""
			}
		}
	}

	public getNewPhotoEntry(source: "camera" | "gallery" = "camera"): NoteEntry {
		return {
			id: this._noteService.getNewId(),
			type: "photo",
			params: {
				path: "",
				source,
			}
		}
	}

	public getNewTextEntry(): NoteEntry {
		return {
			id: this._noteService.getNewId(),
			type: "text",
			params: {
				text: "",
				readonly: false
			}
		};
	}

	public getNewVideoEntry(source: "camera" | "gallery" = "camera"): NoteEntry {
		return {
			id: this._noteService.getNewId(),
			type: "video",
			params: {
				path: "",
				source,
			}
		};
	}

	public getNewFileEntry(): NoteEntry {
		return {
			id: this._noteService.getNewId(),
			type: "file",
			params: {
				path: "",
				name: "",
				mimeType: "application/octet-stream",
			}
		};
	}

	/**
	 * An entry linking a picked file in place: the picked kind chooses the
	 * entry type (image → photo, video → video, any → file), the entry
	 * holds the content:// URI and the file's description.
	 */
	public getNewLinkedEntry(kind: PickKind, picked: PickedFile, now: Date = new Date()): NoteEntry {
		const ref = fileRefFromPicked(picked, now);
		const id = this._noteService.getNewId();
		if (kind === "image") return { id, type: "photo", params: { ...ref, source: "gallery" } };
		if (kind === "video") return { id, type: "video", params: { ...ref, source: "gallery" } };
		return { id, type: "file", params: { ...ref, name: picked.name, mimeType: picked.mimeType } };
	}

	/** A track entry about to record: state "recording", no points yet. */
	public getNewTrackEntry(name: string): NoteEntry {
		return {
			id: this._noteService.getNewId(),
			type: "track",
			params: {
				name,
				state: "recording",
				startedAt: Date.now(),
				endedAt: null,
				distanceM: 0,
				elapsedS: 0,
				movingS: 0,
				pointCount: 0,
				bbox: null,
			}
		};
	}

	public getNewGeolocationEntry(): NoteEntry {
		return {
			id: this._noteService.getNewId(),
			type: "geolocation",
			params: {
				text: "",
				latitude: 0.0,
				longitude: 0.0,
				timestamp: 0
			}
		}
	}
}