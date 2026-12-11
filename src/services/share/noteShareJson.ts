import type { Note, NoteEntryParams, NoteEntryType } from "../../models/note";
import { wrapEnvelope } from "../nfc/erplibreJson";
import { orderedTags } from "./noteShareText";
import type { ShareNote, ShareOptions } from "./noteShareTypes";

/**
 * Version of the shared note's JSON: the shape of `data` below. Any change
 * of that shape increments it, so a future import can tell the forms apart.
 */
export const NOTE_SHARE_JSON_VERSION = 1;

/** A tag as the JSON writes it: by name and colour, never by id. */
interface JsonTag {
    name: string;
    color: string;
}

/** A note entry as the JSON writes it: its type and params, a media's path being its path in the zip. */
interface JsonEntry {
    type: NoteEntryType;
    params: NoteEntryParams;
}

interface JsonNote {
    title: string;
    date?: string;
    done: boolean;
    priority?: Note["priority"];
    tags: JsonTag[];
    entries: JsonEntry[];
}

const MEDIA_TYPES = new Set<NoteEntryType>(["photo", "audio", "video", "file"]);

/** Params that only the Transcriptions option lets out. */
const TRANSCRIPTION_KEYS = ["transcription", "transcriptionTranslation", "transcriptionTranslationLang"];

/** Params that only the Translations option lets out. */
const TRANSLATION_KEYS = ["translation", "translationLang", "transcriptionTranslation", "transcriptionTranslationLang"];

/**
 * An entry's params as the JSON writes them: a copy without what the
 * options leave out of the text (transcriptions, translations) and without
 * thumbnailPath, a path of the device to a file the zip does not hold.
 */
function sharedParams(params: NoteEntryParams, options: ShareOptions): Record<string, unknown> {
    const copy: Record<string, unknown> = { ...params };
    delete copy.thumbnailPath;
    delete copy.linked;
    delete copy.originalUri;
    delete copy.addedAt;
    delete copy.copiedAt;
    if (!options.transcriptions) for (const key of TRANSCRIPTION_KEYS) delete copy[key];
    if (!options.translations) for (const key of TRANSLATION_KEYS) delete copy[key];
    return copy;
}

/**
 * The note.json of a shared note: the ERPLibre envelope
 * { type: "note", version, data }. data holds the title, date, done and
 * priority, the tags (only when "header" is checked and the Tags option
 * is on, in the note's order) and the checked entries in the note's
 * order, their params cut as sharedParams does. A media entry's path
 * becomes `media/<name>`, its name taken from zipNames by entry id; a media
 * with no name there is not in the zip and is left out.
 */
export function toShareJson(
    sn: ShareNote, checked: Set<string>, zipNames: Map<string, string>, options: ShareOptions,
): string {
    const { note } = sn;
    const tags = checked.has("header") && options.tags
        ? orderedTags(sn).map((t) => ({ name: t.name, color: t.color }))
        : [];
    const entries: JsonEntry[] = [];
    for (const entry of note.entries) {
        if (!checked.has(entry.id)) continue;
        const params = sharedParams(entry.params, options);
        if (!MEDIA_TYPES.has(entry.type)) {
            entries.push({ type: entry.type, params: params as unknown as NoteEntryParams });
            continue;
        }
        const name = zipNames.get(entry.id);
        if (name !== undefined) {
            entries.push({ type: entry.type, params: { ...params, path: `media/${name}` } as unknown as NoteEntryParams });
        }
    }
    const data: JsonNote = {
        title: note.title,
        ...(note.date !== undefined ? { date: note.date } : {}),
        done: note.done,
        ...(note.priority !== undefined ? { priority: note.priority } : {}),
        tags,
        entries,
    };
    return JSON.stringify(wrapEnvelope("note", data, NOTE_SHARE_JSON_VERSION));
}
