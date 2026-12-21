import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const appRemove = vi.fn();
vi.mock("@capacitor/app", () => ({
  App: { addListener: vi.fn(async () => ({ remove: appRemove })) },
}));

import { Capacitor } from "@capacitor/core";
import { __setPluginMock, __clearPluginMocks } from "../__mocks__/@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { OptionsNfcComponent } from "../components/options/nfc/options_nfc_component";
import { NfcWriteComponent } from "../components/options/nfc/nfc_write_component";
import { NfcHistoryComponent } from "../components/options/nfc/nfc_history_component";
import { SerialCopy } from "../services/nfc/serialCopy";
import { LOCK_WORD, lockWordMatches } from "../services/nfc/lockConfirm";
import { MIME_ERPLIBRE_JSON, mimeRecord, textRecord, toWire } from "../services/nfc/ndef";
import { NfcStore } from "../services/nfc/nfcStore";
import type { NfcRead } from "../services/nfc/nfcStore";
import { getNfcSettings } from "../services/nfc/nfcSettings";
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

const RECORDS = [toWire(textRecord("Bonjour", "fr"))];

const TAG: NfcWireTag = {
  uid: "04:0B:0C:0D:0E:0F:10",
  techs: ["NfcA", "Ndef"],
  chip: "NTAG213",
  ndef: true,
  maxSize: 137,
  usedSize: 20,
  writable: true,
  canMakeReadOnly: true,
  ndefFormatable: false,
  records: RECORDS,
};

describe("Serial copy", () => {
  it("counts distinct cards only", () => {
    const copy = new SerialCopy(RECORDS);
    expect(copy.records).toBe(RECORDS);
    expect(copy.record("A")).toBe("counted");
    expect(copy.record("A")).toBe("already");
    expect(copy.record("B")).toBe("counted");
    expect(copy.count).toBe(2);
  });

  it("counts the cards whose last write was not read back", () => {
    const copy = new SerialCopy(RECORDS);
    expect(copy.record("A", false)).toBe("counted");
    expect(copy.record("B")).toBe("counted");
    expect(copy.unverified).toBe(1);
    expect(copy.record("A", true)).toBe("already");
    expect(copy.unverified).toBe(0);
    expect(copy.record("B", false)).toBe("already");
    expect(copy.unverified).toBe(1);
    expect(copy.count).toBe(2);
  });

  it("matches the lock word exactly", () => {
    expect(LOCK_WORD).toEqual({ fr: "VERROUILLER", en: "LOCK" });
    expect(lockWordMatches("VERROUILLER", "fr")).toBe(true);
    expect(lockWordMatches(" VERROUILLER ", "fr")).toBe(true);
    expect(lockWordMatches("verrouiller", "fr")).toBe(false);
    expect(lockWordMatches("LOCK", "fr")).toBe(false);
    expect(lockWordMatches("LOCK", "en")).toBe(true);
  });
});

