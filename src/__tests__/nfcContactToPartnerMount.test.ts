// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the records view on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../utils/openRecordInApp", () => ({ openRecordInApp: vi.fn(async () => {}) }));

import { mount } from "@odoo/owl";
import { NfcRecordsViewComponent } from "../components/options/nfc/nfc_records_view_component";
import { MIME_VCARD, mimeRecord, toWire } from "../services/nfc/ndef";
import { networkService } from "../services/networkService";
import { openRecordInApp } from "../utils/openRecordInApp";

const VCARD = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ana Exemple\r\nEMAIL:ana@example.org\r\nEND:VCARD\r\n";
const APP = (n: string) => ({ url: `https://${n}.example.org`, username: n, password: "pw", database: `db_${n}` });

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 30));
};

function button(host: HTMLElement, text: string): HTMLButtonElement {
  const found = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === text);
  if (!found) throw new Error(`no button "${text}" in: ${host.textContent}`);
  return found as HTMLButtonElement;
}

describe("NfcRecordsViewComponent mounted › Create the contact in Odoo", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  async function mounted(apps: object[], searchPartners = vi.fn().mockResolvedValue([])) {
    localStorage.setItem("app_lang", "en");
    vi.spyOn(networkService, "isOnline").mockResolvedValue(true);
    const syncService = { searchPartners, createPartner: vi.fn().mockResolvedValue(42) };
    const env = { syncService, appService: { getApps: vi.fn().mockResolvedValue(apps) } };
    const host = document.createElement("div");
    document.body.appendChild(host);
    await mount(NfcRecordsViewComponent as any, host, {
      props: { records: [toWire(mimeRecord(MIME_VCARD, VCARD))] },
      env,
    } as any);
    return { host, syncService };
  }

  it("lists the values to send, then creates the contact on Send to Odoo only", async () => {
    const { host, syncService } = await mounted([APP("a")]);

    button(host, "Create the contact in Odoo").click();
    await flush();

    expect(host.textContent).toContain("These values will be sent to https://a.example.org · db_a · a:");
    const listed = Array.from(host.querySelectorAll(".nfc-records__odoo dd")).map((d) => d.textContent);
    expect(listed).toEqual(["Ana Exemple", "ana@example.org"]);
    expect(syncService.searchPartners).not.toHaveBeenCalled();
    expect(syncService.createPartner).not.toHaveBeenCalled();

    button(host, "Send to Odoo").click();
    await flush();

    expect(syncService.createPartner).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Contact created");
    expect(button(host, "Create the contact in Odoo").disabled).toBe(true);
    button(host, "Open in Odoo").click();
    await flush();
    expect(vi.mocked(openRecordInApp).mock.calls.at(-1)?.[0]).toMatchObject({ model: "res.partner", resId: 42 });
  });

  it("lists the applications, then shows an existing contact and Create anyway", async () => {
    const search = vi.fn().mockResolvedValue([{ id: 7, name: "Ana E." }]);
    const { host, syncService } = await mounted([APP("a"), APP("b")], search);

    button(host, "Create the contact in Odoo").click();
    await flush();
    expect(host.textContent).toContain("In which Odoo?");
    button(host, "https://b.example.org · db_b · b").click();
    await flush();
    button(host, "Send to Odoo").click();
    await flush();

    expect(host.textContent).toContain("Existing contact: Ana E.");
    expect(syncService.createPartner).not.toHaveBeenCalled();
    button(host, "Create anyway").click();
    await flush();
    expect(syncService.createPartner).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Contact created");
  });

  it("sends nothing when the confirmation is cancelled", async () => {
    const { host, syncService } = await mounted([APP("a")]);

    button(host, "Create the contact in Odoo").click();
    await flush();
    button(host, "Cancel").click();
    await flush();

    expect(host.textContent).not.toContain("These values will be sent");
    expect(syncService.searchPartners).not.toHaveBeenCalled();
    expect(syncService.createPartner).not.toHaveBeenCalled();
  });
});
