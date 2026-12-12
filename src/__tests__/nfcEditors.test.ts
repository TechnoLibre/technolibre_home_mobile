import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { JsonWriterEditor } from "../components/options/nfc/writers/json_editor";
import { LinkWriterEditor } from "../components/options/nfc/writers/link_editor";
import { TextWriterEditor } from "../components/options/nfc/writers/text_editor";
import { getNfcSettings } from "../services/nfc/nfcSettings";
import { jsonWriter } from "../services/card/writers/json";
import { linkWriter } from "../services/card/writers/link";
import { textWriter } from "../services/card/writers/text";
import type { WriterContext } from "../services/card/writer";

function stubEnglish() {
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => (k === "app_lang" ? "en" : null),
    setItem: () => {},
    removeItem: () => {},
  });
}

function editor(Klass: unknown, draft: unknown) {
  const ctx: WriterContext = { settings: getNfcSettings(), apps: [], lastTag: null, locale: "en", medium: "nfc" };
  const c = new (Klass as any)();
  c.env = {};
  c.props = { draft, ctx };
  c.setup?.();
  return c;
}

describe("NFC writer editors", () => {
  beforeEach(() => stubEnglish());
  afterEach(() => vi.unstubAllGlobals());

  it("edits flat JSON as rows and keeps nested JSON in text mode", () => {
    const ctx = { settings: getNfcSettings(), apps: [], lastTag: null, locale: "en" as const, medium: "nfc" as const };
    const c = editor(JsonWriterEditor, jsonWriter.newDraft(ctx));
    const draft = c.props.draft;
    c.setJsonType("erplibre.demo");
    c.addRow();
    c.setRow(0, "key", "seats");
    c.setRow(0, "kind", "number");
    c.setRow(0, "value", "8");
    expect(draft.dataText).toBe(JSON.stringify({ seats: 8 }, null, 2));

    c.addRow();
    c.setRow(1, "key", "seats");
    expect(draft.rowError).toEqual({ error: "duplicate_key", key: "seats" });
    expect(c.rowErrorText).toBe("The key “seats” appears twice.");
    expect(jsonWriter.compose(draft)).toEqual({ ok: false, error: "invalid_rows" });

    c.removeRow(1);
    expect(draft.rowError).toBeNull();
    expect(jsonWriter.compose(draft).ok).toBe(true);
    c.setJsonMode("text");
    c.setJsonText('{"a":{"b":1}}');
    expect(c.jsonFormState()).toBe("nested");
    c.setJsonMode("form");
    expect(draft.mode).toBe("text");
  });

  it("refuses text mode while a row is invalid, and form mode on invalid JSON", () => {
    const ctx = { settings: getNfcSettings(), apps: [], lastTag: null, locale: "en" as const, medium: "nfc" as const };
    const c = editor(JsonWriterEditor, jsonWriter.newDraft(ctx));
    c.addRow();
    expect(c.props.draft.rowError).toEqual({ error: "empty_key", key: "" });
    c.setJsonMode("text");
    expect(c.props.draft.mode).toBe("form");

    c.setRow(0, "key", "seats");
    c.setJsonMode("text");
    c.setJsonText("{");
    expect(c.jsonFormState()).toBe("invalid");
    c.setJsonMode("form");
    expect(c.props.draft.mode).toBe("text");
  });

  it("warns about a plain http link", () => {
    const c = editor(LinkWriterEditor, linkWriter.newDraft({} as WriterContext));
    c.setUrl("http://example.org/menu");
    expect(c.props.draft.url).toBe("http://example.org/menu");
    expect(c.plainHttp).toBe(true);

    c.setUrl("https://example.org/menu");
    expect(c.plainHttp).toBe(false);
  });

  it("text editor trims the language", () => {
    const ctx = { settings: getNfcSettings(), apps: [], lastTag: null, locale: "fr" as const, medium: "nfc" as const };
    const c = editor(TextWriterEditor, textWriter.newDraft(ctx));
    c.setText("Bonjour");
    c.setLang(" en ");
    expect(c.props.draft).toEqual({ text: "Bonjour", lang: "en" });
  });
});
