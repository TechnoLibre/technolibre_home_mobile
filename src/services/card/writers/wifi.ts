// Wi-Fi writer: one network, a `WIFI:` text record on a card and the same
// string in a QR code. Pure.

import type { WifiConfig } from "../content";
import type { WriterLogic, WriterPart } from "../writer";

export type WifiDraft = WifiConfig;

/** A WPA key typed as its 64 hex digits rather than as a passphrase. */
const RAW_HEX_KEY = /^[0-9a-f]{64}$/i;

/**
 * True for a WPA network whose password is 64 hex digits, the raw form of
 * a WPA key. wifiString quotes it, so a reader takes it as a passphrase,
 * which WPA limits to 63 characters: the editor warns, and still writes it.
 */
export function isRawHexKey(draft: WifiDraft): boolean {
  return draft.security === "wpa" && RAW_HEX_KEY.test(draft.password);
}

export const wifiWriter: WriterLogic<WifiDraft> = {
  id: "wifi",
  labelKey: "nfc.writer.wifi.label",
  hintKey: "nfc.writer.wifi.hint",
  icon: "M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01",
  tint: "#e7f3fb",
  ink: "#155e8a",
  order: 65,
  media: ["nfc", "qr"],
  available: () => true,
  newDraft: () => ({ ssid: "", security: "wpa", password: "", hidden: false }),
  compose(draft) {
    const ssid = draft.ssid.trim();
    if (!ssid) return { ok: false, error: "missing_ssid" };
    if (draft.security !== "open" && draft.password === "") return { ok: false, error: "missing_password" };
    // An open network carries no password, even one typed before the switch.
    const password = draft.security === "open" ? "" : draft.password;
    return { ok: true, contents: [{ kind: "wifi", wifi: { ...draft, ssid, password } }] };
  },
  // The password part shows a fixed mask, never the password; an open
  // network has none.
  parts(draft, t) {
    const parts: WriterPart[] = [{ key: "ssid", label: t("nfc.part.ssid"), detail: draft.ssid.trim(), on: true, fixed: true }];
    if (draft.security !== "open") {
      parts.push({ key: "password", label: t("nfc.part.password"), detail: "••••••", on: true, fixed: true });
    }
    return [...parts, { key: "hidden", label: t("nfc.part.hidden"), on: draft.hidden }];
  },
  setPart(draft, key, on) {
    if (key === "hidden") draft.hidden = on;
  },
  title: (draft) => draft.ssid.trim(),
  offersOpenApp: () => false,
  // On a card the text record needs an app that shows it, not the system;
  // any camera joins the network from a QR code.
  reach: (_draft, medium) => (medium === "nfc" ? "nfc_app" : "anywhere"),
  recognize: (c) => (c.kind === "wifi" ? { ...c.wifi } : null),
};
