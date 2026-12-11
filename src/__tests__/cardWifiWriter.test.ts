import { beforeAll, describe, expect, it } from "vitest";
import { registerBuiltinWriters } from "../components/options/nfc/writers/builtin";
import type { WifiConfig } from "../services/card/content";
import { contentOfRecord, toNdef } from "../services/card/nfcEncode";
import { toQrText } from "../services/card/qrEncode";
import { wifiString } from "../services/card/wifi";
import type { WriterContext } from "../services/card/writer";
import { itemsFromRecords, measurePart } from "../services/card/writerRegistry";
import { isRawHexKey, wifiWriter } from "../services/card/writers/wifi";
import type { WifiDraft } from "../services/card/writers/wifi";
import { decodeRecord, fromWire, textRecord, toWire } from "../services/nfc/ndef";

const t = (key: string) => key;
const ctx = { locale: "fr", medium: "qr" } as unknown as WriterContext;

const NET: WifiConfig = { ssid: "Atelier-Exemple", security: "wpa", password: "motdepasse1", hidden: false };

describe("Wi-Fi writer", () => {
  beforeAll(() => registerBuiltinWriters());

  it("declares its place, media and reach", () => {
    expect(wifiWriter).toMatchObject({
      id: "wifi",
      labelKey: "nfc.writer.wifi.label",
      hintKey: "nfc.writer.wifi.hint",
      order: 65,
      media: ["nfc", "qr"],
    });
    expect(wifiWriter.available(ctx)).toBe(true);
    expect(wifiWriter.newDraft(ctx)).toEqual({ ssid: "", security: "wpa", password: "", hidden: false });
    expect(wifiWriter.offersOpenApp({ ...NET })).toBe(false);
    expect(wifiWriter.reach({ ...NET }, "nfc")).toBe("nfc_app");
    expect(wifiWriter.reach({ ...NET }, "qr")).toBe("anywhere");
    expect(wifiWriter.title({ ...NET }, t)).toBe("Atelier-Exemple");
  });

  it("composes, refuses a blank SSID and a missing password", () => {
    expect(wifiWriter.compose({ ...NET, ssid: "  Atelier-Exemple " })).toEqual({
      ok: true,
      contents: [{ kind: "wifi", wifi: NET }],
    });
    expect(wifiWriter.compose({ ...NET, ssid: "  " })).toEqual({ ok: false, error: "missing_ssid" });
    expect(wifiWriter.compose({ ...NET, password: "" })).toEqual({ ok: false, error: "missing_password" });
    expect(wifiWriter.compose({ ...NET, security: "sae", password: "" })).toEqual({ ok: false, error: "missing_password" });
    expect(wifiWriter.compose({ ...NET, security: "open", password: "" })).toEqual({
      ok: true,
      contents: [{ kind: "wifi", wifi: { ...NET, security: "open", password: "" } }],
    });
    expect(wifiWriter.compose({ ...NET, security: "open" })).toEqual({
      ok: true,
      contents: [{ kind: "wifi", wifi: { ...NET, security: "open", password: "" } }],
    });
  });

  it("parts: no password part on an open network; hidden toggles", () => {
    const draft: WifiDraft = { ...NET };
    const parts = wifiWriter.parts(draft, t);
    expect(parts.map((p) => p.key)).toEqual(["ssid", "password", "hidden"]);
    expect(parts[0]).toMatchObject({ label: "nfc.part.ssid", detail: "Atelier-Exemple", on: true, fixed: true });
    expect(parts[1]).toMatchObject({ label: "nfc.part.password", detail: "••••••", on: true, fixed: true });
    expect(JSON.stringify(parts)).not.toContain("motdepasse1");
    expect(parts[2]).toMatchObject({ label: "nfc.part.hidden", on: false });
    expect(parts[2].fixed).toBeFalsy();
    expect(wifiWriter.parts({ ...NET, security: "open" }, t).map((p) => p.key)).toEqual(["ssid", "hidden"]);

    wifiWriter.setPart(draft, "hidden", true);
    expect(draft.hidden).toBe(true);
    const on = wifiWriter.compose(draft);
    expect(on.ok && on.contents[0].kind === "wifi" && on.contents[0].wifi.hidden).toBe(true);
    wifiWriter.setPart(draft, "hidden", false);
    expect(draft.hidden).toBe(false);
    wifiWriter.setPart(draft, "ssid", false);
    expect(draft.ssid).toBe("Atelier-Exemple");
  });

  it("measures the hidden flag in both media", () => {
    const draft: WifiDraft = { ...NET };
    // "H:false" → "H:true": one byte less.
    expect(measurePart(wifiWriter, draft, "hidden", "qr")).toBe(-1);
    expect(measurePart(wifiWriter, draft, "hidden", "nfc")).toBe(-1);
    expect(draft.hidden).toBe(false);
  });

  it("contentOfRecord reads a WIFI text record as wifi", () => {
    expect(contentOfRecord(toWire(textRecord(wifiString(NET), "")))).toEqual({ kind: "wifi", wifi: NET });
    const open = { ...NET, security: "open" as const, password: "", hidden: true };
    expect(contentOfRecord(toWire(textRecord(wifiString(open), "fr")))).toEqual({ kind: "wifi", wifi: open });
    const enterprise = "WIFI:T:WPA2-EAP;S:Atelier-Exemple;E:PEAP;P:motdepasse1;;";
    expect(contentOfRecord(toWire(textRecord(enterprise, "")))).toEqual({ kind: "text", text: enterprise, lang: "" });
    const emptySsid = "WIFI:T:WPA;S:;P:motdepasse1;;";
    expect(contentOfRecord(toWire(textRecord(emptySsid, "")))).toEqual({ kind: "text", text: emptySsid, lang: "" });
  });

  it("recognize reads a NFC WIFI record back to the draft", () => {
    const records = [toWire(toNdef({ kind: "wifi", wifi: NET }))];
    expect(itemsFromRecords(records).items[0]).toEqual({ writerId: "wifi", draft: NET });
    expect(wifiWriter.recognize?.({ kind: "text", text: "Bonjour", lang: "fr" })).toBeNull();
    const c = { kind: "wifi" as const, wifi: { ...NET } };
    const draft = wifiWriter.recognize?.(c);
    expect(draft).toEqual(NET);
    expect(draft).not.toBe(c.wifi);
  });

  it("a masked WIFI text reloads as a draft that cannot compose", () => {
    const masked = [toWire(textRecord("WIFI:T:WPA;S:Atelier-Exemple;P:;H:false;;", ""))];
    const [item] = itemsFromRecords(masked).items;
    expect(item).toEqual({ writerId: "wifi", draft: { ...NET, password: "" } });
    expect(wifiWriter.compose(item.draft as WifiDraft)).toEqual({ ok: false, error: "missing_password" });
  });

  it("on NFC the record is text WIFI with empty language", () => {
    const composed = wifiWriter.compose({ ...NET });
    if (!composed.ok) throw new Error("not composed");
    expect(decodeRecord(fromWire(toWire(toNdef(composed.contents[0]))))).toEqual({
      kind: "text",
      lang: "",
      text: wifiString(NET),
    });
    expect(toQrText(composed.contents)).toEqual({ ok: true, text: "WIFI:T:WPA;S:Atelier-Exemple;P:motdepasse1;H:false;;" });
  });

  it("names a 64-hex-digit WPA key, which a reader takes as a too long passphrase", () => {
    const hex = "0123456789abcdef".repeat(4);
    expect(isRawHexKey({ ...NET, password: hex })).toBe(true);
    expect(isRawHexKey({ ...NET, password: hex.toUpperCase() })).toBe(true);
    expect(isRawHexKey({ ...NET, password: hex.slice(1) })).toBe(false);
    expect(isRawHexKey({ ...NET, password: hex.slice(0, 62) + "zz" })).toBe(false);
    expect(isRawHexKey({ ...NET, security: "sae", password: hex })).toBe(false);
    expect(isRawHexKey({ ...NET, security: "open", password: hex })).toBe(false);
    expect(isRawHexKey({ ...NET })).toBe(false);
  });
});
