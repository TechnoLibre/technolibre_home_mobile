import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const appRemove = vi.fn();
vi.mock("@capacitor/app", () => ({
  App: { addListener: vi.fn(async () => ({ remove: appRemove })) },
}));

import { Capacitor } from "@capacitor/core";
import { __setPluginMock, __clearPluginMocks } from "../__mocks__/@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { NfcApproachComponent } from "../components/options/nfc/nfc_approach_component";
import { OptionsNfcComponent } from "../components/options/nfc/options_nfc_component";
import { CopyWriterEditor } from "../components/options/nfc/writers/copy_editor";
import {
  approachFailed,
  approachProgress,
  approachStart,
  approachStopped,
  approachWritten,
} from "../services/nfc/approach";
import { fromWire, textRecord, toWire, uriRecord } from "../services/nfc/ndef";
import { getNfcSettings } from "../services/nfc/nfcSettings";
import { toNdef } from "../services/card/nfcEncode";
import type { WriterContext } from "../services/card/writer";
import { copyWriter } from "../services/card/writers/copy";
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

const RECORDS = [toWire(textRecord("Bonjour", "fr")), toWire(uriRecord("https://example.org/badge"))];
const SUMMARY = { label: "Contact · Alix Exemple", size: 212 };

function tag(records = RECORDS): NfcWireTag {
  return {
    uid: "04:0B:0C:0D:0E:0F:10",
    techs: ["NfcA", "Ndef"],
    chip: "NTAG215",
    ndef: true,
    maxSize: 504,
    usedSize: 40,
    writable: true,
    canMakeReadOnly: true,
    ndefFormatable: false,
    records,
  };
}

function context(lastTag: NfcWireTag | null): WriterContext {
  return { settings: getNfcSettings(), apps: [], lastTag, locale: "en", medium: "nfc" };
}

