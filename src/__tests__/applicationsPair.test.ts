import { describe, it, expect } from "vitest";

import { scanErrorText } from "../components/applications/pair/applications_pair_component";
import { QrScanPermissionError, QrScanUnavailableError } from "../plugins/qrScanPlugin";
import { ServerUnavailableError } from "../services/pairing/pairingTypes";
import { translations as fr } from "../i18n/fr";

describe("scanErrorText", () => {
  it("a refused camera asks to scan again and allow it", () => {
    expect(scanErrorText(new QrScanPermissionError(false))).toBe(fr["pairing.scan.camera_denied"]);
  });

  it("a camera Android no longer asks for points to the app settings", () => {
    expect(scanErrorText(new QrScanPermissionError(true))).toBe(fr["pairing.scan.camera_blocked"]);
  });

  it("a scanner that cannot run offers the pasted link", () => {
    expect(scanErrorText(new QrScanUnavailableError("no camera")))
      .toBe(fr["pairing.scan.unavailable"]);
  });

  it("anything else reads as a pairing failure", () => {
    expect(scanErrorText(new ServerUnavailableError())).toBe(fr["pairing.error.unreachable"]);
  });
});
