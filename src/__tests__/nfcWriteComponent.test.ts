import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";

const appRemove = vi.fn();
vi.mock("@capacitor/app", () => ({
  App: { addListener: vi.fn(async () => ({ remove: appRemove })) },
}));

import { Capacitor } from "@capacitor/core";
import { __setPluginMock, __clearPluginMocks } from "../__mocks__/@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { NfcWriteComponent } from "../components/options/nfc/nfc_write_component";
import { OptionsNfcComponent } from "../components/options/nfc/options_nfc_component";
import { registerBuiltinWriters } from "../components/options/nfc/writers/builtin";
import { aarRecord, decodeRecord, fromWire, messageSize, openAppRecord, textRecord, toWire, uriRecord } from "../services/nfc/ndef";
import { NfcStore } from "../services/nfc/nfcStore";
import { getNfcSettings } from "../services/nfc/nfcSettings";
import { toNdef } from "../services/card/nfcEncode";
import { registerWriter, unregisterWriter } from "../services/card/writerRegistry";
import { contactWriter } from "../services/card/writers/contact";
import type { NfcWireTag } from "../plugins/nfcPlugin";

function stubStorage(initial: Record<string, string> = {}) {
  const store: Record<string, string> = { app_lang: "en", ...initial };
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
  });
}

const APP = {
  url: "https://odoo.example.org",
  username: "demo",
  password: "demo-pass",
  database: "demo_db",
};

function tag(maxSize: number, records = [] as NfcWireTag["records"]): NfcWireTag {
  return {
    uid: "04:0B:0C:0D:0E:0F:10",
    techs: ["NfcA", "Ndef"],
    chip: "NTAG213",
    ndef: true,
    maxSize,
    usedSize: 0,
    writable: true,
    canMakeReadOnly: true,
    ndefFormatable: false,
    records,
  };
}

function editor(props: Partial<Record<string, unknown>> = {}) {
  const onWrite = vi.fn();
  const onCopy = vi.fn();
  const c = new (NfcWriteComponent as any)();
  c.env = {
    databaseService: {},
    appService: { getApps: vi.fn().mockResolvedValue([APP]) },
    syncService: { searchPartners: vi.fn().mockResolvedValue([]) },
  };
  c.props = { lastTag: null, settings: getNfcSettings(), busy: false, onWrite, onCopy, ...props };
  c.setup();
  return { c, onWrite, onCopy };
}

/** An editor at step 2 with one content of `writerId`. */
function verifying(writerId: string, props: Partial<Record<string, unknown>> = {}) {
  const e = editor(props);
  e.c.pick(writerId);
  e.c.continue();
  return e;
}

