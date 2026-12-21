import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { NfcRecordsViewComponent } from "../components/options/nfc/nfc_records_view_component";
import { Events } from "../constants/events";
import type { Note, NoteEntryGeolocationParams, NoteEntryTextParams } from "../models/note";
import { MIME_VCARD, mimeRecord, textRecord, toWire, uriRecord } from "../services/nfc/ndef";
import {
  RECORD_TITLE_MAX,
  contactText,
  recordContact,
  recordCopyText,
  recordEntries,
  recordNote,
  titleFromText,
  withoutWifiPassword,
} from "../services/nfc/recordToNote";
import { recordViews, type RecordView } from "../services/nfc/tagSummary";
import { NoteService } from "../services/note/noteService";

const TEXT = "\n   \nRendez-vous au quai 4\nApporter les clés";
const LINK = "https://example.org/fiche/42";
const GEO = "geo:45.5,-73.5?q=45.5,-73.5(Bureau)";
const GEO_BARE = "geo:12.25,-34.5";

const VCARD =
  "BEGIN:VCARD\r\nVERSION:3.0\r\nN:Exemple;Ana;;;\r\nFN:Ana Exemple\r\nORG:Exemple inc.\r\n"
  + "TEL;TYPE=CELL:+1 555 0199\r\nEMAIL:ana@example.org\r\nADR:;;1 rue Principale\\n2e étage;Villeneuve;;;\r\n"
  + "END:VCARD\r\n";
const VCARD_TEXT =
  "Name: Ana Exemple\nOrganization: Exemple inc.\nMobile: +1 555 0199\nEmail: ana@example.org\n"
  + "Street: 1 rue Principale 2e étage\nCity: Villeneuve";

function vcard(text: string) {
  return toWire(mimeRecord(MIME_VCARD, text));
}

const ADD_FAILED = "The note could not be added: try again.";
const EDIT_FAILED = "The note could not be changed: try again.";

function view(record: ReturnType<typeof toWire>) {
  return recordViews([record])[0];
}

/** The view of `record`, which must be of `kind`: the test fails on any other. */
function viewOf<K extends RecordView["kind"]>(record: ReturnType<typeof toWire>, kind: K): Extract<RecordView, { kind: K }> {
  const v = view(record);
  if (v.kind !== kind) throw new Error(`expected a ${kind} view, got ${v.kind}`);
  return v as Extract<RecordView, { kind: K }>;
}

function stubStorage() {
  const store: Record<string, string> = { app_lang: "en" };
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
  });
}

function existingNote(): Note {
  return {
    id: "note-7",
    title: "Chantier",
    done: false,
    archived: false,
    pinned: false,
    tags: [],
    entries: [{ id: "e-1", type: "text", params: { text: "Déjà là", readonly: false } }],
  };
}

/** A NoteService whose ids count up (id-1, ...), holding one stored note. */
function noteService() {
  let n = 0;
  const db = { addNote: vi.fn().mockResolvedValue(undefined) };
  const eventBus = { trigger: vi.fn() };
  const service = new NoteService(eventBus as any, db as any);
  vi.spyOn(service, "getNewId").mockImplementation(() => `id-${++n}`);
  const stored = existingNote();
  const getMatch = vi.spyOn(service, "getMatch").mockImplementation(async () => structuredClone(stored));
  const add = vi.spyOn(service.crud, "add");
  const edit = vi.spyOn(service.crud, "editSince").mockImplementation(async (_id, mine) => ({ mine, saved: mine }));
  return { service, add, edit, getMatch, eventBus };
}

function recordsView(records: unknown[], ns: ReturnType<typeof noteService>) {
  const c = new (NfcRecordsViewComponent as any)();
  c.env = { noteService: ns.service, eventBus: { dispatchEvent: vi.fn() } };
  c.props = { records };
  c.setup();
  return c;
}

