// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the received screen
// and the notice on the real Owl.
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { App, EventBus } from "@odoo/owl";
import { Events } from "../constants/events";
import { NfcReceivedComponent } from "../components/options/nfc/nfc_received_component";
import { NfcReceivedNoticeComponent } from "../components/options/nfc/nfc_received_notice_component";
import { openAppRecord, textRecord, toWire } from "../services/nfc/ndef";
import { setPendingReceived, takePendingReceived } from "../services/nfc/received";

const RECORD = toWire(textRecord("Salle 12", "fr"));

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 30));
};

// Each mounted app, destroyed after its test so no received screen keeps
// watching the pending records.
let apps: App[] = [];

async function mountIn(component: unknown, env: object): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const app = new App(component as any, { env } as any);
  apps.push(app);
  await app.mount(host);
  return host;
}

function button(host: HTMLElement, text: string): HTMLButtonElement {
  const found = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === text);
  if (!found) throw new Error(`no button "${text}" in: ${host.textContent}`);
  return found as HTMLButtonElement;
}

describe("NFC › received content, mounted", () => {
  beforeEach(() => {
    localStorage.setItem("app_lang", "en");
    takePendingReceived();
  });

  afterEach(() => {
    for (const app of apps) app.destroy();
    apps = [];
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("the received screen marks the records unverified, above them", async () => {
    setPendingReceived([RECORD]);
    const host = await mountIn(NfcReceivedComponent, { databaseService: {}, eventBus: new EventBus() });

    const banner = host.querySelector(".nfc-received__unverified");
    expect(banner?.textContent).toBe("Content received from a card or another app: not verified.");
    expect(banner!.compareDocumentPosition(host.querySelector(".nfc-records")!)
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("the received screen says it in French", async () => {
    localStorage.setItem("app_lang", "fr");
    setPendingReceived([RECORD]);
    const host = await mountIn(NfcReceivedComponent, { databaseService: {}, eventBus: new EventBus() });

    expect(host.querySelector(".nfc-received__unverified")?.textContent).toBe(
      "Contenu reçu d'une carte ou d'une autre app : non vérifié.",
    );
  });

  it("the received screen names the open-app marker ERPLibre, with no action, before the content", async () => {
    setPendingReceived([toWire(openAppRecord()), RECORD]);
    const host = await mountIn(NfcReceivedComponent, { databaseService: {}, eventBus: new EventBus() });

    const items = host.querySelectorAll(".nfc-records__item");
    expect(items).toHaveLength(2);
    expect(items[0].querySelector(".nfc-records__kind")?.textContent).toBe("ERPLibre");
    expect(items[0].querySelector(".nfc-records__text")?.textContent).toBe("Opens ERPLibre on touch.");
    expect(items[0].querySelector("button")).toBeNull();
    expect(items[1].textContent).toContain("Salle 12");
  });

  it("the received screen shows no banner without records", async () => {
    const host = await mountIn(NfcReceivedComponent, { databaseService: {}, eventBus: new EventBus() });

    expect(host.querySelector(".nfc-received__unverified")).toBeNull();
  });

  it("the notice shows on a waiting card and opens the received screen on a tap", async () => {
    const eventBus = new EventBus();
    const routes: string[] = [];
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (e: any) => routes.push(e.detail.url));
    const host = await mountIn(NfcReceivedNoticeComponent, { eventBus });
    expect(host.querySelector(".nfc-notice")).toBeNull();

    setPendingReceived([RECORD]);
    eventBus.trigger(Events.NFC_RECEIVED_WAITING);
    await flush();
    expect(host.querySelector(".nfc-notice__text")?.textContent).toBe("NFC content received, not verified.");

    button(host, "Open").click();
    await flush();
    expect(routes).toEqual(["/nfc/received"]);
    expect(host.querySelector(".nfc-notice")).toBeNull();
    expect(takePendingReceived()).toEqual([RECORD]);
  });

  it("closing the notice drops the waiting records and routes nowhere", async () => {
    const eventBus = new EventBus();
    const routes: string[] = [];
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (e: any) => routes.push(e.detail.url));
    const host = await mountIn(NfcReceivedNoticeComponent, { eventBus });

    setPendingReceived([RECORD]);
    eventBus.trigger(Events.NFC_RECEIVED_WAITING);
    await flush();
    (host.querySelector(".nfc-notice__close") as HTMLButtonElement).click();
    await flush();

    expect(host.querySelector(".nfc-notice")).toBeNull();
    expect(routes).toEqual([]);
    expect(takePendingReceived()).toBeNull();
  });
});