describe("NFC write wizard", () => {
  beforeAll(() => registerBuiltinWriters());

  beforeEach(() => {
    vi.restoreAllMocks();
    __clearPluginMocks();
    (Dialog.confirm as any).mockReset().mockResolvedValue({ value: true });
    (Dialog.prompt as any).mockReset().mockResolvedValue({ value: "", cancelled: true });
    __setPluginMock("NfcPlugin", { pickContact: vi.fn() });
    stubStorage();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("shows one tile per available writer", () => {
    const { c } = editor();
    expect(c.state.step).toBe("choose");
    expect(c.writers.map((w: any) => w.id)).toEqual(["contact", "note", "media", "text", "link", "json", "geo", "wifi", "copy"]);
  });

  it("offers no copy tile when serial copy is switched off", () => {
    stubStorage({ "options.nfc.copy": "false" });
    const { c } = editor();
    expect(c.writers.map((w: any) => w.id)).not.toContain("copy");
  });

  it("a copy item writes through onCopy", async () => {
    const records = [toWire(textRecord("Bonjour", "fr"))];
    const { c, onWrite, onCopy } = verifying("copy", { lastTag: tag(137, records) });
    expect(c.isCopy).toBe(true);
    expect(c.state.items[0].draft.records).toEqual(records);

    await c.write();

    expect(onCopy).toHaveBeenCalledWith(records, {
      label: "Copy a card · 1 record(s)",
      size: messageSize(records.map(fromWire)),
    });
    expect(onWrite).not.toHaveBeenCalled();
    expect(Dialog.confirm).not.toHaveBeenCalled();
  });

  it("copies a card's open-app marker as it is, first, and offers no second one", async () => {
    const records = [openAppRecord(), textRecord("Salle 12", "fr")].map(toWire);
    const { c, onCopy } = verifying("copy", { lastTag: tag(137, records) });

    expect(c.openAppOffered).toBe(false);
    expect(c.opensApp).toBe(false);
    expect(c.composed.records.map((r: any) => decodeRecord(r).kind)).toEqual(["open_app", "text"]);
    expect(c.composed.records).toEqual(records.map(fromWire));

    await c.write();
    expect(onCopy).toHaveBeenCalledWith(records, expect.anything());
  });

  it("enables Continue only once a tile is picked, and keeps the draft when the same tile is picked again", () => {
    const { c } = editor();
    c.continue();
    expect(c.state.step).toBe("choose");
    expect(c.summaryLine).toBe("Pick a content. No card read: an NTAG215 offers 504 bytes.");

    c.pick("contact");
    expect(c.summaryLine).toBe(
      "Picked: Contact. Next, you check what will be written and the space it takes.",
    );
    c.continue();
    expect(c.state.step).toBe("verify");
    expect(c.stepNumber).toBe(2);
    c.setPartValue(0, "fn", "Alix Exemple");

    c.back();
    expect(c.state.step).toBe("choose");
    c.pick("contact");
    c.continue();
    expect(c.state.items).toHaveLength(1);
    expect(c.state.items[0].draft.fields.fn).toBe("Alix Exemple");

    c.back();
    c.pick("text");
    c.continue();
    expect(c.state.items.map((i: any) => i.writerId)).toEqual(["text"]);
  });

  it("writes the composed records, the open-app marker first when checked", async () => {
    const { c, onWrite } = verifying("contact");
    c.setPartValue(0, "fn", "Alix Exemple");
    c.state.openApp = true;

    await c.write();

    const expected = contactWriter.compose(c.state.items[0].draft);
    if (!expected.ok) throw new Error("compose refused");
    const records = [openAppRecord(), ...expected.contents.map(toNdef)];
    expect(onWrite).toHaveBeenCalledWith(records.map(toWire), {
      label: "Contact · Alix Exemple",
      size: messageSize(records),
    });
  });

  it("refuses to write a vCard without a name", async () => {
    const { c, onWrite } = verifying("contact");
    expect(c.canWrite).toBe(false);
    expect(c.composeError).toBe("Content 1: the name is required.");
    await c.write();
    expect(onWrite).not.toHaveBeenCalled();
  });

  it("asks before writing secret-looking content, and stops on cancel", async () => {
    const { c, onWrite } = verifying("json");
    c.state.items[0].draft.type = "erplibre.demo";
    c.state.items[0].draft.dataText = '{"api_key":"x"}';
    (Dialog.confirm as any).mockResolvedValueOnce({ value: false });

    await c.write();

    expect((Dialog.confirm as any).mock.calls[0][0].message).toContain("api_key");
    expect(onWrite).not.toHaveBeenCalled();

    const text = verifying("text");
    text.c.state.items[0].draft.text = "code: password";
    (Dialog.confirm as any).mockResolvedValueOnce({ value: false });

    await text.c.write();

    expect((Dialog.confirm as any).mock.calls[1][0].message).toContain("password");
    expect(text.onWrite).not.toHaveBeenCalled();
  });

  it("blocks the write when the last card read is too small, not before any read", () => {
    const { c } = verifying("contact");
    c.setPartValue(0, "fn", "Alix Exemple");
    expect(c.gauge).toMatchObject({ known: false });
    expect(c.canWrite).toBe(true);

    c.props.lastTag = tag(10);
    expect(c.gauge).toMatchObject({ known: true, fits: false, maxSize: 10 });
    expect(c.canWrite).toBe(false);

    c.props.lastTag = tag(137);
    expect(c.canWrite).toBe(true);
  });

  it("orders contents and flags a JSON that is not first", () => {
    const { c } = verifying("contact");
    c.setPartValue(0, "fn", "Alix Exemple");
    c.addContent();
    expect(c.state.adding).toBe(true);
    c.pickAdded("json");
    expect(c.state.adding).toBe(false);
    expect(c.notFirstHints).toEqual(["nfc.write.json_first"]);

    c.moveItem(1, -1);
    expect(c.state.items.map((i: any) => i.writerId)).toEqual(["json", "contact"]);
    expect(c.notFirstHints).toEqual([]);

    c.removeItem(1);
    c.removeItem(0);
    expect(c.state.items).toHaveLength(1);
  });

  it("a media content after another shows the media hint", () => {
    const { c } = verifying("text");
    c.addContent();
    c.pickAdded("media");
    expect(c.openAppOffered).toBe(false);
    expect(c.notFirstHints).toEqual(["nfc.write.media_first"]);
    expect(c.notFirstHints).not.toContain("nfc.write.json_first");

    // A JSON behind the media content adds its own hint, each key once.
    c.addContent();
    c.pickAdded("json");
    c.addContent();
    c.pickAdded("media");
    expect(c.notFirstHints).toEqual(["nfc.write.media_first", "nfc.write.json_first"]);

    c.removeItem(3);
    c.removeItem(2);
    c.moveItem(1, -1);
    expect(c.state.items.map((i: { writerId: string }) => i.writerId)).toEqual(["media", "text"]);
    expect(c.notFirstHints).toEqual([]);
  });

  it("keeps every content through Back then Continue, even after a reorder", () => {
    const { c } = verifying("contact");
    c.setPartValue(0, "fn", "Alix Exemple");
    c.addContent();
    c.pickAdded("text");
    c.state.items[1].draft.text = "Bonjour";

    c.back();
    expect(c.state.picked).toBe("contact");
    c.continue();
    expect(c.state.items.map((i: any) => i.writerId)).toEqual(["contact", "text"]);
    expect(c.state.items[0].draft.fields.fn).toBe("Alix Exemple");
    expect(c.state.items[1].draft.text).toBe("Bonjour");

    c.moveItem(1, -1);
    c.back();
    expect(c.state.picked).toBe("text");
    c.continue();
    expect(c.state.items.map((i: any) => i.writerId)).toEqual(["text", "contact"]);

    c.back();
    c.pick("link");
    c.continue();
    expect(c.state.items.map((i: any) => i.writerId)).toEqual(["link"]);
  });

  it("keeps a loaded template of several contents through Back then Continue", () => {
    const { c } = editor();
    const records = [toWire(textRecord("Un", "fr")), toWire(textRecord("Deux", "fr"))];
    c.loadTemplate({ id: "t9", name: "Deux textes", records } as any);
    expect(c.state.items).toHaveLength(2);

    c.back();
    c.continue();
    expect(c.state.items.map((i: any) => i.draft.text)).toEqual(["Un", "Deux"]);
  });

  it("hides open-on-touch when a content would be hijacked by it", () => {
    const { c } = verifying("contact");
    c.setPartValue(0, "fn", "Alix Exemple");
    c.state.openApp = true;
    expect(c.openAppOffered).toBe(true);

    c.addContent();
    c.pickAdded("link");
    c.state.items[1].draft.url = "https://example.org/page";

    expect(c.openAppOffered).toBe(false);
    expect(c.composed.ok).toBe(true);
    expect(c.composed.records).toHaveLength(2);
    const kinds = c.composed.records.map((r: any) => decodeRecord(r).kind);
    expect(kinds).not.toContain("aar");
    expect(kinds).not.toContain("open_app");
  });

  it("unchecks open-on-touch once a geo point switches to a web link", () => {
    const { c } = verifying("geo");
    const draft = c.state.items[0].draft;
    Object.assign(draft, { lat: 46.813878, lon: -71.207981 });
    expect(c.openAppOffered).toBe(false);

    draft.format = "geo";
    c.state.openApp = true;
    expect(c.opensApp).toBe(true);

    draft.format = "osm";
    c.dropHiddenOpenApp();
    expect(c.state.openApp).toBe(false);
    expect(c.composed.records.map((r: any) => decodeRecord(r).kind)).toEqual(["uri"]);

    draft.format = "geo";
    expect(c.openAppOffered).toBe(true);
    expect(c.opensApp).toBe(false);
  });

  it("gives no size to the place name a map web link does not write", () => {
    const { c } = verifying("geo");
    Object.assign(c.state.items[0].draft, { lat: 46.813878, lon: -71.207981, label: "Bureau", format: "osm" });
    expect(c.sizesOf(0)).not.toHaveProperty("label");

    c.state.items[0].draft.format = "geo";
    expect(c.sizesOf(0).label).toBeGreaterThan(0);
  });

  it("loads a template with an AAR and a map web link unchecked", () => {
    const { c } = editor();
    const link = "https://www.openstreetmap.org/?mlat=46.813878&mlon=-71.207981#map=17/46.813878/-71.207981";
    c.loadTemplate({ id: "t1", name: "Lieu", records: [uriRecord(link), aarRecord()].map(toWire) } as any);

    expect(c.state.items.map((i: any) => [i.writerId, i.draft.format])).toEqual([["geo", "osm"]]);
    expect(c.state.openApp).toBe(false);
    expect(c.openAppOffered).toBe(false);
    expect(c.reachLines).toEqual(["Readable by any Android phone"]);
  });

  it("counts the open-app marker in the gauge: 20 bytes", () => {
    const { c } = verifying("text");
    c.state.items[0].draft.text = "Salle 12";
    const without = c.gauge.size;
    c.state.openApp = true;
    expect(c.gauge.size).toBe(without + 20);
  });

  it("loads a template's open-app marker, or an older card's AAR, as the checkbox", () => {
    for (const marker of [openAppRecord(), aarRecord()]) {
      const { c } = editor();
      c.loadTemplate({ id: "t1", name: "Salle", records: [marker, textRecord("Salle 12", "fr")].map(toWire) } as any);
      expect(c.state.items.map((i: any) => i.writerId)).toEqual(["text"]);
      expect(c.state.openApp).toBe(true);
      expect(c.composed.records.map((r: any) => decodeRecord(r).kind)).toEqual(["open_app", "text"]);
    }
  });

  it("behind the open-app marker, names every content as needing an NFC app at least", () => {
    const { c } = verifying("contact");
    c.setPartValue(0, "fn", "Alix Exemple");
    c.state.openApp = true;
    expect(c.reachLines).toEqual(["On another phone, an NFC app is needed"]);

    c.addContent();
    c.pickAdded("json");
    expect(c.notFirstHints).toEqual([]);
    c.state.openApp = false;
    expect(c.notFirstHints).toEqual(["nfc.write.json_first"]);
  });

  it("names the phones that read each content, the first one deciding", () => {
    const { c } = verifying("contact");
    expect(c.reachLines).toEqual(["Readable by any Android phone"]);

    c.addContent();
    c.pickAdded("json");
    expect(c.reachLines).toEqual(["Readable by any Android phone", "On another phone, ERPLibre is needed"]);

    c.moveItem(1, -1);
    expect(c.reachLines).toEqual(["On another phone, ERPLibre is needed", "On another phone, an NFC app is needed"]);
  });

  it("caps the first content's line too once the open-app marker goes before it", () => {
    const { c } = verifying("contact");
    c.addContent();
    c.pickAdded("text");
    c.state.openApp = true;
    expect(c.opensApp).toBe(true);
    expect(c.reachLines).toEqual(["On another phone, an NFC app is needed", "On another phone, an NFC app is needed"]);

    c.addContent();
    c.pickAdded("link");
    expect(c.opensApp).toBe(false);
    expect(c.reachLines).toEqual(["Readable by any Android phone", "On another phone, an NFC app is needed", "On another phone, an NFC app is needed"]);
  });

  it("toggles a part off and shows its size", () => {
    const { c } = verifying("contact");
    c.setPartValue(0, "fn", "Alix Exemple");
    c.setPartValue(0, "cell", "555-0100");
    expect(c.partsOf(0).find((p: any) => p.key === "cell").on).toBe(true);
    expect(c.sizesOf(0).cell).toBeGreaterThan(0);
    expect(c.sizesOf(0)).not.toHaveProperty("fn");
    expect(c.largestPart).toBe("Mobile");

    c.togglePart(0, "cell", false);

    const vcard = decodeRecord(c.composed.records[0]);
    expect(vcard.kind).toBe("vcard");
    expect((vcard as any).text).not.toContain("TEL");
    expect(c.state.items[0].draft.fields.cell).toBe("555-0100");
  });

  it("saves, loads, renames and deletes templates", async () => {
    const tpl = { id: "t1", name: "Carte", records: [], createdAt: "", updatedAt: "" };
    const save = vi.spyOn(NfcStore.prototype, "saveTemplate").mockResolvedValue(tpl as any);
    const remove = vi.spyOn(NfcStore.prototype, "deleteTemplate").mockResolvedValue();
    vi.spyOn(NfcStore.prototype, "listTemplates").mockResolvedValue([]);
    const { c } = verifying("contact");
    c.setPartValue(0, "fn", "Alix Exemple");
    (Dialog.prompt as any).mockResolvedValueOnce({ value: " Carte ", cancelled: false });

    await c.saveTemplate();
    const composed = contactWriter.compose(c.state.items[0].draft);
    if (!composed.ok) throw new Error("compose refused");
    const records = composed.contents.map(toNdef).map(toWire);
    expect(save).toHaveBeenCalledWith("Carte", records, undefined, "nfc");

    const stored = { ...tpl, records };
    c.setPartValue(0, "fn", "Autre Nom");
    c.back();
    c.openTemplates();
    expect(c.state.step).toBe("templates");
    c.loadTemplate(stored);
    expect(c.state.step).toBe("verify");
    expect(c.state.items).toHaveLength(1);
    expect(c.state.items[0].writerId).toBe("contact");
    expect(c.state.items[0].draft.fields.fn).toBe("Alix Exemple");

    (Dialog.prompt as any).mockResolvedValueOnce({ value: "Carte bleue", cancelled: false });
    await c.renameTemplate(stored);
    expect(save).toHaveBeenLastCalledWith("Carte bleue", records, "t1", "nfc");

    await c.deleteTemplate(stored);
    expect(remove).toHaveBeenCalledWith("t1");
  });

  it("asks about secrets before saving a template", async () => {
    const save = vi.spyOn(NfcStore.prototype, "saveTemplate").mockResolvedValue({} as any);
    const { c } = verifying("json");
    c.state.items[0].draft.type = "erplibre.demo";
    c.state.items[0].draft.dataText = '{"password":"x"}';
    (Dialog.confirm as any).mockResolvedValueOnce({ value: false });

    await c.saveTemplate();

    expect(Dialog.confirm).toHaveBeenCalledTimes(1);
    expect(Dialog.prompt).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("lists recent templates and the last card read", () => {
    const records = [toWire(textRecord("Bonjour", "fr"))];
    const { c, onCopy } = editor({ lastTag: tag(137, records) });
    c.state.templates = [
      { id: "a", name: "A", records, createdAt: "2026-01-01", updatedAt: "2026-01-02" },
      { id: "b", name: "B", records, createdAt: "2026-01-01", updatedAt: "2026-03-04" },
    ];

    expect(c.recents.map((r: any) => r.title)).toEqual(["Template · B", "Template · A", "Last card read"]);
    expect(c.recents[0].detail).toBe(`Text · ${messageSize(records.map(fromWire))} bytes`);

    c.useRecent(c.recents[1]);
    expect(c.state.step).toBe("verify");
    expect(c.state.items.map((i: any) => i.writerId)).toEqual(["text"]);

    // The last card read opens the copy writer with its records.
    c.useRecent(c.recents[2]);
    expect(c.state.step).toBe("verify");
    expect(c.state.items.map((i: any) => i.writerId)).toEqual(["copy"]);
    expect(c.state.items[0].draft.records).toEqual(records);
    expect(onCopy).not.toHaveBeenCalled();

    // Without a copy writer, the last card read starts the serial copy directly.
    unregisterWriter("copy");
    try {
      c.useRecent(c.recents[2]);
      expect(onCopy).toHaveBeenCalledWith(records, {
        label: "Last card read",
        size: messageSize(records.map(fromWire)),
      });
    } finally {
      registerBuiltinWriters();
    }
  });

  it("summary line names the last card read", () => {
    const { c } = editor({ lastTag: tag(137) });
    expect(c.summaryLine).toBe("Pick a content. Last card read: NTAG213, 137 bytes.");
  });

  it("offers a copy-mode writer on the first step only, and writes it through onCopy", async () => {
    const records = [toWire(textRecord("Bonjour", "fr"))];
    registerWriter({
      ...contactWriter,
      id: "copy-demo",
      labelKey: "nfc.wizard.last_card",
      order: 99,
      mode: "copy",
      editor: null,
      newDraft: () => ({ records }),
      compose: (d: any) => ({ ok: true, contents: d.records.map((record: any) => ({ kind: "ndef", record })) }),
      parts: () => [],
      title: () => "",
      offersOpenApp: () => false,
      reach: () => null,
    } as any);
    try {
      const { c, onWrite, onCopy } = editor();
      expect(c.writers.map((w: any) => w.id)).toContain("copy-demo");
      c.pick("copy-demo");
      c.continue();
      expect(c.isCopy).toBe(true);
      c.addContent();
      expect(c.writers.map((w: any) => w.id)).not.toContain("copy-demo");
      c.cancelAdd();

      await c.write();

      expect(onCopy).toHaveBeenCalledWith(records, { label: "Last card read", size: messageSize(records.map(fromWire)) });
      expect(onWrite).not.toHaveBeenCalled();
      expect(Dialog.confirm).not.toHaveBeenCalled();
    } finally {
      unregisterWriter("copy-demo");
    }
  });
});

describe("NFC tool screen › write", () => {
  let plugin: Record<string, any>;

  beforeEach(() => {
    vi.restoreAllMocks();
    __clearPluginMocks();
    plugin = {
      armWrite: vi.fn().mockResolvedValue(undefined),
      disarm: vi.fn().mockResolvedValue(undefined),
    };
    __setPluginMock("NfcPlugin", plugin);
    stubStorage();
  });

  afterEach(() => vi.unstubAllGlobals());

  function screen() {
    (Capacitor as any).isNativePlatform = () => true;
    const c = new (OptionsNfcComponent as any)();
    c.env = { databaseService: {} };
    c.setup();
    return c;
  }

  const RECORDS = [{ tnf: 1, type: "VA==", id: "", payload: "AmVuaGk=" }];

  it("arms a write, then reports the card written", async () => {
    const c = screen();
    await c.armWrite(RECORDS);
    expect(plugin.armWrite).toHaveBeenCalledWith({ records: RECORDS });
    expect(c.state.mode).toBe("write");

    c.onWritten({ action: "write", uid: "04:0B" });
    expect(c.state.mode).toBe("idle");
    expect(c.state.message).toBe("Card written and checked.");
  });

  it("reports the reason of a failed write", async () => {
    const c = screen();
    await c.armWrite(RECORDS);
    c.onWriteError({ action: "write", reason: "too_large", uid: "04:0B" });
    expect(c.state.mode).toBe("idle");
    expect(c.state.message).toBe("The content does not fit on this card.");
  });

  it("cancels an armed write", async () => {
    const c = screen();
    await c.armWrite(RECORDS);
    await c.cancelArm();
    expect(plugin.disarm).toHaveBeenCalled();
    expect(c.state.mode).toBe("idle");
  });
});

describe("Write wizard › handoff, masked items and QR templates", () => {
  beforeAll(() => registerBuiltinWriters());

  beforeEach(() => {
    vi.restoreAllMocks();
    __clearPluginMocks();
    (Dialog.confirm as any).mockReset().mockResolvedValue({ value: true });
    (Dialog.prompt as any).mockReset().mockResolvedValue({ value: "", cancelled: true });
    __setPluginMock("NfcPlugin", { pickContact: vi.fn() });
    stubStorage();
  });

  afterEach(() => vi.unstubAllGlobals());

  const tpl = (id: string, records: NfcWireTag["records"], updatedAt = "2026-01-02") => ({
    id,
    name: id,
    records,
    createdAt: "2026-01-01",
    updatedAt,
    medium: "nfc",
  });
  const TWO = [toWire(textRecord("un", "fr")), toWire(uriRecord("https://example.org/a"))];
  const LINK = [toWire(uriRecord("https://example.org/a"))];
  const UNKNOWN = [{ tnf: 4, type: btoa("example.org:x"), id: "", payload: btoa("x") }];

  it("a masked text item blocks Write until edited", async () => {
    const { c, onWrite } = editor({
      handoff: { items: [{ writerId: "text", draft: { text: "mot de passe : •••", lang: "fr" } }], masked: true },
    });
    expect(c.state.step).toBe("verify");
    expect(c.state.items[0].masked).toBe(true);
    expect(c.canSave).toBe(false);
    expect(c.canWrite).toBe(false);
    await c.write();
    expect(onWrite).not.toHaveBeenCalled();

    c.state.items[0].draft.text = "mot de passe : retapé";
    expect(c.canSave).toBe(true);
    expect(c.canWrite).toBe(true);
  });

  it("a handoff not masked leaves its items free, and the draft is a copy", () => {
    const draft = { text: "Salle 12", lang: "fr" };
    const { c } = editor({ handoff: { items: [{ writerId: "text", draft }], masked: false } });
    expect(c.canWrite).toBe(true);
    c.state.items[0].draft.text = "Salle 13";
    expect(draft.text).toBe("Salle 12");
  });

  it("toggling another part never unmasks an item", () => {
    const vcard = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Jeanne Exemple\r\nTITLE:token •••\r\nTEL;TYPE=CELL:555-0100\r\nEND:VCARD\r\n";
    const contact = contactWriter.recognize!({ kind: "vcard", text: vcard })!;
    const { c } = editor({ handoff: { items: [{ writerId: "contact", draft: contact }], masked: true } });
    expect(c.canWrite).toBe(false);
    c.togglePart(0, "cell", false);
    c.togglePart(0, "cell", true);
    c.togglePart(0, "title", false);
    expect(c.canWrite).toBe(false);
    c.setPartValue(0, "title", "Responsable");
    expect(c.canWrite).toBe(true);

    const json = editor({
      handoff: {
        items: [{ writerId: "json", draft: { type: "erplibre.demo", dataText: '{"password": "•••"}', mode: "form", rows: [], rowError: null } }],
        masked: true,
      },
    }).c;
    json.state.items[0].draft.mode = "text";
    json.state.items[0].draft.mode = "form";
    expect(json.canWrite).toBe(false);
    json.state.items[0].draft.dataText = '{"password": "retapé"}';
    expect(json.canWrite).toBe(true);
  });

  it("QR greys a multi-content template among the recents too", () => {
    const { c } = editor({ medium: "qr" });
    c.state.templates = [tpl("Deux", TWO, "2026-03-01"), tpl("Lien", LINK, "2026-02-01")];
    const [two, link] = c.recents;
    expect(two.disabled).toBe(true);
    expect(two.detail).toBe("NFC only · 2 contents");
    expect(link.disabled).toBeFalsy();
    expect(link.detail).toBe(`${"Web link"} · ${"https://example.org/a".length} bytes`);

    c.useRecent(two);
    expect(c.state.items).toEqual([]);
    expect(c.state.step).toBe("choose");
    c.useRecent(link);
    expect(c.state.items.map((i: any) => i.writerId)).toEqual(["link"]);
  });

  it("NFC offers every template, with NFC bytes", () => {
    const { c } = editor();
    c.state.templates = [tpl("Deux", TWO)];
    expect(c.recents[0].disabled).toBeFalsy();
    expect(c.recents[0].detail).toBe(`Text + 1 · ${messageSize(TWO.map(fromWire))} bytes`);
    expect(c.templateNote(c.state.templates[0])).toBeNull();
  });

  it("QR greys multi-content templates", () => {
    const { c } = editor({ medium: "qr" });
    const two = tpl("Deux", TWO);
    const copy = tpl("Copie", UNKNOWN);
    expect(c.templateNote(two)).toBe("NFC only · 2 contents");
    expect(c.templateNote(copy)).toBe("NFC only · 1 content");
    expect(c.templateNote(tpl("Lien", LINK))).toBeNull();
    c.loadTemplate(two);
    c.loadTemplate(copy);
    expect(c.state.items).toEqual([]);
    expect(c.state.step).toBe("choose");
  });

  it("a template saved from the QR wizard is badged QR", async () => {
    const save = vi.spyOn(NfcStore.prototype, "saveTemplate").mockResolvedValue({} as any);
    vi.spyOn(NfcStore.prototype, "listTemplates").mockResolvedValue([]);
    const { c } = verifying("link", { medium: "qr" });
    c.state.items[0].draft.url = "https://example.org/a";
    (Dialog.prompt as any).mockResolvedValue({ value: "t", cancelled: false });
    await c.saveTemplate();
    expect(save).toHaveBeenLastCalledWith("t", LINK, undefined, "qr");
    expect(c.originLabel({ medium: "qr" })).toBe("made as QR");

    const nfc = verifying("link").c;
    nfc.state.items[0].draft.url = "https://example.org/a";
    await nfc.saveTemplate();
    expect(save).toHaveBeenLastCalledWith("t", LINK, undefined, "nfc");
    expect(nfc.originLabel({ medium: "nfc" })).toBe("made on NFC");
  });
});
