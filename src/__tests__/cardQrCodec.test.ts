import { describe, expect, it } from "vitest";
import type { CardContent } from "../services/card/content";
import { qrContent, qrRecords, qrTextOf } from "../services/card/qrDecode";
import { toQrText } from "../services/card/qrEncode";
import { utf8Length } from "../services/card/qrCapacity";
import { measurePart } from "../services/card/writerRegistry";
import { contactWriter } from "../services/card/writers/contact";
import type { ContactDraft } from "../services/card/writers/contact";
import { aarRecord, decodeRecord, fromWire, textRecord, toWire } from "../services/nfc/ndef";
import { buildVCard } from "../services/nfc/vcard";

const raw = toWire(aarRecord());

function text(t: string): CardContent {
  return { kind: "text", text: t, lang: "fr" };
}

describe("qrContent", () => {
  it("classifies in the spec's order", () => {
    expect(qrContent("WIFI:T:WPA;S:Lab;P:x;;").kind).toBe("wifi");
    expect(qrContent("  BEGIN:VCARD\r\nFN:Jeanne Exemple\r\nEND:VCARD").kind).toBe("vcard");
    expect(qrContent('{"type":"note","version":1,"data":{"title":"t","entries":[]}}').kind).toBe("json");
    expect(qrContent('{"a":1}')).toEqual({ kind: "text", text: '{"a":1}', lang: "" });
    expect(qrContent("WIFI:T:WPA;S:;;").kind).toBe("text");
    expect(qrContent("WIFI:T:WPA2-EAP;S:Lab;E:PEAP;;").kind).toBe("text");
    expect(qrContent("https://example.org/a").kind).toBe("uri");
    expect(qrContent("geo:45.5,-73.6").kind).toBe("uri");
    expect(qrContent("javascript:alert(1)").kind).toBe("uri"); // classified; Task 7 refuses to open it
    expect(qrContent("note: acheter du lait").kind).toBe("text");
  });

  it("gives the Wi-Fi config and the URI", () => {
    expect(qrContent("WIFI:T:WPA;S:Lab;P:x;;")).toEqual({
      kind: "wifi",
      wifi: { ssid: "Lab", security: "wpa", password: "x", hidden: false },
    });
    expect(qrContent("intent://x#Intent;end")).toEqual({ kind: "uri", uri: "intent://x#Intent;end" });
    expect(qrContent("")).toEqual({ kind: "text", text: "", lang: "" });
  });
});

describe("qrRecords / qrTextOf", () => {
  it("qrRecords keeps the scanned text byte for byte", () => {
    for (const s of [
      "wifi:s:Lab;p:x;t:wpa;;",
      "BEGIN:VCARD\r\nFN:É\r\nEND:VCARD",
      "https://example.org/é",
      "Texte 👋",
      '{"type":"x","version":1,"data":{}}',
    ])
      expect(qrTextOf(qrRecords(s))).toBe(s);
  });

  it("gives one record, a text record for a Wi-Fi network", () => {
    const records = qrRecords("wifi:s:Lab;p:x;t:wpa;;");
    expect(records).toHaveLength(1);
    expect(decodeRecord(fromWire(records[0]))).toEqual({ kind: "text", text: "wifi:s:Lab;p:x;t:wpa;;", lang: "" });
  });

  it("a media tag text is a media content, its one record keeps the text", () => {
    const tag = '{"t":"erplibre.media","v":1,"a":"toggle"}';
    expect(qrContent(tag)).toEqual({ kind: "media", text: tag });
    expect(decodeRecord(fromWire(qrRecords(tag)[0]))).toEqual({ kind: "media", text: tag });
    expect(qrTextOf(qrRecords(tag))).toBe(tag);
    expect(toQrText([{ kind: "media", text: tag }])).toEqual({ ok: true, text: tag });
  });

  it("qrTextOf is null without a text or URI record", () => {
    expect(qrTextOf([])).toBeNull();
    expect(qrTextOf([raw])).toBeNull();
    expect(qrTextOf([raw, toWire(textRecord("b", "en"))])).toBe("b");
  });
});

describe("toQrText", () => {
  it("toQrText refuses ndef and several contents", () => {
    expect(toQrText([{ kind: "ndef", record: raw }])).toEqual({ ok: false, error: "not_for_qr" });
    expect(toQrText([text("a"), text("b")])).toEqual({ ok: false, error: "too_many" });
    expect(toQrText([])).toEqual({ ok: false, error: "too_many" });
    expect(toQrText([{ kind: "uri", uri: "https://example.org" }])).toEqual({ ok: true, text: "https://example.org" });
  });

  it("toQrText throws on an unknown kind", () => {
    expect(() => toQrText([{ kind: "other" } as unknown as CardContent])).toThrow();
  });

  it("writes text, vCard, JSON as their text and Wi-Fi as its WIFI: string", () => {
    expect(toQrText([text("Bonjour")])).toEqual({ ok: true, text: "Bonjour" });
    expect(toQrText([{ kind: "vcard", text: "BEGIN:VCARD\r\nEND:VCARD" }])).toEqual({
      ok: true,
      text: "BEGIN:VCARD\r\nEND:VCARD",
    });
    expect(toQrText([{ kind: "json", text: '{"type":"x","version":1,"data":{}}' }])).toEqual({
      ok: true,
      text: '{"type":"x","version":1,"data":{}}',
    });
    expect(
      toQrText([{ kind: "wifi", wifi: { ssid: "Atelier-Exemple", security: "open", password: "", hidden: false } }]),
    ).toEqual({ ok: true, text: "WIFI:T:nopass;S:Atelier-Exemple;H:false;;" });
  });
});

describe("measurePart in QR", () => {
  const fields = { fn: "Jeanne Exemple", tel: "+1 555 0100", email: "jeanne@example.org" };
  const withTel: ContactDraft = { fields, include: ["tel", "email"] };
  const noTel: ContactDraft = { fields, include: ["email"] };

  it("measurePart in QR counts UTF-8 bytes of the QR text", () => {
    const expected =
      utf8Length(buildVCard(withTel.fields, new Set(withTel.include))) -
      utf8Length(buildVCard(noTel.fields, new Set(noTel.include)));
    expect(expected).toBeGreaterThan(0);
    expect(measurePart(contactWriter, withTel, "tel", "qr")).toBe(expected);
    expect(withTel.include).toEqual(["tel", "email"]);
  });

  it("is null when the draft does not compose", () => {
    expect(measurePart(contactWriter, { fields: { fn: "", tel: "1" }, include: ["tel"] }, "tel", "qr")).toBeNull();
  });
});
