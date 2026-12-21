// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts both screens on the real Owl.
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("@capacitor/camera", () => ({
  Camera: { chooseFromGallery: vi.fn() },
  MediaTypeSelection: { Photo: 0, Video: 1, All: 2 },
}));
// @capacitor/app has no alias in vitest.config.ts; the screens only need its listeners.
vi.mock("@capacitor/app", () => ({
  App: { addListener: vi.fn(async () => ({ remove: vi.fn() })) },
}));
// Only cardQrImage.test.ts runs the qrcode library; here the PNG is fixed.
const PNG = "data:image/png;base64,iVBORw0KGgo=";
vi.mock("../services/card/qrImage", () => ({
  QR_MAX_VERSION: 25,
  renderQr: vi.fn(async () => ({ ok: true, dataUrl: PNG, version: 3 })),
}));

import { App as OwlApp, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { OptionsNfcComponent } from "../components/options/nfc/options_nfc_component";
import { OptionsQrComponent } from "../components/options/qr/options_qr_component";
import { Events } from "../constants/events";
import { translations as en } from "../i18n/en";
import { putHandoff, takeHandoff } from "../services/card/handoff";
import type { CardHandoff } from "../services/card/handoff";
import { qrRecords } from "../services/card/qrDecode";
import { MASK } from "../services/card/secrets";
import { DatabaseService } from "../services/databaseService";
import { textRecord, toWire } from "../services/nfc/ndef";
import type { WireRecord } from "../services/nfc/ndef";
import { NfcStore } from "../services/nfc/nfcStore";

// Two rounds: a history loads from the database, then renders on the next frame.
const flush = async () => {
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 30; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 30));
  }
};

const labels = (root: ParentNode) => Array.from(root.querySelectorAll("button")).map((b) => b.textContent?.trim());

function button(root: ParentNode, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === label);
  if (!found) throw new Error(`no button « ${label} » among ${labels(root).join(", ")}`);
  return found;
}

function tile(root: ParentNode, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>(".nfc-tile")).find(
    (b) => b.querySelector(".nfc-tile__label")?.textContent === label,
  );
  if (!found) throw new Error(`no tile « ${label} »`);
  return found;
}

function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const rows = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLButtonElement>(".nfc-history__entry"));

const LINK = { writerId: "link", draft: { url: "https://example.org/a" } };
const TO_QR = en["nfc.write.to_qr"];
const TO_NFC = en["qr.output.to_nfc"];

