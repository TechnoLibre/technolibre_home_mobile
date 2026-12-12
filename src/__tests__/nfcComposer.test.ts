import { describe, it, expect } from "vitest";
import { compose, draftsFromRecords, recordSecrets, secretNames } from "../services/nfc/composer";
import type { ContentDraft } from "../services/nfc/composer";
import { noteEnvelopeRecord } from "../services/nfc/noteCard";
import type { CardNote } from "../services/nfc/noteCard";
import { MIME_ERPLIBRE_JSON, MIME_VCARD, aarRecord, decodeRecord, mimeRecord, openAppRecord, textRecord, toWire, uriRecord } from "../services/nfc/ndef";
import type { NdefRecord } from "../services/nfc/ndef";
import { toNdef } from "../services/card/nfcEncode";

const VCARD: ContentDraft = {
  kind: "vcard",
  fields: { fn: "Alix Exemple", org: "Exemple Inc.", email: "alix@example.org" },
  include: ["org", "email"],
};

const TEXT: ContentDraft = { kind: "text", text: "Salle 12, porte bleue", lang: "fr" };

const JSON_DRAFT: ContentDraft = {
  kind: "json",
  type: "erplibre.demo",
  dataText: JSON.stringify({ room: "12", seats: 8 }, null, 2),
};

function recordsOf(result: ReturnType<typeof compose>): NdefRecord[] {
  if (!result.ok) throw new Error(`compose refused: ${result.error}`);
  return result.contents.map(toNdef);
}

function kinds(result: ReturnType<typeof compose>): string[] {
  return recordsOf(result).map((r) => decodeRecord(r).kind);
}

describe("NFC composer", () => {
  it("composes the contents alone, never an open-app marker nor an AAR", () => {
    expect(kinds(compose([VCARD, TEXT]))).toEqual(["vcard", "text"]);
    expect(kinds(compose([VCARD]))).toEqual(["vcard"]);
  });

  it("reads an older card's AAR of the app as open-app, a foreign one as nothing", () => {
    const records = recordsOf(compose([TEXT])).map(toWire);
    expect(draftsFromRecords([...records, toWire(aarRecord())])).toEqual({ drafts: [TEXT], openApp: true });
    expect(draftsFromRecords([...records, toWire(aarRecord("other.pkg"))])).toEqual({ drafts: [TEXT], openApp: false });
  });

  it("keeps multi-content order", () => {
    expect(kinds(compose([JSON_DRAFT, TEXT]))).toEqual(["json", "text"]);
  });

  it("reports secrets from JSON drafts", () => {
    const result = compose([{ kind: "json", type: "erplibre.demo", dataText: '{"token":"x"}' }]);
    expect(result.ok && result.secrets).toEqual(["token"]);
  });

  it("refuses invalid drafts", () => {
    expect(compose([])).toMatchObject({ ok: false, error: "empty" });
    expect(compose([{ kind: "json", type: "erplibre.demo", dataText: "{nope" }])).toEqual({
      ok: false,
      error: "invalid_json",
      index: 0,
    });
    expect(compose([TEXT, { ...JSON_DRAFT, type: "" }])).toEqual({
      ok: false,
      error: "missing_type",
      index: 1,
    });
    expect(compose([{ ...VCARD, fields: { fn: "" } }])).toEqual({
      ok: false,
      error: "missing_fn",
      index: 0,
    });
    // A draft filled from an untyped source can lack fn: refused, not thrown.
    expect(compose([{ ...VCARD, fields: { fn: false as unknown as string } }])).toEqual({
      ok: false,
      error: "missing_fn",
      index: 0,
    });
    expect(compose([TEXT, { kind: "text", text: "  ", lang: "fr" }])).toEqual({
      ok: false,
      error: "empty",
      index: 1,
    });
  });

  it("writes the JSON envelope compact", () => {
    const decoded = decodeRecord(recordsOf(compose([JSON_DRAFT]))[0]);
    expect(decoded).toEqual({
      kind: "json",
      text: '{"type":"erplibre.demo","version":1,"data":{"room":"12","seats":8}}',
    });
  });

  it("rebuilds drafts from records", () => {
    const d = [VCARD, TEXT, JSON_DRAFT];
    const records = [openAppRecord(), ...recordsOf(compose(d))].map(toWire);
    expect(draftsFromRecords(records)).toEqual({ drafts: d, openApp: true });
  });

  it("skips records that have no draft kind", () => {
    const uri = { tnf: 1, type: btoa("U"), id: "", payload: btoa("\u0004example.org") };
    expect(draftsFromRecords([uri, ...recordsOf(compose([TEXT])).map(toWire)])).toEqual({
      drafts: [TEXT],
      openApp: false,
    });
  });
});

