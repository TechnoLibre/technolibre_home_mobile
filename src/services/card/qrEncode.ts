// Card contents -> the text of a QR code. Pure: no DOM, no Capacitor.

import type { CardContent } from "./content";
import { wifiString } from "./wifi";

/**
 * The text of the QR code carrying `contents`, which must hold exactly one
 * content (`too_many` otherwise): a vCard, JSON envelope, text or media
 * tag as its text, a URI as is, a Wi-Fi network as its `WIFI:` string. An
 * `ndef` content is `not_for_qr`.
 */
export function toQrText(
  contents: CardContent[],
): { ok: true; text: string } | { ok: false; error: "too_many" | "not_for_qr" } {
  if (contents.length !== 1) return { ok: false, error: "too_many" };
  const c = contents[0];
  switch (c.kind) {
    case "vcard":
    case "json":
    case "text":
    case "media":
      return { ok: true, text: c.text };
    case "uri":
      return { ok: true, text: c.uri };
    case "wifi":
      return { ok: true, text: wifiString(c.wifi) };
    case "ndef":
      return { ok: false, error: "not_for_qr" };
    default:
      // An unknown kind, such as one read from storage, has no QR text.
      throw new Error(`no QR text for a ${(c as { kind: string }).kind} content`);
  }
}
