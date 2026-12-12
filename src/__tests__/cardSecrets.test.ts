import { describe, expect, it } from "vitest";
import { MASK, maskRecords, maskSecretText } from "../services/card/secrets";
import { qrRecords, qrTextOf } from "../services/card/qrDecode";
import { recordSecrets } from "../services/nfc/composer";
import { isSecretKey } from "../services/nfc/erplibreJson";
import { noteEnvelopeRecord } from "../services/nfc/noteCard";
import { hasWifiPasswordIn, maskWifiLines } from "../services/card/wifi";
import {
  MIME_ERPLIBRE_JSON,
  MIME_VCARD,
  decodeRecord,
  fromWire,
  mimeRecord,
  textRecord,
  toWire,
  uriRecord,
} from "../services/nfc/ndef";
import type { WireRecord } from "../services/nfc/ndef";

const DEEP = `{"type":"x","version":1,"data":${"[".repeat(4200)}${"]".repeat(4200)}}`;
const DEEP_OBJECT_SECRET =
  `{"type":"a","version":1,"data":{"password":{"a":"hunter2"},"x":${"[".repeat(40)}${"]".repeat(40)}}}`;
const DEEP_FORTY = `${"[".repeat(40)}${"]".repeat(40)}`;
const COLON_ARRAY_DEEP = `{"type":"a","version":1,"data":{"x":["a",":"],"password":"hunter2","d":${DEEP_FORTY}}}`;
const SEPARATORS_DEEP = `{"type":"a","version":1,"data":{"separators":[",",":"],"password":"hunter2","d":${DEEP_FORTY}}}`;
const FORM_FIELDS = '[{"name":"user","value":"u1"},{"name":"password","value":"hunter2"}]';
const DEEP_TOKEN = `{"type":"x","version":1,"data":${"[".repeat(4200)}"token=abc"${"]".repeat(4200)}}`;

/** A Wi-Fi string as a note made from a Wi-Fi view holds it: title and entry alike. */
const WIFI_NOTE_TEXT = "WIFI:T:WPA;S:Atelier-Exemple;P:motdepasse-invente;H:false;;";
const wifiNote = (): WireRecord =>
  toWire(noteEnvelopeRecord({ title: WIFI_NOTE_TEXT, entries: [{ type: "text", text: WIFI_NOTE_TEXT }] }));

const textOf = (w: WireRecord): string => {
  const d = decodeRecord(fromWire(w));
  if (d.kind === "uri") return d.uri;
  return "text" in d && typeof d.text === "string" ? d.text : "";
};

describe("maskSecretText", () => {
  it("masks the value after a secret word in text and URI", () => {
    expect(maskSecretText("code mot de passe : abc123 fin").text).toBe("code mot de passe : ••• fin");
    expect(maskSecretText("https://example.org/?token=abc&x=1").text).toBe("https://example.org/?token=•••&x=1");
  });

  it("masks after whitespace, every match, in any case, and flags the change", () => {
    expect(maskSecretText("PASSWORD x1; mdp=y2, secret\tz3")).toEqual({
      text: "PASSWORD •••; mdp=•••, secret\t•••",
      masked: true,
    });
  });

  it("leaves a text without a secret word, or a word with no value after it, as it is", () => {
    expect(maskSecretText("Salle 12")).toEqual({ text: "Salle 12", masked: false });
    expect(maskSecretText("passwords")).toEqual({ text: "passwords", masked: false });
    expect(maskSecretText("token")).toEqual({ text: "token", masked: false });
  });

  it("gives the same result on repeated calls (no shared regular expression state)", () => {
    for (let i = 0; i < 3; i++) expect(maskSecretText("a token=b").text).toBe("a token=•••");
  });
});

describe("isSecretKey", () => {
  it("names the keys findSecretKeys reports", () => {
    expect(["password", "api_key", "apiKey", "Token", "secret_x"].every(isSecretKey)).toBe(true);
    expect(["user", "room", "type"].some(isSecretKey)).toBe(false);
  });
});

