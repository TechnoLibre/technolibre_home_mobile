// What the write wizard asks of the medium it writes to: how contents are
// emitted, measured, gauged and allowed out. Pure: no DOM, no Capacitor.

import type { NfcWireTag } from "../../plugins/nfcPlugin";
import { gaugeOf } from "../nfc/gauge";
import type { Gauge } from "../nfc/gauge";
import { messageSize, openAppRecord } from "../nfc/ndef";
import type { NdefRecord } from "../nfc/ndef";
import type { CardContent, Medium } from "./content";
import { toNdef } from "./nfcEncode";
import { qrGaugeOf, utf8Length } from "./qrCapacity";
import { toQrText } from "./qrEncode";
import type { Translate, WriterReach } from "./writer";

/**
 * Contents emitted on a medium. `records` are the NDEF records that history
 * and templates keep; `text` is the QR text, null in NFC.
 */
export type Emitted =
  | { ok: true; records: NdefRecord[]; text: string | null }
  | { ok: false; error: "too_many" | "not_for_qr" };

export interface MediumAdapter {
  medium: Medium;
  /** `openApp` puts the open-app marker first in NFC; QR ignores it. */
  emit(contents: CardContent[], openApp: boolean): Emitted;
  /** Bytes the medium carries: the NDEF message, or the UTF-8 QR text. */
  size(e: Emitted & { ok: true }): number;
  gauge(e: Emitted & { ok: true }, lastTag: NfcWireTag | null): Gauge;
  /** False when the gauge says the contents cannot go out. */
  canEmit(g: Gauge): boolean;
}

/** NFC: the NDEF records of the contents behind the optional marker, refused only by a known card too small. */
export const nfcAdapter: MediumAdapter = {
  medium: "nfc",
  emit: (contents, openApp) => ({
    ok: true,
    records: [...(openApp ? [openAppRecord()] : []), ...contents.map(toNdef)],
    text: null,
  }),
  size: (e) => messageSize(e.records),
  gauge: (e, lastTag) => gaugeOf(e.records, lastTag),
  canEmit: (g) => !(g.known && !g.fits),
};

/** QR: one content as its QR text, with its NDEF record kept; refused past the largest QR version. */
export const qrAdapter: MediumAdapter = {
  medium: "qr",
  emit(contents) {
    const qr = toQrText(contents);
    if (!qr.ok) return qr;
    return { ok: true, records: contents.map(toNdef), text: qr.text };
  },
  size: (e) => utf8Length(e.text ?? ""),
  gauge: (e) => qrGaugeOf(e.text ?? ""),
  canEmit: (g) => g.fits,
};

export function adapterFor(m: Medium): MediumAdapter {
  return m === "qr" ? qrAdapter : nfcAdapter;
}

/** The line naming who reads a QR code of reach `reach`; null for a reach a QR code does not have. */
export function qrReachText(reach: WriterReach | null, t: Translate): string | null {
  switch (reach) {
    case "anywhere":
      return t("qr.reach.anywhere");
    case "erplibre":
      return t("qr.reach.erplibre");
    default:
      return null;
  }
}
