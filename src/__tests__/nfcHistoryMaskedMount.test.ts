// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the history on the real Owl.
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { mount } from "@odoo/owl";
import { NfcHistoryComponent } from "../components/options/nfc/nfc_history_component";
import { Capacitor } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { translations as en } from "../i18n/en";
import { textRecord, toWire } from "../services/nfc/ndef";
import { NfcStore } from "../services/nfc/nfcStore";
import type { NfcRead } from "../services/nfc/nfcStore";
import { getNfcSettings } from "../services/nfc/nfcSettings";

const read = (id: string, text: string, masked: boolean): NfcRead => ({
  id,
  readAt: "2026-01-02T10:00:00.000Z",
  uid: "04:0B:0C:0D:0E:0F:10",
  chip: "NTAG215",
  records: [toWire(textRecord(text, ""))],
  medium: "nfc",
  origin: "read",
  masked,
});

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 30));
};

describe("NfcHistoryComponent mounted › a masked row", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  let onCopy: ReturnType<typeof vi.fn>;
  let onReemit: ReturnType<typeof vi.fn>;

  async function opened(entry: NfcRead): Promise<HTMLElement> {
    localStorage.setItem("app_lang", "en");
    onCopy = vi.fn();
    onReemit = vi.fn();
    vi.mocked(Dialog.prompt).mockClear();
    vi.spyOn(NfcStore.prototype, "listReads").mockResolvedValue([entry]);
    const host = document.createElement("div");
    document.body.appendChild(host);
    await mount(NfcHistoryComponent as any, host, {
      props: {
        settings: getNfcSettings(),
        busy: false,
        revision: 0,
        screen: "nfc",
        onCopy,
        onReemit,
        onTemplateSaved: vi.fn(),
      },
      env: { databaseService: {} },
    } as any);
    await flush();
    host.querySelector<HTMLButtonElement>(".nfc-history__entry")?.click();
    await flush();
    return host;
  }

  const button = (host: HTMLElement, label: string) =>
    Array.from(host.querySelectorAll<HTMLButtonElement>(".nfc-history > .nfc__actions button")).find((b) => b.textContent === label)!;
  const buttons = (host: HTMLElement) => Array.from(host.querySelectorAll(".nfc-history > .nfc__actions button")).map((b) => b.textContent);

  it("a masked row re-emits through the editor, never directly", async () => {
    const host = await opened(read("m", "WIFI:T:WPA;S:Atelier-Exemple;P:;;", true));
    expect(buttons(host)).toEqual([en["nfc.copy.start"], en["nfc.template.save"], en["nfc.history.delete"], en["nfc.history.back"]]);
    expect(host.textContent).toContain(en["card.history.masked"]);
    const wifi = { writerId: "wifi", draft: { ssid: "Atelier-Exemple", security: "wpa", password: "", hidden: false } };

    button(host, en["nfc.copy.start"]).click();
    await flush();
    expect(onCopy).not.toHaveBeenCalled();
    expect(onReemit).toHaveBeenLastCalledWith({ items: [wifi], masked: true }, "nfc");

    button(host, en["nfc.template.save"]).click();
    await flush();
    expect(Dialog.prompt).not.toHaveBeenCalled();
    expect(onReemit).toHaveBeenCalledTimes(2);
  });

  it("a row not masked keeps the direct copy, without the notice", async () => {
    const host = await opened(read("p", "WIFI:T:WPA;S:Atelier-Exemple;P:;;", false));
    expect(buttons(host)).toContain(en["nfc.template.save"]);
    expect(host.textContent).not.toContain(en["card.history.masked"]);
    button(host, en["nfc.copy.start"]).click();
    await flush();
    expect(onCopy).toHaveBeenCalledWith([toWire(textRecord("WIFI:T:WPA;S:Atelier-Exemple;P:;;", ""))]);
    expect(onReemit).not.toHaveBeenCalled();
  });

  /** Every button of the open row, those of its records view included, by label. */
  const anyButtons = (host: HTMLElement, label: string) =>
    Array.from(host.querySelectorAll<HTMLButtonElement>("button")).filter((b) => b.textContent?.trim() === label);

  it("an NFC row offers Generate a QR from its records, masked for a masked row", async () => {
    const host = await opened(read("g", "WIFI:T:WPA;S:Atelier-Exemple;P:;;", true));
    const [toQr] = anyButtons(host, en["card.read.to_qr"]);
    toQr.click();
    await flush();
    expect(onReemit).toHaveBeenCalledTimes(1);
    const [h, target] = onReemit.mock.calls[0];
    expect(target).toBe("qr");
    expect(h.masked).toBe(true);
    expect(h.items[0]).toMatchObject({ writerId: "wifi", draft: { ssid: "Atelier-Exemple", password: "" } });
    expect(anyButtons(host, en["card.history.to_nfc"])).toEqual([]);
  });

  it("a masked NFC row whose secret cannot be retyped offers no Generate a QR", async () => {
    const host = await opened(read("n", "WIFI:T:nopass;S:Atelier-Exemple;P:;;", true));
    expect(anyButtons(host, en["card.read.to_qr"])).toEqual([]);
  });

  it("a QR row keeps its own buttons: no Generate a QR, one On an NFC card", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    const host = await opened({ ...read("q", "https://example.org/a", false), medium: "qr" });
    expect(anyButtons(host, en["card.read.to_qr"])).toEqual([]);
    expect(anyButtons(host, en["card.history.show_qr"])).toHaveLength(1);
    expect(anyButtons(host, en["card.history.to_nfc"])).toHaveLength(1);
  });
});
