import { describe, expect, it } from "vitest";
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
