// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { NfcHistoryComponent } from "../components/options/nfc/nfc_history_component";
import { openAppRecord, textRecord, toWire } from "../services/nfc/ndef";

describe("NFC history › the line naming a read", () => {
  beforeEach(() => localStorage.setItem("app_lang", "en"));

  it("names the first content, past the open-app marker", () => {
    const c = new (NfcHistoryComponent as any)();
    expect(c.firstRecord([toWire(openAppRecord()), toWire(textRecord("Salle 12", "fr"))])).toBe("Text · Salle 12");
  });

  it("names the marker of a card that holds nothing else", () => {
    const c = new (NfcHistoryComponent as any)();
    expect(c.firstRecord([toWire(openAppRecord())])).toBe("ERPLibre");
  });
});
