import { beforeAll, describe, expect, it } from "vitest";
import { registerBuiltinWriters } from "../components/options/nfc/writers/builtin";
import { aarRecord, messageSize, openAppRecord, textRecord, toWire, uriRecord } from "../services/nfc/ndef";
import type { WireRecord } from "../services/nfc/ndef";
import { itemsFromRecords, measurePart } from "../services/card/writerRegistry";
import { toNdef } from "../services/card/nfcEncode";
import type { WriterLogic } from "../services/card/writer";
import { contactWriter } from "../services/card/writers/contact";
import { copyWriter } from "../services/card/writers/copy";
import { geoWriter } from "../services/card/writers/geo";
import { jsonWriter } from "../services/card/writers/json";
import { linkWriter } from "../services/card/writers/link";
import { noteWriter } from "../services/card/writers/note";
import { textWriter } from "../services/card/writers/text";

// Frozen bytes and template drafts of the NFC writers: the invented fixtures
// below compose to the snapshot, and the snapshot never changes.

const CONTACT_FIELDS = {
  fn: "Jeanne Exemple",
  org: "Atelier Démo",
  tel: "+1 514 555 0100",
  email: "jeanne@example.org",
  title: "Café ☕ 🎉",
};

const NOTE_BASE = {
  noteId: null,
  card: {
    title: "Réunion été 🌞",
    entries: [
      { type: "text", text: "Ordre du jour : café" },
      { type: "date", date: "2026-01-15T10:00:00.000Z" },
      { type: "geolocation", text: "Salle", latitude: 45.5017, longitude: -73.5673 },
    ],
  },
  media: { photo: 1, audio: 0, video: 0 },
  odoo: { id: 42, url: "https://odoo.example.org/" },
  off: [] as string[],
  lang: "fr",
};

const GEO_BASE = {
  source: "manual",
  lat: 45.5017,
  lon: -73.5673,
  label: "Gare Centrale ✨",
  labelOn: true,
  accuracy: null,
};

const CONTACT_FULL = { fields: CONTACT_FIELDS, include: ["fn", "org", "title", "tel", "email"] };
const NOTE_ERPLIBRE = { ...NOTE_BASE, format: "erplibre" };

const GOLDEN_DRAFTS: { name: string; writerId: string; draft: unknown }[] = [
  { name: "contact-full", writerId: "contact", draft: CONTACT_FULL },
  { name: "contact-name-only", writerId: "contact", draft: { fields: CONTACT_FIELDS, include: [] } },
  { name: "note-erplibre", writerId: "note", draft: NOTE_ERPLIBRE },
  { name: "note-text", writerId: "note", draft: { ...NOTE_BASE, format: "text" } },
  { name: "note-odoo", writerId: "note", draft: { ...NOTE_BASE, format: "odoo_link" } },
  { name: "note-erplibre-no-date", writerId: "note", draft: { ...NOTE_BASE, format: "erplibre", off: ["date"] } },
  { name: "text-fr", writerId: "text", draft: { text: "Bonjour 👋 à tous", lang: "fr" } },
  { name: "text-nolang", writerId: "text", draft: { text: "Ligne 1\nLigne 2", lang: "" } },
  { name: "link-https", writerId: "link", draft: { url: "https://example.org/chemin?x=1" } },
  { name: "link-http", writerId: "link", draft: { url: "http://example.org" } },
  {
    name: "json-text",
    writerId: "json",
    draft: { type: "inventaire", dataText: '{"article":"Écrou","qté":3}', mode: "text", rows: [], rowError: null },
  },
  { name: "geo-osm", writerId: "geo", draft: { ...GEO_BASE, format: "osm" } },
  { name: "geo-google", writerId: "geo", draft: { ...GEO_BASE, format: "google" } },
  { name: "geo-geo", writerId: "geo", draft: { ...GEO_BASE, format: "geo" } },
  {
    name: "copy",
    writerId: "copy",
    draft: { records: [toWire(textRecord("a", "fr")), toWire(uriRecord("https://example.org"))], uid: "04:A1:B2:C3" },
  },
];

const WRITERS: Record<string, WriterLogic<any>> = {
  contact: contactWriter,
  note: noteWriter,
  text: textWriter,
  link: linkWriter,
  json: jsonWriter,
  geo: geoWriter,
  copy: copyWriter,
};

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const writerById = (id: string): WriterLogic<any> => WRITERS[id];

function composeRecords(g: { writerId: string; draft: unknown }) {
  const r = writerById(g.writerId).compose(clone(g.draft));
  expect(r.ok).toBe(true);
  const records = (r as any).contents.map(toNdef);
  return records;
}

describe("golden NFC bytes", () => {
  for (const g of GOLDEN_DRAFTS) {
    it(`compose ${g.name}`, () => {
      const records = composeRecords(g);
      expect({ wire: records.map(toWire), size: messageSize(records) }).toMatchSnapshot(g.name);
    });
  }

  it("a media tag content", () => {
    // The control example of the media tag format: 41 bytes of text, an NDEF message of 61.
    const record = toNdef({ kind: "media", text: '{"t":"erplibre.media","v":1,"a":"toggle"}' });
    expect({ wire: toWire(record), size: messageSize([record]) }).toEqual({
      wire: {
        tnf: 4,
        type: "ZXJwbGlicmUuY2E6bWVkaWE=",
        id: "",
        payload: "eyJ0IjoiZXJwbGlicmUubWVkaWEiLCJ2IjoxLCJhIjoidG9nZ2xlIn0=",
      },
      size: 61,
    });
  });

  it("measurePart contact and note", () => {
    const measures = {
      tel: measurePart(contactWriter, CONTACT_FULL, "tel", "nfc"),
      contactTitle: measurePart(contactWriter, CONTACT_FULL, "title", "nfc"),
      title: measurePart(noteWriter, NOTE_ERPLIBRE, "title", "nfc"),
      geolocation: measurePart(noteWriter, NOTE_ERPLIBRE, "geolocation", "nfc"),
    };
    for (const value of Object.values(measures)) expect(value).toBeGreaterThan(0);
    expect(measures).toMatchSnapshot("measurePart");
  });
});

describe("golden template drafts", () => {
  beforeAll(() => registerBuiltinWriters());

  for (const g of GOLDEN_DRAFTS.filter((d) => d.writerId !== "copy")) {
    it(`itemsFromRecords ${g.name}`, () => {
      const wire: WireRecord[] = composeRecords(g).map(toWire);
      expect(itemsFromRecords(wire)).toMatchSnapshot(`items ${g.name}`);
      expect(itemsFromRecords([toWire(openAppRecord()), ...wire])).toMatchSnapshot(`items marker ${g.name}`);
    });
  }

  it("itemsFromRecords AAR, foreign AAR, unknown record", () => {
    const text = toWire(textRecord("x", "fr"));
    expect(itemsFromRecords([toWire(aarRecord()), text])).toMatchSnapshot("own aar");
    expect(itemsFromRecords([toWire(aarRecord("com.example.other")), text])).toMatchSnapshot("foreign aar");
    expect(itemsFromRecords([{ tnf: 5, type: "", id: "", payload: "AQI=" }, text])).toMatchSnapshot("unknown");
  });
});
