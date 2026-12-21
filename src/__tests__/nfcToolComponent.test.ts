import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// @capacitor/app has no alias in vitest.config.ts; the screen only needs its
// appStateChange listener.
const appRemove = vi.fn();
vi.mock("@capacitor/app", () => ({
  App: { addListener: vi.fn(async () => ({ remove: appRemove })) },
}));

import { Capacitor } from "@capacitor/core";
import { __setPluginMock, __clearPluginMocks } from "../__mocks__/@capacitor/core";
import { OptionsNfcComponent } from "../components/options/nfc/options_nfc_component";
import { NfcStore } from "../services/nfc/nfcStore";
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

function screen() {
  (Capacitor as any).isNativePlatform = () => true;
  const c = new (OptionsNfcComponent as any)();
  c.env = { databaseService: {} };
  c.setup();
  return c;
}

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
  records: [{ tnf: 1, type: "VA==", id: "", payload: "AmVuaGk=" }],
};

describe("Options › NFC tool screen", () => {
  let plugin: Record<string, any>;
  let tagRemove: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.restoreAllMocks();
    appRemove.mockReset();
    __clearPluginMocks();
    tagRemove = vi.fn();
    plugin = {
      getStatus: vi.fn().mockResolvedValue({ supported: true, enabled: true }),
      startSession: vi.fn().mockResolvedValue(undefined),
      stopSession: vi.fn().mockResolvedValue(undefined),
      addListener: vi.fn(async () => ({ remove: tagRemove })),
      removeAllListeners: vi.fn(),
    };
    __setPluginMock("NfcPlugin", plugin);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("keeps the card read and adds it to the history", async () => {
    stubStorage();
    const addRead = vi.spyOn(NfcStore.prototype, "addRead").mockResolvedValue({} as any);
    const c = screen();

    await c.onTag(TAG);

    expect(c.state.lastTag).toBe(TAG);
    expect(addRead).toHaveBeenCalledWith({ uid: TAG.uid, chip: "NTAG213", records: TAG.records });
  });

  it("stores no read when the history is switched off", async () => {
    stubStorage({ "options.nfc.history": "false" });
    const addRead = vi.spyOn(NfcStore.prototype, "addRead").mockResolvedValue({} as any);
    const c = screen();

    await c.onTag(TAG);

    expect(c.state.lastTag).toBe(TAG);
    expect(addRead).not.toHaveBeenCalled();
  });

  it("stores an empty UID when the plugin sends none", async () => {
    stubStorage();
    const addRead = vi.spyOn(NfcStore.prototype, "addRead").mockResolvedValue({} as any);
    const c = screen();
    const noUid = { ...TAG, uid: undefined as unknown as string };

    await c.onTag(noUid);

    expect(addRead).toHaveBeenCalledWith({ uid: "", chip: "NTAG213", records: TAG.records });
  });

  it("says why a card could not be read and keeps the last card shown", async () => {
    stubStorage();
    vi.spyOn(NfcStore.prototype, "addRead").mockResolvedValue({} as any);
    const c = screen();
    await c.onTag(TAG);

    c.onReadError({ reason: "lost", uid: "04:AA" });
    expect(c.state.message).toBe("The card moved away during the read: hold it still and try again.");
    c.onReadError({ reason: "format", uid: null });
    expect(c.state.message).toBe("This card holds a malformed NDEF message.");
    c.onReadError({ reason: "io", uid: null });
    expect(c.state.message).toBe("The card could not be read: try again.");
    expect(c.state.lastTag).toBe(TAG);
  });

  it("starts reader mode when NFC is on, and on unmount stops it and drops only its own listeners", async () => {
    stubStorage();
    const c = screen();

    await c.start();
    expect(plugin.startSession).toHaveBeenCalledTimes(1);
    expect(c.state.status).toEqual({ supported: true, enabled: true });

    await c.stop();
    expect(plugin.stopSession).toHaveBeenCalledTimes(1);
    // tag, readError, writeProgress, written and writeError.
    expect(tagRemove).toHaveBeenCalledTimes(5);
    expect(appRemove).toHaveBeenCalledTimes(1);
    // The app-wide launchTag listener belongs to someone else.
    expect(plugin.removeAllListeners).not.toHaveBeenCalled();
  });

  it("waits for NFC to be switched on, then starts on the next status check", async () => {
    stubStorage();
    plugin.getStatus.mockResolvedValueOnce({ supported: true, enabled: false });
    const c = screen();

    await c.start();
    expect(c.state.status.enabled).toBe(false);
    expect(plugin.startSession).not.toHaveBeenCalled();

    await c.refresh();
    expect(plugin.startSession).toHaveBeenCalledTimes(1);
  });

  it("touches no plugin when the tool is switched off", async () => {
    stubStorage({ "options.nfc.tool": "false" });
    const c = screen();

    await c.start();

    expect(plugin.getStatus).not.toHaveBeenCalled();
    expect(plugin.addListener).not.toHaveBeenCalled();
    expect(plugin.startSession).not.toHaveBeenCalled();
  });
});
