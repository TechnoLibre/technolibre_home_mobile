// What a card says, apart from the medium that carries it: writers compose
// these contents, and each medium encodes them (NFC through nfcEncode.ts).
// Types only.

import type { WireRecord } from "../nfc/ndef";

/** The two media a card content is written to. */
export type Medium = "nfc" | "qr";

/** A Wi-Fi network as a `WIFI:` string describes it. */
export interface WifiConfig {
  ssid: string;
  security: "wpa" | "sae" | "wep" | "open";
  password: string;
  hidden: boolean;
}

/**
 * One content of a card. `vcard` holds the vCard text, `json` the compact
 * ERPLibre envelope, `text` a text whose `lang` only NDEF writes, `media`
 * the text of a media tag (mediaTag.ts); `ndef` is a record kept byte for
 * byte, which only NFC carries.
 */
export type CardContent =
  | { kind: "vcard"; text: string }
  | { kind: "text"; text: string; lang: string }
  | { kind: "uri"; uri: string }
  | { kind: "json"; text: string }
  | { kind: "wifi"; wifi: WifiConfig }
  | { kind: "media"; text: string }
  | { kind: "ndef"; record: WireRecord };