describe("maskWifiLines", () => {
  it("masks the password of each WIFI: line of a longer text, and keeps the rest", () => {
    const text = "Réseau du bureau\n  WIFI:T:WPA;S:Lab;P:x1;;\r\nfin\nwifi:S:Lab2;P:y2;;";
    expect(maskWifiLines(text, MASK)).toBe("Réseau du bureau\n  WIFI:T:WPA;S:Lab;P:•••;;\r\nfin\nwifi:S:Lab2;P:•••;;");
    expect(maskWifiLines(text)).toBe("Réseau du bureau\n  WIFI:T:WPA;S:Lab;P:;;\r\nfin\nwifi:S:Lab2;P:;;");
    expect(hasWifiPasswordIn(text)).toBe(true);
  });

  it("masks a text starting with WIFI: whole, as maskWifi does", () => {
    expect(maskWifiLines("WIFI:T:WPA;S:Lab;P:x1;;")).toBe("WIFI:T:WPA;S:Lab;P:;;");
    expect(maskWifiLines("WIFI:T:WPA;S:Lab;P:x1;;", MASK)).toBe("WIFI:T:WPA;S:Lab;P:•••;;");
  });

  it("leaves an empty password, a line not starting with WIFI: and a masked password alone", () => {
    for (const text of ["note\nWIFI:T:WPA;S:Lab;P:;;", "note\nmon WIFI:T:WPA;S:Lab;P:x1;;", "Salle 12", ""]) {
      expect(maskWifiLines(text, MASK)).toBe(text);
      expect(hasWifiPasswordIn(text)).toBe(false);
    }
    expect(maskWifiLines("note\nWIFI:S:Lab;P:•••;;", MASK)).toBe("note\nWIFI:S:Lab;P:•••;;");
  });
});

