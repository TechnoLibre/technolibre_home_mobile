import { describe, expect, it } from "vitest";
import { textRecord, mimeRecord, uriRecord, aarRecord, openAppRecord, decodeRecord, toWire, fromWire,
  messageSize, fitCheck, MIME_ERPLIBRE_JSON, MIME_VCARD, OPEN_APP_TYPE, TNF } from "../services/nfc/ndef";

describe("ndef", () => {
  it("encodes a text record with its language", () => {
    const r = textRecord("Allô", "fr");
    expect(Array.from(r.payload.slice(0, 3))).toEqual([2, 0x66, 0x72]);
    expect(decodeRecord(r)).toEqual({ kind: "text", text: "Allô", lang: "fr" });
  });
  it("decodes vCard, JSON, AAR and URI", () => {
    expect(decodeRecord(mimeRecord(MIME_VCARD, "BEGIN:VCARD"))).toEqual({ kind: "vcard", text: "BEGIN:VCARD" });
    expect(decodeRecord(mimeRecord(MIME_ERPLIBRE_JSON, "{}"))).toEqual({ kind: "json", text: "{}" });
    expect(decodeRecord(aarRecord())).toEqual({ kind: "aar", pkg: "ca.erplibre.home" });
    const u = uriRecord("https://example.org/a");
    expect(u.payload[0]).toBe(4);
    expect(decodeRecord(u)).toEqual({ kind: "uri", uri: "https://example.org/a" });
  });
  it("writes the open-app marker as ERPLibre's own external type, version 1", () => {
    const r = openAppRecord();
    expect(OPEN_APP_TYPE).toBe("erplibre.ca:open");
    expect(r.tnf).toBe(TNF.EXTERNAL);
    expect(new TextDecoder().decode(r.type)).toBe("erplibre.ca:open");
    expect(Array.from(r.payload)).toEqual([1]);
    expect(decodeRecord(r)).toEqual({ kind: "open_app" });
    // Header, type length, payload length, 16 type bytes, 1 payload byte.
    expect(messageSize([r])).toBe(20);
  });
  it("reads the open-app marker whatever its payload, and only under its exact type", () => {
    const enc = new TextEncoder();
    const empty = { tnf: TNF.EXTERNAL, type: enc.encode("erplibre.ca:open"), id: new Uint8Array(), payload: new Uint8Array() };
    expect(decodeRecord(empty)).toEqual({ kind: "open_app" });
    const mime = { tnf: TNF.MIME, type: enc.encode("erplibre.ca:open"), id: new Uint8Array(), payload: new Uint8Array() };
    expect(decodeRecord(mime).kind).toBe("other");
    const other = { tnf: TNF.EXTERNAL, type: enc.encode("erplibre.ca:openx"), id: new Uint8Array(), payload: new Uint8Array() };
    expect(decodeRecord(other).kind).toBe("other");
  });
  it("shows unknown records as hex and text", () => {
    const d = decodeRecord({ tnf: 4, type: new TextEncoder().encode("example.com:x"), id: new Uint8Array(), payload: new Uint8Array([0x68, 0x69]) });
    expect(d).toEqual({ kind: "other", tnf: 4, type: "example.com:x", hex: "68 69", text: "hi" });
  });
  it("round-trips the wire format", () => {
    const r = aarRecord();
    expect(fromWire(toWire(r))).toEqual(r);
  });
  it("sizes short and long records", () => {
    const short = textRecord("a", "en");               // payload 4 → 1+1+1+1+4 = 8
    expect(messageSize([short])).toBe(8);
    const long = mimeRecord("x/y", "z".repeat(300));   // 1+1+4+3+300 = 309
    expect(messageSize([long])).toBe(309);
    expect(messageSize([short, long])).toBe(317);
    expect(messageSize([])).toBe(3);
  });
  it("accepts exactly maxSize and refuses one more", () => {
    const r = mimeRecord("x/y", "z".repeat(100));      // 1+1+1+3+100 = 106
    expect(fitCheck([r], 106)).toEqual({ size: 106, maxSize: 106, fits: true });
    expect(fitCheck([r], 105).fits).toBe(false);
  });
  it("uses the 2 prefix for https://www. and keeps unmatched URIs whole", () => {
    const u = uriRecord("https://www.example.org");
    expect(u.payload[0]).toBe(2);
    expect(decodeRecord(u)).toEqual({ kind: "uri", uri: "https://www.example.org" });
    const v = uriRecord("custom:thing");
    expect(v.payload[0]).toBe(0);
    expect(decodeRecord(v)).toEqual({ kind: "uri", uri: "custom:thing" });
  });
  it("decodes the x-vcard alias and an empty record", () => {
    expect(decodeRecord(mimeRecord("text/x-vcard", "V"))).toEqual({ kind: "vcard", text: "V" });
    expect(decodeRecord({ tnf: 0, type: new Uint8Array(), id: new Uint8Array(), payload: new Uint8Array() })).toEqual({ kind: "empty" });
  });
  it("gives no text for a non UTF-8 unknown payload and counts the id byte", () => {
    const d = decodeRecord({ tnf: 5, type: new Uint8Array(), id: new Uint8Array(), payload: new Uint8Array([0xff, 0xfe]) });
    expect(d).toEqual({ kind: "other", tnf: 5, type: "", hex: "ff fe", text: null });
    const a = { tnf: 2, type: new TextEncoder().encode("x/y"), id: new Uint8Array([1, 2]), payload: new Uint8Array(1) };
    expect(messageSize([a])).toBe(1 + 1 + 1 + 1 + 3 + 2 + 1);
  });
});