describe("NFC tool screen › copy, erase, lock", () => {
  let plugin: Record<string, any>;

  beforeEach(() => {
    vi.restoreAllMocks();
    __clearPluginMocks();
    (Dialog.confirm as any).mockReset().mockResolvedValue({ value: true });
    (Dialog.prompt as any).mockReset().mockResolvedValue({ value: "", cancelled: true });
    plugin = {
      armWrite: vi.fn().mockResolvedValue(undefined),
      armErase: vi.fn().mockResolvedValue(undefined),
      armLock: vi.fn().mockResolvedValue(undefined),
      disarm: vi.fn().mockResolvedValue(undefined),
    };
    __setPluginMock("NfcPlugin", plugin);
    // The lock is off until turned on; these tests turn it on.
    stubStorage({ "options.nfc.lock": "true" });
  });

  afterEach(() => vi.unstubAllGlobals());

  function screen(tag: NfcWireTag | null = TAG) {
    (Capacitor as any).isNativePlatform = () => true;
    const c = new (OptionsNfcComponent as any)();
    c.env = { databaseService: {} };
    c.setup();
    c.state.lastTag = tag;
    return c;
  }

  it("copies the last read card after card, counting each card once", async () => {
    const c = screen();
    expect(c.canCopy).toBe(true);

    await c.copyLastTag();
    expect(plugin.armWrite).toHaveBeenLastCalledWith({ records: RECORDS });
    expect(c.state.mode).toBe("copy");
    expect(c.state.copyCount).toBe(0);

    await c.onWritten({ action: "write", uid: "04:AA" });
    expect(c.state.copyCount).toBe(1);
    expect(c.state.mode).toBe("copy");
    expect(plugin.armWrite).toHaveBeenCalledTimes(2);

    await c.onWritten({ action: "write", uid: "04:AA" });
    expect(c.state.copyCount).toBe(1);
    expect(c.state.message).toBe("This card was already copied.");

    await c.onWritten({ action: "write", uid: "04:BB" });
    expect(c.state.copyCount).toBe(2);
    expect(plugin.armWrite).toHaveBeenCalledTimes(4);

    await c.cancelArm();
    expect(plugin.disarm).toHaveBeenCalled();
    expect(c.state.mode).toBe("idle");
    expect(c.copy).toBeNull();
  });

  it("says checked only for a card read back, and counts the others", async () => {
    const c = screen();
    await c.copyLastTag();
    expect(c.state.copyUnverified).toBe(0);

    await c.onWritten({ action: "write", uid: "04:AA", verified: false });
    expect(c.state.copyCount).toBe(1);
    expect(c.state.copyUnverified).toBe(1);
    expect(c.state.message).toBe(
      "Card written. A blank card formatted while writing cannot be read back: touch it in the tool to check it.",
    );

    await c.onWritten({ action: "write", uid: "04:BB", verified: true });
    expect(c.state.copyCount).toBe(2);
    expect(c.state.copyUnverified).toBe(1);
    expect(c.state.message).toBe("Card written and checked.");

    await c.cancelArm();
    await c.copyLastTag();
    expect(c.state.copyUnverified).toBe(0);
  });

  it("does not call a single write checked when it was not read back", async () => {
    const c = screen();
    await c.armWrite(RECORDS);
    await c.onWritten({ action: "write", uid: "04:AA", verified: false });
    expect(c.state.mode).toBe("idle");
    expect(c.state.message).toBe(
      "Card written. A blank card formatted while writing cannot be read back: touch it in the tool to check it.",
    );
  });

  it("keeps the copy run armed after a failed card", async () => {
    const c = screen();
    await c.copyLastTag();

    await c.onWriteError({ action: "write", reason: "lost", uid: "04:AA" });

    expect(c.state.mode).toBe("copy");
    expect(c.state.message).toBe("The card moved away too early: hold it still and try again.");
    expect(plugin.armWrite).toHaveBeenCalledTimes(2);
  });

  it("offers no copy without a card read, nor when the setting is off", () => {
    expect(screen(null).canCopy).toBe(false);
    expect(screen({ ...TAG, records: [] }).canCopy).toBe(false);
    stubStorage({ "options.nfc.copy": "false" });
    expect(screen().canCopy).toBe(false);
  });

  it("erases only after a confirmation", async () => {
    const c = screen(null);
    (Dialog.confirm as any).mockResolvedValueOnce({ value: false });
    await c.erase();
    expect(plugin.armErase).not.toHaveBeenCalled();

    await c.erase();
    expect(plugin.armErase).toHaveBeenCalledTimes(1);
    expect(c.state.mode).toBe("erase");

    c.onWritten({ action: "erase", uid: "04:AA" });
    expect(c.state.mode).toBe("idle");
    expect(c.state.message).toBe("Card erased.");
  });

  it("locks the last card read after the warning naming its UID and the typed word", async () => {
    const c = screen();
    expect(c.canLock).toBe(true);
    (Dialog.prompt as any).mockResolvedValueOnce({ value: " LOCK ", cancelled: false });

    await c.lock();

    expect((Dialog.confirm as any).mock.calls[0][0].message).toContain(TAG.uid);
    expect((Dialog.prompt as any).mock.calls[0][0].message).toContain(LOCK_WORD.en);
    expect(plugin.armLock).toHaveBeenCalledWith({ expectedUid: TAG.uid });
    expect(c.state.mode).toBe("lock");

    c.onWritten({ action: "lock", uid: TAG.uid });
    expect(c.state.mode).toBe("idle");
    expect(c.state.message).toBe("Card locked: it is now read-only.");
    expect(c.state.lastTag.writable).toBe(false);
    expect(c.canLock).toBe(false);
  });

  it("does not lock on a wrong word, a cancelled warning or a cancelled prompt", async () => {
    const c = screen();
    (Dialog.prompt as any).mockResolvedValueOnce({ value: "VERROUILLER", cancelled: false });
    await c.lock();
    expect(c.state.message).toBe("The word typed does not match: the card is not locked.");

    (Dialog.confirm as any).mockResolvedValueOnce({ value: false });
    await c.lock();
    expect(Dialog.prompt).toHaveBeenCalledTimes(1);

    await c.lock();
    expect(plugin.armLock).not.toHaveBeenCalled();
    expect(c.state.mode).toBe("idle");
  });

  it("reports a card other than the one read as refused", async () => {
    const c = screen();
    (Dialog.prompt as any).mockResolvedValueOnce({ value: "LOCK", cancelled: false });
    await c.lock();

    c.onWriteError({ action: "lock", reason: "wrong_card", uid: "04:CC" });

    expect(c.state.mode).toBe("idle");
    expect(c.state.message).toBe("This is not the card read last: refused.");
  });

  it("offers no lock without a known UID, a lockable card, the setting, or while armed", async () => {
    expect(screen({ ...TAG, uid: "" }).canLock).toBe(false);
    expect(screen({ ...TAG, uid: undefined as unknown as string }).canLock).toBe(false);
    expect(screen({ ...TAG, canMakeReadOnly: false }).canLock).toBe(false);

    const armed = screen();
    await armed.copyLastTag();
    expect(armed.canLock).toBe(false);
    await armed.lock();
    expect(Dialog.confirm).not.toHaveBeenCalled();

    stubStorage({ "options.nfc.lock": "false" });
    expect(screen().canLock).toBe(false);

    stubStorage();
    expect(screen().canLock).toBe(false);
  });

  it("bumps the history revision once a read is stored", async () => {
    vi.spyOn(NfcStore.prototype, "addRead").mockResolvedValue({} as any);
    const c = screen(null);
    await c.onTag(TAG);
    expect(c.state.historyRevision).toBe(1);
  });

  it("copies the records of a history entry", async () => {
    const c = screen(null);
    await c.startCopy(RECORDS);
    expect(plugin.armWrite).toHaveBeenCalledWith({ records: RECORDS });
    expect(c.state.mode).toBe("copy");
  });

  it("asks before copying secret-looking keys, and arms nothing on refusal", async () => {
    const secret = [
      toWire(mimeRecord(MIME_ERPLIBRE_JSON, JSON.stringify({ type: "x", version: 1, data: { api_key: "k" } }))),
    ];
    const c = screen({ ...TAG, records: secret });

    (Dialog.confirm as any).mockResolvedValueOnce({ value: false });
    await c.copyLastTag();
    expect((Dialog.confirm as any).mock.calls[0][0].message).toContain("api_key");
    expect(plugin.armWrite).not.toHaveBeenCalled();
    expect(c.state.mode).toBe("idle");

    await c.startCopy(secret);
    expect(plugin.armWrite).toHaveBeenCalledWith({ records: secret });
    expect(c.state.mode).toBe("copy");
  });

  it("copies records without secrets with no dialog", async () => {
    const c = screen();
    await c.copyLastTag();
    expect(Dialog.confirm).not.toHaveBeenCalled();
  });
});

