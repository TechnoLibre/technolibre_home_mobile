// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { NfcHistoryComponent } from "../components/options/nfc/nfc_history_component";
import { mediaTagRecord, openAppRecord, textRecord, toWire } from "../services/nfc/ndef";
import type { WireRecord } from "../services/nfc/ndef";

/** The component outside Owl: of the instance, firstRecord reads only `t`. */
const history = (): { firstRecord(records: WireRecord[]): string } => new (NfcHistoryComponent as any)();

describe("NFC history › the line naming a read", () => {
  beforeEach(() => localStorage.setItem("app_lang", "en"));

  it("names the first content, past the open-app marker", () => {
    const c = history();
    expect(c.firstRecord([toWire(openAppRecord()), toWire(textRecord("Salle 12", "fr"))])).toBe("Text · Salle 12");
  });

  it("names a media tag by its action, and an album tag by its name too", () => {
    const c = history();
    const album = '{"t":"erplibre.media","v":1,"a":"album","r":"phone","p":"","n":"Download","m":"single"}';
    expect(c.firstRecord([toWire(mediaTagRecord('{"t":"erplibre.media","v":1,"a":"next"}'))])).toBe("Media · Next");
    expect(c.firstRecord([toWire(mediaTagRecord(album))])).toBe("Media · Play an album · Download");
    expect(c.firstRecord([toWire(mediaTagRecord('{"t":"x"}'))])).toBe("Media");
  });

  it("names the marker of a card that holds nothing else", () => {
    const c = history();
    expect(c.firstRecord([toWire(openAppRecord())])).toBe("ERPLibre");
  });
});
