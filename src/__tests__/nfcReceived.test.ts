import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { NfcReceivedComponent } from "../components/options/nfc/nfc_received_component";
import {
  opensReceivedFrom,
  receiveLaunchTag,
  setPendingReceived,
  shouldShowReceived,
  takePendingReceived,
  watchReceived,
} from "../services/nfc/received";
import type { NfcSettings } from "../services/nfc/nfcSettings";
import { NfcStore } from "../services/nfc/nfcStore";
import type { WireRecord } from "../services/nfc/ndef";

const ALL_ON: NfcSettings = {
  tool: true,
  copy: true,
  templates: true,
  history: true,
  multiContent: true,
  lock: true,
  odooSource: true,
};

// An ERPLibre JSON record: MIME type "application/vnd.erplibre+json",
// payload {"type":"demo","version":1,"data":{"k":"v"}}.
const JSON_RECORD: WireRecord = {
  tnf: 2,
  type: "YXBwbGljYXRpb24vdm5kLmVycGxpYnJlK2pzb24=",
  id: "",
  payload: "eyJ0eXBlIjoiZGVtbyIsInZlcnNpb24iOjEsImRhdGEiOnsiayI6InYifX0=",
};

function deps(settings: Partial<NfcSettings> = {}, path = "/") {
  return {
    settings: { ...ALL_ON, ...settings },
    navigate: vi.fn(),
    currentPath: () => path,
    notify: vi.fn(),
  };
}

