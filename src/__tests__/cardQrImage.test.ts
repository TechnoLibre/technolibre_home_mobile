import { describe, expect, it, vi } from "vitest";
import QRCode from "qrcode";
import { QR_MAX_VERSION, renderQr } from "../services/card/qrImage";

// Node resolves the Node entry of qrcode (a PNG encoder of its own); the app bundle takes
// its browser entry (canvas). Both share the version check and the data URL.
describe("renderQr", () => {
  it("renders 997 bytes at version 25 and refuses 998", async () => {
    const ok = await renderQr("a".repeat(997));
    expect(ok).toMatchObject({ ok: true, version: 25 });
    expect((ok as { dataUrl: string }).dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(await renderQr("a".repeat(998))).toEqual({ ok: false, error: "too_dense" });
  });

  it("counts multi-byte characters as their UTF-8 bytes", async () => {
    expect(await renderQr("é".repeat(498) + "a")).toMatchObject({ ok: true, version: 25 });
    expect(await renderQr("é".repeat(499))).toEqual({ ok: false, error: "too_dense" });
  });

  it("draws the version the guard checked", async () => {
    const spy = vi.spyOn(QRCode, "toDataURL");
    try {
      const r = await renderQr("a".repeat(997));
      expect(r).toMatchObject({ ok: true, version: 25 });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][1]).toMatchObject({ version: 25, errorCorrectionLevel: "M" });
    } finally {
      spy.mockRestore();
    }
  });

  it("renders a short text in a small version at level M", async () => {
    const r = await renderQr("https://example.org");
    expect(r).toMatchObject({ ok: true, version: 2 });
    expect(QR_MAX_VERSION).toBe(25);
    expect(QRCode.create("https://example.org", { errorCorrectionLevel: "M" }).errorCorrectionLevel.bit).toBe(0);
  });
});
