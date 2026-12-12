import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NfcGaugeComponent } from "../components/options/nfc/nfc_gauge_component";
import { translations as en } from "../i18n/en";
import { qrGaugeOf } from "../services/card/qrCapacity";
import { gaugeOf } from "../services/nfc/gauge";
import { messageSize, textRecord } from "../services/nfc/ndef";
import type { NfcWireTag } from "../plugins/nfcPlugin";

// One text record of 193 characters: 7 bytes of header and language, 200 in all.
const MESSAGE = [textRecord("x".repeat(193), "en")];

const TAG: NfcWireTag = {
  uid: "04:11:22:33:44:55:66",
  techs: ["NfcA", "Ndef"],
  chip: "NTAG213",
  ndef: true,
  maxSize: 137,
  usedSize: 0,
  writable: true,
  canMakeReadOnly: true,
  ndefFormatable: false,
  records: [],
};

describe("chip gauge", () => {
  it("fits chips by reference capacity before any card", () => {
    expect(messageSize(MESSAGE)).toBe(200);
    expect(gaugeOf(MESSAGE, null)).toEqual({
      size: 200,
      maxSize: 504,
      known: false,
      fits: true,
      chips: [
        { chip: "NTAG213", capacity: 144, fits: false },
        { chip: "NTAG215", capacity: 504, fits: true },
        { chip: "NTAG216", capacity: 888, fits: true },
      ],
    });
  });

  it("blocks against the card read", () => {
    expect(gaugeOf(MESSAGE, TAG)).toMatchObject({ size: 200, known: true, fits: false, maxSize: 137 });
  });

  it("keeps the reference capacity for a card without NDEF room", () => {
    expect(gaugeOf(MESSAGE, { ...TAG, ndef: false, maxSize: 0 })).toMatchObject({
      known: false,
      fits: true,
      maxSize: 504,
    });
  });
});

/** The gauge component, not mounted, with `props`: its getters build what it shows. */
function gaugeView(props: Record<string, unknown>) {
  const c = new (NfcGaugeComponent as any)();
  c.props = props;
  return c;
}

describe("gauge component", () => {
  beforeEach(() => vi.stubGlobal("localStorage", { getItem: () => "en", setItem: () => undefined }));
  afterEach(() => vi.unstubAllGlobals());

  it("shows QR tiers in QR", async () => {
    const c = gaugeView({ gauge: qrGaugeOf("a".repeat(300)), medium: "qr", largest: "Text" });
    expect(c.tierRows).toEqual([
      { chip: "v10", label: en["qr.gauge.v10"], capacity: 213, fits: false },
      { chip: "v15", label: en["qr.gauge.v15"], capacity: 412, fits: true },
      { chip: "v20", label: en["qr.gauge.v20"], capacity: 666, fits: true },
      { chip: "v25", label: en["qr.gauge.v25"], capacity: 997, fits: true },
    ]);
    expect(c.sizeLine).toBe("300 / 997 bytes");
    expect(c.fitLine).toBe("");
    expect(c.largestLine).toBe(en["nfc.gauge.largest"].replace("{part}", "Text"));
  });

  it("refuses a QR text over 997 bytes", () => {
    const c = gaugeView({ gauge: qrGaugeOf("a".repeat(998)), medium: "qr", largest: "Text" });
    expect(c.tierRows.every((row: { fits: boolean }) => !row.fits)).toBe(true);
    expect(c.fitLine).toBe(en["qr.gauge.too_big"]);
    expect(c.largestLine).toBe(en["nfc.gauge.largest"].replace("{part}", "Text"));
  });

  it("keeps the chip lines in NFC", () => {
    const c = gaugeView({ gauge: gaugeOf(MESSAGE, null) });
    expect(c.tierRows).toEqual([]);
    expect(c.fitLine).toBe(en["nfc.gauge.fits_from"].replace("{chip}", "NTAG215").replace("{smaller}", "NTAG213").replace("{capacity}", "144"));
  });
});