describe("NFC › card received", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    takePendingReceived();
  });

  describe("shouldShowReceived", () => {
    it("is false when the tool is off", () => {
      expect(shouldShowReceived({ ...ALL_ON, tool: false }, [JSON_RECORD])).toBe(false);
    });

    it("is false without records", () => {
      expect(shouldShowReceived(ALL_ON, null)).toBe(false);
      expect(shouldShowReceived(ALL_ON, [])).toBe(false);
    });

    it("is true with the tool on and records", () => {
      expect(shouldShowReceived(ALL_ON, [JSON_RECORD])).toBe(true);
    });
  });

  describe("pending records", () => {
    it("are taken once, then null", () => {
      setPendingReceived([JSON_RECORD]);
      expect(takePendingReceived()).toEqual([JSON_RECORD]);
      expect(takePendingReceived()).toBeNull();
    });

    it("go to the watcher instead while one is set", () => {
      const seen: WireRecord[][] = [];
      const stop = watchReceived((records) => seen.push(records));
      setPendingReceived([JSON_RECORD]);
      stop();

      expect(seen).toEqual([[JSON_RECORD]]);
      expect(takePendingReceived()).toBeNull();
    });

    it("stay pending once the watcher is removed", () => {
      const watcher = vi.fn();
      watchReceived(watcher)();
      setPendingReceived([JSON_RECORD]);

      expect(watcher).not.toHaveBeenCalled();
      expect(takePendingReceived()).toEqual([JSON_RECORD]);
    });
  });

  describe("receiveLaunchTag", () => {
    it("keeps the records and routes to the received screen, storing nothing", async () => {
      const addRead = vi.spyOn(NfcStore.prototype, "addRead");
      const d = deps();

      expect(await receiveLaunchTag([JSON_RECORD], d)).toBe(true);

      expect(takePendingReceived()).toEqual([JSON_RECORD]);
      expect(d.navigate).toHaveBeenCalledWith("/nfc/received");
      expect(addRead).not.toHaveBeenCalled();
    });

    it("routes to the received screen from an NFC screen", async () => {
      for (const path of ["/options/nfc_settings", "/nfc/received"]) {
        const d = deps({}, path);
        await receiveLaunchTag([JSON_RECORD], d);
        expect(d.navigate).toHaveBeenCalledWith("/nfc/received");
        expect(d.notify).not.toHaveBeenCalled();
      }
    });

    it("leaves the NFC tool and its write draft, a reader-mode screen, for the notice", async () => {
      const d = deps({}, "/options/nfc");

      expect(await receiveLaunchTag([JSON_RECORD], d)).toBe(true);

      expect(d.navigate).not.toHaveBeenCalled();
      expect(d.notify).toHaveBeenCalledTimes(1);
      expect(takePendingReceived()).toEqual([JSON_RECORD]);
    });

    it("leaves another screen as it is and shows the notice, the records kept", async () => {
      const d = deps({}, "/notes/edit/7");

      expect(await receiveLaunchTag([JSON_RECORD], d)).toBe(true);

      expect(d.navigate).not.toHaveBeenCalled();
      expect(d.notify).toHaveBeenCalledTimes(1);
      expect(takePendingReceived()).toEqual([JSON_RECORD]);
    });

    it("does nothing when the tool is off", async () => {
      const d = deps({ tool: false });

      expect(await receiveLaunchTag([JSON_RECORD], d)).toBe(false);

      expect(takePendingReceived()).toBeNull();
      expect(d.navigate).not.toHaveBeenCalled();
      expect(d.notify).not.toHaveBeenCalled();
    });

    it("does nothing for an empty message", async () => {
      const d = deps();

      expect(await receiveLaunchTag([], d)).toBe(false);

      expect(d.navigate).not.toHaveBeenCalled();
    });
  });

  describe("opensReceivedFrom", () => {
    it("accepts the start screen, the NFC settings and the received screen only", () => {
      expect(opensReceivedFrom("/")).toBe(true);
      expect(opensReceivedFrom("/options/nfc_settings")).toBe(true);
      expect(opensReceivedFrom("/options/nfc")).toBe(false);
      expect(opensReceivedFrom("/options/nfc_other")).toBe(false);
      expect(opensReceivedFrom("/nfc/received")).toBe(true);
      expect(opensReceivedFrom("/notes/edit/7")).toBe(false);
      expect(opensReceivedFrom("/chat")).toBe(false);
      expect(opensReceivedFrom("/options")).toBe(false);
      expect(opensReceivedFrom("/nfc")).toBe(false);
    });
  });

  describe("received screen", () => {
    let mounted: any[] = [];

    afterEach(() => {
      // Each screen's watcher ends, as when the router destroys it.
      for (const c of mounted) c.stopWatching();
      mounted = [];
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    function screen(storage: Record<string, string> = {}) {
      const store: Record<string, string> = { app_lang: "en", ...storage };
      vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: () => {},
      });
      const c = new (NfcReceivedComponent as any)();
      c.env = { databaseService: {} };
      c.setup();
      mounted.push(c);
      return c;
    }

    it("shows the pending records, taken once", () => {
      setPendingReceived([JSON_RECORD]);
      const c = screen();

      expect(c.state.records).toEqual([JSON_RECORD]);
      expect(takePendingReceived()).toBeNull();
    });

    it("has nothing to show without a pending card", () => {
      expect(screen().state.records).toBeNull();
    });

    it("shows a card touched while it is open", () => {
      const c = screen();
      setPendingReceived([JSON_RECORD]);

      expect(c.state.records).toEqual([JSON_RECORD]);
      expect(takePendingReceived()).toBeNull();
    });

    it("stores the records shown only on Save, once", async () => {
      const addRead = vi.spyOn(NfcStore.prototype, "addRead").mockResolvedValue({} as any);
      setPendingReceived([JSON_RECORD]);
      const c = screen();

      expect(c.canOfferSave).toBe(true);
      expect(addRead).not.toHaveBeenCalled();

      await c.saveToHistory();
      await c.saveToHistory();

      expect(addRead).toHaveBeenCalledTimes(1);
      expect(addRead).toHaveBeenCalledWith({ uid: "", chip: "unknown", records: [JSON_RECORD] });
      expect(c.state.saved).toBe(true);
      expect(c.state.message).toBe("Card added to the history.");
    });

    it("offers Save again when a new card replaces the records", async () => {
      vi.spyOn(NfcStore.prototype, "addRead").mockResolvedValue({} as any);
      setPendingReceived([JSON_RECORD]);
      const c = screen();
      await c.saveToHistory();

      const other = { ...JSON_RECORD, id: "MQ==" };
      setPendingReceived([other]);

      expect(c.state.records).toEqual([other]);
      expect(c.state.saved).toBe(false);
      expect(c.state.message).toBeNull();
    });

    it("re-enables Save and reports a failed write", async () => {
      vi.spyOn(NfcStore.prototype, "addRead").mockRejectedValue(new Error("db closed"));
      setPendingReceived([JSON_RECORD]);
      const c = screen();

      await c.saveToHistory();

      expect(c.state.saved).toBe(false);
      expect(c.state.message).toBe("The history could not be read or changed.");
    });

    it("offers no Save when the history is off, nor without records", async () => {
      const addRead = vi.spyOn(NfcStore.prototype, "addRead");
      setPendingReceived([JSON_RECORD]);
      const off = screen({ "options.nfc.history": "false" });
      expect(off.canOfferSave).toBe(false);
      await off.saveToHistory();

      expect(screen().canOfferSave).toBe(false);
      expect(addRead).not.toHaveBeenCalled();
    });
  });
});
