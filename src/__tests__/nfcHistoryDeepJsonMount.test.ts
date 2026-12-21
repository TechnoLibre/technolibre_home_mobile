// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the history on the real Owl,
// where an error thrown while rendering destroys the root component.
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));

import { mount } from "@odoo/owl";
import { NfcHistoryComponent } from "../components/options/nfc/nfc_history_component";
import { MIME_ERPLIBRE_JSON, mimeRecord, textRecord, toWire } from "../services/nfc/ndef";
import { NfcStore } from "../services/nfc/nfcStore";
import type { NfcRead } from "../services/nfc/nfcStore";
import { getNfcSettings } from "../services/nfc/nfcSettings";

const DEEP = `{"type":"x","version":1,"data":${"[".repeat(4200)}${"]".repeat(4200)}}`;
const BADGE = JSON.stringify({ type: "erplibre.badge", version: 1, data: { room: 12 } });

const READS: NfcRead[] = [
  {
    id: "deep",
    readAt: "2026-01-02T10:00:00.000Z",
    uid: "04:0B:0C:0D:0E:0F:10",
    chip: "NTAG215",
    records: [toWire(mimeRecord(MIME_ERPLIBRE_JSON, DEEP)), toWire(textRecord("Salle 12", "fr"))],
    medium: "nfc",
    origin: "read",
    masked: false,
  },
  {
    id: "badge",
    readAt: "2026-01-01T10:00:00.000Z",
    uid: "",
    chip: "NTAG213",
    records: [toWire(mimeRecord(MIME_ERPLIBRE_JSON, BADGE))],
    medium: "nfc",
    origin: "read",
    masked: false,
  },
];

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 30));
};

describe("NfcHistoryComponent mounted › a read nested about 4200 levels deep", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  async function mounted(reads: NfcRead[] = READS): Promise<HTMLElement> {
    localStorage.setItem("app_lang", "en");
    vi.spyOn(NfcStore.prototype, "listReads").mockResolvedValue(reads);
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
    return host;
  }

  it("lists the read beside the others, then opens it with its other record", async () => {
    const host = await mounted();
    const entries = Array.from(host.querySelectorAll<HTMLButtonElement>(".nfc-history__entry"));
    expect(entries.map((e) => e.querySelector(".nfc-history__first")?.textContent)).toEqual([
      "ERPLibre JSON",
      "ERPLibre JSON · erplibre.badge",
    ]);

    entries[0].click();
    await flush();
    expect(host.querySelector(".nfc-records__error")?.textContent).toBe("Invalid JSON");
    expect(host.textContent).toContain("Salle 12");
    expect(host.textContent).toContain("Delete");
  });

  it("names a record that cannot be decoded unreadable, not invalid JSON", async () => {
    const broken = { tnf: 2, type: "@@@", id: "", payload: "@@@" };
    const host = await mounted([{ ...READS[0], id: "broken", records: [broken, toWire(textRecord("Salle 12", "fr"))] }]);
    const entry = host.querySelector<HTMLButtonElement>(".nfc-history__entry");
    expect(entry?.querySelector(".nfc-history__first")?.textContent).toBe("Unreadable record");

    entry?.click();
    await flush();
    expect(host.querySelector(".nfc-records__kind")?.textContent).toBe("Unreadable record");
    expect(host.textContent).not.toContain("Invalid JSON");
    expect(host.textContent).toContain("Salle 12");
  });
});
