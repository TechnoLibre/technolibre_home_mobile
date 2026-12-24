import { describe, expect, it, vi } from "vitest";
import {
  aarRecord,
  mediaTagRecord,
  openAppRecord,
  mimeRecord,
  textRecord,
  toWire,
  uriRecord,
  MIME_ERPLIBRE_JSON,
  MIME_VCARD,
} from "../services/nfc/ndef";
import type { NfcWireTag } from "../plugins/nfcPlugin";
import { recordViews, shortUid, summarizeTag } from "../services/nfc/tagSummary";
import { toNdef } from "../services/card/nfcEncode";
import { geoWriter } from "../services/card/writers/geo";
import type { GeoDraft } from "../services/card/writers/geo";
import type { WriterContext } from "../services/card/writer";

const CTX: WriterContext = {
  settings: { tool: true, copy: true, templates: true, history: true, multiContent: true, lock: true, odooSource: true },
  apps: [],
  lastTag: null,
  locale: "fr",
  medium: "nfc",
};

function tag(over: Partial<NfcWireTag> = {}): NfcWireTag {
  return {
    uid: "04:A2:11:22:33:44:80",
    techs: ["NfcA", "MifareUltralight", "Ndef"],
    chip: "NTAG215",
    ndef: true,
    maxSize: 504,
    usedSize: 212,
    writable: true,
    canMakeReadOnly: true,
    ndefFormatable: false,
    records: [toWire(aarRecord())],
    ...over,
  };
}

describe("summarizeTag", () => {
  it("titles the chip with a shortened UID and states the capacity", () => {
    const s = summarizeTag(tag());
    expect(s.title).toBe("NTAG215 · 04:A2:…:80");
    expect(s.capacity).toBe("212 / 504");
    expect(s.flags).toEqual({ writable: true, lockable: true });
    expect(s.records[0].kind).toBe("aar");
  });

  it("keeps a UID of 4 bytes or fewer whole", () => {
    expect(summarizeTag(tag({ uid: "1A:2B:3C:4D", chip: "MIFARE Classic" })).title)
      .toBe("MIFARE Classic · 1A:2B:3C:4D");
  });

  it("shows a dash when the plugin sends no UID", () => {
    const noUid = tag({ uid: undefined as unknown as string, chip: "unknown" });
    expect(summarizeTag(noUid).title).toBe("unknown · —");
    expect(shortUid("")).toBe("—");
  });

  it("reports a read-only card as neither writable nor lockable", () => {
    const s = summarizeTag(tag({ writable: false, canMakeReadOnly: false, records: [] }));
    expect(s.flags).toEqual({ writable: false, lockable: false });
    expect(s.records).toEqual([]);
  });
});