describe("recordToNote", () => {
  it("titles a text with its first line holding more than blanks", () => {
    expect(titleFromText(TEXT)).toBe("Rendez-vous au quai 4");
    expect(titleFromText("  seule ligne  ")).toBe("seule ligne");
    expect(titleFromText("\r\n\t\r\n")).toBe("");
  });

  it("cuts a long first line at 60 characters with an ellipsis", () => {
    expect(RECORD_TITLE_MAX).toBe(60);
    expect(titleFromText("a".repeat(60))).toBe("a".repeat(60));
    expect(titleFromText("a".repeat(61))).toBe("a".repeat(60) + "…");
    expect(titleFromText("a".repeat(59) + " bcd")).toBe("a".repeat(59) + "…");
    expect(titleFromText("😀".repeat(61))).toBe("😀".repeat(60) + "…");
  });

  it("makes a new note from a text record only", () => {
    expect(recordNote(view(toWire(textRecord(TEXT, "fr"))))).toEqual({
      title: "Rendez-vous au quai 4",
      entries: [{ type: "text", text: TEXT }],
    });
    expect(recordNote(view(toWire(uriRecord(LINK))))).toBeNull();
    expect(recordNote(view(toWire(uriRecord(GEO))))).toBeNull();
  });

  it("appends a text, a link as text, and a point as a geolocation entry", () => {
    expect(recordEntries(view(toWire(textRecord("abc", "en"))))).toEqual([{ type: "text", text: "abc" }]);
    expect(recordEntries(view(toWire(uriRecord(LINK))))).toEqual([{ type: "text", text: LINK }]);
    expect(recordEntries(view(toWire(uriRecord(GEO))))).toEqual([
      { type: "geolocation", text: "Bureau", latitude: 45.5, longitude: -73.5 },
    ]);
    expect(recordEntries(view(toWire(uriRecord(GEO_BARE))))).toEqual([
      { type: "geolocation", text: "12.250000, -34.500000", latitude: 12.25, longitude: -34.5 },
    ]);
  });

  it("a wifi view copies its password and makes the note its text would", () => {
    const wifi = "WIFI:T:WPA;S:Atelier-Exemple;P:exemple-secret;;";
    const w = view(toWire(textRecord(wifi, "")));
    const asText = { kind: "text", text: wifi, lang: "" } as const;
    expect(w.kind).toBe("wifi");
    expect(recordCopyText(w)).toBe("exemple-secret");
    expect(recordNote(w)).toEqual(recordNote(asText));
    expect(recordNote(w)).toEqual({ title: wifi, entries: [{ type: "text", text: wifi }] });
    expect(recordEntries(w)).toEqual(recordEntries(asText));
    const emptied = view(toWire(textRecord("WIFI:T:WPA;S:Atelier-Exemple;P:;;", "")));
    expect(recordCopyText(emptied)).toBeNull();
  });

  it("copies the text, the URI, or a point's coordinates", () => {
    expect(recordCopyText(view(toWire(textRecord(TEXT, "fr"))))).toBe(TEXT);
    expect(recordCopyText(view(toWire(uriRecord(LINK))))).toBe(LINK);
    expect(recordCopyText(view(toWire(uriRecord(GEO))))).toBe("45.500000, -73.500000");
  });
});

