import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { NfcRecordsViewComponent } from "../components/options/nfc/nfc_records_view_component";
import { Events } from "../constants/events";
import type { Note, NoteEntry } from "../models/note";
import { wrapEnvelope } from "../services/nfc/erplibreJson";
import { MIME_ERPLIBRE_JSON, mimeRecord, toWire } from "../services/nfc/ndef";
import { noteFromCard } from "../services/nfc/noteCard";
import { NoteService } from "../services/note/noteService";

const NOW = "2026-03-14T09:26:53.000Z";
const INVALID = "This card holds no readable note.";
const FAILED = "The note could not be added: try again.";

function noteRecord(data: unknown) {
  return toWire(mimeRecord(MIME_ERPLIBRE_JSON, JSON.stringify(wrapEnvelope("note", data))));
}

const CARD_DATA = {
  title: "Jardin partagé",
  entries: [
    { type: "text", text: "Arroser les tomates" },
    { type: "date", date: "2026-04-01T08:00:00.000Z" },
    { type: "geolocation", text: "Parcelle 7", latitude: 12.25, longitude: -34.5 },
  ],
};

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

/** A NoteService whose ids count up (id-1, id-2, ...) and whose database is a spy. */
function noteService() {
  let n = 0;
  const db = { addNote: vi.fn().mockResolvedValue(undefined) };
  const eventBus = { trigger: vi.fn() };
  const service = new NoteService(eventBus as any, db as any);
  vi.spyOn(service, "getNewId").mockImplementation(() => `id-${++n}`);
  const add = vi.spyOn(service.crud, "add");
  return { service, add, eventBus };
}

function recordsView(records: unknown[], ns: ReturnType<typeof noteService>) {
  const c = new (NfcRecordsViewComponent as any)();
  c.env = { noteService: ns.service, eventBus: { dispatchEvent: vi.fn() } };
  c.props = { records };
  c.setup();
  return c;
}

describe("noteFromCard", () => {
  it("builds a fresh note from the factories, dated now", () => {
    let n = 0;
    const id = () => `f-${++n}`;
    const make = {
      note: (): Note => ({ id: id(), title: "", done: false, archived: false, pinned: false, tags: [], entries: [] }),
      text: (): NoteEntry => ({ id: id(), type: "text", params: { text: "", readonly: true } }),
      date: (): NoteEntry => ({ id: id(), type: "date", params: { date: "" } }),
      geolocation: (): NoteEntry => ({
        id: id(),
        type: "geolocation",
        params: { text: "", latitude: 0, longitude: 0, timestamp: 0 },
      }),
    };
    const note = noteFromCard(CARD_DATA as any, make, NOW);

    expect(note.id).toBe("f-1");
    expect(note.title).toBe("Jardin partagé");
    expect(note.date).toBe(NOW);
    expect(note.entries).toEqual([
      { id: "f-2", type: "text", params: { text: "Arroser les tomates", readonly: false } },
      { id: "f-3", type: "date", params: { date: "2026-04-01T08:00:00.000Z" } },
      {
        id: "f-4",
        type: "geolocation",
        params: { text: "Parcelle 7", latitude: 12.25, longitude: -34.5, timestamp: Date.parse(NOW) },
      },
    ]);
  });
});

describe("NFC › importing a note card", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    stubStorage();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("imports a note card as a new note", async () => {
    const ns = noteService();
    const c = recordsView([noteRecord(CARD_DATA)], ns);
    const [view] = c.views;
    expect(view.kind).toBe("json");
    expect(view.ok && view.type).toBe("note");

    await c.importNote(0, view);

    expect(ns.add).toHaveBeenCalledTimes(1);
    const note: Note = ns.add.mock.calls[0][0];
    expect(note.id).toBe("id-1");
    expect(note.title).toBe("Jardin partagé");
    expect(note.entries.map((e) => e.type)).toEqual(["text", "date", "geolocation"]);
    expect(ns.eventBus.trigger).toHaveBeenCalledWith(Events.RELOAD_NOTES);
    expect(c.state.notes[0]).toBe("Note “Jardin partagé” added to your notes.");
    expect(c.state.imported[0]).toBe("id-1");

    c.openNote(0);
    expect(c.env.eventBus.dispatchEvent).toHaveBeenCalledTimes(1);
    expect(c.env.eventBus.dispatchEvent.mock.calls[0][0].detail).toEqual({ url: "/note/id-1" });
  });

  it("never reuses an id from the card and never overwrites", async () => {
    const data = {
      id: "existing",
      title: "Jardin partagé",
      entries: [
        { id: "existing-entry", type: "text", text: "Arroser" },
        { id: "existing-point", type: "geolocation", text: "", latitude: 1, longitude: 2 },
      ],
    };
    const ns = noteService();
    const first = recordsView([noteRecord(data)], ns);
    const second = recordsView([noteRecord(data)], ns);

    await first.importNote(0, first.views[0]);
    await second.importNote(0, second.views[0]);

    expect(ns.add).toHaveBeenCalledTimes(2);
    const [a, b] = ns.add.mock.calls.map((call) => call[0] as Note);
    expect(a.id).toBe("id-1");
    expect(a.entries.map((e) => e.id)).toEqual(["id-2", "id-3"]);
    expect(b.id).toBe("id-4");
    expect(b.entries.map((e) => e.id)).toEqual(["id-5", "id-6"]);
  });

  it("keeps only safe entries from a foreign card", async () => {
    const ns = noteService();
    const c = recordsView(
      [
        noteRecord({
          title: "x",
          entries: [
            { type: "photo", path: "/data/x.jpg" },
            { type: "geolocation", latitude: 200, longitude: 0, text: "" },
            { type: "text", text: "a".repeat(100000) },
          ],
        }),
        noteRecord({ title: "x", entries: "nope" }),
        noteRecord({ entries: [{ type: "photo", path: "/data/x.jpg" }] }),
      ],
      ns,
    );

    await c.importNote(0, c.views[0]);
    const kept: Note = ns.add.mock.calls[0][0];
    expect(kept.entries).toHaveLength(1);
    expect(kept.entries[0].type).toBe("text");
    expect((kept.entries[0].params as { text: string }).text).toHaveLength(10_000);

    await c.importNote(1, c.views[1]);
    const bare: Note = ns.add.mock.calls[1][0];
    expect(bare.title).toBe("x");
    expect(bare.entries).toEqual([]);

    await c.importNote(2, c.views[2]);
    expect(ns.add).toHaveBeenCalledTimes(2);
    expect(c.state.notes[2]).toBe(INVALID);
    expect(c.state.imported[2]).toBeUndefined();
  });

  it("offers the import once per card shown", async () => {
    const ns = noteService();
    const c = recordsView([noteRecord(CARD_DATA)], ns);

    await c.importNote(0, c.views[0]);
    await c.importNote(0, c.views[0]);

    expect(c.state.imported[0]).toBe("id-1");
    expect(ns.add).toHaveBeenCalledTimes(1);
  });

  it("says the note could not be added when storing fails", async () => {
    const ns = noteService();
    ns.add.mockRejectedValueOnce(new Error("disk full"));
    const c = recordsView([noteRecord(CARD_DATA)], ns);

    await c.importNote(0, c.views[0]);

    expect(c.state.notes[0]).toBe(FAILED);
    expect(c.state.imported[0]).toBeUndefined();
    expect(ns.eventBus.trigger).not.toHaveBeenCalled();
  });
});