describe("recordViews", () => {
  it("turns a vCard into its non-empty fields in display order", () => {
    const vcard = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ana Exemple\r\nEMAIL:ana@example.org\r\n"
      + "TEL;TYPE=CELL:555-0100\r\nEND:VCARD\r\n";
    const [v] = recordViews([toWire(mimeRecord(MIME_VCARD, vcard))]);
    expect(v).toEqual({
      kind: "vcard",
      fields: [
        { key: "fn", value: "Ana Exemple" },
        { key: "cell", value: "555-0100" },
        { key: "email", value: "ana@example.org" },
      ],
    });
  });

  it("unwraps an ERPLibre envelope with pretty-printed data", () => {
    const json = JSON.stringify({ type: "badge", version: 2, data: { room: 12 } });
    const [v] = recordViews([toWire(mimeRecord(MIME_ERPLIBRE_JSON, json))]);
    expect(v).toEqual({
      kind: "json",
      ok: true,
      type: "badge",
      version: 2,
      data: '{\n  "room": 12\n}',
    });
  });

  it("keeps the raw text and the reason when the JSON is not an envelope", () => {
    const [bad, notEnvelope] = recordViews([
      toWire(mimeRecord(MIME_ERPLIBRE_JSON, "{oops")),
      toWire(mimeRecord(MIME_ERPLIBRE_JSON, '{"a":1}')),
    ]);
    expect(bad).toEqual({ kind: "json", ok: false, text: "{oops", error: "invalid_json" });
    expect(notEnvelope).toEqual({ kind: "json", ok: false, text: '{"a":1}', error: "not_envelope" });
  });

  it("shows the open-app marker as its own kind, without a payload", () => {
    expect(recordViews([toWire(openAppRecord()), toWire(textRecord("Bonjour", "fr"))])).toEqual([
      { kind: "open_app" },
      { kind: "text", text: "Bonjour", lang: "fr" },
    ]);
  });

  it("passes text, URI, AAR and unknown records through", () => {
    const other = {
      tnf: 4,
      type: new TextEncoder().encode("example.com:x"),
      id: new Uint8Array(),
      payload: new Uint8Array([0x68, 0x69]),
    };
    expect(recordViews([
      toWire(textRecord("Bonjour", "fr")),
      toWire(uriRecord("https://example.org/a")),
      toWire(aarRecord()),
      toWire(other),
    ])).toEqual([
      { kind: "text", text: "Bonjour", lang: "fr" },
      { kind: "uri", uri: "https://example.org/a" },
      { kind: "aar", pkg: "ca.erplibre.home" },
      { kind: "other", tnf: 4, type: "example.com:x", hex: "68 69", text: "hi" },
    ]);
  });

  it("shows a geo record as a point, a broken one as a link", () => {
    const [point, broken] = recordViews([
      toWire(uriRecord("geo:45.5,-73.5?q=45.5,-73.5(Bureau)")),
      toWire(uriRecord("geo:abc")),
    ]);
    expect(point).toEqual({
      kind: "geo",
      uri: "geo:45.500000,-73.500000?q=45.500000,-73.500000(Bureau)",
      lat: 45.5,
      lon: -73.5,
      label: "Bureau",
      labelSent: true,
    });
    expect(broken).toEqual({ kind: "uri", uri: "geo:abc" });
  });

  it("shows a map link written by the geo writer as a point opened through geo:", () => {
    for (const format of ["osm", "google"] as const) {
      const draft = { ...geoWriter.newDraft(CTX), format, lat: 46.813878, lon: -71.207981 } as GeoDraft;
      const composed = geoWriter.compose(draft);
      if (!composed.ok) throw new Error("compose failed");
      expect(recordViews(composed.contents.map(toNdef).map(toWire))).toEqual([
        { kind: "geo", uri: "geo:46.813878,-71.207981?q=46.813878,-71.207981", lat: 46.813878, lon: -71.207981, label: null, labelSent: false },
      ]);
    }
  });

  it("rebuilds a point's URI from what the view shows, dropping any other query", () => {
    const [view] = recordViews([toWire(uriRecord("geo:45.5017,-73.5673;crs=wgs84?q=Une+autre+adresse&z=3"))]);
    expect(view).toEqual({
      kind: "geo",
      uri: "geo:45.501700,-73.567300?q=45.501700,-73.567300",
      lat: 45.5017,
      lon: -73.5673,
      label: null,
      labelSent: false,
    });
  });

  it("leaves any other map link a link", () => {
    const share = "https://www.openstreetmap.org/?mlat=46.8&mlon=-71.2#map=12/46.8/-71.2";
    expect(recordViews([toWire(uriRecord(share))])).toEqual([{ kind: "uri", uri: share }]);
  });

  it("shows an envelope of about 4200 levels as invalid JSON and still renders the next record", () => {
    const deep = `{"type":"x","version":1,"data":${"[".repeat(4200)}${"]".repeat(4200)}}`;
    const views = recordViews([toWire(mimeRecord(MIME_ERPLIBRE_JSON, deep)), toWire(textRecord("Salle 12", "fr"))]);
    expect(views[0]).toMatchObject({ kind: "json", ok: false, error: "invalid_json" });
    expect(views[1]).toEqual({ kind: "text", text: "Salle 12", lang: "fr" });
  });

  it("isolates a record whose view throws: unreadable, with its text truncated", () => {
    const long = JSON.stringify({ type: "badge", version: 1, data: "x".repeat(1000) });
    const stringify = JSON.stringify;
    const spy = vi.spyOn(JSON, "stringify").mockImplementation((...args: Parameters<typeof stringify>) => {
      if (args[2] === 2) throw new RangeError("Maximum call stack size exceeded");
      return stringify(...args);
    });
    try {
      const views = recordViews([toWire(mimeRecord(MIME_ERPLIBRE_JSON, long)), toWire(textRecord("Salle 12", "fr"))]);
      expect(views[0]).toEqual({ kind: "unreadable", text: `${long.slice(0, 200)}…` });
      expect(views[1]).toEqual({ kind: "text", text: "Salle 12", lang: "fr" });
    } finally {
      spy.mockRestore();
    }
  });

  it("a WIFI text record is a wifi view", () => {
    const wpa = "WIFI:T:WPA;S:Atelier-Exemple;P:exemple-secret;H:false;;";
    expect(recordViews([toWire(textRecord(wpa, ""))])).toEqual([
      {
        kind: "wifi",
        text: wpa,
        ssid: "Atelier-Exemple",
        security: "wpa",
        hidden: false,
        password: "exemple-secret",
        connectable: true,
      },
    ]);
    const enterprise = "WIFI:T:WPA2-EAP;S:Atelier-Exemple;E:PEAP;P:exemple-secret;;";
    expect(recordViews([toWire(textRecord(enterprise, ""))])[0]).toMatchObject({ kind: "wifi", connectable: false });
    const emptied = "WIFI:T:WPA;S:Atelier-Exemple;P:;H:true;;";
    expect(recordViews([toWire(textRecord(emptied, "fr"))])[0]).toMatchObject({
      kind: "wifi",
      text: emptied,
      password: null,
      hidden: true,
    });
    // A WIFI: text without a network name stays a text.
    expect(recordViews([toWire(textRecord("WIFI:T:WPA;S:;P:x;;", ""))])[0]).toMatchObject({ kind: "text" });
  });

  it("shows a media tag as its action, or as unreadable with its text", () => {
    const album = '{"t":"erplibre.media","v":1,"a":"album","r":"saf-0123456789abcdef","p":"Kids/Album A","n":"Album A","f":"01 Intro.mp3","m":"single"}';
    const [ok, bad] = recordViews([toWire(mediaTagRecord(album)), toWire(mediaTagRecord('{"t":"x"}'))]);
    expect(ok).toEqual({
      kind: "media",
      ok: true,
      text: album,
      tag: {
        action: "album",
        rootId: "saf-0123456789abcdef",
        relPath: "Kids/Album A",
        name: "Album A",
        file: "01 Intro.mp3",
        mode: "single",
      },
    });
    expect(bad).toEqual({ kind: "media", ok: false, text: '{"t":"x"}' });
  });

  it("isolates a record that cannot be decoded", () => {
    const broken = { tnf: 2, type: "@@@", id: "", payload: "@@@" };
    const views = recordViews([broken, toWire(textRecord("Salle 12", "fr"))]);
    expect(views[0]).toEqual({ kind: "unreadable", text: "" });
    expect(views[1]).toEqual({ kind: "text", text: "Salle 12", lang: "fr" });
  });
});