describe("NFC tool screen › approach", () => {
  let plugin: Record<string, any>;

  beforeEach(() => {
    vi.restoreAllMocks();
    __clearPluginMocks();
    (Dialog.confirm as any).mockReset().mockResolvedValue({ value: true });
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

  it("opens the approach screen and walks it to a verified write", async () => {
    const c = screen();
    await c.armWrite(RECORDS, SUMMARY);
    expect(plugin.armWrite).toHaveBeenCalledWith({ records: RECORDS });
    expect(c.state.approach.mode).toBe("write");
    expect(c.state.approach.summary).toEqual(SUMMARY);
    expect(c.state.approach.phases.detected).toBe("active");

    const progress = { action: "write", uid: "04:0B", chip: "NTAG215", maxSize: 504 };
    c.onWriteProgress({ ...progress, phase: "detected" });
    expect(c.state.approach.chip).toBe("NTAG215");
    expect(c.state.approach.maxSize).toBe(504);
    c.onWriteProgress({ ...progress, phase: "writing" });
    expect(c.state.approach.phases).toEqual({ detected: "done", writing: "active", verifying: "pending" });
    c.onWriteProgress({ ...progress, phase: "verifying" });
    expect(c.state.approach.phases.verifying).toBe("active");

    await c.onWritten({ action: "write", uid: "04:0B", verified: true });

    expect(c.state.approach.result).toEqual({ ok: true, verified: true });
    expect(c.state.approach.phases).toEqual({ detected: "done", writing: "done", verifying: "done" });
    expect(c.state.mode).toBe("idle");
  });

  it("ends a formatted blank card as written, not verified", async () => {
    const c = screen();
    await c.armWrite(RECORDS, SUMMARY);
    c.onWriteProgress({ action: "write", phase: "detected", uid: "04:0B", chip: "NTAG215", maxSize: 0 });

    await c.onWritten({ action: "write", uid: "04:0B", verified: false });

    expect(c.state.approach.result).toEqual({ ok: true, verified: false });
    expect(c.state.approach.phases.verifying).toBe("skipped");
  });

  it("says what to do after a failed write and retries the same records", async () => {
    const c = screen();
    await c.armWrite(RECORDS, SUMMARY);
    c.onWriteProgress({ action: "write", phase: "writing", uid: "04:0B", chip: "NTAG215", maxSize: 504 });

    await c.onWriteError({ action: "write", reason: "lost", uid: "04:0B" });

    expect(c.state.mode).toBe("idle");
    expect(c.state.approach.result).toEqual({ ok: false, reason: "lost" });
    expect(c.state.approach.phases.writing).toBe("failed");

    await c.retryApproach();

    expect(plugin.armWrite).toHaveBeenCalledTimes(2);
    expect(plugin.armWrite).toHaveBeenLastCalledWith({ records: RECORDS });
    expect(c.state.mode).toBe("write");
    expect(c.state.approach.result).toBeNull();
    expect(c.state.approach.phases.detected).toBe("active");
    expect(c.state.approach.summary).toEqual(SUMMARY);
  });

  it("shows a refused arm as a failure on the approach screen", async () => {
    plugin.armWrite.mockRejectedValueOnce(new Error("bad_record"));
    const c = screen();

    await c.armWrite(RECORDS, SUMMARY);

    expect(c.state.mode).toBe("idle");
    expect(c.state.approach.result).toEqual({ ok: false, reason: "io" });
  });

  it("closes the approach on cancel and disarms", async () => {
    const c = screen();
    await c.armWrite(RECORDS, SUMMARY);

    await c.cancelArm();

    expect(plugin.disarm).toHaveBeenCalled();
    expect(c.state.mode).toBe("idle");
    expect(c.state.approach).toBeNull();
  });

  it("closes the approach once a write has ended", async () => {
    const c = screen();
    await c.armWrite(RECORDS, SUMMARY);
    await c.onWritten({ action: "write", uid: "04:0B", verified: true });

    c.closeApproach();

    expect(c.state.approach).toBeNull();
    expect(plugin.disarm).not.toHaveBeenCalled();
  });

  it("keeps the inline armed line for writes without a summary", async () => {
    const c = screen();
    await c.armWrite(RECORDS);
    expect(c.state.approach).toBeNull();
    expect(c.state.mode).toBe("write");

    c.onWriteProgress({ action: "write", phase: "detected", uid: "04:0B", chip: "NTAG215", maxSize: 504 });
    await c.onWritten({ action: "write", uid: "04:0B", verified: true });

    expect(c.state.approach).toBeNull();
    expect(c.state.message).toBe("Card written and checked.");
  });

  it("counts a serial copy on the approach screen", async () => {
    const c = screen();
    await c.startCopy(RECORDS, SUMMARY);
    expect(c.state.approach.mode).toBe("copy");
    expect(c.state.mode).toBe("copy");

    await c.onWritten({ action: "write", uid: "04:AA", verified: true });
    await c.onWritten({ action: "write", uid: "04:BB", verified: true });
    expect(c.state.approach.copyCount).toBe(2);
    expect(c.state.approach.copyAlready).toBe(false);
    expect(c.state.approach.result).toEqual({ ok: true, verified: true });

    await c.onWritten({ action: "write", uid: "04:AA", verified: true });

    expect(c.state.approach.copyCount).toBe(2);
    expect(c.state.approach.copyAlready).toBe(true);
    expect(c.state.approach.phases.detected).toBe("active");
    expect(c.state.mode).toBe("copy");
    expect(plugin.armWrite).toHaveBeenCalledTimes(4);
  });

  it("keeps the failure line of a copied card and stays armed", async () => {
    const c = screen();
    await c.startCopy(RECORDS, SUMMARY);
    c.onWriteProgress({ action: "write", phase: "writing", uid: "04:AA", chip: "NTAG215", maxSize: 504 });

    await c.onWriteError({ action: "write", reason: "lost", uid: "04:AA" });

    expect(c.state.mode).toBe("copy");
    expect(c.state.approach.result).toEqual({ ok: false, reason: "lost" });
    expect(c.state.approach.phases.detected).toBe("active");
    expect(c.state.approach.phases.writing).toBe("pending");
    expect(plugin.armWrite).toHaveBeenCalledTimes(2);
  });

  it("ends a copy run the plugin refuses to arm, then retries it", async () => {
    plugin.armWrite.mockRejectedValueOnce(new Error("bad_record"));
    const c = screen();

    await c.startCopy(RECORDS, SUMMARY);

    expect(c.state.mode).toBe("idle");
    expect(c.state.approach.mode).toBe("copy");
    expect(c.state.approach.stopped).toBe(true);
    expect(c.state.approach.result).toEqual({ ok: false, reason: "io" });
    const shown = new (NfcApproachComponent as any)();
    shown.env = {};
    shown.props = { approach: c.state.approach, onCancel: vi.fn(), onClose: vi.fn(), onRetry: vi.fn() };
    expect(shown.ended).toBe(true);

    await c.retryApproach();

    expect(plugin.armWrite).toHaveBeenCalledTimes(2);
    expect(plugin.armWrite).toHaveBeenLastCalledWith({ records: RECORDS });
    expect(c.state.mode).toBe("copy");
    expect(c.state.approach.mode).toBe("copy");
    expect(c.state.approach.stopped).toBe(false);
    expect(c.state.approach.result).toBeNull();
    expect(c.state.approach.summary).toEqual(SUMMARY);
  });

  it("ends a copy run whose re-arm fails after a card", async () => {
    const c = screen();
    await c.startCopy(RECORDS, SUMMARY);
    plugin.armWrite.mockRejectedValueOnce(new Error("bad_record"));

    await c.onWritten({ action: "write", uid: "04:AA", verified: true });

    expect(c.state.mode).toBe("idle");
    expect(c.state.approach.copyCount).toBe(1);
    expect(c.state.approach.stopped).toBe(true);
    expect(c.state.approach.result).toEqual({ ok: false, reason: "io" });
  });

  it("copies a history entry inline, without the approach screen", async () => {
    const c = screen();
    await c.startCopy(RECORDS);
    expect(c.state.mode).toBe("copy");
    expect(c.state.approach).toBeNull();
  });

  it("shows the ready-to-read line only on the read panel while nothing is armed", async () => {
    const c = screen();
    expect(c.state.panel).toBe("read");
    expect(c.readyLine).toBe(true);
    expect(c.t("nfc.read.ready")).toBe("Ready to read: hold a card to the phone.");

    c.state.panel = "write";
    expect(c.readyLine).toBe(false);
    c.state.panel = "history";
    expect(c.readyLine).toBe(false);

    c.state.panel = "read";
    await c.armWrite(RECORDS);
    expect(c.readyLine).toBe(false);
    expect(c.armedText).toBe(c.t("nfc.write.armed"));
  });

  it("ignores progress events while no approach is open", () => {
    const c = screen();
    c.onWriteProgress({ action: "erase", phase: "writing", uid: "04:0B", chip: "NTAG215", maxSize: 504 });
    expect(c.state.approach).toBeNull();
  });
});

describe("NFC copy writer", () => {
  beforeEach(() => stubStorage());
  afterEach(() => vi.unstubAllGlobals());

  it("copy writer takes the last card read, or the next one", async () => {
    const draft = copyWriter.newDraft(context(tag()));
    expect(draft).toEqual({ records: RECORDS, uid: "04:0B:0C:0D:0E:0F:10" });
    const composed = copyWriter.compose(draft);
    expect(composed).toEqual({ ok: true, contents: RECORDS.map((record) => ({ kind: "ndef", record })) });
    expect(composed.ok && composed.contents.map(toNdef)).toEqual(RECORDS.map(fromWire));

    const blank = copyWriter.newDraft(context(null));
    expect(blank).toEqual({ records: null, uid: null });
    expect(copyWriter.compose(blank)).toEqual({ ok: false, error: "no_records" });
    expect(copyWriter.newDraft(context(tag([])))).toEqual({ records: null, uid: null });

    const c = new (CopyWriterEditor as any)();
    c.env = {};
    c.props = { draft: blank, ctx: context(null) };
    c.setup();
    expect(c.source).toBeNull();
    // Owl hands the next props to the hook, then makes them current.
    const update = (lastTag: NfcWireTag) => {
      const next = { draft: blank, ctx: context(lastTag) };
      c.onNextProps(next);
      c.props = next;
    };

    update(tag([]));
    expect(blank.records).toBeNull();

    const first = tag();
    update(first);
    expect(blank.records).toEqual(RECORDS);
    expect(blank.uid).toBe("04:0B:0C:0D:0E:0F:10");
    expect(c.source).toEqual(RECORDS);

    // A card read later does not replace the one being copied.
    const other = [toWire(textRecord("Autre", "fr"))];
    update({ ...tag(other), uid: "04:CC" });
    expect(blank.records).toEqual(RECORDS);

    // Read another: the card already shown is not taken back, the next one is.
    update(first);
    c.readAnother();
    expect(blank).toEqual({ records: null, uid: null });
    update(first);
    expect(blank.records).toBeNull();
    update({ ...tag(other), uid: "04:CC" });
    expect(blank.records).toEqual(other);
    expect(blank.uid).toBe("04:CC");
  });

  it("lists one fixed part per record, titled by the record count", () => {
    const draft = copyWriter.newDraft(context(tag()));
    const t = (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key;
    expect(copyWriter.parts(draft, t)).toEqual([
      { key: "0", label: "nfc.kind.text", on: true, fixed: true },
      { key: "1", label: "nfc.kind.uri", on: true, fixed: true },
    ]);
    expect(copyWriter.title(draft, t)).toBe('nfc.copy.records {"count":2}');
    expect(copyWriter.offersOpenApp(draft)).toBe(false);
    expect(copyWriter.mode).toBe("copy");
    expect(copyWriter.order).toBe(70);
    expect(copyWriter.recognize).toBeUndefined();
  });

  it("is available only with the copy setting", () => {
    expect(copyWriter.available(context(null))).toBe(true);
    stubStorage({ "options.nfc.copy": "false" });
    expect(copyWriter.available(context(null))).toBe(false);
  });
});

describe("NFC approach screen", () => {
  beforeEach(() => stubStorage());
  afterEach(() => vi.unstubAllGlobals());

  function overlay(approach = approachStart("write", SUMMARY)) {
    const props = { approach, onCancel: vi.fn(), onClose: vi.fn(), onRetry: vi.fn() };
    const c = new (NfcApproachComponent as any)();
    c.env = {};
    c.props = props;
    return { c, props };
  }

  it("phase labels name the chip and capacity", () => {
    const waiting = overlay();
    expect(waiting.c.phaseLabel("detected")).toBe("Waiting for the card");
    expect(waiting.c.phaseLabel("writing")).toBe("Writing to the card…");
    expect(waiting.c.phaseLabel("verifying")).toBe("Checking by reading back");

    const start = approachStart("write", SUMMARY);
    const detected = approachProgress(start, { phase: "detected", chip: "NTAG215", maxSize: 504 });
    expect(overlay(detected).c.phaseLabel("detected")).toBe("Card detected · NTAG215, 504 bytes");

    const blank = approachProgress(start, { phase: "detected", chip: "NTAG215", maxSize: 0 });
    expect(overlay(blank).c.phaseLabel("detected")).toBe("Card detected · NTAG215, blank card");
  });

  it("says what was written, or what to do next", () => {
    const start = approachStart("write", SUMMARY);
    expect(overlay(start).c.resultText).toBeNull();
    expect(overlay(start).c.nextText).toBeNull();

    const ok = overlay({ ...start, result: { ok: true, verified: true } }).c;
    expect(ok.resultText).toBe("Card written and checked.");
    const unverified = overlay({ ...start, result: { ok: true, verified: false } }).c;
    expect(unverified.resultText).toContain("cannot be read back");

    const failed = overlay({ ...start, result: { ok: false, reason: "too_large" } }).c;
    expect(failed.resultText).toBe("The content does not fit on this card.");
    expect(failed.nextText).toBe(
      "Use a larger card (NTAG215 or NTAG216), or remove parts at the Check step.",
    );
    expect(failed.ended).toBe(true);
    expect(overlay(start).c.ended).toBe(false);
    expect(overlay({ ...approachStart("copy", SUMMARY), result: { ok: true, verified: true } }).c.ended).toBe(false);
    const refused = approachStopped(approachFailed(approachStart("copy", SUMMARY), "io"));
    expect(overlay(refused).c.ended).toBe(true);
  });

  it("titles the run by its outcome, with the line under the title", () => {
    const start = approachStart("write", SUMMARY);
    const running = overlay(approachProgress(start, { phase: "writing", chip: "NTAG216", maxSize: 868 })).c;
    expect(running.outcome).toBe("running");
    expect(running.titleText).toBe("Bring the card close");
    expect(running.instructionText).toContain("hold it still until writing ends");

    const written = overlay(approachWritten(start, true)).c;
    expect(written.outcome).toBe("written");
    expect(written.titleText).toBe("Card written and checked");
    expect(written.instructionText).toBe("You can take the card away.");

    const unverified = overlay(approachWritten(start, false)).c;
    expect(unverified.outcome).toBe("unverified");
    expect(unverified.titleText).toBe("Card written, not checked");
    expect(unverified.instructionText).toBe("You can take the card away. It could not be read back right away.");

    const failed = overlay(approachFailed(start, "lost")).c;
    expect(failed.outcome).toBe("failed");
    expect(failed.titleText).toBe("Writing failed");
    expect(failed.instructionText).toBeNull();

    // A copy run keeps asking for the next card until it is stopped.
    const copied = approachWritten(approachStart("copy", SUMMARY), true);
    expect(overlay(copied).c.titleText).toBe("Bring the card close");
    const stopped = approachStopped(approachFailed(approachStart("copy", SUMMARY), "io"));
    expect(overlay(stopped).c.titleText).toBe("Writing failed");
  });

  it("scrolls the buttons into view once per ended run, without motion when reduced", () => {
    const start = approachStart("write", SUMMARY);
    const { c } = overlay(start);
    const scrollIntoView = vi.fn();
    c.actionsRef = { el: { scrollIntoView } };

    c.revealOutcome();
    expect(scrollIntoView).not.toHaveBeenCalled();

    c.props = { ...c.props, approach: approachWritten(start, true) };
    c.revealOutcome();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "end", behavior: "smooth" });
    c.revealOutcome();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);

    // Try again: the run goes on, then fails; the system asks for reduced motion.
    vi.stubGlobal("window", { matchMedia: (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }) });
    c.props = { ...c.props, approach: start };
    c.revealOutcome();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    c.props = { ...c.props, approach: approachFailed(start, "io") };
    c.revealOutcome();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "end", behavior: "auto" });
  });
});
