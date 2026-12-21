import { describe, expect, it } from "vitest";
import { translations as en } from "../i18n/en";
import type { Note } from "../models/note";
import { MIME_ERPLIBRE_JSON, decodeRecord, mimeRecord, toWire } from "../services/nfc/ndef";
import {
  cardNoteFrom,
  noteEnvelopeRecord,
  noteToPlainText,
  odooTaskUrl,
  snapshotNote,
} from "../services/nfc/noteCard";
import { contentOfRecord, toNdef } from "../services/card/nfcEncode";
import type { WriterContext } from "../services/card/writer";
import { fillNoteDraft, noteWriter } from "../services/card/writers/note";
import type { NoteDraft } from "../services/card/writers/note";

const ctx = { locale: "en" } as unknown as WriterContext;

/** The English dictionary with `{param}` substitution, like the app's `t`. */
const t = (key: string, params: Record<string, unknown> = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), en[key] ?? key);

const ODOO_URL = "https://odoo.example.org/web#id=42&model=project.task&view_type=form";

function fixture(): Note {
  return {
    id: "note-1",
    title: "Titre",
    done: false,
    archived: false,
    pinned: false,
    tags: [],
    entries: [
      { id: "e1", type: "text", params: { text: "Un", readonly: false } },
      { id: "e2", type: "text", params: { text: "Deux", readonly: false } },
      { id: "e3", type: "text", params: { text: "  ", readonly: false } },
      { id: "e4", type: "date", params: { date: "2026-12-01T09:30:00.000Z" } },
      {
        id: "e5",
        type: "geolocation",
        params: { text: "Parc", latitude: 45.5017, longitude: -73.5673, timestamp: 1700000000000 },
      },
      { id: "e6", type: "photo", params: { path: "/photos/a.jpg" } },
      { id: "e7", type: "photo", params: { path: "/photos/b.jpg" } },
      { id: "e8", type: "audio", params: { path: "/audio/c.m4a" } },
      { id: "e9", type: "file", params: { path: "content://com.example.docs/document/43", name: "devis.pdf" } },
    ],
  };
}

function filledDraft(sync = { odooId: null as number | null, odooUrl: null as string | null }): NoteDraft {
  const d = noteWriter.newDraft(ctx);
  fillNoteDraft(d, fixture(), sync);
  return d;
}

function payloadText(draft: NoteDraft): string {
  const out = noteWriter.compose(draft);
  if (!out.ok) throw new Error(out.error);
  return new TextDecoder().decode(toNdef(out.contents[0]).payload);
}