describe("maskRecords", () => {
  it("masks a Wi-Fi password in the title and the entry of a note envelope", () => {
    const r = maskRecords([wifiNote()]);
    expect(r.masked).toBe(true);
    const json = textOf(r.records[0]);
    expect(json).not.toContain("motdepasse-invente");
    expect(JSON.parse(json).data).toEqual({
      title: "WIFI:T:WPA;S:Atelier-Exemple;P:•••;H:false;;",
      entries: [{ type: "text", text: "WIFI:T:WPA;S:Atelier-Exemple;P:•••;H:false;;" }],
    });
    expect(recordSecrets([wifiNote()])).toContain("WIFI:P");
  });

  it("leaves a note without Wi-Fi or secret as the same wire", () => {
    const plain = toWire(noteEnvelopeRecord({ title: "Salle 12", entries: [{ type: "text", text: "Clé au comptoir" }] }));
    const r = maskRecords([plain]);
    expect(r.masked).toBe(false);
    expect(r.records[0]).toBe(plain);
    expect(recordSecrets([plain])).toEqual([]);
  });

  it("masks a WIFI: line inside a text, a vCard, a URI and JSON held as text with MASK", () => {
    const r = maskRecords([
      toWire(textRecord("Réseau du bureau\nWIFI:T:WPA;S:Lab;P:x1;;", "fr")),
      toWire(mimeRecord(MIME_VCARD, "BEGIN:VCARD\r\nFN:Jeanne Exemple\r\nWIFI:S:Lab;P:x2;;\r\nEND:VCARD\r\n")),
      toWire(uriRecord("WIFI:S:Lab;P:x3;;")),
      ...qrRecords('{"reseau":"WIFI:S:Lab;P:x4;;"}'),
    ]);
    expect(r.masked).toBe(true);
    expect(r.records.map(textOf)).toEqual([
      "Réseau du bureau\nWIFI:T:WPA;S:Lab;P:•••;;",
      "BEGIN:VCARD\r\nFN:Jeanne Exemple\r\nWIFI:S:Lab;P:•••;;\r\nEND:VCARD\r\n",
      "WIFI:S:Lab;P:•••;;",
      '{"reseau":"WIFI:S:Lab;P:•••;;"}',
    ]);
  });

  it("empties a Wi-Fi password and flags the row", () => {
    const r = maskRecords([toWire(textRecord("WIFI:T:WPA;S:Lab;P:x1;;", ""))]);
    expect(r.masked).toBe(true);
    expect(qrTextOf(r.records)).toBe("WIFI:T:WPA;S:Lab;P:;;");
  });

  it("empties the password of a Wi-Fi text with an empty S, in any case", () => {
    const r = maskRecords([toWire(textRecord("wifi:S:;p:x1;;", "fr"))]);
    expect(r.masked).toBe(true);
    expect(qrTextOf(r.records)).toBe("wifi:S:;p:;;");
    expect(decodeRecord(fromWire(r.records[0]))).toEqual({ kind: "text", text: "wifi:S:;p:;;", lang: "fr" });
  });

  it("masks the value after a secret word in a text, a vCard and a URI", () => {
    const r = maskRecords([
      toWire(textRecord("mdp: abc", "fr")),
      toWire(mimeRecord(MIME_VCARD, "BEGIN:VCARD\nNOTE:token=abc\nEND:VCARD")),
      toWire(uriRecord("https://example.org/?token=abc&x=1")),
    ]);
    expect(r.masked).toBe(true);
    expect(r.records.map(textOf)).toEqual([
      "mdp: •••",
      "BEGIN:VCARD\nNOTE:token=•••\nEND:VCARD",
      "https://example.org/?token=•••&x=1",
    ]);
    expect(decodeRecord(fromWire(r.records[1])).kind).toBe("vcard");
    expect(decodeRecord(fromWire(r.records[2])).kind).toBe("uri");
  });

  it("keeps the MIME type of a vCard written as text/x-vcard", () => {
    const w = toWire(mimeRecord("text/x-vcard", "BEGIN:VCARD\nNOTE:password abc\nEND:VCARD"));
    const r = maskRecords([w]);
    expect(r.records[0].type).toBe(w.type);
    expect(textOf(r.records[0])).toBe("BEGIN:VCARD\nNOTE:password •••\nEND:VCARD");
  });

  it("masks secret keys of a JSON envelope and keeps the rest", () => {
    const env = { type: "acces", version: 1, data: { user: "u1", password: "p1" } };
    const r = maskRecords([toWire(mimeRecord(MIME_ERPLIBRE_JSON, JSON.stringify(env, null, 2)))]);
    expect(r.masked).toBe(true);
    expect(JSON.parse(textOf(r.records[0]))).toEqual({ type: "acces", version: 1, data: { user: "u1", password: MASK } });
    expect(textOf(r.records[0])).toBe('{"type":"acces","version":1,"data":{"user":"u1","password":"•••"}}');
  });

  it("masks nested secret keys and secret words in string values of any JSON", () => {
    const json = { list: [{ apiKey: { a: 1 } }, "note mdp=x"], user: "u1" };
    const r = maskRecords([toWire(mimeRecord(MIME_ERPLIBRE_JSON, JSON.stringify(json)))]);
    expect(r.masked).toBe(true);
    expect(JSON.parse(textOf(r.records[0]))).toEqual({ list: [{ apiKey: MASK }, "note mdp=•••"], user: "u1" });
  });

  it("masks an invalid JSON as text", () => {
    const r = maskRecords([toWire(mimeRecord(MIME_ERPLIBRE_JSON, "{ token: abc"))]);
    expect(r.masked).toBe(true);
    expect(textOf(r.records[0])).toBe("{ token: •••");
  });

  it("leaves records without secrets untouched", () => {
    const w = [toWire(textRecord("Bonjour", "fr"))];
    const r = maskRecords(w);
    expect(r.masked).toBe(false);
    expect(r.records[0]).toBe(w[0]);
  });

  it("keeps a JSON without secret, even laid out, as the same wire", () => {
    const w = toWire(mimeRecord(MIME_ERPLIBRE_JSON, '{ "type": "badge", "version": 1, "data": { "room": 12 } }'));
    const r = maskRecords([w]);
    expect(r).toEqual({ records: [w], masked: false });
    expect(r.records[0]).toBe(w);
  });

  it("keeps a record that cannot be decoded as it is", () => {
    const broken = { tnf: 2, type: "@@@", id: "", payload: "@@@" };
    expect(maskRecords([broken])).toEqual({ records: [broken], masked: false });
  });

  it("a JSON nested about 4200 levels deep is masked as text and never throws", () => {
    const deep = toWire(mimeRecord(MIME_ERPLIBRE_JSON, DEEP));
    const room = toWire(textRecord("Salle 12", "fr"));
    const r = maskRecords([deep, room]);
    expect(r.masked).toBe(false);
    expect(r.records[0]).toBe(deep);
    expect(r.records[1]).toBe(room);

    const withToken = maskRecords([toWire(mimeRecord(MIME_ERPLIBRE_JSON, DEEP_TOKEN)), room]);
    expect(withToken.masked).toBe(true);
    expect(textOf(withToken.records[0])).toContain("token=•••");
    expect(textOf(withToken.records[0])).not.toContain("abc");
    expect(withToken.records[1]).toBe(room);
  });
});