describe("Shortcuts between the NFC and QR screens", () => {
  let db: DatabaseService;
  let store: NfcStore;
  let navigations: string[];
  let eventBus: EventTarget;

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem("app_lang", "en");
    db = new DatabaseService();
    await db.initialize();
    await db.createNfcTables();
    await db.addCardMediumColumns();
    store = new NfcStore(db);
    vi.mocked(Dialog.confirm).mockReset().mockResolvedValue({ value: true });
    navigations = [];
    eventBus = new EventTarget();
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigations.push(ev.detail.url));
    takeHandoff("nfc");
    takeHandoff("qr");
  });

  afterEach(() => {
    for (const a of [...OwlApp.apps]) a.destroy();
    __clearPluginMocks();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  const env = () => ({ databaseService: db, eventBus, appService: { getApps: vi.fn(async () => []) } });

  /** Stores a row one millisecond after the previous one, so the list order is fixed. */
  let clock = Date.parse("2026-01-01T10:00:00.000Z");
  async function add(records: WireRecord[]) {
    vi.spyOn(Date.prototype, "toISOString").mockReturnValueOnce(new Date(clock++).toJSON());
    return store.addRead({ uid: "", chip: "qr", records, medium: "qr", origin: "read" });
  }

  /** The NFC screen, native with NFC on, which takes the handoff `h` into its write panel. */
  async function nfcWriting(h: CardHandoff): Promise<HTMLElement> {
    putHandoff("nfc", h);
    return nfcScreen();
  }

  /** The NFC screen, native with NFC on: a pending handoff opens its write panel. */
  async function nfcScreen(): Promise<HTMLElement> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    __setPluginMock("NfcPlugin", {
      getStatus: vi.fn(async () => ({ supported: true, enabled: true })),
      startSession: vi.fn(async () => undefined),
      stopSession: vi.fn(async () => undefined),
      armWrite: vi.fn(async () => undefined),
      disarm: vi.fn(async () => undefined),
      addListener: vi.fn(async () => ({ remove: vi.fn() })),
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    await mount(OptionsNfcComponent as any, host, { env: env() } as any);
    await flush();
    return host;
  }

  let qr: any;

  /** The QR screen, native unless `native` is false; `tab` is the label of the tab opened after mounting. */
  async function qrScreen(tab: string, native = true): Promise<HTMLElement> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const host = document.createElement("div");
    document.body.appendChild(host);
    qr = await mount(OptionsQrComponent as any, host, { env: env() } as any);
    await flush();
    button(host, tab).click();
    await flush();
    return host;
  }

  const reason = (host: HTMLElement) => host.querySelector(".nfc-write__to-qr-reason")?.textContent ?? null;

  it("NFC verify As QR: one content only", async () => {
    let host = await nfcWriting({ items: [LINK, { writerId: "text", draft: { text: "Salle 12", lang: "fr" } }], masked: false });
    expect(button(host, TO_QR).disabled).toBe(true);
    expect(reason(host)).toBe(en["qr.handoff.one_content"]);
    button(host, TO_QR).click();
    await flush();
    expect(takeHandoff("qr")).toBeNull();
    for (const a of [...OwlApp.apps]) a.destroy();
    document.body.innerHTML = "";

    const copy = { records: [toWire(textRecord("Salle 12", "fr"))], uid: "04:0B:0C:0D:0E:0F:10" };
    host = await nfcWriting({ items: [{ writerId: "copy", draft: copy }], masked: false });
    expect(button(host, TO_QR).disabled).toBe(true);
    expect(reason(host)).toBe(en["qr.handoff.nfc_only"]);
    for (const a of [...OwlApp.apps]) a.destroy();
    document.body.innerHTML = "";

    host = await nfcWriting({ items: [LINK], masked: false });
    expect(button(host, TO_QR).disabled).toBe(false);
    expect(reason(host)).toBeNull();
    button(host, TO_QR).click();
    await flush();
    expect(navigations).toEqual(["/options/qr"]);
    expect(takeHandoff("qr")).toEqual({ items: [LINK], masked: false });
  });

  it("NFC verify As QR keeps a secret still to retype masked", async () => {
    const host = await nfcWriting({ items: [{ writerId: "text", draft: { text: `mot de passe : ${MASK}`, lang: "fr" } }], masked: true });
    expect(button(host, en["nfc.write.submit"]).disabled).toBe(true);
    button(host, TO_QR).click();
    await flush();
    const handoff = takeHandoff("qr")!;
    expect(handoff).toEqual({ items: [{ writerId: "text", draft: { text: `mot de passe : ${MASK}`, lang: "fr" } }], masked: true });

    // The QR wizard keeps « Show the QR code » off until the secret is retyped.
    putHandoff("qr", handoff);
    const qrHost = await qrScreen(en["qr.tab.generate"]);
    expect(qrHost.textContent).toContain(en["card.masked.retype"]);
    expect(button(qrHost, en["qr.write.show"]).disabled).toBe(true);
  });

  it("On an NFC card is disabled for a history QR no writer recognizes", async () => {
    await add(qrRecords("tel:+15145550100"));
    const host = await qrScreen(en["qr.tab.history"]);
    rows(host)[0].click();
    await flush();
    button(host, en["card.history.show_qr"]).click();
    await flush();
    const output = () => host.querySelector<HTMLElement>(".qr-output")!;
    expect(button(output(), TO_NFC).disabled).toBe(true);

    await add(qrRecords("https://example.org/a"));
    button(host, en["qr.tab.history"]).click();
    await flush();
    rows(host)[0].click();
    await flush();
    button(host, en["card.history.show_qr"]).click();
    await flush();
    expect(button(output(), TO_NFC).disabled).toBe(false);
  });

  /** A link QR code made in the generator, on a native platform unless `native` is false. */
  async function linkOutput(native = true): Promise<HTMLElement> {
    const host = await qrScreen(en["qr.tab.generate"], native);
    tile(host, en["nfc.writer.link.label"]).click();
    await flush();
    button(host, en["nfc.wizard.continue"]).click();
    await flush();
    type(host.querySelector<HTMLInputElement>("input[type=url]")!, "https://example.org/a");
    await flush();
    button(host, en["qr.write.show"]).click();
    await flush();
    return host;
  }

  it("On an NFC card is absent on web, and nothing is handed there", async () => {
    const host = await linkOutput(false);
    const output = host.querySelector<HTMLElement>(".qr-output")!;
    expect(output).not.toBeNull();
    expect(labels(output)).not.toContain(TO_NFC);
    qr.onToNfc();
    await flush();
    expect(navigations).toEqual([]);
    expect(takeHandoff("nfc")).toBeNull();
  });

  it("QR output On an NFC card opens NFC Write with the same draft", async () => {
    const host = await linkOutput();

    const output = host.querySelector<HTMLElement>(".qr-output")!;
    button(output, TO_NFC).click();
    await flush();
    expect(navigations).toEqual(["/options/nfc"]);
    const handoff = takeHandoff("nfc")!;
    expect(handoff.masked).toBe(false);
    expect(handoff.items).toHaveLength(1);
    expect(handoff.items[0].writerId).toBe("link");
    expect((handoff.items[0].draft as { url: string }).url).toBe("https://example.org/a");

    // A second tap on the output that is leaving hands nothing more.
    button(output, TO_NFC).click();
    await flush();
    expect(navigations).toEqual(["/options/nfc"]);
    expect(takeHandoff("nfc")).toBeNull();
  });

  it("a double tap on On an NFC card hands the QR code once, which the NFC screen takes", async () => {
    const host = await linkOutput();
    const output = host.querySelector<HTMLElement>(".qr-output")!;
    button(output, TO_NFC).click();
    button(output, TO_NFC).click();
    qr.onToNfc();
    await flush();
    expect(navigations).toEqual(["/options/nfc"]);
    const nfc = await nfcScreen();
    expect(nfc.querySelector("[aria-selected=true]")?.textContent).toBe(en["nfc.panel.write"]);
    expect(nfc.querySelector<HTMLInputElement>("input[type=url]")?.value).toBe("https://example.org/a");
    expect(button(nfc, en["nfc.write.submit"])).toBeTruthy();
    expect(takeHandoff("nfc")).toBeNull();
  });
});