describe("NFC › a received record to a note or the clipboard", () => {
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.restoreAllMocks();
    stubStorage();
    writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("offers each action on the records that support it", () => {
    const c = recordsView([toWire(textRecord(TEXT, "fr")), toWire(uriRecord(LINK)), toWire(uriRecord(GEO))], noteService());
    const [text, link, point] = c.views;
    expect([c.canCreate(text), c.canAppend(text)]).toEqual([true, true]);
    expect([c.canCreate(link), c.canAppend(link)]).toEqual([false, true]);
    expect([c.canCreate(point), c.canAppend(point)]).toEqual([false, true]);
  });

  it("makes a new note from a text, once per record shown", async () => {
    const ns = noteService();
    const c = recordsView([toWire(textRecord(TEXT, "fr"))], ns);

    await c.newNote(0, c.views[0]);
    await c.newNote(0, c.views[0]);

    expect(ns.add).toHaveBeenCalledTimes(1);
    const note: Note = ns.add.mock.calls[0][0];
    expect(note.id).toBe("id-1");
    expect(note.title).toBe("Rendez-vous au quai 4");
    expect(note.entries).toEqual([{ id: "id-2", type: "text", params: { text: TEXT, readonly: false } }]);
    expect(ns.eventBus.trigger).toHaveBeenCalledWith(Events.RELOAD_NOTES);
    expect(c.state.created[0]).toBe(true);
    expect(c.state.ok[0]).toBe(true);
    expect(c.state.notes[0]).toBe("Note “Rendez-vous au quai 4” added to your notes.");

    c.openNote(0);
    expect(c.env.eventBus.dispatchEvent.mock.calls[0][0].detail).toEqual({ url: "/note/id-1" });
  });

  it("ignores taps on a record while its write runs", async () => {
    const ns = noteService();
    const c = recordsView([toWire(textRecord(TEXT, "fr")), toWire(uriRecord(LINK))], ns);
    let releaseAdd!: () => void;
    let releaseEdit!: () => void;
    ns.add.mockImplementationOnce(() => new Promise((r) => (releaseAdd = () => r(true))));
    ns.edit.mockImplementationOnce(
      (_id, mine) => new Promise((r) => (releaseEdit = () => r({ mine, saved: mine }))),
    );

    const adding = [c.newNote(0, c.views[0]), c.newNote(0, c.views[0])];
    const appending = c.appendToNote(1, c.views[1], existingNote());
    await vi.waitFor(() => expect(ns.edit).toHaveBeenCalledTimes(1));
    await c.appendToNote(1, c.views[1], existingNote());
    releaseAdd();
    releaseEdit();
    await Promise.all([...adding, appending]);

    expect(ns.add).toHaveBeenCalledTimes(1);
    expect(ns.edit).toHaveBeenCalledTimes(1);
  });

  it("leaves New note available when storing fails", async () => {
    const ns = noteService();
    ns.add.mockRejectedValueOnce(new Error("disk full"));
    const c = recordsView([toWire(textRecord(TEXT, "fr"))], ns);

    await c.newNote(0, c.views[0]);

    expect(c.state.notes[0]).toBe(ADD_FAILED);
    expect(c.state.ok[0]).toBeUndefined();
    expect(c.state.created[0]).toBeUndefined();
    expect(ns.eventBus.trigger).not.toHaveBeenCalled();
  });

  it("appends a text to the note picked, read again before the edit", async () => {
    const ns = noteService();
    const c = recordsView([toWire(textRecord(TEXT, "fr"))], ns);
    const picked = { ...existingNote(), entries: [] };

    c.pickNote(0);
    expect(c.state.picking).toBe(0);
    await c.appendToNote(0, c.views[0], picked);

    expect(c.state.picking).toBeNull();
    expect(ns.getMatch).toHaveBeenCalledWith("note-7");
    expect(ns.edit).toHaveBeenCalledTimes(1);
    const [id, note, since] = ns.edit.mock.calls[0] as [string, Note, Note];
    expect(id).toBe("note-7");
    expect(note.entries.map((e) => e.id)).toEqual(["e-1", "id-1"]);
    expect(since.entries.map((e) => e.id)).toEqual(["e-1"]);
    expect(note.entries[1].params as NoteEntryTextParams).toEqual({ text: TEXT, readonly: false });
    expect(ns.add).not.toHaveBeenCalled();
    expect(ns.eventBus.trigger).toHaveBeenCalledWith(Events.RELOAD_NOTES);
    expect(c.state.notes[0]).toBe("Added to the note “Chantier”.");
    expect(c.state.imported[0]).toBe("note-7");
    expect(c.state.created[0]).toBeUndefined();
  });

  it("appends a link as text and a point as a geolocation entry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-14T09:26:53.000Z"));
    const ns = noteService();
    const c = recordsView([toWire(uriRecord(LINK)), toWire(uriRecord(GEO))], ns);

    await c.appendToNote(0, c.views[0], existingNote());
    await c.appendToNote(1, c.views[1], existingNote());

    const link: Note = ns.edit.mock.calls[0][1];
    expect(link.entries[1].params as NoteEntryTextParams).toEqual({ text: LINK, readonly: false });
    const point: Note = ns.edit.mock.calls[1][1];
    expect(point.entries[1].type).toBe("geolocation");
    expect(point.entries[1].params as NoteEntryGeolocationParams).toEqual({
      text: "Bureau",
      latitude: 45.5,
      longitude: -73.5,
      timestamp: Date.parse("2026-03-14T09:26:53.000Z"),
    });
  });

  it("says the note could not be changed when it is gone or the edit fails", async () => {
    const ns = noteService();
    const c = recordsView([toWire(uriRecord(LINK))], ns);

    ns.getMatch.mockRejectedValueOnce(new Error("no match"));
    await c.appendToNote(0, c.views[0], existingNote());
    expect(ns.edit).not.toHaveBeenCalled();
    expect(c.state.notes[0]).toBe(EDIT_FAILED);
    expect(c.state.ok[0]).toBeUndefined();
    expect(c.state.imported[0]).toBeUndefined();

    ns.edit.mockRejectedValueOnce(new Error("disk full"));
    await c.appendToNote(0, c.views[0], existingNote());
    expect(c.state.notes[0]).toBe(EDIT_FAILED);
    expect(ns.eventBus.trigger).not.toHaveBeenCalled();
  });

  it("closes the picker on cancel and on a second tap", () => {
    const c = recordsView([toWire(uriRecord(LINK))], noteService());
    c.pickNote(0);
    c.cancelPick();
    expect(c.state.picking).toBeNull();
    c.pickNote(0);
    c.pickNote(0);
    expect(c.state.picking).toBeNull();
  });

  it("shows nothing when the records changed during the write", async () => {
    const ns = noteService();
    const c = recordsView([toWire(textRecord(TEXT, "fr"))], ns);
    let release!: () => void;
    ns.add.mockImplementationOnce(() => new Promise((r) => (release = () => r(true))));

    const pending = c.newNote(0, c.views[0]);
    c.props = { records: [toWire(uriRecord(LINK))] };
    release();
    await pending;

    expect(ns.eventBus.trigger).toHaveBeenCalledWith(Events.RELOAD_NOTES);
    expect(c.state.notes[0]).toBeUndefined();
    expect(c.state.created[0]).toBeUndefined();
  });

  it("copies a text, a link and a point, and says Copied for a moment", async () => {
    vi.useFakeTimers();
    const c = recordsView([toWire(textRecord(TEXT, "fr")), toWire(uriRecord(LINK)), toWire(uriRecord(GEO))], noteService());

    await c.copyRecord(0, c.views[0]);
    await c.copyRecord(1, c.views[1]);
    await c.copyRecord(2, c.views[2]);

    expect(writeText.mock.calls.map((call) => call[0])).toEqual([TEXT, LINK, "45.500000, -73.500000"]);
    expect(c.state.flash).toEqual({ index: 2, text: "Copied" });
    vi.advanceTimersByTime(1500);
    expect(c.state.flash).toBeNull();
  });

  it("says the copy failed when the clipboard refuses or is missing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = recordsView([toWire(uriRecord(LINK))], noteService());

    writeText.mockRejectedValueOnce(new Error("denied"));
    await c.copyRecord(0, c.views[0]);
    expect(c.state.flash).toEqual({ index: 0, text: "Could not copy" });

    vi.stubGlobal("navigator", {});
    await c.copyRecord(0, c.views[0]);
    expect(c.state.flash).toEqual({ index: 0, text: "Could not copy" });
  });
});

