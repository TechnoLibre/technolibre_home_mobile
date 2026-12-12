import { beforeAll, describe, expect, it } from "vitest";

import { registerBuiltinWriters } from "../components/options/nfc/writers/builtin";
import { stillMasked, templateForQr } from "../components/options/nfc/nfc_write_component";
import type { WizardItem } from "../components/options/nfc/nfc_write_component";
import { handoffFromRead, handoffFromRecords, notRetypable, putHandoff, takeHandoff } from "../services/card/handoff";
import type { CardHandoff } from "../services/card/handoff";
import { MASK, maskRecords } from "../services/card/secrets";
import { aarRecord, openAppRecord, textRecord, toWire, uriRecord } from "../services/nfc/ndef";
import type { WireRecord } from "../services/nfc/ndef";
import type { NfcRead, NfcTemplate } from "../services/nfc/nfcStore";
import { noteEnvelopeRecord } from "../services/nfc/noteCard";

const template = (records: WireRecord[]): NfcTemplate => ({
  id: "t",
  name: "Modèle",
  records,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
  medium: "nfc",
});

const read = (records: WireRecord[], masked: boolean): NfcRead => ({
  id: "r",
  readAt: "2026-01-01T10:00:00.000Z",
  uid: "",
  chip: "qr",
  records,
  medium: "qr",
  origin: "read",
  masked,
});

const item = (writerId: string, draft: unknown, masked = true): WizardItem => ({ writerId, draft, key: 1, masked });