describe("NFC history", () => {
  const secretJson = toWire(
    mimeRecord(
      MIME_ERPLIBRE_JSON,
      JSON.stringify({ type: "erplibre.demo", version: 1, data: { api_key: "x" } }),
    ),
  );
  const READS: NfcRead[] = [
    { id: "r2", readAt: "2026-01-02T10:00:00.000Z", uid: "04:0B:0C:0D:0E:0F:10", chip: "NTAG215", records: RECORDS, medium: "nfc", origin: "read", masked: false },
    { id: "r1", readAt: "2026-01-01T10:00:00.000Z", uid: "", chip: "NTAG213", records: [secretJson], medium: "nfc", origin: "read", masked: false },
  ];

  beforeEach(() => {
    vi.restoreAllMocks();
    (Dialog.confirm as any).mockReset().mockResolvedValue({ value: true });
    (Dialog.prompt as any).mockReset().mockResolvedValue({ value: "", cancelled: true });
    stubStorage();
  });

  afterEach(() => vi.unstubAllGlobals());

  async function history(props: Partial<Record<string, unknown>> = {}) {
    vi.spyOn(NfcStore.prototype, "listReads").mockResolvedValue(READS);
    const onCopy = vi.fn();
    const onTemplateSaved = vi.fn();
    const c = new (NfcHistoryComponent as any)();
    c.env = { databaseService: {} };
    c.props = { settings: getNfcSettings(), busy: false, revision: 0, screen: "nfc", onCopy, onReemit: vi.fn(), onTemplateSaved, ...props };
    c.setup();
    await c.load();
    return { c, onCopy, onTemplateSaved };
  }

  it("lists reads newest first with chip, UID and first record", async () => {
    const { c } = await history();
    expect(c.state.reads.map((r: NfcRead) => r.id)).toEqual(["r2", "r1"]);
    expect(c.entryTitle(READS[0])).toBe("NTAG215 · 04:0B:…:10");
    expect(c.entryTitle(READS[1])).toBe("NTAG213 · —");
    expect(c.firstRecord(READS[0].records)).toBe("Text · Bonjour");
    expect(c.firstRecord(READS[1].records)).toBe("ERPLibre JSON · erplibre.demo");
    expect(c.firstRecord([])).toBe("No records");
  });

  it("opens an entry and copies its records to cards", async () => {
    const { c, onCopy } = await history();
    c.openEntry(READS[0]);
    expect(c.open).toBe(READS[0]);
    c.copyEntry(READS[0]);
    expect(onCopy).toHaveBeenCalledWith(RECORDS);
  });

  it("saves an entry as a template after the secret warning", async () => {
    const save = vi.spyOn(NfcStore.prototype, "saveTemplate").mockResolvedValue({} as any);
    const { c, onTemplateSaved } = await history();

    (Dialog.confirm as any).mockResolvedValueOnce({ value: false });
    await c.saveTemplate(READS[1]);
    expect((Dialog.confirm as any).mock.calls[0][0].message).toContain("api_key");
    expect(Dialog.prompt).not.toHaveBeenCalled();

    (Dialog.prompt as any).mockResolvedValueOnce({ value: " Badge ", cancelled: false });
    await c.saveTemplate(READS[1]);
    expect(save).toHaveBeenCalledWith("Badge", [secretJson], undefined, "nfc");
    expect(onTemplateSaved).toHaveBeenCalledTimes(1);
    expect(c.state.message).toBe("Template “Badge” saved.");
  });

  it("deletes one entry, and clears all after a confirmation", async () => {
    const remove = vi.spyOn(NfcStore.prototype, "deleteRead").mockResolvedValue();
    const clear = vi.spyOn(NfcStore.prototype, "clearReads").mockResolvedValue();
    const { c } = await history();
    c.openEntry(READS[0]);

    await c.deleteEntry(READS[0]);
    expect(remove).toHaveBeenCalledWith("r2");
    expect(c.open).toBeNull();

    (Dialog.confirm as any).mockResolvedValueOnce({ value: false });
    await c.clearAll();
    expect(clear).not.toHaveBeenCalled();

    await c.clearAll();
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("reloads when the screen reports a new read", async () => {
    const { c } = await history();
    const list = NfcStore.prototype.listReads as any;
    const calls = list.mock.calls.length;
    await c.onRevision({ ...c.props, revision: 1 });
    expect(list.mock.calls.length).toBe(calls + 1);
    await c.onRevision({ ...c.props });
    expect(list.mock.calls.length).toBe(calls + 1);
  });

  it("has the write editor reload its templates after one is saved from the history", async () => {
    const list = vi.spyOn(NfcStore.prototype, "listTemplates").mockResolvedValue([]);
    const editor = new (NfcWriteComponent as any)();
    editor.env = { databaseService: {}, appService: { getApps: vi.fn() } };
    editor.props = { lastTag: null, settings: getNfcSettings(), busy: false, onWrite: vi.fn(), templatesRevision: 0 };
    editor.setup();

    await editor.onTemplatesRevision({ ...editor.props });
    expect(list).not.toHaveBeenCalled();
    await editor.onTemplatesRevision({ ...editor.props, templatesRevision: 1 });
    expect(list).toHaveBeenCalledTimes(1);
  });
});
