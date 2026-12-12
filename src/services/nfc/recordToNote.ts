// Record read from a card -> note, clipboard or phone contact: what the
// records view's "New note", "Add to a note", "Copy" and "Add to the
// phone's Contacts" actions take from one record. A note is a card note
// (noteCard.ts), turned into note entries by noteFromCard /
// noteEntryFromCard, so every id comes from the note service.
// Pure: no DOM, no Capacitor.

import { maskWifi, maskWifiLines } from "../card/wifi";
import { formatLatLon } from "./geo";
import type { CardNote, CardNoteEntry } from "./noteCard";
import type { RecordView } from "./tagSummary";
import type { VCardFieldKey } from "./vcard";

/** One line of a contact's text: the field's label, then its value. */
export type FieldLine = (key: VCardFieldKey, value: string) => string;

/** The line a caller without labels gets: the field key, then the value. */
const keyLine: FieldLine = (key, value) => `${key}: ${value}`;

type ContactView = Extract<RecordView, { kind: "vcard" }>;

/** Characters of the first line kept in a title before "…". */
export const RECORD_TITLE_MAX = 60;

/**
 * The first line of `text` holding more than blanks, trimmed; longer than
 * RECORD_TITLE_MAX characters (code points, so an emoji is never split), it
 * keeps the first RECORD_TITLE_MAX, trailing blanks dropped, then "…". ""
 * when every line is blank.
 */
export function titleFromText(text: string): string {
  const line =
    text
      .split(/\r\n|\r|\n/)
      .map((l) => l.trim())
      .find((l) => l !== "") ?? "";
  const chars = Array.from(line);
  if (chars.length <= RECORD_TITLE_MAX) return line;
  return chars.slice(0, RECORD_TITLE_MAX).join("").trimEnd() + "…";
}

/**
 * The title of a contact's note: its formatted name (parseVCard falls back
 * on N), else its organisation, through titleFromText. "" when it has
 * neither.
 */
export function contactTitle(view: ContactView): string {
  const value = (key: VCardFieldKey) => view.fields.find((f) => f.key === key)?.value ?? "";
  return titleFromText(value("fn") || value("org"));
}

/**
 * A contact as text: one `line(key, value)` per field, in the view's order,
 * each value's line breaks folded into one space so a field stays on its
 * line. "" for a contact without fields.
 */
export function contactText(view: ContactView, line: FieldLine = keyLine): string {
  return view.fields.map((f) => line(f.key, f.value.replace(/\s*(?:\r\n|\r|\n)\s*/g, " "))).join("\n");
}

/**
 * The view without its Wi-Fi passwords: a `wifi` view keeps its `T` and
 * every other key, its `P` emptied (maskWifi) and its `password` null; a
 * `text` view has the `P` of each of its `WIFI:` lines emptied, `T` and the
 * other lines kept (maskWifiLines); any other view comes back as it is.
 */
export function withoutWifiPassword<V extends RecordView>(view: V): V {
  if (view.kind === "wifi") return { ...view, text: maskWifi(view.text), password: null };
  if (view.kind === "text") return { ...view, text: maskWifiLines(view.text) };
  return view;
}

/**
 * The new note a record makes: a text record, or a Wi-Fi network by its
 * text as read (password included), gives a title from its first line
 * (titleFromText) and one text entry with the whole text; a contact with
 * fields gives contactTitle and one text entry with contactText, written by
 * `line`. null for a record that does not make a note.
 */
export function recordNote(view: RecordView, line: FieldLine = keyLine): CardNote | null {
  if (view.kind === "text" || view.kind === "wifi") {
    return { title: titleFromText(view.text), entries: [{ type: "text", text: view.text }] };
  }
  if (view.kind === "vcard" && view.fields.length > 0) {
    return { title: contactTitle(view), entries: [{ type: "text", text: contactText(view, line) }] };
  }
  return null;
}

/**
 * The entries a record adds to an existing note: its text (a Wi-Fi
 * network's text as read), its URI as text, a contact with fields as
 * contactText written by `line`, or a point labelled with its name, else
 * its "lat, lon". Empty for a record that adds nothing.
 */
export function recordEntries(view: RecordView, line: FieldLine = keyLine): CardNoteEntry[] {
  switch (view.kind) {
    case "text":
    case "wifi":
      return [{ type: "text", text: view.text }];
    case "vcard":
      return view.fields.length > 0 ? [{ type: "text", text: contactText(view, line) }] : [];
    case "uri":
      return [{ type: "text", text: view.uri }];
    case "geo":
      return [
        {
          type: "geolocation",
          text: view.label || formatLatLon(view.lat, view.lon),
          latitude: view.lat,
          longitude: view.lon,
        },
      ];
    default:
      return [];
  }
}

/**
 * What "Copy" puts on the clipboard: the text, the URI, a point's
 * "lat, lon" (formatLatLon), or a Wi-Fi network's password. null for a
 * record without a copy action, a Wi-Fi network without a password
 * included.
 */
export function recordCopyText(view: RecordView): string | null {
  switch (view.kind) {
    case "text":
      return view.text;
    case "wifi":
      return view.password;
    case "uri":
      return view.uri;
    case "geo":
      return formatLatLon(view.lat, view.lon);
    default:
      return null;
  }
}

/**
 * The fields "Add to the phone's Contacts" hands to NfcPlugin.addToContacts:
 * the contact's fields by key. null for a record that is not a contact or
 * holds no field.
 */
export function recordContact(view: RecordView): Partial<Record<VCardFieldKey, string>> | null {
  if (view.kind !== "vcard" || view.fields.length === 0) return null;
  const fields: Partial<Record<VCardFieldKey, string>> = {};
  for (const f of view.fields) fields[f.key] = f.value;
  return fields;
}
