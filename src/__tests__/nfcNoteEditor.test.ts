import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { NfcNotePickerComponent } from "../components/options/nfc/nfc_note_picker_component";
import { NfcWriteComponent } from "../components/options/nfc/nfc_write_component";
import { NoteWriterEditor } from "../components/options/nfc/writers/note_editor";
import type { Note } from "../models/note";
import { getNfcSettings } from "../services/nfc/nfcSettings";
import type { WriterContext } from "../services/card/writer";
import { fillNoteDraft, noteWriter } from "../services/card/writers/note";
import type { NoteDraft } from "../services/card/writers/note";

function stubEnglish() {
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => (k === "app_lang" ? "en" : null),
    setItem: () => {},
    removeItem: () => {},
  });
}

/** Read once the English storage is stubbed: the settings come from localStorage. */
function context(): WriterContext {
  return { settings: getNfcSettings(), apps: [], lastTag: null, locale: "en", medium: "nfc" };
}

function note(id: string, title: string, date?: string, entries: Note["entries"] = []): Note {
  return { id, title, date, done: false, archived: false, pinned: false, tags: [], entries };
}

/** Two paragraphs, a date and a photo: three card entries, one media. */
function fixture(): Note {
  return note("note-7", "Inventaire du local", "2026-11-30T14:00:00.000Z", [
    { id: "e1", type: "text", params: { text: "Rangée A", readonly: false } },
    { id: "e2", type: "text", params: { text: "Rangée B", readonly: false } },
    { id: "e3", type: "date", params: { date: "2026-11-30T14:00:00.000Z" } },
    { id: "e4", type: "photo", params: { path: "/photos/etagere.jpg" } },
  ]);
}

const SYNCED = { odooId: 42, odooUrl: "https://odoo.example.org" };
const LOCAL = { odooId: null, odooUrl: null };

function picker(notes: Note[] | Error, props: Record<string, unknown> = {}) {
  const c = new (NfcNotePickerComponent as any)();
  const getNotes = notes instanceof Error ? vi.fn().mockRejectedValue(notes) : vi.fn().mockResolvedValue(notes);
  c.env = { noteService: { getNotes } };
  c.props = { onPick: vi.fn(), onCancel: vi.fn(), ...props };
  c.setup();
  return c;
}

function editor(getNoteSyncInfo: ReturnType<typeof vi.fn>, draft: NoteDraft = noteWriter.newDraft(context())) {
  const c = new (NoteWriterEditor as any)();
  c.env = { noteService: { getNotes: vi.fn().mockResolvedValue([fixture()]) }, databaseService: { getNoteSyncInfo } };
  c.props = { draft, ctx: context() };
  c.setup();
  return c;
}

