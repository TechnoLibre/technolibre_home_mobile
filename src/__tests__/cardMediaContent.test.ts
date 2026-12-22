import { beforeAll, describe, expect, it } from "vitest";
import { registerBuiltinWriters } from "../components/options/nfc/writers/builtin";
import type { CardContent } from "../services/card/content";
import { handoffFromRecords, notRetypable } from "../services/card/handoff";
import { contentOfRecord, toNdef } from "../services/card/nfcEncode";
import { qrContent, qrRecords, qrTextOf } from "../services/card/qrDecode";
import { toQrText } from "../services/card/qrEncode";
import { MASK } from "../services/card/secrets";
import { MEDIA_TAG_TYPE, decodeRecord, mediaTagRecord, messageSize, textRecord, toWire } from "../services/nfc/ndef";
import { recordViews } from "../services/nfc/tagSummary";

// A media tag as a card content: an NFC external record, or a QR text.

const ALBUM = '{"t":"erplibre.media","v":1,"a":"album","r":"saf-0123456789abcdef","p":"Kids/Album A","n":"Album A","m":"continue"}';
const CONTROL = '{"t":"erplibre.media","v":1,"a":"toggle"}';
const album: CardContent = { kind: "media", text: ALBUM };

const bytes = (s: string) => Array.from(new TextEncoder().encode(s));

describe("media card content", () => {
  beforeAll(() => registerBuiltinWriters());

  it("a media content is an external record on NFC", () => {
    const record = toNdef(album);
    expect(record.tnf).toBe(4);
    expect(Array.from(record.type)).toEqual(bytes("erplibre.ca:media"));
    expect(MEDIA_TAG_TYPE).toBe("erplibre.ca:media");
    expect(record.id.length).toBe(0);
    expect(Array.from(record.payload)).toEqual(bytes(ALBUM));
    expect(bytes(ALBUM).length).toBe(115);
    expect(messageSize([record])).toBe(135);
    expect(messageSize([mediaTagRecord(CONTROL)])).toBe(61);
  });

  it("the record reads back as the same content", () => {
    expect(contentOfRecord(toWire(toNdef(album)))).toEqual(album);
    expect(decodeRecord(mediaTagRecord(CONTROL))).toEqual({ kind: "media", text: CONTROL });
  });

  it("malformed UTF-8 is not a media record", () => {
    const record = { ...mediaTagRecord(CONTROL), payload: new Uint8Array([0x7b, 0xff]) };
    expect(decodeRecord(record).kind).toBe("other");
    expect(contentOfRecord(toWire(record)).kind).toBe("ndef");
  });

  it("the payload decodes as the Java reader decodes it", () => {
    // A leading BOM is kept, so the tag fails its canonical check.
    const bom = { ...mediaTagRecord(CONTROL), payload: new Uint8Array([0xef, 0xbb, 0xbf, ...bytes(CONTROL)]) };
    expect(decodeRecord(bom)).toEqual({ kind: "media", text: "\uFEFF" + CONTROL });
    expect(recordViews([toWire(bom)])).toEqual([{ kind: "media", ok: false, text: "\uFEFF" + CONTROL }]);
    expect(Array.from(toNdef(contentOfRecord(toWire(bom))).payload)).toEqual(Array.from(bom.payload));
    // A literal U+FFFD is valid UTF-8 and a valid name character.
    const replacement = ALBUM.replace('"n":"Album A"', '"n":"Album \uFFFD"');
    const fffd = mediaTagRecord(replacement);
    expect(decodeRecord(fffd)).toEqual({ kind: "media", text: replacement });
    expect(recordViews([toWire(fffd)])[0]).toMatchObject({ kind: "media", ok: true, tag: { name: "Album \uFFFD" } });
    expect(qrContent(replacement)).toEqual({ kind: "media", text: replacement });
  });

  it("a QR code carries the text and reads back as media", () => {
    expect(toQrText([album])).toEqual({ ok: true, text: ALBUM });
    expect(qrContent(ALBUM)).toEqual(album);
    expect(qrContent(CONTROL)).toEqual({ kind: "media", text: CONTROL });
    expect(qrTextOf(qrRecords(ALBUM))).toBe(ALBUM);
  });

  it("a text that only looks like a tag stays text", () => {
    expect(qrContent('{"t":"erplibre.media","v":1,"a":"shuffle"}').kind).toBe("text");
    expect(qrContent('{"t":"erplibre.media", "v":1,"a":"toggle"}').kind).toBe("text");
  });

  it("a history row of a media tag hands it over", () => {
    const wire = toWire(toNdef(album));
    // The Media writer recognizes it: the row gives one media item.
    expect(handoffFromRecords([wire], false).items).toEqual([
      {
        writerId: "media",
        draft: {
          action: "album",
          album: { rootId: "saf-0123456789abcdef", relPath: "Kids/Album A", name: "Album A" },
          file: null,
          mode: "continue",
        },
      },
    ]);
    expect(notRetypable({ records: [wire], masked: false })).toBe(false);
    // The record's text is read: in a masked row, a media text bearing the
    // mask is a secret no editor asks for, so the row is not re-emitted,
    // although the Wi-Fi beside it could be retyped.
    const wifi = toWire(textRecord("WIFI:T:WPA;S:Atelier-Exemple;P:;;", ""));
    const masked = toWire(mediaTagRecord(CONTROL.replace("toggle", MASK)));
    expect(notRetypable({ records: [wifi], masked: true })).toBe(false);
    expect(notRetypable({ records: [wifi, masked], masked: true })).toBe(true);
  });
});