describe("note card", () => {
  it("snapshots text, dates and points, counts media", () => {
    const { card, media } = snapshotNote(fixture());
    expect(card).toEqual({
      title: "Titre",
      entries: [
        { type: "text", text: "Un" },
        { type: "text", text: "Deux" },
        { type: "date", date: "2026-12-01T09:30:00.000Z" },
        { type: "geolocation", text: "Parc", latitude: 45.5017, longitude: -73.5673 },
      ],
    });
    expect(media).toEqual({ photo: 2, audio: 1, video: 0, file: 1, track: 0 });
  });

  it("counts a GPS track among the media and lists it as left out", () => {
    const note = fixture();
    note.entries.push({
      id: "e10",
      type: "track",
      params: {
        name: "Walk",
        state: "done",
        startedAt: 1700000000000,
        endedAt: 1700000600000,
        distanceM: 1200,
        elapsedS: 600,
        movingS: 540,
        pointCount: 120,
        bbox: null,
      },
    });
    expect(snapshotNote(note).media.track).toBe(1);

    const d = noteWriter.newDraft(ctx);
    fillNoteDraft(d, note, { odooId: null, odooUrl: null });
    const track = noteWriter.parts(d, t).find((p) => p.key === "track");
    expect(track).toMatchObject({
      label: "GPS track",
      detail: "1",
      on: false,
      disabledReason: "Too large for a card or a QR code",
    });
  });

  it("writes the note envelope compact", () => {
    const { card } = snapshotNote(fixture());
    const record = noteEnvelopeRecord(card);
    expect(new TextDecoder().decode(record.type)).toBe(MIME_ERPLIBRE_JSON);
    expect(new TextDecoder().decode(record.payload)).toBe(JSON.stringify({ type: "note", version: 1, data: card }));
  });

  it("renders plain text line by line", () => {
    const { card } = snapshotNote(fixture());
    expect(noteToPlainText(card)).toBe("Titre\nUn\nDeux\n2026-12-01\n45.501700, -73.567300");
  });

  it("builds the Odoo task URL", () => {
    expect(odooTaskUrl("https://odoo.example.org/", 42)).toBe(ODOO_URL);
    expect(odooTaskUrl("https://odoo.example.org", 42)).toBe(ODOO_URL);
    expect(odooTaskUrl(" odoo.example.org/ ", 42)).toBe(ODOO_URL);
    expect(odooTaskUrl("odoo.example.org:8069", 42)).toBe(
      "https://odoo.example.org:8069/web#id=42&model=project.task&view_type=form",
    );
    expect(odooTaskUrl("http://odoo.example.org", 42)).toBe(
      "http://odoo.example.org/web#id=42&model=project.task&view_type=form",
    );
  });

  it("composes the three formats", () => {
    const d = filledDraft();
    const erplibre = noteWriter.compose(d);
    expect(erplibre.ok && decodeRecord(toNdef(erplibre.contents[0])).kind).toBe("json");

    const text = noteWriter.compose({ ...d, format: "text" });
    expect(text.ok && decodeRecord(toNdef(text.contents[0]))).toEqual({
      kind: "text",
      text: "Titre\nUn\nDeux\n2026-12-01\n45.501700, -73.567300",
      lang: "en",
    });

    const synced = filledDraft({ odooId: 42, odooUrl: "https://odoo.example.org/" });
    const link = noteWriter.compose({ ...synced, format: "odoo_link" });
    expect(link.ok && decodeRecord(toNdef(link.contents[0]))).toEqual({ kind: "uri", uri: ODOO_URL });

    expect(noteWriter.compose({ ...d, format: "odoo_link" })).toEqual({ ok: false, error: "not_synced" });
    expect(noteWriter.compose(noteWriter.newDraft(ctx))).toEqual({ ok: false, error: "no_note" });
    expect(noteWriter.compose({ ...d, off: ["title", "text", "date", "geolocation"] })).toEqual({
      ok: false,
      error: "empty",
    });
  });

  it("lists parts with media disabled and why", () => {
    const d = filledDraft();
    const parts = noteWriter.parts(d, t);
    expect(parts.map((p) => p.key)).toEqual(["title", "text", "date", "geolocation", "photo", "audio", "file"]);
    expect(parts.find((p) => p.key === "text")?.detail).toBe("2 paragraph(s)");
    expect(parts.find((p) => p.key === "geolocation")?.detail).toBe("1 position(s)");
    const photo = parts.find((p) => p.key === "photo");
    expect(photo).toMatchObject({ on: false, detail: "2", disabledReason: "Too large for a card or a QR code" });

    const synced = filledDraft({ odooId: 42, odooUrl: "https://odoo.example.org/" });
    expect(noteWriter.parts(synced, t).find((p) => p.key === "photo")?.disabledReason).toBe(
      "Too large for a card or a QR code: use the Odoo link",
    );
    expect(noteWriter.parts({ ...synced, format: "odoo_link" }, t)).toEqual([
      { key: "link", label: "Link", detail: ODOO_URL, on: true, fixed: true },
    ]);

    noteWriter.setPart(d, "text", false);
    expect(d.off).toEqual(["text"]);
    expect(noteWriter.parts(d, t).find((p) => p.key === "text")?.on).toBe(false);
    const data = JSON.parse(payloadText(d)).data;
    expect(data.entries.some((e: { type: string }) => e.type === "text")).toBe(false);
    expect(data.title).toBe("Titre");
  });

  it("recognizes a note card and nothing else", () => {
    const { card } = snapshotNote(fixture());
    const draft = noteWriter.recognize!(contentOfRecord(toWire(noteEnvelopeRecord(card))));
    expect(draft).toMatchObject({ noteId: null, card, odoo: null, format: "erplibre" });
    const demo = mimeRecord(MIME_ERPLIBRE_JSON, JSON.stringify({ type: "demo", version: 1, data: card }));
    expect(noteWriter.recognize!(contentOfRecord(toWire(demo)))).toBeNull();
  });

  it("falls back from the Odoo link when the picked note is not synced", () => {
    const d: NoteDraft = { ...noteWriter.newDraft(ctx), format: "odoo_link" };
    fillNoteDraft(d, fixture(), { odooId: null, odooUrl: null });
    expect(d.format).toBe("erplibre");
    expect(d.odoo).toBeNull();
    expect(d.noteId).toBe("note-1");
  });

  it("titles the draft from the card or as untitled", () => {
    expect(noteWriter.title(filledDraft(), t)).toBe("Titre");
    expect(noteWriter.title(noteWriter.newDraft(ctx), t)).toBe("Untitled note");
    expect(noteWriter.wantsFirst!(filledDraft())).toBe(true);
    expect(noteWriter.offersOpenApp({ ...filledDraft(), format: "odoo_link" })).toBe(false);
  });

  it("keeps only valid text, date and point entries from outside data", () => {
    const long = "x".repeat(10_050);
    const card = cardNoteFrom({
      title: "T".repeat(250),
      id: "foreign",
      entries: [
        { type: "text", text: long, id: "e9" },
        { type: "photo", path: "/photos/a.jpg" },
        { type: "date", date: "not a date" },
        { type: "date", date: "2026-12-01" },
        { type: "geolocation", text: "P".repeat(250), latitude: 200, longitude: 0 },
        { type: "geolocation", text: "Parc", latitude: 45.5017, longitude: -73.5673 },
        { type: "geolocation", latitude: "45", longitude: 0 },
        "loose",
        null,
      ],
    });
    expect(card).toEqual({
      title: "T".repeat(200),
      entries: [
        { type: "text", text: "x".repeat(10_000) },
        { type: "date", date: "2026-12-01T00:00:00.000Z" },
        { type: "geolocation", text: "Parc", latitude: 45.5017, longitude: -73.5673 },
      ],
    });
    expect(cardNoteFrom({ title: "Seul", entries: "nope" })).toEqual({ title: "Seul", entries: [] });
    expect(cardNoteFrom({ entries: [{ type: "photo", path: "/x" }] })).toBeNull();
    expect(cardNoteFrom([1, 2])).toBeNull();
    expect(cardNoteFrom(null)).toBeNull();
  });

  it("keeps a card date only in strict ISO form, re-serialized", () => {
    const dates = (date: unknown) => cardNoteFrom({ entries: [{ type: "date", date }] })?.entries ?? [];
    // Date.parse reads the parenthesized part as a comment and accepts the whole string.
    expect(dates('2026-01-05 (<a href="https://example.invalid/x">x</a><img src="https://example.invalid/t.gif">)'))
      .toEqual([]);
    expect(dates("Jan 1 2024")).toEqual([]);
    expect(dates("2026-13-45")).toEqual([]);
    expect(dates("2026-02-31")).toEqual([]);
    expect(dates("2026-02-29T10:00Z")).toEqual([]);
    expect(dates("2026-04-31T10:00+02:00")).toEqual([]);
    expect(dates("2024-02-29")).toEqual([{ type: "date", date: "2024-02-29T00:00:00.000Z" }]);
    expect(dates("2026-03-01T01:00+05:00")).toEqual([{ type: "date", date: "2026-02-28T20:00:00.000Z" }]);
    expect(dates("2026-12-01T09:30:00Z\n")).toEqual([]);
    expect(dates("2026-12-01T09:30+02:00")).toEqual([{ type: "date", date: "2026-12-01T07:30:00.000Z" }]);
    expect(dates("2026-12-01T09:30:00.5Z")).toEqual([{ type: "date", date: "2026-12-01T09:30:00.500Z" }]);
  });
});
