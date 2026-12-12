// QR text -> PNG image, through the qrcode library: its browser entry draws
// on a canvas in the app. No Capacitor.

import QRCode from "qrcode";

/** The largest QR version made: 117 × 117 modules, which phone cameras still read. */
export const QR_MAX_VERSION = 25;

const LEVEL = "M";

/**
 * The PNG of `text` as a data URL, 1024 pixels wide with a 4-module quiet
 * zone, black on white, at error correction M, and the version the library
 * picked, which is the version drawn. A text that needs a version above
 * QR_MAX_VERSION, or more than any version holds (the library throws), is
 * `too_dense`.
 */
export async function renderQr(
  text: string,
): Promise<{ ok: true; dataUrl: string; version: number } | { ok: false; error: "too_dense" }> {
  let version: number;
  try {
    version = QRCode.create(text, { errorCorrectionLevel: LEVEL }).version;
  } catch {
    return { ok: false, error: "too_dense" };
  }
  if (version > QR_MAX_VERSION) return { ok: false, error: "too_dense" };
  const dataUrl = await QRCode.toDataURL(text, {
    version,
    errorCorrectionLevel: LEVEL,
    margin: 4,
    width: 1024,
    color: { dark: "#000", light: "#fff" },
  });
  return { ok: true, dataUrl, version };
}