describe("maskSecretText › JSON held as text and natural phrasing", () => {
  it("masks a JSON secret key in a QR text record, compact or spaced", () => {
    const compact = maskRecords(qrRecords('{"user":"u1","password":"hunter2"}'));
    expect(compact.masked).toBe(true);
    expect(qrTextOf(compact.records)).toBe('{"user":"u1","password":"•••"}');
    const spaced = maskRecords(qrRecords('{ "user": "u1", "password": "hunter2" }'));
    expect(spaced.masked).toBe(true);
    // JSON held as text is walked like a JSON record, then written back compact
    expect(qrTextOf(spaced.records)).toBe('{"user":"u1","password":"•••"}');
  });

  it("masks a secret key of an invalid JSON MIME record", () => {
    const r = maskRecords([toWire(mimeRecord(MIME_ERPLIBRE_JSON, '{"type":"a","version":1,"data":{"password":"hunter2",}}'))]);
    expect(r.masked).toBe(true);
    expect(textOf(r.records[0])).toBe('{"type":"a","version":1,"data":{"password":"•••",}}');
  });

  it("masks a shallow secret key of an envelope nested past the depth limit", () => {
    const deep = `{"type":"a","version":1,"data":{"password":"hunter2","x":${"[".repeat(40)}${"]".repeat(40)}}}`;
    const r = maskRecords([toWire(mimeRecord(MIME_ERPLIBRE_JSON, deep))]);
    expect(r.masked).toBe(true);
    expect(textOf(r.records[0])).not.toContain("hunter2");
    expect(textOf(r.records[0])).toContain('"password":"•••"');
  });

  it("masks a quoted value whole, escapes included", () => {
    expect(maskSecretText('password: "two words"').text).toBe('password: "•••"');
    expect(maskSecretText('password: "a\\"b" fin').text).toBe('password: "•••" fin');
    expect(maskSecretText('{"token": "a\\"b"}').text).toBe('{"token": "•••"}');
  });

  it("masks an unquoted JSON value and leaves a value already masked unflagged", () => {
    expect(maskSecretText('{"api_key": 1234, "n": 1}').text).toBe('{"api_key": "•••", "n": 1}');
    expect(maskSecretText('{"password":"•••"}')).toEqual({ text: '{"password":"•••"}', masked: false });
    expect(maskSecretText('{"room":"12"}')).toEqual({ text: '{"room":"12"}', masked: false });
  });

  it("masks the value after one connector word", () => {
    for (const sentence of ["my password is hunter2", "Le mot de passe est hunter2"]) {
      const out = maskSecretText(sentence).text;
      expect(out.endsWith("•••")).toBe(true);
      expect(out).not.toContain("hunter2");
    }
    expect(maskSecretText("my password is hunter2").text).toBe("my password is •••");
    expect(maskSecretText("code mot de passe : abc123 fin").text).toBe("code mot de passe : ••• fin");
    expect(maskSecretText("https://example.org/?token=abc&x=1").text).toBe("https://example.org/?token=•••&x=1");
  });

  it("stores no secret value recordSecrets detects", () => {
    const deep = `{"type":"a","version":1,"data":{"password":"hunter2","x":${"[".repeat(40)}${"]".repeat(40)}}}`;
    const cases: { records: WireRecord[]; secret: string }[] = [
      { records: [toWire(textRecord("WIFI:T:WPA;S:Atelier-Exemple;P:hunter2;;", ""))], secret: "hunter2" },
      { records: [toWire(textRecord("wifi:S:;p:hunter2;;", ""))], secret: "hunter2" },
      { records: [toWire(textRecord("mot de passe : hunter2", "fr"))], secret: "hunter2" },
      { records: [toWire(textRecord("my password is hunter2", "en"))], secret: "hunter2" },
      { records: [toWire(textRecord("Le mot de passe est hunter2", "fr"))], secret: "hunter2" },
      { records: [toWire(textRecord('password: "two words"', "en"))], secret: "two words" },
      { records: qrRecords('{"user":"u1","password":"hunter2"}'), secret: "hunter2" },
      { records: qrRecords('{ "user": "u1", "password": "hunter2" }'), secret: "hunter2" },
      { records: [toWire(uriRecord("https://example.org/?token=hunter2&x=1"))], secret: "hunter2" },
      { records: [toWire(mimeRecord(MIME_VCARD, "BEGIN:VCARD\nNOTE:mdp hunter2\nEND:VCARD"))], secret: "hunter2" },
      {
        records: [toWire(mimeRecord(MIME_ERPLIBRE_JSON, '{"type":"a","version":1,"data":{"apiKey":"hunter2"}}'))],
        secret: "hunter2",
      },
      { records: [toWire(mimeRecord(MIME_ERPLIBRE_JSON, '{"list":[{"token":"hunter2"}]}'))], secret: "hunter2" },
      { records: [toWire(mimeRecord(MIME_ERPLIBRE_JSON, deep))], secret: "hunter2" },
      { records: qrRecords('{"secrets":{"db":"hunter2"}}'), secret: "hunter2" },
      { records: qrRecords('{"tokens":["hunter2"]}'), secret: "hunter2" },
      { records: qrRecords('{"password":{"a":"hunter2"}}'), secret: "hunter2" },
      { records: qrRecords('{"mdp":"hunter2"}'), secret: "hunter2" },
      { records: [toWire(mimeRecord(MIME_ERPLIBRE_JSON, DEEP_OBJECT_SECRET))], secret: "hunter2" },
      { records: [toWire(textRecord(DEEP_OBJECT_SECRET, ""))], secret: "hunter2" },
      { records: [toWire(textRecord('{"password":{"a":"hunter2"', ""))], secret: "hunter2" },
      { records: [toWire(textRecord("password is: hunter2", "en"))], secret: "hunter2" },
      { records: [toWire(textRecord("mot de passe est : hunter2", "fr"))], secret: "hunter2" },
      { records: [toWire(mimeRecord(MIME_ERPLIBRE_JSON, COLON_ARRAY_DEEP))], secret: "hunter2" },
      { records: [toWire(mimeRecord(MIME_ERPLIBRE_JSON, SEPARATORS_DEEP))], secret: "hunter2" },
      { records: [toWire(textRecord('{"x":["a"," : "],"password":"hunter2",}', ""))], secret: "hunter2" },
      { records: qrRecords(FORM_FIELDS), secret: "hunter2" },
      { records: [toWire(mimeRecord(MIME_ERPLIBRE_JSON, FORM_FIELDS))], secret: "hunter2" },
      { records: [wifiNote()], secret: "motdepasse-invente" },
      { records: [toWire(textRecord("Réseau\nWIFI:T:WPA;S:Lab;P:hunter2;;", "fr"))], secret: "hunter2" },
      { records: [toWire(mimeRecord(MIME_VCARD, "BEGIN:VCARD\nWIFI:S:Lab;P:hunter2;;\nEND:VCARD"))], secret: "hunter2" },
      { records: qrRecords('{"reseau":"WIFI:S:Lab;P:hunter2;;"}'), secret: "hunter2" },
    ];
    for (const { records, secret } of cases) {
      expect(recordSecrets(records).length).toBeGreaterThan(0);
      const r = maskRecords(records);
      expect(r.masked).toBe(true);
      for (const w of r.records) expect(textOf(w)).not.toContain(secret);
    }
  });

  it("masks an object or an array under a secret key of JSON held as text", () => {
    for (const json of ['{"secrets":{"db":"hunter2"}}', '{"tokens":["hunter2"]}', '{"password":{"a":"hunter2"}}']) {
      const r = maskRecords(qrRecords(json));
      expect(r.masked).toBe(true);
      expect(qrTextOf(r.records)).not.toContain("hunter2");
    }
    expect(qrTextOf(maskRecords(qrRecords('{"password":{"a":"hunter2"},"n":1}')).records)).toBe('{"password":"•••","n":1}');
  });

  it("masks an object under a secret key of an envelope nested past the depth limit", () => {
    const r = maskRecords([toWire(mimeRecord(MIME_ERPLIBRE_JSON, DEEP_OBJECT_SECRET))]);
    expect(r.masked).toBe(true);
    expect(textOf(r.records[0])).not.toContain("hunter2");
    expect(textOf(r.records[0])).toContain('"password":"•••","x":[[');
  });

  it("masks a bracket under a secret key up to its match, or to the end when unbalanced", () => {
    expect(maskSecretText('{"password":{"a":"x}]","b":[1]},"n":"keep"').text).toBe('{"password":"•••","n":"keep"');
    expect(maskSecretText('{"tokens":["a",["b"]],"n":1').text).toBe('{"tokens":"•••","n":1');
    const unbalanced = maskSecretText('{"password":{"a":"x"');
    expect(unbalanced).toEqual({ text: '{"password":"•••"', masked: true });
    expect(maskSecretText('{"password":"x').text).toBe('{"password":"•••"');
    expect(maskSecretText('{"room":{"a":"x"},"n":"keep"}')).toEqual({ text: '{"room":{"a":"x"},"n":"keep"}', masked: false });
  });

  it("keeps reading keys after an array element made of a colon", () => {
    for (const deep of [COLON_ARRAY_DEEP, SEPARATORS_DEEP]) {
      const r = maskRecords([toWire(mimeRecord(MIME_ERPLIBRE_JSON, deep))]);
      expect(r.masked).toBe(true);
      expect(textOf(r.records[0])).not.toContain("hunter2");
      expect(textOf(r.records[0])).toContain('"password":"•••"');
    }
    for (const invalid of [
      '{"x":["a",":"],"password":"hunter2",}',
      '{"x":["a"," : "],"password":"hunter2",}',
      '{"separators":[",",":"],"password":"hunter2",}',
    ]) {
      const r = maskRecords([toWire(textRecord(invalid, ""))]);
      expect(r.masked).toBe(true);
      expect(qrTextOf(r.records)).toBe(invalid.replace("hunter2", "•••"));
    }
  });

  it("still finds a key after a stray quote in free text", () => {
    expect(maskSecretText('He said "hi. {"password":"hunter2"}').text).not.toContain("hunter2");
  });

  it("masks the value beside a name that holds a secret word, in JSON text and JSON records", () => {
    const asText = maskRecords(qrRecords(FORM_FIELDS));
    expect(asText.masked).toBe(true);
    expect(qrTextOf(asText.records)).toBe('[{"name":"user","value":"u1"},{"name":"password","value":"•••"}]');
    const asJson = maskRecords([toWire(mimeRecord(MIME_ERPLIBRE_JSON, FORM_FIELDS))]);
    expect(asJson.masked).toBe(true);
    expect(textOf(asJson.records[0])).toBe('[{"name":"user","value":"u1"},{"name":"password","value":"•••"}]');
    const labelled = '{"Label":"Mot de passe","content":{"a":1},"note":"n"}';
    expect(textOf(maskRecords([toWire(mimeRecord(MIME_ERPLIBRE_JSON, labelled))]).records[0])).toBe(
      '{"Label":"Mot de passe","content":"•••","note":"n"}',
    );
  });

  it("keeps a name/value pair without a secret word", () => {
    for (const w of [
      toWire(textRecord('{"name":"color","value":"red"}', "")),
      toWire(mimeRecord(MIME_ERPLIBRE_JSON, '{"name":"color","value":"red"}')),
    ]) {
      const r = maskRecords([w]);
      expect(r.masked).toBe(false);
      expect(r.records[0]).toBe(w);
    }
  });

  it("masks the value after a connector followed by : or =", () => {
    expect(maskSecretText("password is: hunter2").text).toBe("password is: •••");
    expect(maskSecretText("mot de passe est : hunter2").text).toBe("mot de passe est : •••");
    expect(maskSecretText("token is= hunter2").text).toBe("token is= •••");
  });

  it("stays linear on long quote-free and escape-heavy texts", () => {
    const inputs = [
      '{"password":' + "[".repeat(200_000),
      '{"password":' + '["\\'.repeat(60_000),
      '{"room":' + '{"a":'.repeat(40_000),
      '{"k":"' + '\\"'.repeat(60_000),
      '"k":"\\'.repeat(40_000),
      '["' + '",":"'.repeat(40_000),
      '"' + '\\"'.repeat(100_000),
      '"' + "a".repeat(200_000),
      '"' + "token ".repeat(40_000),
      '"\\'.repeat(100_000),
      'token "' + '\\"'.repeat(100_000),
      ('"k":' + '\\"').repeat(40_000),
    ];
    // Best of three under a 1 s bound: alone each input takes a few milliseconds, a
    // quadratic scan of it minutes; a worker sharing a busy host adds hundreds of ms
    for (const input of inputs) {
      let best = Infinity;
      for (let run = 0; run < 3; run++) {
        const start = performance.now();
        maskSecretText(input);
        best = Math.min(best, performance.now() - start);
      }
      expect(best).toBeLessThan(1000);
    }
  });
});
