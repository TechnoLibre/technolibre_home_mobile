// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the NFC tool screen
// on the real Owl, to read the lines a serial copy shows.
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn(async () => ({ remove: vi.fn() })) } }));

import { App, EventBus } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { OptionsNfcComponent } from "../components/options/nfc/options_nfc_component";
import { NfcStore } from "../services/nfc/nfcStore";
import { textRecord, toWire } from "../services/nfc/ndef";

const RECORDS = [toWire(textRecord("Bonjour", "fr"))];
const UNVERIFIED =
  "Card written. A blank card formatted while writing cannot be read back: touch it in the tool to check it.";

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 30));
};

let apps: App[] = [];

async function mountScreen(): Promise<{ c: any; host: HTMLElement }> {
  localStorage.setItem("app_lang", "en");
  (Capacitor as any).isNativePlatform = () => true;
  __setPluginMock("NfcPlugin", {
    getStatus: vi.fn().mockResolvedValue({ supported: true, enabled: true }),
    startSession: vi.fn().mockResolvedValue(undefined),
    stopSession: vi.fn().mockResolvedValue(undefined),
    armWrite: vi.fn().mockResolvedValue(undefined),
    disarm: vi.fn().mockResolvedValue(undefined),
    addListener: vi.fn(async () => ({ remove: vi.fn() })),
    takeLaunchIntent: vi.fn().mockResolvedValue({}),
  });
  vi.spyOn(NfcStore.prototype, "listReads").mockResolvedValue([]);
  vi.spyOn(NfcStore.prototype, "listTemplates").mockResolvedValue([]);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const env = { databaseService: {}, eventBus: new EventBus(), appService: { getApps: vi.fn(async () => []) } };
  const app = new App(OptionsNfcComponent as any, { env } as any);
  apps.push(app);
  const c = await app.mount(host);
  return { c, host };
}

function lines(host: HTMLElement): (string | null)[] {
  return Array.from(host.querySelectorAll(".nfc__ready, .nfc__message")).map((e) => e.textContent);
}

describe("NFC tool screen › serial copy without the approach overlay, mounted", () => {
  afterEach(() => {
    for (const app of apps) app.destroy();
    apps = [];
    __clearPluginMocks();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("counts a card not read back and does not call it checked", async () => {
    const { c, host } = await mountScreen();
    await c.startCopy(RECORDS);
    await c.onWritten({ action: "write", uid: "04:AA", verified: false });
    await flush();

    expect(lines(host)).toEqual([
      "Approach a card to copy to; then the next one…",
      "Cards copied: 1",
      "Cards not read back: 1",
      UNVERIFIED,
    ]);
  });

  it("shows no unverified line while every card was read back", async () => {
    const { c, host } = await mountScreen();
    await c.startCopy(RECORDS);
    await c.onWritten({ action: "write", uid: "04:AA", verified: true });
    await flush();

    expect(lines(host)).toEqual([
      "Approach a card to copy to; then the next one…",
      "Cards copied: 1",
      "Card written and checked.",
    ]);
  });
});
