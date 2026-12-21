// Note <-> card: the part of a note that fits on an NFC card (title, text,
// dates, points), its envelope and plain-text renderings, the Odoo task link,
// the sanitizer for card data coming from outside the app, and the new local
// note built from a card. Pure.

import type {
  Note,
  NoteEntry,
  NoteEntryDateParams,
  NoteEntryGeolocationParams,
  NoteEntryTextParams,
} from "../../models/note";
import { wrapEnvelope } from "./erplibreJson";
import { formatLatLon, inRange } from "./geo";
import { MIME_ERPLIBRE_JSON, mimeRecord } from "./ndef";
import type { NdefRecord } from "./ndef";

export const NOTE_TYPE = "note";

export type CardNoteEntry =
  | { type: "text"; text: string }
  | { type: "date"; date: string }
  | { type: "geolocation"; text: string; latitude: number; longitude: number };

export interface CardNote {
  title: string;
  entries: CardNoteEntry[];
}

export type NotePartKey = "title" | "text" | "date" | "geolocation";
export type NoteMediaKey = "photo" | "audio" | "video" | "file" | "track";

export const NOTE_PART_KEYS: NotePartKey[] = ["title", "text", "date", "geolocation"];
export const NOTE_MEDIA_KEYS: NoteMediaKey[] = ["photo", "audio", "video", "file", "track"];

const TITLE_MAX = 200;
const TEXT_MAX = 10_000;
const POINT_TEXT_MAX = 200;
// A card date: YYYY-MM-DD, optionally with a time and a Z or ±HH:MM offset.
// Date.parse alone also accepts free text, such as a parenthesized comment.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

// True when the YYYY-MM-DD that starts `date` is a day of the calendar.
// Date.parse rolls an impossible day over (February 31 is read as early
// March) and only an impossible month or time is NaN; a date-only string
// is read in UTC, so a real day gives back its own text.
function isCalendarDay(date: string): boolean {
  const day = date.slice(0, 10);
  const time = Date.parse(day);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === day;
}

/**
 * The card content of a note and its media counts. Text entries keep only a
 * non-blank text; ids, paths, timestamps and translations are left out.
 */
export function snapshotNote(note: Note): { card: CardNote; media: Record<NoteMediaKey, number> } {
  const entries: CardNoteEntry[] = [];
  const media: Record<NoteMediaKey, number> = { photo: 0, audio: 0, video: 0, file: 0, track: 0 };
  for (const entry of note.entries) {
    if (entry.type === "text") {
      const { text } = entry.params as NoteEntryTextParams;
      if (typeof text === "string" && text.trim()) entries.push({ type: "text", text });
    } else if (entry.type === "date") {
      entries.push({ type: "date", date: (entry.params as NoteEntryDateParams).date });
    } else if (entry.type === "geolocation") {
      const p = entry.params as NoteEntryGeolocationParams;
      entries.push({ type: "geolocation", text: p.text ?? "", latitude: p.latitude, longitude: p.longitude });
    } else {
      media[entry.type] += 1;
    }
  }
  return { card: { title: note.title ?? "", entries }, media };
}

/** The card without the parts listed in `off`: an empty title, entries of those types removed. */
export function selectParts(card: CardNote, off: NotePartKey[]): CardNote {
  return {
    title: off.includes("title") ? "" : card.title,
    entries: card.entries.filter((e) => !off.includes(e.type)),
  };
}

/** True when the card has neither a non-blank title nor any entry. */
export function isEmptyCard(card: CardNote): boolean {
  return !card.title.trim() && card.entries.length === 0;
}

/** The compact JSON of the card's `note` envelope. */
export function noteEnvelopeText(card: CardNote): string {
  return JSON.stringify(wrapEnvelope(NOTE_TYPE, card));
}

/** One MIME record holding the compact `note` envelope of the card. */
export function noteEnvelopeRecord(card: CardNote): NdefRecord {
  return mimeRecord(MIME_ERPLIBRE_JSON, noteEnvelopeText(card));
}

/**
 * One line per item, in note order after the title: a text as is, a date as
 * its `YYYY-MM-DD` head, a point as `formatLatLon`. A blank title has no line.
 */
