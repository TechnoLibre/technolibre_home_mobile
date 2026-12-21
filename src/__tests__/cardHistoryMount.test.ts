// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts both screens on the real Owl.
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("@capacitor/camera", () => ({
  Camera: { chooseFromGallery: vi.fn() },
  MediaTypeSelection: { Photo: 0, Video: 1, All: 2 },
}));
// @capacitor/app has no alias in vitest.config.ts; the NFC screen only needs its appStateChange listener.
vi.mock("@capacitor/app", () => ({
  App: { addListener: vi.fn(async () => ({ remove: vi.fn() })) },
}));
// Only cardQrImage.test.ts runs the qrcode library; here the PNG is fixed.
const PNG = "data:image/png;base64,iVBORw0KGgo=";
vi.mock("../services/card/qrImage", () => ({
  QR_MAX_VERSION: 25,
  renderQr: vi.fn(async () => ({ ok: true, dataUrl: PNG, version: 3 })),
}));

import { mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { OptionsNfcComponent } from "../components/options/nfc/options_nfc_component";
import { OptionsQrComponent } from "../components/options/qr/options_qr_component";
import { translations as en } from "../i18n/en";
import { Events } from "../constants/events";
import { putHandoff, takeHandoff } from "../services/card/handoff";
import { toNdef } from "../services/card/nfcEncode";
import { qrRecords } from "../services/card/qrDecode";
import { renderQr } from "../services/card/qrImage";
import { wifiString } from "../services/card/wifi";
import type { WifiConfig } from "../services/card/content";
import { DatabaseService } from "../services/databaseService";
import { textRecord, toWire, uriRecord } from "../services/nfc/ndef";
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

function type(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const rows = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLButtonElement>(".nfc-history__entry"));
const badges = (host: HTMLElement) => rows(host).map((r) => r.querySelector(".nfc-history__badge")?.textContent);

const OPEN_WIFI: WifiConfig = { ssid: "Atelier-Exemple", security: "open", password: "", hidden: false };

describe("Card history, shared by the NFC and QR screens", () => {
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
    vi.mocked(renderQr).mockClear();
    vi.mocked(Dialog.confirm).mockReset().mockResolvedValue({ value: true });
    vi.mocked(Dialog.prompt).mockReset().mockResolvedValue({ value: "", cancelled: true });
    navigations = [];
    eventBus = new EventTarget();
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigations.push(ev.detail.url));
    takeHandoff("nfc");
    takeHandoff("qr");
  });

  afterEach(() => {
    __clearPluginMocks();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  const env = () => ({ databaseService: db, eventBus, appService: { getApps: vi.fn(async () => []) } });

  /** Stores a row one millisecond after the previous one, so the list order is fixed. */
  let clock = Date.parse("2026-01-01T10:00:00.000Z");
  async function add(records: WireRecord[], medium: "nfc" | "qr", origin: "read" | "made" = "read", chip = "qr") {
    vi.spyOn(Date.prototype, "toISOString").mockReturnValueOnce(new Date(clock++).toJSON());
    return store.addRead({ uid: medium === "nfc" ? "04:0B:0C:0D:0E:0F:10" : "", chip, records, medium, origin });
  }

  let qrScreen: any;

  /** The QR screen on its History tab, native unless `native` is false. */
  async function qrHistory(native = true): Promise<HTMLElement> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const host = document.createElement("div");
    document.body.appendChild(host);
    qrScreen = await mount(OptionsQrComponent as any, host, { env: env() } as any);
    await flush();
    button(host, en["qr.tab.history"]).click();
    await flush();
    return host;
  }

  /** The NFC screen, native with NFC on unless `enabled` is false. */
  async function nfcScreen(enabled = true): Promise<{ host: HTMLElement; plugin: Record<string, any> }> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    const plugin = {
      getStatus: vi.fn(async () => ({ supported: true, enabled })),
      startSession: vi.fn(async () => undefined),
      stopSession: vi.fn(async () => undefined),
      armWrite: vi.fn(async () => undefined),
      disarm: vi.fn(async () => undefined),
      addListener: vi.fn(async () => ({ remove: vi.fn() })),
    };
    __setPluginMock("NfcPlugin", plugin);
    const host = document.createElement("div");
    document.body.appendChild(host);
    await mount(OptionsNfcComponent as any, host, { env: env() } as any);
    await flush();
    return { host, plugin };
  }

  async function open(host: HTMLElement, index = 0): Promise<void> {
    rows(host)[index].click();
    await flush();
  }

  it("filters by medium and badges each row", async () => {
    await add([toWire(textRecord("Salle 12", "fr"))], "nfc", "read", "NTAG215");
    await add(qrRecords("https://example.org/a"), "qr", "read");
    await add([toWire(textRecord("Bonjour", ""))], "qr", "made");
    const host = await qrHistory();

    const chips = Array.from(host.querySelectorAll(".card-filter__chip")).map((c) => c.textContent);
    expect(chips).toEqual([en["card.filter.all"], en["card.medium.nfc"], en["card.medium.qr"]]);
    expect(badges(host)).toEqual([en["card.badge.qr_made"], en["card.badge.qr_read"], en["card.medium.nfc"]]);
    expect(rows(host)[2].textContent).toContain("NTAG215 · 04:0B:…:10");
    expect(rows(host)[1].textContent).toContain("Link · https://example.org/a");

    button(host, en["card.medium.qr"]).click();
    await flush();
    expect(badges(host)).toEqual([en["card.badge.qr_made"], en["card.badge.qr_read"]]);

    button(host, en["card.medium.nfc"]).click();
    await flush();
    expect(badges(host)).toEqual([en["card.medium.nfc"]]);
  });

  it("clearing a filtered history clears that medium only", async () => {
    await add([toWire(textRecord("Salle 12", "fr"))], "nfc", "read", "NTAG215");
    await add(qrRecords("https://example.org/a"), "qr", "read");
    vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: true });
    const host = await qrHistory();
    button(host, en["card.medium.qr"]).click();
    await flush();

    button(host, en["nfc.history.clear"]).click();
    await flush();
    expect(vi.mocked(Dialog.confirm).mock.calls.at(-1)?.[0].message).toBe(en["nfc.history.clear_confirm"].replace("{count}", "1"));
    expect((await store.listReads()).map((r) => r.medium)).toEqual(["nfc"]);
  });

  /** The confirmation of a row's deletion: its badge and title, then its date as the list shows it. */
  const deleteMessage = (badge: string, title: string, readAt: string) =>
    en["nfc.history.delete_confirm"]
      .replace("{badge}", badge)
      .replace("{title}", title)
      .replace("{date}", new Date(readAt).toLocaleString("en-CA", { dateStyle: "short", timeStyle: "short" }));

  it("deleting a row asks first, naming it, and keeps the row until confirmed", async () => {
    await add([toWire(textRecord("Salle 12", "fr"))], "nfc", "read", "NTAG215");
    const kept = await add(qrRecords("https://example.org/a"), "qr", "read");
    let answer!: (r: { value: boolean }) => void;
    vi.mocked(Dialog.confirm).mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const host = await qrHistory();
    await open(host);

    button(host, en["nfc.history.delete"]).click();
    await flush();
    const asked = vi.mocked(Dialog.confirm).mock.calls.at(-1)?.[0];
    expect(asked?.title).toBe(en["nfc.history.delete"]);
    expect(asked?.message).toBe(deleteMessage(en["card.badge.qr_read"], "Link · https://example.org/a", kept.readAt));
    expect((await store.listReads()).map((r) => r.id)).toContain(kept.id);

    answer({ value: true });
    await flush();
    expect((await store.listReads()).map((r) => r.medium)).toEqual(["nfc"]);
    expect(rows(host)).toHaveLength(1);
  });

  it("cancelling the deletion keeps the row and its view", async () => {
    const kept = await add([toWire(textRecord("Salle 12", "fr"))], "nfc", "read", "NTAG215");
    vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
    const host = await qrHistory();
    await open(host);

    button(host, en["nfc.history.delete"]).click();
    await flush();
    expect(vi.mocked(Dialog.confirm).mock.calls.at(-1)?.[0].message).toBe(
      deleteMessage(en["card.medium.nfc"], "NTAG215 · 04:0B:…:10", kept.readAt),
    );
    expect((await store.listReads()).map((r) => r.id)).toEqual([kept.id]);
    expect(host.querySelector(".nfc__card-title")?.textContent).toContain("NTAG215 · 04:0B:…:10");
  });

  it("an unmasked QR row shows its QR without a new row", async () => {
    await add(qrRecords("https://example.org/a"), "qr", "read");
    const host = await qrHistory();
    await open(host);

    button(host, en["card.history.show_qr"]).click();
    await flush();

    expect(renderQr).toHaveBeenCalledWith("https://example.org/a");
    expect(host.querySelector(".qr-output img")?.getAttribute("src")).toBe(PNG);
    expect(await store.listReads()).toHaveLength(1);
    expect(qrScreen.state.output.summary.items).toEqual([{ writerId: "link", draft: { url: "https://example.org/a" } }]);
    expect(qrScreen.state.output.summary.text).toBe("https://example.org/a");
  });

  it("a row shown while an image is drawn starts no second drawing", async () => {
    let finish: (v: { ok: true; dataUrl: string; version: number }) => void = () => {};
    vi.mocked(renderQr).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await qrHistory();
    const show = { text: "https://example.org/a", label: "Lien", records: qrRecords("https://example.org/a") };
    const first = qrScreen.onReemit({ items: [], masked: false, show }, "qr");
    await qrScreen.onReemit({ items: [], masked: false, show: { ...show, text: "https://example.org/b" } }, "qr");
    expect(renderQr).toHaveBeenCalledTimes(1);
    finish({ ok: true, dataUrl: PNG, version: 3 });
    await first;
    expect(qrScreen.state.output.summary.text).toBe("https://example.org/a");
  });

  it("a drawing that ends after the QR screen is destroyed changes nothing", async () => {
    let finish: (v: { ok: true; dataUrl: string; version: number }) => void = () => {};
    vi.mocked(renderQr).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const show = { text: "https://example.org/a", label: "Lien", records: qrRecords("https://example.org/a") };
    putHandoff("qr", { items: [], masked: false, show });
    await qrHistory();
    expect(renderQr).toHaveBeenCalledTimes(1);
    expect(qrScreen.state.rendering).toBe(true);
    qrScreen.__owl__.app.destroy();
    finish({ ok: true, dataUrl: PNG, version: 3 });
    await flush();
    expect(qrScreen.state.output).toBeNull();
    expect(qrScreen.state.rendering).toBe(true);
  });

  it("an unmasked QR row no writer recognizes still shows its exact text", async () => {
    await add(qrRecords("tel:+15145550100"), "qr", "read");
    const host = await qrHistory();
    await open(host);

    button(host, en["card.history.show_qr"]).click();
    await flush();

    expect(renderQr).toHaveBeenCalledWith("tel:+15145550100");
    expect(host.querySelector(".qr-output")).not.toBeNull();
    expect(qrScreen.state.output.summary.items).toEqual([]);

    button(host, en["qr.tab.history"]).click();
    await flush();
    await open(host);
    expect(button(host, en["card.history.to_nfc"]).disabled).toBe(true);
  });

  it("a read row shows the text scanned, a made row the text the wizard drew", async () => {
    const scanned = "WIFI:S:Atelier-Exemple;T:nopass;;";
    await add(qrRecords(scanned), "qr", "read");
    await add([toWire(toNdef({ kind: "wifi", wifi: OPEN_WIFI }))], "qr", "made");
    const host = await qrHistory();

    await open(host, 1);
    button(host, en["card.history.show_qr"]).click();
    await flush();
    expect(renderQr).toHaveBeenLastCalledWith(scanned);

    button(host, en["qr.tab.history"]).click();
    await flush();
    await open(host, 0);
    button(host, en["card.history.show_qr"]).click();
    await flush();
    expect(renderQr).toHaveBeenLastCalledWith(wifiString(OPEN_WIFI));
    expect(await store.listReads()).toHaveLength(2);
  });

  it("a QR row title gives the SSID of a Wi-Fi", async () => {
    await add([toWire(textRecord("WIFI:T:WPA;S:Atelier-Exemple;P:;;", ""))], "qr", "made");
    const host = await qrHistory();
    const row = rows(host)[0];
    expect(row.textContent).toContain(`${en["nfc.kind.wifi"]} · Atelier-Exemple`);
    expect(row.textContent).not.toContain("qr ·");
  });

  it("a masked Wi-Fi row opens the Wi-Fi form with the password to retype", async () => {
    await add(qrRecords("WIFI:T:WPA;S:Atelier-Exemple;P:exemple-secret;;"), "qr", "read");
    const host = await qrHistory();
    await open(host);
    expect(host.textContent).toContain(en["card.history.masked"]);

    button(host, en["card.history.show_qr"]).click();
    await flush();

    expect(renderQr).not.toHaveBeenCalled();
    expect(host.querySelector(".qr-output")).toBeNull();
    expect(host.querySelector<HTMLInputElement>(".nfc-wifi__ssid")?.value).toBe("Atelier-Exemple");
    expect(host.querySelector<HTMLInputElement>(".nfc-wifi__password")?.value).toBe("");
    expect(host.textContent).toContain(en["card.masked.retype"]);
    expect(button(host, en["qr.write.show"]).disabled).toBe(true);
    expect(button(host, en["nfc.template.save"]).disabled).toBe(true);

    type(host.querySelector<HTMLInputElement>(".nfc-wifi__password")!, "nouveau-secret");
    await flush();
    expect(host.textContent).not.toContain(en["card.masked.retype"]);
    expect(button(host, en["qr.write.show"]).disabled).toBe(false);
  });

  it("a masked Wi-Fi secured without T reopens as WPA with the password to retype", async () => {
    await add(qrRecords("WIFI:S:Atelier-Exemple;P:exemple-secret;;"), "qr", "read");
    const host = await qrHistory();
    await open(host);
    expect(button(host, en["card.history.show_qr"]).disabled).toBe(false);

    button(host, en["card.history.show_qr"]).click();
    await flush();

    expect(renderQr).not.toHaveBeenCalled();
    const checked = host.querySelector<HTMLInputElement>(".nfc-wifi__security input[type=radio]:checked");
    expect(checked?.value).toBe("wpa");
    expect(host.querySelector<HTMLInputElement>(".nfc-wifi__password")?.value).toBe("");
    expect(host.textContent).toContain(en["card.masked.retype"]);
    expect(button(host, en["qr.write.show"]).disabled).toBe(true);
    expect(button(host, en["nfc.template.save"]).disabled).toBe(true);

    type(host.querySelector<HTMLInputElement>(".nfc-wifi__password")!, "nouveau-secret");
    await flush();
    expect(button(host, en["nfc.template.save"]).disabled).toBe(false);
    button(host, en["qr.write.show"]).click();
    await flush();
    expect(renderQr).toHaveBeenCalledWith("WIFI:T:WPA;S:Atelier-Exemple;P:nouveau-secret;H:false;;");
  });

  it("the same masked Wi-Fi from a card keeps Write disabled until a password is typed", async () => {
    await add([toWire(textRecord("WIFI:S:Atelier-Exemple;P:exemple-secret;;", ""))], "nfc", "read", "NTAG215");
    const { host, plugin } = await nfcScreen();
    button(host, en["nfc.panel.history"]).click();
    await flush();
    await open(host);
    button(host, en["nfc.copy.start"]).click();
    await flush();
    expect(host.querySelector<HTMLInputElement>(".nfc-wifi__security input[type=radio]:checked")?.value).toBe("wpa");
    expect(button(host, en["nfc.write.submit"]).disabled).toBe(true);
    type(host.querySelector<HTMLInputElement>(".nfc-wifi__password")!, "nouveau-secret");
    await flush();
    expect(button(host, en["nfc.write.submit"]).disabled).toBe(false);
    expect(plugin.armWrite).not.toHaveBeenCalled();
  });

  it("a masked enterprise Wi-Fi offers no re-emission, on either screen", async () => {
    const enterprise = "WIFI:T:WPA2-EAP;S:Atelier-Exemple;E:PEAP;I:jeanne;P:exemple-secret;;";
    await add(qrRecords(enterprise), "qr", "read");
    const host = await qrHistory();
    await open(host);
    expect(host.textContent).toContain(en["card.history.masked"]);
    for (const label of [en["card.history.show_qr"], en["card.history.to_nfc"], en["nfc.template.save"]]) {
      expect(button(host, label).disabled).toBe(true);
    }
    document.body.innerHTML = "";

    await store.clearReads();
    await add([toWire(textRecord(enterprise, ""))], "nfc", "read", "NTAG215");
    const nfc = await nfcScreen();
    button(nfc.host, en["nfc.panel.history"]).click();
    await flush();
    await open(nfc.host);
    expect(button(nfc.host, en["nfc.copy.start"]).disabled).toBe(true);
    expect(button(nfc.host, en["nfc.template.save"]).disabled).toBe(true);
  });

  it("a masked record no writer recognizes, beside one it does, disables the row", async () => {
    await add(
      [toWire(textRecord("Salle 12", "fr")), toWire(uriRecord("tel:+15145550100?password=exemple-secret"))],
      "nfc",
      "read",
      "NTAG215",
    );
    const { host } = await nfcScreen();
    button(host, en["nfc.panel.history"]).click();
    await flush();
    await open(host);
    expect(host.textContent).toContain(en["card.history.masked"]);
    expect(button(host, en["nfc.copy.start"]).disabled).toBe(true);
    expect(button(host, en["nfc.template.save"]).disabled).toBe(true);
  });

  it("an open network not masked still re-emits as open", async () => {
    await add(qrRecords("WIFI:S:Atelier-Exemple;;"), "qr", "read");
    const host = await qrHistory();
    await open(host);
    button(host, en["card.history.to_nfc"]).click();
    await flush();
    expect(takeHandoff("nfc")).toEqual({
      items: [{ writerId: "wifi", draft: { ssid: "Atelier-Exemple", security: "open", password: "", hidden: false } }],
      masked: false,
    });
    button(host, en["card.history.show_qr"]).click();
    await flush();
    expect(renderQr).toHaveBeenCalledWith("WIFI:S:Atelier-Exemple;;");
  });

  it("a masked row no writer recognizes offers no re-emission", async () => {
    await add(qrRecords("tel:+15145550100?password=exemple-secret"), "qr", "read");
    const host = await qrHistory();
    await open(host);
    expect(host.textContent).toContain(en["card.history.masked"]);
    expect(button(host, en["card.history.show_qr"]).disabled).toBe(true);
    expect(button(host, en["card.history.to_nfc"]).disabled).toBe(true);
    expect(button(host, en["nfc.template.save"]).disabled).toBe(true);
  });

  it("a QR row's template keeps the QR medium", async () => {
    await add(qrRecords("https://example.org/a"), "qr", "read");
    vi.mocked(Dialog.prompt).mockResolvedValueOnce({ value: "Lien", cancelled: false });
    const host = await qrHistory();
    await open(host);
    button(host, en["nfc.template.save"]).click();
    await flush();
    const templates = await store.listTemplates();
    expect(templates.map((t) => [t.name, t.medium])).toEqual([["Lien", "qr"]]);
  });

  it("On an NFC card hands the QR row to the NFC screen", async () => {
    await add(qrRecords("https://example.org/a"), "qr", "read");
    const host = await qrHistory();
    await open(host);
    button(host, en["card.history.to_nfc"]).click();
    await flush();
    expect(navigations).toEqual(["/options/nfc"]);
    expect(takeHandoff("nfc")).toEqual({ items: [{ writerId: "link", draft: { url: "https://example.org/a" } }], masked: false });
  });

  it("off a native platform, a QR row offers no On an NFC card", async () => {
    await add(qrRecords("https://example.org/a"), "qr", "read");
    const host = await qrHistory(false);
    await open(host);
    expect(labels(host)).toContain(en["card.history.show_qr"]);
    expect(labels(host)).not.toContain(en["card.history.to_nfc"]);
  });

  it("a QR row's template warns of a secret in QR words", async () => {
    await add(qrRecords("Changer le mot de passe"), "qr", "read");
    vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
    const host = await qrHistory();
    await open(host);
    button(host, en["nfc.template.save"]).click();
    await flush();
    expect(Dialog.confirm).toHaveBeenCalledTimes(1);
    const asked = vi.mocked(Dialog.confirm).mock.calls[0][0];
    expect(asked.title).toBe(en["qr.secret_title"]);
    expect(asked.message).toBe(en["qr.secret_warning"].replace("{keys}", "mot de passe"));
    expect(await store.listTemplates()).toEqual([]);
  });

  it("on the QR screen, Copy onto cards hands the NFC row to the NFC wizard", async () => {
    await add([toWire(textRecord("Salle 12", "fr"))], "nfc", "read", "NTAG215");
    const host = await qrHistory();
    await open(host);
    button(host, en["nfc.copy.start"]).click();
    await flush();
    expect(navigations).toEqual(["/options/nfc"]);
    expect(takeHandoff("nfc")).toEqual({ items: [{ writerId: "text", draft: { text: "Salle 12", lang: "fr" } }], masked: false });
  });

  it("the NFC screen sends Show the QR to the QR screen, which shows it", async () => {
    await add(qrRecords("https://example.org/a"), "qr", "read");
    const { host } = await nfcScreen();
    button(host, en["nfc.panel.history"]).click();
    await flush();
    await open(host);
    button(host, en["card.history.show_qr"]).click();
    await flush();
    expect(navigations).toEqual(["/options/qr"]);
    expect(renderQr).not.toHaveBeenCalled();

    const qrHost = document.createElement("div");
    document.body.appendChild(qrHost);
    const qr: any = await mount(OptionsQrComponent as any, qrHost, { env: env() } as any);
    await flush();
    expect(renderQr).toHaveBeenCalledWith("https://example.org/a");
    expect(qr.state.panel).toBe("generate");
    expect(qrHost.querySelector(".qr-output img")?.getAttribute("src")).toBe(PNG);
    expect(takeHandoff("qr")).toBeNull();
  });

  it("masked rows never reach the serial copy nor a template directly", async () => {
    await add([toWire(textRecord("mot de passe : exemple-secret", "fr"))], "nfc", "read", "NTAG215");
    const save = vi.spyOn(NfcStore.prototype, "saveTemplate");
    const { host, plugin } = await nfcScreen();
    button(host, en["nfc.panel.history"]).click();
    await flush();
    await open(host);

    button(host, en["nfc.copy.start"]).click();
    await flush();
    expect(plugin.armWrite).not.toHaveBeenCalled();
    expect(host.querySelector(".nfc-history")).toBeNull();
    const textarea = () => host.querySelector<HTMLTextAreaElement>(".nfc-wizard textarea")!;
    expect(textarea().value).toBe("mot de passe : •••");
    expect(host.textContent).toContain(en["card.masked.retype"]);
    expect(button(host, en["nfc.write.submit"]).disabled).toBe(true);

    button(host, en["nfc.panel.history"]).click();
    await flush();
    await open(host);
    button(host, en["nfc.template.save"]).click();
    await flush();
    expect(save).not.toHaveBeenCalled();
    expect(Dialog.prompt).not.toHaveBeenCalled();
    expect(textarea().value).toBe("mot de passe : •••");

    type(textarea(), "mot de passe : retapé");
    await flush();
    expect(host.textContent).not.toContain(en["card.masked.retype"]);
    expect(button(host, en["nfc.write.submit"]).disabled).toBe(false);
  });

  it("the NFC screen takes a pending handoff only once its write panel can show", async () => {
    putHandoff("nfc", { items: [{ writerId: "link", draft: { url: "https://example.org/a" } }], masked: false });
    const off = await nfcScreen(false);
    expect(off.host.querySelector(".nfc-wizard")).toBeNull();
    document.body.innerHTML = "";

    const on = await nfcScreen(true);
    expect(on.host.querySelector<HTMLInputElement>("input[type=url]")?.value).toBe("https://example.org/a");
    expect(on.host.querySelector("[aria-selected=true]")?.textContent).toBe(en["nfc.panel.write"]);
    expect(takeHandoff("nfc")).toBeNull();
  });
});
