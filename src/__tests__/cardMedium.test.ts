import { describe, expect, it } from "vitest";
import { adapterFor, nfcAdapter, qrAdapter } from "../services/card/medium";
import type { CardContent } from "../services/card/content";
import { gaugeOf } from "../services/nfc/gauge";
import { messageSize, openAppRecord, textRecord, toWire, uriRecord } from "../services/nfc/ndef";
import type { NfcWireTag } from "../plugins/nfcPlugin";

const text = (t: string): CardContent => ({ kind: "text", text: t, lang: "fr" });
const uri = (u: string): CardContent => ({ kind: "uri", uri: u });

const TAG: NfcWireTag = {
  uid: "04:11:22:33:44:55:66",
  techs: ["NfcA", "Ndef"],
  chip: "NTAG213",
  ndef: true,
  maxSize: 137,
  usedSize: 0,
  writable: true,
  canMakeReadOnly: true,
  ndefFormatable: false,
  records: [],
};

describe("medium adapters", () => {
  it("NFC emits the marker first and NDEF bytes", () => {
    const e = nfcAdapter.emit([text("a")], true);
    expect(e.ok && e.records.map(toWire)).toEqual([openAppRecord(), textRecord("a", "fr")].map(toWire));
    expect(e.ok && e.text).toBeNull();
    const plain = nfcAdapter.emit([text("a"), text("b")], false);
    expect(plain.ok && plain.records.map(toWire)).toEqual([textRecord("a", "fr"), textRecord("b", "fr")].map(toWire));
  });

  it("NFC measures the NDEF message and gauges it against the card read", () => {
    const e = nfcAdapter.emit([text("x".repeat(193))], false);
    if (!e.ok) throw new Error("not emitted");
    expect(nfcAdapter.size(e)).toBe(messageSize(e.records));
    expect(nfcAdapter.gauge(e, TAG)).toEqual(gaugeOf(e.records, TAG));
    expect(nfcAdapter.canEmit(nfcAdapter.gauge(e, TAG))).toBe(false);
    expect(nfcAdapter.canEmit(nfcAdapter.gauge(e, null))).toBe(true);
  });

  it("QR emits one text and refuses two contents", () => {
    expect(qrAdapter.emit([uri("https://example.org")], true)).toMatchObject({ ok: true, text: "https://example.org" });
    const e = qrAdapter.emit([uri("https://example.org")], true);
    expect(e.ok && e.records.map(toWire)).toEqual([toWire(uriRecord("https://example.org"))]);
    expect(qrAdapter.emit([text("a"), text("b")], false)).toEqual({ ok: false, error: "too_many" });
    expect(qrAdapter.emit([{ kind: "ndef", record: toWire(textRecord("a", "fr")) }], false)).toEqual({
      ok: false,
      error: "not_for_qr",
    });
  });

  it("QR measures UTF-8 bytes", () => {
    const e = qrAdapter.emit([text("é")], false);
    if (!e.ok) throw new Error("not emitted");
    expect(qrAdapter.size(e)).toBe(2);
    expect(qrAdapter.gauge(e, TAG)).toMatchObject({ size: 2, maxSize: 997, known: true, fits: true });
  });

  it("QR canEmit stops at 997 bytes", () => {
    const at = qrAdapter.emit([text("a".repeat(997))], false);
    const over = qrAdapter.emit([text("a".repeat(998))], false);
    if (!at.ok || !over.ok) throw new Error("not emitted");
    expect(qrAdapter.canEmit(qrAdapter.gauge(at, null))).toBe(true);
    expect(qrAdapter.canEmit(qrAdapter.gauge(over, null))).toBe(false);
    const multiByte = qrAdapter.emit([text("é".repeat(499))], false);
    if (!multiByte.ok) throw new Error("not emitted");
    expect(qrAdapter.size(multiByte)).toBe(998);
    expect(qrAdapter.canEmit(qrAdapter.gauge(multiByte, null))).toBe(false);
  });

  it("adapterFor names the adapter of each medium", () => {
    expect(adapterFor("nfc")).toBe(nfcAdapter);
    expect(adapterFor("qr")).toBe(qrAdapter);
    expect(nfcAdapter.medium).toBe("nfc");
    expect(qrAdapter.medium).toBe("qr");
  });
});