export function noteToPlainText(card: CardNote): string {
  const lines = card.title.trim() ? [card.title] : [];
  for (const e of card.entries) {
    if (e.type === "text") lines.push(e.text);
    else if (e.type === "date") lines.push(e.date.slice(0, 10));
    else lines.push(formatLatLon(e.latitude, e.longitude));
  }
  return lines.join("\n");
}

/**
 * The form view of the task `odooId` on the server `odooUrl`, normalized as
 * the sync reaches it: trimmed, trailing slashes dropped, and `https://`
 * prepended when the URL has no http(s) scheme. An application URL is free
 * text, and a link without a scheme opens nothing, or takes a host followed
 * by a port for the URI scheme.
 */
export function odooTaskUrl(odooUrl: string, odooId: number): string {
  const trimmed = odooUrl.trim().replace(/\/+$/, "");
  const base = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return `${base}/web#id=${odooId}&model=project.task&view_type=form`;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function entryFrom(raw: unknown): CardNoteEntry | null {
  if (!isPlainObject(raw)) return null;
  if (raw.type === "text" && typeof raw.text === "string") {
    return { type: "text", text: raw.text.slice(0, TEXT_MAX) };
  }
  if (
    raw.type === "date" &&
    typeof raw.date === "string" &&
    ISO_DATE.test(raw.date) &&
    isCalendarDay(raw.date)
  ) {
    // Stored re-serialized, never as read; an impossible time is NaN.
    const time = Date.parse(raw.date);
    return Number.isNaN(time) ? null : { type: "date", date: new Date(time).toISOString() };
  }
  if (
    raw.type === "geolocation" &&
    typeof raw.latitude === "number" &&
    typeof raw.longitude === "number" &&
    inRange(raw.latitude, raw.longitude)
  ) {
    const text = typeof raw.text === "string" ? raw.text.slice(0, POINT_TEXT_MAX) : "";
    return { type: "geolocation", text, latitude: raw.latitude, longitude: raw.longitude };
  }
  return null;
}

/**
 * A card rebuilt from untrusted data (a card read, a template): only the
 * whitelisted fields of text, date and point entries are copied, with the
 * length caps; any other entry or field is dropped. A non-string title reads
 * as "", a non-array `entries` as []. Null when no title and no entry remain.
 */
export function cardNoteFrom(data: unknown): CardNote | null {
  if (!isPlainObject(data)) return null;
  const title = typeof data.title === "string" ? data.title.slice(0, TITLE_MAX) : "";
  const entries: CardNoteEntry[] = [];
  if (Array.isArray(data.entries)) {
    for (const raw of data.entries) {
      const entry = entryFrom(raw);
      if (entry) entries.push(entry);
    }
  }
  const card = { title, entries };
  return isEmptyCard(card) ? null : card;
}

/** Factories of a new empty note and new empty entries, each with a fresh id. */
export interface NoteFactories {
  note: () => Note;
  text: () => NoteEntry;
  date: () => NoteEntry;
  geolocation: () => NoteEntry;
}

/**
 * A new note entry holding the card entry `e`, its id from `make`. A text
 * entry is editable; a point is timestamped `now` (ISO).
 */
export function noteEntryFromCard(e: CardNoteEntry, make: NoteFactories, now: string): NoteEntry {
  const entry = make[e.type]();
  if (e.type === "text") {
    entry.params = { text: e.text, readonly: false };
  } else if (e.type === "date") {
    entry.params = { date: e.date };
  } else {
    entry.params = { text: e.text, latitude: e.latitude, longitude: e.longitude, timestamp: Date.parse(now) };
  }
  return entry;
}

/**
 * A new note holding the card: its title, then one entry per card entry in
 * card order (noteEntryFromCard), dated `now` (ISO). Every id comes from
 * `make`, so nothing read from a card names or replaces an existing note or
 * entry.
 */
export function noteFromCard(card: CardNote, make: NoteFactories, now: string): Note {
  const note = make.note();
  note.title = card.title ?? "";
  note.date = now;
  for (const e of card.entries) note.entries.push(noteEntryFromCard(e, make, now));
  return note;
}
