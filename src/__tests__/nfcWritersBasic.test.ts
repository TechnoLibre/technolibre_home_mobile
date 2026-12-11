import { describe, expect, it } from "vitest";
import { compose as legacyCompose } from "../services/nfc/composer";
import type { ComposeResult } from "../services/nfc/composer";
import { decodeRecord, toWire, uriRecord } from "../services/nfc/ndef";
import { VCARD_FIELD_ORDER } from "../services/nfc/vcard";
import { contentOfRecord, toNdef } from "../services/card/nfcEncode";
import type { WriterContext } from "../services/card/writer";
import { contactWriter } from "../services/card/writers/contact";
import type { ContactDraft } from "../services/card/writers/contact";
import { jsonWriter } from "../services/card/writers/json";
import { isPlainHttp, linkWriter } from "../services/card/writers/link";
import { textWriter } from "../services/card/writers/text";

const ctx = { locale: "en" } as unknown as WriterContext;
const t = (key: string) => key;

/** The legacy composer result without `secrets`, the shape a writer returns. */
function compose(...args: Parameters<typeof legacyCompose>) {
  const r: ComposeResult = legacyCompose(...args);
  return r.ok ? { ok: true, contents: r.contents } : r;
}

describe("basic writers", () => {
  it("contact composes the same vCard as before and checks the name", () => {
    const d: ContactDraft = { fields: { fn: "Alix Exemple", cell: "555-0100" }, include: ["cell"] };
    expect(contactWriter.compose(d)).toEqual(compose([{ kind: "vcard", ...d }]));
    expect(contactWriter.compose({ ...d, fields: { fn: "" } })).toEqual({ ok: false, error: "missing_fn" });
  });

  it("contact parts follow the field order and edit inline", () => {
    const d: ContactDraft = { fields: { fn: "Alix Exemple", cell: "555-0100" }, include: ["cell"] };
    const parts = contactWriter.parts(d, t);
    expect(parts.map((p) => p.key)).toEqual(VCARD_FIELD_ORDER);
    expect(parts[0].fixed).toBe(true);
    expect(parts.every((p) => p.editable)).toBe(true);
    contactWriter.setPart(d, "cell", false);
    expect(d.include).toEqual([]);
    contactWriter.setPart(d, "email", true);
    contactWriter.setPart(d, "tel", true);
    expect(d.include).toEqual(["tel", "email"]);
    contactWriter.setPartValue!(d, "email", "a@example.org");
    expect(d.fields.email).toBe("a@example.org");
  });

  it("text and json writers reuse the record codec", () => {
    const td = { text: "Bonjour", lang: "fr" };
    expect(textWriter.compose(td)).toEqual(compose([{ kind: "text", ...td }]));
    expect(textWriter.newDraft(ctx).lang).toBe("en");
    const jd = { type: "demo", dataText: '{"a":1}', mode: "text" as const, rows: [], rowError: null };
    expect(jsonWriter.compose(jd)).toEqual(compose([{ kind: "json", type: "demo", dataText: '{"a":1}' }]));
    expect(jsonWriter.compose({ ...jd, rowError: { error: "bad_number", key: "a" } })).toEqual({
      ok: false,
      error: "invalid_rows",
    });
  });

  it("link compose output is always recognized back", () => {
    for (const url of ["https:example.org", "http:/example.org", "https://example.org/a b", "HTTPS://EXAMPLE.ORG"]) {
      const out = linkWriter.compose({ url });
      if (!out.ok) continue;
      expect(linkWriter.recognize!(contentOfRecord(toWire(toNdef(out.contents[0]))))).toEqual({ url: url.trim() });
    }
    expect(linkWriter.compose({ url: "https:example.org" }).ok).toBe(false);
    expect(linkWriter.compose({ url: "http:/example.org" }).ok).toBe(false);
    expect(linkWriter.compose({ url: "https://example.org/a b" }).ok).toBe(false);
    const upper = linkWriter.compose({ url: "HTTPS://EXAMPLE.ORG" });
    expect(upper.ok).toBe(true);
    if (upper.ok) {
      expect(linkWriter.recognize!(contentOfRecord(toWire(toNdef(upper.contents[0]))))).toEqual({
        url: "HTTPS://EXAMPLE.ORG",
      });
    }
  });

  it("link accepts http and https only", () => {
    const ok = linkWriter.compose({ url: " https://example.org/a " });
    expect(ok.ok && ok.contents).toHaveLength(1);
    if (ok.ok) expect(decodeRecord(toNdef(ok.contents[0]))).toEqual({ kind: "uri", uri: "https://example.org/a" });
    expect(linkWriter.compose({ url: "http://example.org" }).ok).toBe(true);
    expect(isPlainHttp({ url: "http://example.org" })).toBe(true);
    expect(isPlainHttp({ url: "https://example.org" })).toBe(false);
    for (const url of ["example.org", "ftp://x", ""]) {
      expect(linkWriter.compose({ url })).toEqual({ ok: false, error: "bad_url" });
    }
    expect(linkWriter.offersOpenApp({ url: "https://example.org" })).toBe(false);
    expect(linkWriter.title({ url: "https://example.org/a" }, t)).toBe("example.org");
  });

  it("each writer recognizes only its records", () => {
    const wire = (r: Parameters<typeof toWire>[0]) => contentOfRecord(toWire(r));
    const vcard = contactWriter.compose({ fields: { fn: "Alix Exemple" }, include: [] });
    const text = textWriter.compose({ text: "Salut", lang: "fr" });
    const https = wire(uriRecord("https://example.org/x"));
    const geo = wire(uriRecord("geo:45.5,-73.5"));
    const demo = jsonWriter.compose({ type: "demo", dataText: '{"a":1}', mode: "text", rows: [], rowError: null });
    const note = jsonWriter.compose({ type: "note", dataText: '{"a":1}', mode: "text", rows: [], rowError: null });
    if (!vcard.ok || !text.ok || !demo.ok || !note.ok) throw new Error("compose failed");
    const [v, x, d, n] = [vcard, text, demo, note].map((r) => wire(toNdef(r.contents[0])));

    expect(contactWriter.recognize!(v)?.fields.fn).toBe("Alix Exemple");
    expect(contactWriter.recognize!(x)).toBeNull();
    expect(textWriter.recognize!(x)).toEqual({ text: "Salut", lang: "fr" });
    expect(textWriter.recognize!(v)).toBeNull();
    expect(linkWriter.recognize!(https)).toEqual({ url: "https://example.org/x" });
    expect(linkWriter.recognize!(geo)).toBeNull();
    expect(jsonWriter.recognize!(d)).toMatchObject({ type: "demo", mode: "form", rows: [{ key: "a", value: "1" }] });
    expect(jsonWriter.recognize!(n)).toBeNull();
    expect(jsonWriter.recognize!(x)).toBeNull();
  });
});