describe("card handoff", () => {
  beforeAll(() => registerBuiltinWriters());

  it("a handoff is taken once and only by its target", () => {
    const h: CardHandoff = { items: [{ writerId: "text", draft: { text: "a", lang: "" } }], masked: false };
    putHandoff("qr", h);
    expect(takeHandoff("nfc")).toBeNull();
    expect(takeHandoff("qr")).toEqual(h);
    expect(takeHandoff("qr")).toBeNull();
  });

  it("a newer handoff replaces an untaken one of the same target", () => {
    const first: CardHandoff = { items: [], masked: false };
    const second: CardHandoff = { items: [], masked: true };
    putHandoff("nfc", first);
    putHandoff("nfc", second);
    expect(takeHandoff("nfc")).toBe(second);
    expect(takeHandoff("nfc")).toBeNull();
  });

  it("handoffFromRead gives the read's items and its masked flag, without a show", () => {
    const h = handoffFromRead(read([toWire(textRecord("WIFI:T:WPA;S:Atelier-Exemple;P:;;", ""))], true));
    expect(h).toEqual({
      items: [{ writerId: "wifi", draft: { ssid: "Atelier-Exemple", security: "wpa", password: "", hidden: false } }],
      masked: true,
    });
    expect(handoffFromRead(read([toWire(uriRecord("tel:+15145550100"))], false)).items).toEqual([]);
  });

  it("a masked Wi-Fi secured without T comes back WPA; any other keeps what parseWifi reads", () => {
    const wifi = (text: string, masked: boolean) => handoffFromRead(read([toWire(textRecord(text, ""))], masked)).items[0]?.draft;
    expect(wifi("WIFI:S:Atelier-Exemple;P:;;", true)).toMatchObject({ security: "wpa", password: "" });
    expect(wifi("WIFI:S:Atelier-Exemple;P:;;", false)).toMatchObject({ security: "open" });
    expect(wifi("WIFI:S:Atelier-Exemple;;", true)).toMatchObject({ security: "open" });
    expect(wifi("WIFI:T:nopass;S:Atelier-Exemple;;", true)).toMatchObject({ security: "open" });
    expect(wifi("WIFI:T:nopass;S:Atelier-Exemple;P:;;", true)).toMatchObject({ security: "open" });
  });

  it("handoffFromRecords gives the items of unmasked records", () => {
    const h = handoffFromRecords([toWire(uriRecord("https://example.org/a"))], false);
    expect(h.masked).toBe(false);
    expect(h.items).toMatchObject([{ writerId: "link" }]);
  });

  it("handoffFromRecords on masked Wi-Fi without T comes back WPA", () => {
    const h = handoffFromRecords([toWire(textRecord("WIFI:S:Atelier-Exemple;P:;;", ""))], true);
    expect(h.masked).toBe(true);
    expect(h.items[0].draft).toMatchObject({ security: "wpa", password: "" });
  });

  it("notRetypable: a masked row whose secret no editor can ask for", () => {
    const row = (texts: string[], masked = true) => read(texts.map((t) => toWire(textRecord(t, ""))), masked);
    expect(notRetypable(row(["WIFI:T:WPA;S:Atelier-Exemple;P:;;"]))).toBe(false);
    expect(notRetypable(row(["WIFI:S:Atelier-Exemple;P:;;"]))).toBe(false);
    expect(notRetypable(row([`mot de passe : ${MASK}`]))).toBe(false);
    expect(notRetypable(row(["WIFI:T:WPA2-EAP;S:Atelier-Exemple;E:PEAP;P:;;"]))).toBe(true);
    // A T:nopass network that carried a password: nothing to ask, so not re-emitted.
    expect(notRetypable(row(["WIFI:T:nopass;S:Atelier-Exemple;P:;;"]))).toBe(true);
    // An enterprise network beside a text still masked: the network would go out with P empty.
    expect(notRetypable(row([`mot de passe : ${MASK}`, "WIFI:T:WPA2-EAP;S:Atelier-Exemple;E:PEAP;P:;;"]))).toBe(true);
    expect(notRetypable(read([toWire(textRecord("Salle 12", "fr")), toWire(uriRecord(`tel:+15145550100?password=${MASK}`))], true))).toBe(true);
    expect(notRetypable(row(["WIFI:T:WPA2-EAP;S:Atelier-Exemple;E:PEAP;P:;;"], false))).toBe(false);
  });

  it("a note whose Wi-Fi password was masked asks for it again", () => {
    const wifi = "WIFI:T:WPA;S:Atelier-Exemple;P:motdepasse-invente;H:false;;";
    const masked = maskRecords([toWire(noteEnvelopeRecord({ title: wifi, entries: [{ type: "text", text: wifi }] }))]);
    expect(masked.masked).toBe(true);
    const row = read(masked.records, true);
    const h = handoffFromRead(row);
    expect(h.items.map((i) => i.writerId)).toEqual(["note"]);
    expect(stillMasked({ ...h.items[0], masked: true })).toBe(true);
    expect(notRetypable(row)).toBe(false);
  });

  it("templateForQr", () => {
    expect(templateForQr(template([toWire(uriRecord("https://example.org/a"))]))).toEqual({ ok: true });
    expect(templateForQr(template([toWire(textRecord("un", "fr")), toWire(uriRecord("https://example.org/a"))]))).toEqual({
      ok: false,
      count: 2,
    });
    expect(templateForQr(template([toWire(openAppRecord()), toWire(uriRecord("https://example.org/a"))]))).toEqual({ ok: true });
    expect(templateForQr(template([toWire(aarRecord()), toWire(textRecord("un", "fr"))]))).toEqual({ ok: true });
    const unknown: WireRecord = { tnf: 4, type: btoa("example.org:x"), id: "", payload: btoa("x") };
    expect(templateForQr(template([unknown]))).toEqual({ ok: false, count: 1 });
  });

  it("stillMasked looks at the content, not at what changed", () => {
    expect(stillMasked(item("text", { text: `mot de passe : ${MASK}`, lang: "" }))).toBe(true);
    expect(stillMasked(item("text", { text: "mot de passe : retapé", lang: "" }))).toBe(false);
    expect(stillMasked(item("text", { text: `mot de passe : ${MASK}`, lang: "" }, false))).toBe(false);
    const wifi = { ssid: "Atelier-Exemple", security: "wpa", password: "", hidden: false };
    expect(stillMasked(item("wifi", wifi))).toBe(true);
    expect(stillMasked(item("wifi", { ...wifi, password: "nouveau-secret" }))).toBe(false);
    expect(stillMasked(item("wifi", { ...wifi, security: "open" }))).toBe(false);
  });
});
