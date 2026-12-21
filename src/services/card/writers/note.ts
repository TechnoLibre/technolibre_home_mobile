// Note writer: a picked note written as the ERPLibre note envelope, as plain
// text, or as a link to its task in Odoo. The draft holds a snapshot of the
// note, so composing never reads the note store. Pure.

import type { Note } from "../../../models/note";
import { parseEnvelope } from "../../nfc/erplibreJson";
import {
  NOTE_MEDIA_KEYS,
  NOTE_PART_KEYS,
  NOTE_TYPE,
  cardNoteFrom,
  isEmptyCard,
  noteEnvelopeText,
  noteToPlainText,
  odooTaskUrl,
  selectParts,
  snapshotNote,
} from "../../nfc/noteCard";
import type { CardNote, NoteMediaKey, NotePartKey } from "../../nfc/noteCard";
import type { Translate, WriterLogic, WriterPart } from "../writer";

export type NoteFormat = "erplibre" | "text" | "odoo_link";

/**
 * `card` and `media` are the snapshot of note `noteId`; `odoo` is its synced
 * task, set only when both the id and the server URL are known. `off` lists
 * the card parts left out; `lang` is the language of the text record.
 */
export interface NoteDraft {
  noteId: string | null;
  card: CardNote | null;
  media: Record<NoteMediaKey, number>;
  odoo: { id: number; url: string } | null;
  format: NoteFormat;
  off: NotePartKey[];
  lang: string;
}

function noMedia(): Record<NoteMediaKey, number> {
  return { photo: 0, audio: 0, video: 0, file: 0, track: 0 };
}

function mediaLabel(key: NoteMediaKey, t: Translate): string {
  if (key === "photo") return t("nfc.part.photo");
  if (key === "audio") return t("nfc.part.audio");
  if (key === "video") return t("nfc.part.video");
  if (key === "track") return t("nfc.part.track");
  return t("nfc.part.file");
}

/** The card parts present in the snapshot, each with its count or first value. */
function cardParts(draft: NoteDraft, card: CardNote, t: Translate): WriterPart[] {
  const count = (type: string) => card.entries.filter((e) => e.type === type).length;
  const firstDate = card.entries.find((e) => e.type === "date");
  const details: Record<NotePartKey, string | null> = {
    title: card.title.trim() ? card.title : null,
    text: count("text") ? t("nfc.note.paragraphs", { count: count("text") }) : null,
    date: firstDate?.type === "date" ? firstDate.date.slice(0, 10) : null,
    geolocation: count("geolocation") ? t("nfc.note.points", { count: count("geolocation") }) : null,
  };
  const labels: Record<NotePartKey, string> = {
    title: t("nfc.part.title"),
    text: t("nfc.part.text"),
    date: t("nfc.part.date"),
    geolocation: t("nfc.part.geolocation"),
  };
  return NOTE_PART_KEYS.filter((key) => details[key] !== null).map((key) => ({
    key,
    label: labels[key],
    detail: details[key] as string,
    on: !draft.off.includes(key),
  }));
}

/** One disabled part per media type the note holds; the reason points to the Odoo link when there is one. */
function mediaParts(draft: NoteDraft, t: Translate): WriterPart[] {
  const reason = draft.odoo ? t("nfc.note.media_reason_odoo") : t("nfc.note.media_reason");
  return NOTE_MEDIA_KEYS.filter((key) => draft.media[key] > 0).map((key) => ({
    key,
    label: mediaLabel(key, t),
    detail: String(draft.media[key]),
    on: false,
    disabledReason: reason,
  }));
}

export const noteWriter: WriterLogic<NoteDraft> = {
  id: "note",
  labelKey: "nfc.writer.note.label",
  hintKey: "nfc.writer.note.hint",
  icon: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5",
  tint: "#e6f4ee",
  ink: "#1f6b47",
  order: 20,
  media: ["nfc", "qr"],
  available: () => true,
  newDraft: (ctx) => ({
    noteId: null,
    card: null,
    media: noMedia(),
    odoo: null,
    format: "erplibre",
    off: [],
    lang: ctx.locale,
  }),
  compose(draft) {
    if (!draft.card) return { ok: false, error: "no_note" };
    if (draft.format === "odoo_link") {
      if (!draft.odoo) return { ok: false, error: "not_synced" };
      return { ok: true, contents: [{ kind: "uri", uri: odooTaskUrl(draft.odoo.url, draft.odoo.id) }] };
    }
    const card = selectParts(draft.card, draft.off);
    if (isEmptyCard(card)) return { ok: false, error: "empty" };
    if (draft.format === "text") {
      return { ok: true, contents: [{ kind: "text", text: noteToPlainText(card), lang: draft.lang }] };
    }
    return { ok: true, contents: [{ kind: "json", text: noteEnvelopeText(card) }] };
  },
  // The Odoo link is one fixed part; the other formats list the card parts
  // present, then the media that never fit on a card.
  parts(draft, t) {
    if (draft.format === "odoo_link") {
      const url = draft.odoo ? odooTaskUrl(draft.odoo.url, draft.odoo.id) : "";
      return [{ key: "link", label: t("nfc.part.link"), detail: url, on: true, fixed: true }];
    }
    if (!draft.card) return [];
    return [...cardParts(draft, draft.card, t), ...mediaParts(draft, t)];
  },
  // Only card parts toggle; `off` is rebuilt in NOTE_PART_KEYS order.
  setPart(draft, key, on) {
    if (!NOTE_PART_KEYS.includes(key as NotePartKey)) return;
    const keys = new Set(draft.off);
    if (on) keys.delete(key as NotePartKey);
    else keys.add(key as NotePartKey);
    draft.off = NOTE_PART_KEYS.filter((k) => keys.has(k));
  },
  title: (draft, t) => (draft.card?.title.trim() ? draft.card.title : t("nfc.note.untitled")),
  offersOpenApp: (draft) => draft.format !== "odoo_link",
  // The envelope needs ERPLibre, the text an NFC app on a card and any
  // camera in a QR code; the Odoo link is a web link the browser opens.
  reach(draft, medium) {
    if (draft.format === "erplibre") return "erplibre";
    return draft.format === "text" && medium === "nfc" ? "nfc_app" : "anywhere";
  },
  wantsFirst: (draft) => draft.format === "erplibre",
  // A `note` envelope whose data passes cardNoteFrom; the draft is bound to
  // no local note and no Odoo task.
  recognize(c) {
    if (c.kind !== "json") return null;
    const parsed = parseEnvelope(c.text);
    if (!parsed.ok || parsed.envelope.type !== NOTE_TYPE) return null;
    const card = cardNoteFrom(parsed.envelope.data);
    if (!card) return null;
    return { noteId: null, card, media: noMedia(), odoo: null, format: "erplibre", off: [], lang: "fr" };
  },
};

/**
 * Binds the draft to `note`: snapshot, media counts, Odoo task (only when both
 * the id and the URL are set), every part back on. A draft on the Odoo link
 * format whose new note has no task falls back to the ERPLibre format.
 */
export function fillNoteDraft(
  draft: NoteDraft,
  note: Note,
  sync: { odooId: number | null; odooUrl: string | null },
): void {
  const { card, media } = snapshotNote(note);
  draft.noteId = note.id;
  draft.card = card;
  draft.media = media;
  draft.odoo = sync.odooId !== null && sync.odooUrl ? { id: sync.odooId, url: sync.odooUrl } : null;
  draft.off = [];
  if (draft.format === "odoo_link" && !draft.odoo) draft.format = "erplibre";
}
