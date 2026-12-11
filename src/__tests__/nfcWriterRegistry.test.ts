import { afterEach, describe, expect, it } from "vitest";
import { aarRecord, messageSize, openAppRecord, textRecord, toWire } from "../services/nfc/ndef";
import type { CardContent } from "../services/card/content";
import type { NfcSettings } from "../services/nfc/nfcSettings";
import type { NfcWriter, WriterContext, WriterLogic } from "../services/card/writer";
import {
  getWriter,
  itemsFromRecords,
  listWriters,
  measurePart,
  registerWriter,
  unregisterWriter,
} from "../services/card/writerRegistry";

interface FakeDraft {
  text: string;
}

function fakeWriter(id: string, order: number, over: Partial<NfcWriter<FakeDraft>> = {}): NfcWriter<FakeDraft> {
  return {
    id,
    labelKey: `nfc.writer.${id}`,
    hintKey: `nfc.writer.${id}.hint`,
    icon: "M4 4h16v16H4z",
    tint: "#e8eefc",
    ink: "#1d4fc4",
    order,
    media: ["nfc", "qr"],
    editor: null,
    available: () => true,
    newDraft: () => ({ text: "" }),
    compose: (d) => ({ ok: true, contents: [{ kind: "text", text: d.text, lang: "fr" }] }),
    parts: () => [],
    setPart: () => undefined,
    title: (d) => d.text,
    offersOpenApp: () => true,
    reach: () => "nfc_app",
    ...over,
  };
}

const fakeA = fakeWriter("a", 20, {
  recognize: (c: CardContent) => (c.kind === "text" ? { text: c.text } : null),
});

const fakeB = fakeWriter("b", 10, {
  available: (ctx) => ctx.settings.copy,
  recognize: () => ({ text: "b" }),
});

function ctxWith(copy: boolean): WriterContext {
  const settings: NfcSettings = {
    tool: true,
    copy,
    templates: true,
    history: true,
    multiContent: true,
    lock: true,
    odooSource: true,
  };
  return { settings, apps: [], lastTag: null, locale: "fr", medium: "nfc" };
}

afterEach(() => {
  unregisterWriter("a");
  unregisterWriter("b");
});

describe("writer registry", () => {
  it("lists available writers by order", () => {
    registerWriter(fakeA);
    registerWriter(fakeB);
    expect(listWriters(ctxWith(true)).map((w) => w.id)).toEqual(["b", "a"]);
    expect(listWriters(ctxWith(false)).map((w) => w.id)).toEqual(["a"]);
  });

  it("replaces a writer registered twice under one id", () => {
    registerWriter(fakeA);
    registerWriter({ ...fakeA, order: 5 });
    expect(getWriter("a")?.order).toBe(5);
    expect(listWriters(ctxWith(false)).map((w) => w.id)).toEqual(["a"]);
  });

  it("turns the open-app marker into openApp, never into an item", () => {
    registerWriter(fakeA);
    registerWriter(fakeB);
    const records = [toWire(openAppRecord()), toWire(textRecord("Salle 12", "fr"))];
    expect(itemsFromRecords(records)).toEqual({
      items: [{ writerId: "b", draft: { text: "b" } }],
      openApp: true,
    });
  });

  it("turns an older card's AAR into openApp, a foreign one into nothing", () => {
    registerWriter(fakeA);
    registerWriter(fakeB);
    const records = [toWire(textRecord("Salle 12", "fr")), toWire(aarRecord()), toWire(aarRecord("other.pkg"))];
    expect(itemsFromRecords(records)).toEqual({
      items: [{ writerId: "b", draft: { text: "b" } }],
      openApp: true,
    });
  });
});

describe("measurePart", () => {
  interface PartsDraft {
    on: Record<string, boolean>;
    strings: Record<string, string>;
  }

  // Composes one text content of the strings of the parts that are on;
  // nothing on is refused as `empty`.
  const joiner: WriterLogic<PartsDraft> = {
    id: "joiner",
    labelKey: "nfc.writer.joiner",
    hintKey: "nfc.writer.joiner.hint",
    icon: "M4 4h16v16H4z",
    tint: "#e8eefc",
    ink: "#1d4fc4",
    order: 1,
    media: ["nfc", "qr"],
    available: () => true,
    newDraft: () => ({ on: {}, strings: {} }),
    compose: (d) => {
      const text = Object.keys(d.strings)
        .filter((k) => d.on[k])
        .map((k) => d.strings[k])
        .join("");
      return text ? { ok: true, contents: [{ kind: "text", text, lang: "fr" }] } : { ok: false, error: "empty" };
    },
    parts: () => [],
    setPart: (d, key, on) => {
      d.on[key] = on;
    },
    title: () => "",
    offersOpenApp: () => false,
    reach: () => null,
  };

  it("measures what a part adds", () => {
    const draft: PartsDraft = { on: { x: false, y: true }, strings: { x: "porte bleue", y: "Salle 12" } };
    const before = JSON.parse(JSON.stringify(draft));
    const expected =
      messageSize([textRecord("porte bleueSalle 12", "fr")]) - messageSize([textRecord("Salle 12", "fr")]);
    expect(measurePart(joiner, draft, "x", "nfc")).toBe(expected);
    expect(expected).toBe(11);
    expect(draft).toEqual(before);
  });

  it("gives null when the message does not compose with the part on or off", () => {
    const draft: PartsDraft = { on: { x: true }, strings: { x: "Salle 12" } };
    const before = JSON.parse(JSON.stringify(draft));
    expect(measurePart(joiner, draft, "x", "nfc")).toBeNull();
    expect(draft).toEqual(before);
  });
});