describe("secretNames", () => {
  it("lists the secrets for a dialog, the Wi-Fi marker under the label given", () => {
    expect(secretNames(["password", "WIFI:P"], "Wi-Fi password")).toBe("password, Wi-Fi password");
    expect(secretNames([], "Wi-Fi password")).toBe("");
  });
});

describe("recordSecrets", () => {
  const json = (text: string) => toWire(mimeRecord(MIME_ERPLIBRE_JSON, text));

  it("lists the secret-looking key paths of JSON records, each once", () => {
    const records = [
      json(JSON.stringify({ type: "x", version: 1, data: { api_key: "k", nested: { Token: "t" } } })),
      json(JSON.stringify({ password: "p", api_key: "k2" })),
      toWire(textRecord("password: not JSON", "en")),
    ];
    expect(recordSecrets(records)).toEqual(["api_key", "nested.Token", "password"]);
  });

  it("finds nothing in records without secrets or with invalid JSON", () => {
    expect(recordSecrets([json("{nope"), json(JSON.stringify({ type: "x", version: 1, data: { k: 1 } }))])).toEqual([]);
    expect(recordSecrets([])).toEqual([]);
  });

  it("finds secret words in text, vCard and URI records", () => {
    expect(
      recordSecrets([toWire(textRecord("code: password", "fr")), toWire(uriRecord("https://example.org/?token=x"))]),
    ).toEqual(["password", "token"]);
    const vcard = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alix Exemple\r\nNOTE:mdp 1234\r\nEND:VCARD\r\n";
    expect(recordSecrets([toWire(mimeRecord(MIME_VCARD, vcard))])).toEqual(["mdp"]);
  });

  it("finds secret words in the string values of JSON records, a note envelope included", () => {
    const card: CardNote = {
      title: "Wifi bureau",
      entries: [{ type: "text", text: "mot de passe : Exemple123" }],
    };
    expect(recordSecrets([toWire(noteEnvelopeRecord(card))])).toEqual(["mot de passe"]);
    expect(recordSecrets([json(JSON.stringify({ list: [{ note: "Token here" }], n: 3 }))])).toEqual(["token"]);
    expect(recordSecrets([json(JSON.stringify({ type: "x", version: 1, data: { room: "12" } }))])).toEqual([]);
  });
});

describe("NFC composer › depth cap", () => {
  it("refuses data nested past the envelope's depth cap, without throwing", () => {
    const nested = (n: number) => `${"[".repeat(n)}${"]".repeat(n)}`;
    const draft = (n: number): ContentDraft => ({ kind: "json", type: "erplibre.demo", dataText: nested(n) });
    expect(compose([draft(4200)])).toEqual({ ok: false, error: "invalid_json", index: 0 });
    expect(compose([draft(32)])).toEqual({ ok: false, error: "invalid_json", index: 0 });
    const kept = recordsOf(compose([draft(31)]));
    expect(draftsFromRecords(kept.map(toWire)).drafts[0]).toMatchObject({ type: "erplibre.demo" });
  });
});