describe("NFC note picker and note editor", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    stubEnglish();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("finds notes by title, accents and case ignored", async () => {
    const c = picker([note("n1", "Réunion équipe", "2026-11-02"), note("n2", "Liste", "2026-11-03")]);
    await c.load();
    expect(c.shown.map((n: Note) => n.id)).toEqual(["n2", "n1"]);

    c.setQuery("reunion");

    expect(c.shown.map((n: Note) => n.title)).toEqual(["Réunion équipe"]);
  });

  it("sorts the notes by date, newest first, then by title, keeps those the filter accepts and at most 50", async () => {
    const many = Array.from({ length: 60 }, (_, i) => note(`m${i}`, `Note ${i}`, "2026-01-01"));
    const c = picker(
      [note("a", "Bêta", "2026-11-05"), note("b", "Alpha", "2026-11-05"), note("c", "Sans date"), ...many],
      { filter: (n: Note) => n.id !== "m0" },
    );
    await c.load();

    expect(c.shown).toHaveLength(50);
    expect(c.shown.slice(0, 2).map((n: Note) => n.title)).toEqual(["Alpha", "Bêta"]);
    expect(c.shown.some((n: Note) => n.id === "m0")).toBe(false);
    expect(c.detailOf(fixture())).toBe("4 item(s) · 2026-11-30");
    expect(c.detailOf(note("d", "Vide"))).toBe("0 item(s)");
  });

  it("says when the notes cannot be read, and reads them again on retry", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const c = picker(new Error("db closed"));
    await c.load();
    expect(c.state.failed).toBe(true);
    expect(c.state.notes).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("getNotes"), expect.any(Error));

    c.env.noteService.getNotes.mockResolvedValue([fixture()]);
    await c.load();

    expect(c.state.failed).toBe(false);
    expect(c.shown.map((n: Note) => n.id)).toEqual(["note-7"]);
  });

  it("fills the draft from the picked note and offers the Odoo link only when synced", async () => {
    const synced = editor(vi.fn().mockResolvedValue(SYNCED));
    expect(synced.state.picking).toBe(true);

    await synced.pick(fixture());

    expect(synced.env.databaseService.getNoteSyncInfo).toHaveBeenCalledWith("note-7");
    expect(synced.state.picking).toBe(false);
    expect(synced.props.draft.noteId).toBe("note-7");
    expect(synced.props.draft.odoo).toEqual({ id: 42, url: "https://odoo.example.org" });
    expect(synced.formats.map((f: any) => f.id)).toEqual(["erplibre", "text", "odoo_link"]);
    expect(synced.formats[2]).toEqual({
      id: "odoo_link",
      label: "Link to the note in Odoo",
      hint: "The whole note, photos included; needs sync",
      disabled: false,
    });
    synced.setFormat("odoo_link");
    expect(synced.props.draft.format).toBe("odoo_link");

    const local = editor(vi.fn().mockResolvedValue(LOCAL));
    await local.pick(fixture());

    expect(local.props.draft.odoo).toBeNull();
    expect(local.formats[2]).toEqual({
      id: "odoo_link",
      label: "Link to the note in Odoo",
      hint: "Sync the note with Odoo first.",
      disabled: true,
    });
    local.setFormat("odoo_link");
    expect(local.props.draft.format).toBe("erplibre");
    local.setFormat("text");
    expect(local.props.draft.format).toBe("text");
  });

  it("treats an unreadable sync state as not synced", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const c = editor(vi.fn().mockRejectedValue(new Error("no such table")));

    await c.pick(fixture());

    expect(c.props.draft.odoo).toBeNull();
    expect(c.props.draft.card.title).toBe("Inventaire du local");
    expect(c.state.syncFailed).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("getNoteSyncInfo"), expect.any(Error));
  });

  it("shows the note banner with its item count", async () => {
    const c = editor(vi.fn().mockResolvedValue(LOCAL));
    await c.pick(fixture());

    expect(c.bannerSource).toBe("the note");
    expect(c.bannerName).toBe("Inventaire du local");
    expect(c.bannerDetail).toBe("4 item(s)");

    c.changeNote();
    expect(c.state.picking).toBe(true);
    c.cancelPick();
    expect(c.state.picking).toBe(false);
  });

  it("opens on the formats, not the picker, for a draft that already holds a note", () => {
    const draft = noteWriter.newDraft(context());
    fillNoteDraft(draft, fixture(), LOCAL);
    const c = editor(vi.fn(), draft);
    expect(c.state.picking).toBe(false);
    expect(c.hasParts).toBe(true);

    const blank = editor(vi.fn());
    blank.cancelPick();
    expect(blank.state.picking).toBe(true);
    expect(blank.hasParts).toBe(false);
  });

  it("lists a picked note's parts with media disabled", async () => {
    const shell = new (NfcWriteComponent as any)();
    shell.env = { databaseService: {}, appService: { getApps: vi.fn().mockResolvedValue([]) } };
    shell.props = { lastTag: null, settings: getNfcSettings(), busy: false, onWrite: vi.fn(), onCopy: vi.fn() };
    shell.setup();
    shell.pick("note");
    shell.continue();
    const c = editor(vi.fn().mockResolvedValue(LOCAL), shell.state.items[0].draft);

    await c.pick(fixture());

    const parts = shell.partsOf(0);
    expect(parts.map((p: any) => p.key)).toEqual(["title", "text", "date", "photo"]);
    const photo = parts.find((p: any) => p.key === "photo");
    expect(photo.on).toBe(false);
    expect(photo.disabledReason).toBe("Too large for a card or a QR code");
  });
});