describe("recordToNote › a contact", () => {
  const card = (lines: string) => view(vcard(`BEGIN:VCARD\r\nVERSION:3.0\r\n${lines}END:VCARD\r\n`));

  it("titles a contact by its name, else N, else its organisation", () => {
    expect(recordNote(view(vcard(VCARD)))?.title).toBe("Ana Exemple");
    expect(recordNote(card("N:Exemple;Ana;;;\r\nORG:Exemple inc.\r\n"))?.title).toBe("Ana Exemple");
    expect(recordNote(card("ORG:Exemple inc.\r\nEMAIL:a@example.org\r\n"))?.title).toBe("Exemple inc.");
    expect(recordNote(card("EMAIL:a@example.org\r\n"))?.title).toBe("");
  });

  it("writes one line per field, line breaks folded, with the labels given", () => {
    const v = viewOf(vcard(VCARD), "vcard");
    expect(contactText(v)).toBe(
      "fn: Ana Exemple\norg: Exemple inc.\ncell: +1 555 0199\nemail: ana@example.org\n"
        + "street: 1 rue Principale 2e étage\ncity: Villeneuve",
    );
    const line = (key: string, value: string) => `${key.toUpperCase()} = ${value}`;
    expect(recordNote(v, line)?.entries).toEqual([{ type: "text", text: contactText(v, line) }]);
    expect(recordEntries(v, line)).toEqual([{ type: "text", text: contactText(v, line) }]);
  });

  it("hands its fields to the phone's Contacts and copies nothing", () => {
    expect(recordContact(view(vcard(VCARD)))).toEqual({
      fn: "Ana Exemple",
      org: "Exemple inc.",
      cell: "+1 555 0199",
      email: "ana@example.org",
      street: "1 rue Principale\n2e étage",
      city: "Villeneuve",
    });
    expect(recordCopyText(view(vcard(VCARD)))).toBeNull();
    expect(recordContact(view(toWire(textRecord("abc", "en"))))).toBeNull();
  });

  it("offers nothing for a contact without fields", () => {
    const empty = card("");
    expect(recordNote(empty)).toBeNull();
    expect(recordEntries(empty)).toEqual([]);
    expect(recordContact(empty)).toBeNull();
  });
});

