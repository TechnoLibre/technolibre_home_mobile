// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the history on the real Owl.
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { mount } from "@odoo/owl";
import { NfcHistoryComponent } from "../components/options/nfc/nfc_history_component";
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

  async function opened(entry: NfcRead): Promise<HTMLElement> {
    localStorage.setItem("app_lang", "en");
    vi.spyOn(NfcStore.prototype, "listReads").mockResolvedValue([entry]);
    const host = document.createElement("div");
    document.body.appendChild(host);
    await mount(NfcHistoryComponent as any, host, {
      props: {
        settings: getNfcSettings(),
        busy: false,
        revision: 0,
        onCopy: vi.fn(),
        onTemplateSaved: vi.fn(),
      },
      env: { databaseService: {} },
    } as any);
    await flush();
    host.querySelector<HTMLButtonElement>(".nfc-history__entry")?.click();
    await flush();
    return host;
  }

  const buttons = (host: HTMLElement) => Array.from(host.querySelectorAll(".nfc-history > .nfc__actions button")).map((b) => b.textContent);

  it("a masked row offers no copy and no template", async () => {
    const host = await opened(read("m", "WIFI:T:WPA;S:Atelier-Exemple;P:;;", true));
    expect(buttons(host)).not.toContain(en["nfc.copy.start"]);
    expect(buttons(host)).not.toContain(en["nfc.template.save"]);
    expect(buttons(host)).toEqual([en["nfc.history.delete"], en["nfc.history.back"]]);
    expect(host.textContent).toContain(en["card.history.masked"]);
  });

  it("a row not masked keeps copy and template, without the notice", async () => {
    const host = await opened(read("p", "WIFI:T:WPA;S:Atelier-Exemple;P:;;", false));
    expect(buttons(host)).toContain(en["nfc.copy.start"]);
    expect(buttons(host)).toContain(en["nfc.template.save"]);
    expect(host.textContent).not.toContain(en["card.history.masked"]);
  });
});
