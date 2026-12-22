import { beforeAll, describe, expect, it } from "vitest";
import { registerBuiltinWriters } from "../components/options/nfc/writers/builtin";
import type { CardContent, Medium } from "../services/card/content";
import { contentOfRecord, toNdef } from "../services/card/nfcEncode";
import type { WriterContext } from "../services/card/writer";
import { listWriters } from "../services/card/writerRegistry";
import { geoWriter } from "../services/card/writers/geo";
import type { GeoDraft } from "../services/card/writers/geo";
import { jsonWriter } from "../services/card/writers/json";
import { noteWriter } from "../services/card/writers/note";
import type { NoteDraft } from "../services/card/writers/note";
import { textWriter } from "../services/card/writers/text";
import {
  MIME_ERPLIBRE_JSON,
  MIME_VCARD,
  aarRecord,
  decodeRecord,
  mimeRecord,
  textRecord,
  toWire,
  uriRecord,
} from "../services/nfc/ndef";
import { noteEnvelopeRecord, noteEnvelopeText } from "../services/nfc/noteCard";
import type { CardNote } from "../services/nfc/noteCard";

const VCARD = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Jeanne Exemple\r\nEND:VCARD";

function ctxFor(medium: Medium): WriterContext {
  const settings = {
    tool: true,
    copy: true,
    templates: true,
    history: true,
    multiContent: true,
    lock: true,
    odooSource: true,
  };
  return { settings, apps: [], lastTag: null, locale: "fr", medium };
}

describe("card content", () => {
  beforeAll(() => registerBuiltinWriters());

  it("toNdef encodes each kind as the NFC writers did", () => {
    expect(toWire(toNdef({ kind: "vcard", text: "BEGIN:VCARD\r\nEND:VCARD" }))).toEqual(
      toWire(mimeRecord(MIME_VCARD, "BEGIN:VCARD\r\nEND:VCARD")),
    );
    expect(toWire(toNdef({ kind: "text", text: "é", lang: "fr" }))).toEqual(toWire(textRecord("é", "fr")));
    expect(toWire(toNdef({ kind: "uri", uri: "https://example.org" }))).toEqual(
      toWire(uriRecord("https://example.org")),
    );
    expect(toWire(toNdef({ kind: "json", text: "{}" }))).toEqual(toWire(mimeRecord(MIME_ERPLIBRE_JSON, "{}")));
    const raw = { tnf: 5, type: "", id: "", payload: "AQI=" };
    expect(toWire(toNdef({ kind: "ndef", record: raw }))).toEqual(raw);
  });

  it("contentOfRecord inverts toNdef and keeps anything else opaque", () => {
    const contents: CardContent[] = [
      { kind: "vcard", text: VCARD },
      { kind: "text", text: "Café ☕", lang: "fr" },
      { kind: "uri", uri: "https://example.org/chemin" },
      { kind: "json", text: '{"type":"demo","version":1,"data":{}}' },
    ];
    for (const c of contents) expect(contentOfRecord(toWire(toNdef(c)))).toEqual(c);
    const empty = { tnf: 0, type: "", id: "", payload: "" };
    expect(contentOfRecord(empty)).toEqual({ kind: "ndef", record: empty });
    const aar = toWire(aarRecord());
    expect(contentOfRecord(aar)).toEqual({ kind: "ndef", record: aar });
  });

  it("listWriters drops copy in QR", () => {
    expect(listWriters(ctxFor("qr")).map((w) => w.id)).not.toContain("copy");
    expect(listWriters(ctxFor("nfc")).map((w) => w.id)).toContain("copy");
    expect(listWriters(ctxFor("qr")).map((w) => w.id)).toEqual(["contact", "note", "media", "text", "link", "json", "geo", "wifi"]);
  });

  it("reach per medium", () => {
    expect(jsonWriter.reach({} as never, "nfc")).toBe("erplibre");
    expect(jsonWriter.reach({} as never, "qr")).toBe("erplibre");
    expect(geoWriter.reach({ format: "geo" } as GeoDraft, "nfc")).toBe("nfc_app");
    expect(geoWriter.reach({ format: "geo" } as GeoDraft, "qr")).toBe("anywhere");
    expect(noteWriter.reach({ format: "text" } as NoteDraft, "nfc")).toBe("nfc_app");
    expect(noteWriter.reach({ format: "text" } as NoteDraft, "qr")).toBe("anywhere");
    expect(noteWriter.reach({ format: "erplibre" } as NoteDraft, "qr")).toBe("erplibre");
    expect(textWriter.reach({} as never, "qr")).toBe("anywhere");
  });

  it("noteEnvelopeText is the payload of noteEnvelopeRecord", () => {
    const card: CardNote = { title: "Réunion été 🌞", entries: [{ type: "text", text: "Ordre du jour" }] };
    const decoded = decodeRecord(noteEnvelopeRecord(card));
    expect(decoded.kind).toBe("json");
    expect(decoded.kind === "json" && decoded.text).toBe(noteEnvelopeText(card));
  });
});