describe("NFC › a received contact to a note or the phone's Contacts", () => {
  let plugin: Record<string, any>;

  beforeEach(() => {
    vi.restoreAllMocks();
    stubStorage();
    __clearPluginMocks();
    plugin = { addToContacts: vi.fn().mockResolvedValue(undefined) };
    __setPluginMock("NfcPlugin", plugin);
  });

  afterEach(() => {
    __clearPluginMocks();
    vi.unstubAllGlobals();
  });

  it("offers New note, Add to a note and the phone's Contacts, not Copy", () => {
    const c = recordsView([vcard(VCARD)], noteService());
    const [v] = c.views;
    expect([c.canCreate(v), c.canAppend(v), c.canCopy(v), c.canAddContact(v)]).toEqual([true, true, false, true]);
  });

  it("makes a new note titled by the name, one labelled line per field", async () => {
    const ns = noteService();
    const c = recordsView([vcard(VCARD)], ns);

    await c.newNote(0, c.views[0]);

    const note: Note = ns.add.mock.calls[0][0];
    expect(note.title).toBe("Ana Exemple");
    expect(note.entries).toEqual([{ id: "id-2", type: "text", params: { text: VCARD_TEXT, readonly: false } }]);
    expect(ns.eventBus.trigger).toHaveBeenCalledWith(Events.RELOAD_NOTES);
    expect(c.state.imported[0]).toBe("id-1");
  });

  it("labels the lines in French with the view's labels", async () => {
    localStorage.setItem("app_lang", "fr");
    const ns = noteService();
    const c = recordsView([vcard(VCARD)], ns);

    await c.newNote(0, c.views[0]);

    const text = (ns.add.mock.calls[0][0] as Note).entries[0].params as NoteEntryTextParams;
    expect(text.text.split("\n").slice(0, 3)).toEqual(["Nom : Ana Exemple", "Organisation : Exemple inc.", "Cellulaire : +1 555 0199"]);
  });

  it("appends the contact as one text entry to the note picked", async () => {
    const ns = noteService();
    const c = recordsView([vcard(VCARD)], ns);

    await c.appendToNote(0, c.views[0], existingNote());

    const note: Note = ns.edit.mock.calls[0][1];
    expect(note.entries.map((e) => e.id)).toEqual(["e-1", "id-1"]);
    expect(note.entries[1].params as NoteEntryTextParams).toEqual({ text: VCARD_TEXT, readonly: false });
    expect(c.state.imported[0]).toBe("note-7");
  });

  it("hands the fields to the Contacts app on a tap only", async () => {
    const c = recordsView([vcard(VCARD)], noteService());
    expect(plugin.addToContacts).not.toHaveBeenCalled();

    await c.addToContacts(0, c.views[0]);

    expect(plugin.addToContacts).toHaveBeenCalledWith({ fields: recordContact(c.views[0]) });
    expect(c.state.notes[0]).toBeUndefined();
  });

  it("opens one Contacts editor for taps made while it opens", async () => {
    const c = recordsView([vcard(VCARD)], noteService());
    let release!: () => void;
    plugin.addToContacts.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));

    const first = c.addToContacts(0, c.views[0]);
    await c.addToContacts(0, c.views[0]);
    release();
    await first;
    expect(plugin.addToContacts).toHaveBeenCalledTimes(1);

    await c.addToContacts(0, c.views[0]);
    expect(plugin.addToContacts).toHaveBeenCalledTimes(2);
  });

  it("says when no Contacts app takes the contact, or when it fails", async () => {
    const c = recordsView([vcard(VCARD)], noteService());

    plugin.addToContacts.mockRejectedValueOnce(new Error("no_contacts_app"));
    await c.addToContacts(0, c.views[0]);
    expect(c.state.notes[0]).toBe("No contacts app on this phone.");
    expect(c.state.ok[0]).toBeUndefined();

    plugin.addToContacts.mockRejectedValueOnce(new Error("no_activity"));
    await c.addToContacts(0, c.views[0]);
    expect(c.state.notes[0]).toBe("The Contacts app could not be opened.");

    await c.addToContacts(0, c.views[0]);
    expect(c.state.notes[0]).toBeUndefined();
  });
});

describe("withoutWifiPassword", () => {
  it("empties P and keeps T", () => {
    const wifi = viewOf(toWire(textRecord("WIFI:T:WPA;S:Maison;P:secret123;;", "")), "wifi");
    expect(wifi.kind).toBe("wifi");
    const out = withoutWifiPassword(wifi);
    expect(out.text).not.toContain("secret123");
    expect(out.text).toContain("T:WPA");
    expect(out.text).toContain("S:Maison");
    expect(out.password).toBeNull();
  });

  it("returns any other view unchanged", () => {
    const uri = view(toWire(uriRecord(LINK)));
    expect(withoutWifiPassword(uri)).toEqual(uri);
  });

  it("empties P and keeps T on every WIFI: line of a text, the other lines kept", () => {
    const text = view(toWire(textRecord("Accès invité\nWIFI:T:WPA;S:Maison;P:secret123;;\n  WIFI:T:SAE;S:Atelier;P:autre456;;", "")));
    expect(text.kind).toBe("text");
    const out = withoutWifiPassword(text) as typeof text & { text: string };
    expect(out.text).toBe("Accès invité\nWIFI:T:WPA;S:Maison;P:;;\n  WIFI:T:SAE;S:Atelier;P:;;");
  });
});
