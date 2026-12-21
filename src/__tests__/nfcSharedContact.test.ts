import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";

vi.mock("@capacitor/app", () => ({
  App: { addListener: vi.fn(async () => ({ remove: vi.fn() })) },
}));

import { Capacitor } from "@capacitor/core";
import { __setPluginMock, __clearPluginMocks } from "../__mocks__/@capacitor/core";
import { NfcWriteComponent } from "../components/options/nfc/nfc_write_component";
import { OptionsNfcComponent } from "../components/options/nfc/options_nfc_component";
import { ContactWriterEditor } from "../components/options/nfc/writers/contact_editor";
import { registerBuiltinWriters } from "../components/options/nfc/writers/builtin";
import { getNfcSettings } from "../services/nfc/nfcSettings";
import {
  SHARE_ROUTE,
  receiveSharedContact,
  setPendingShare,
  sharedContactFrom,
  takePendingShare,
  watchShare,
} from "../services/nfc/sharedContact";
import type { SharedContact } from "../services/nfc/sharedContact";
import { OUTSIDE_FIELD_MAX, OUTSIDE_TEXT_MAX, splitVCards, vCardFromOutside } from "../services/nfc/vcard";
import { contactWriter } from "../services/card/writers/contact";

function stubStorage() {
  const store: Record<string, string> = { app_lang: "en" };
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

const ALIX = [
  "BEGIN:VCARD",
  "VERSION:3.0",
  "FN:Alix Exemple",
  "TEL;TYPE=CELL:555-0100",
  "EMAIL:alix@example.org",
  "END:VCARD",
].join("\r\n");

const SAM = ["BEGIN:VCARD", "VERSION:3.0", "FN:Sam Exemple", "ORG:Autre Exemple", "END:VCARD"].join("\r\n");

describe("NFC › shared contact", () => {
  beforeAll(() => registerBuiltinWriters());

  beforeEach(() => {
    vi.restoreAllMocks();
    __clearPluginMocks();
    stubStorage();
    takePendingShare();
  });

  afterEach(() => vi.unstubAllGlobals());

  describe("vCardFromOutside", () => {
    it("splits several contacts and parses only the first", () => {
      expect(splitVCards(ALIX + "\r\n" + SAM)).toHaveLength(2);
      const read = vCardFromOutside(ALIX + "\r\n" + SAM);
      expect(read).toEqual({
        fields: { fn: "Alix Exemple", cell: "555-0100", email: "alix@example.org" },
        contacts: 2,
      });
    });

    it("keeps an unterminated contact and drops text before BEGIN", () => {
      const read = vCardFromOutside("garbage\nBEGIN:VCARD\nFN:Alix Exemple\nEMAIL:alix@exa");
      expect(read).toEqual({ fields: { fn: "Alix Exemple", email: "alix@exa" }, contacts: 1 });
    });

    it("is null without any vCard", () => {
      expect(vCardFromOutside("FN:Alix Exemple")).toBeNull();
      expect(vCardFromOutside("")).toBeNull();
    });

    it("flattens control characters and caps every field", () => {
      const long = "x".repeat(OUTSIDE_FIELD_MAX + 50);
      const read = vCardFromOutside(
        ["BEGIN:VCARD", "FN:Alix\\nExemple\u0007", `NOTE:x`, `ORG:${long}`, "END:VCARD"].join("\r\n"),
      );
      expect(read?.fields.fn).toBe("Alix Exemple");
      expect(read?.fields.org).toHaveLength(OUTSIDE_FIELD_MAX);
    });

    it("keeps markup as plain text: it is only ever shown escaped", () => {
      const read = vCardFromOutside("BEGIN:VCARD\r\nFN:<img src=x onerror=alert(1)>\r\nEND:VCARD");
      expect(read?.fields.fn).toBe("<img src=x onerror=alert(1)>");
    });

    it("reads no further than OUTSIDE_TEXT_MAX chars", () => {
      const padding = "X-PAD:" + "y".repeat(OUTSIDE_TEXT_MAX);
      const read = vCardFromOutside(["BEGIN:VCARD", "FN:Alix Exemple", padding, "EMAIL:late@example.org"].join("\r\n"));
      expect(read?.fields).toEqual({ fn: "Alix Exemple" });
    });
  });

  describe("sharedContactFrom", () => {
    it("gives the first contact, the count and the cut flag", () => {
      expect(sharedContactFrom({ vcard: ALIX + "\r\n" + SAM, truncated: true })).toEqual({
        ok: true,
        fields: { fn: "Alix Exemple", cell: "555-0100", email: "alix@example.org" },
        contacts: 2,
        truncated: true,
      });
    });

    it("passes the plugin's errors and maps an unknown one to unreadable", () => {
      expect(sharedContactFrom({ error: "refused" })).toEqual({ ok: false, error: "refused" });
      expect(sharedContactFrom({ error: "empty" })).toEqual({ ok: false, error: "empty" });
      expect(sharedContactFrom({ error: "<script>" })).toEqual({ ok: false, error: "unreadable" });
    });

    it("refuses a text that is not a vCard, and a vCard without any field", () => {
      expect(sharedContactFrom({ vcard: "hello" })).toEqual({ ok: false, error: "not_vcard" });
      expect(sharedContactFrom({ vcard: "BEGIN:VCARD\r\nEND:VCARD" })).toEqual({ ok: false, error: "empty" });
      expect(sharedContactFrom({ vcard: "  " })).toEqual({ ok: false, error: "empty" });
      expect(sharedContactFrom({})).toEqual({ ok: false, error: "empty" });
    });
  });

  describe("receiveSharedContact", () => {
    it("keeps the share for the tool and routes there", () => {
      const navigate = vi.fn();
      const share = receiveSharedContact({ vcard: ALIX }, { navigate });

      expect(share.ok).toBe(true);
      expect(navigate).toHaveBeenCalledWith(SHARE_ROUTE);
      expect(takePendingShare()).toEqual(share);
      expect(takePendingShare()).toBeNull();
    });

    it("routes an error too, so the tool can say what to do", () => {
      const navigate = vi.fn();
      receiveSharedContact({ error: "unreadable" }, { navigate });

      expect(navigate).toHaveBeenCalledWith(SHARE_ROUTE);
      expect(takePendingShare()).toEqual({ ok: false, error: "unreadable" });
    });

    it("hands a share to the watcher of the open tool instead of keeping it", () => {
      const seen: SharedContact[] = [];
      const stop = watchShare((s) => seen.push(s));
      setPendingShare({ ok: false, error: "empty" });
      stop();
      setPendingShare({ ok: false, error: "refused" });

      expect(seen).toEqual([{ ok: false, error: "empty" }]);
      expect(takePendingShare()).toEqual({ ok: false, error: "refused" });
    });
  });

  describe("write wizard", () => {
    function wizard(props: Record<string, unknown> = {}) {
      const onShareTaken = vi.fn();
      const c = new (NfcWriteComponent as any)();
      c.env = { databaseService: {}, appService: { getApps: vi.fn().mockResolvedValue([]) } };
      c.props = { lastTag: null, settings: getNfcSettings(), busy: false, onWrite: vi.fn(), onShareTaken, ...props };
      c.setup();
      return { c, onShareTaken };
    }

    it("opens step 2 on the Contact writer, prefilled, every field included", () => {
      const share = sharedContactFrom({ vcard: ALIX + "\r\n" + SAM });
      const { c, onShareTaken } = wizard({ shared: share });

      expect(c.state.step).toBe("verify");
      expect(c.state.picked).toBe("contact");
      expect(c.state.items).toHaveLength(1);
      const draft = c.state.items[0].draft;
      expect(draft.fields).toEqual({ fn: "Alix Exemple", cell: "555-0100", email: "alix@example.org" });
      expect(draft.include).toEqual(["cell", "email"]);
      expect(draft.shared).toEqual({ contacts: 2, truncated: false });
      expect(contactWriter.compose(draft).ok).toBe(true);

      expect(onShareTaken).not.toHaveBeenCalled();
      c.reportShareTaken();
      c.reportShareTaken();
      expect(onShareTaken).toHaveBeenCalledTimes(1);
      expect(draft.shared).toBeUndefined();
    });

    it("the editor of the shared draft shows the share banner", () => {
      const { c } = wizard({ shared: sharedContactFrom({ vcard: ALIX + "\r\n" + SAM }) });
      const ed = new (ContactWriterEditor as any)();
      ed.env = {};
      ed.props = { draft: c.state.items[0].draft, ctx: c.ctx };
      ed.setup();

      expect(ed.state.fill).toEqual({ source: "share", name: "Alix Exemple", count: 3 });
      expect(ed.state.fillNote).toBe("The share held 2 contacts: only the first one is taken.");
    });

    it("edits of the draft never reach the share", () => {
      const share = sharedContactFrom({ vcard: ALIX });
      const { c } = wizard({ shared: share });
      c.state.items[0].draft.fields.fn = "Autre";

      expect(share.ok && share.fields.fn).toBe("Alix Exemple");
    });

    it("replaces the contents in progress with a share arriving later", () => {
      const { c } = wizard();
      c.pick("text");
      c.continue();
      expect(c.state.items[0].writerId).toBe("text");

      c.applyShare(sharedContactFrom({ vcard: ALIX }));

      expect(c.state.items).toHaveLength(1);
      expect(c.state.items[0].writerId).toBe("contact");
      expect(c.state.step).toBe("verify");
    });

    it("a failed share stays on step 1 with what to do", () => {
      const { c, onShareTaken } = wizard({ shared: { ok: false, error: "not_vcard" } });

      expect(c.state.step).toBe("choose");
      expect(c.state.message).toBe("The share is not a contact card (vCard). Share the contact from the Contacts app.");
      c.reportShareTaken();
      expect(onShareTaken).toHaveBeenCalledTimes(1);
    });
  });

  describe("tool screen", () => {
    beforeEach(() => {
      __setPluginMock("NfcPlugin", {
        getStatus: vi.fn().mockResolvedValue({ supported: true, enabled: true }),
        startSession: vi.fn().mockResolvedValue(undefined),
        stopSession: vi.fn().mockResolvedValue(undefined),
        addListener: vi.fn(async () => ({ remove: vi.fn() })),
      });
    });

    function screen() {
      (Capacitor as any).isNativePlatform = () => true;
      const c = new (OptionsNfcComponent as any)();
      c.env = { databaseService: {} };
      c.setup();
      return c;
    }

    it("takes a pending share at setup and shows the write panel", () => {
      setPendingShare(sharedContactFrom({ vcard: ALIX }));
      const c = screen();

      expect(c.state.panel).toBe("write");
      expect(c.state.shared?.ok).toBe(true);
      expect(takePendingShare()).toBeNull();
      c.onShareTaken();
      expect(c.state.shared).toBeNull();
      c.stopWatchingShares();
    });

    it("gets a share arriving while it is open", () => {
      const c = screen();
      expect(c.state.panel).toBe("read");

      setPendingShare(sharedContactFrom({ vcard: ALIX }));

      expect(c.state.panel).toBe("write");
      expect(c.state.shared?.ok).toBe(true);
      expect(takePendingShare()).toBeNull();
      c.stopWatchingShares();
    });
  });
});
