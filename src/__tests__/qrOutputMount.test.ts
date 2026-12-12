// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the QR screen on the real Owl.
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/camera", () => ({
  Camera: { chooseFromGallery: vi.fn() },
  MediaTypeSelection: { Photo: 0, Video: 1, All: 2 },
}));
// Only cardQrImage.test.ts runs the qrcode library; here the PNG is fixed.
const PNG = "data:image/png;base64,iVBORw0KGgo=";
vi.mock("../services/card/qrImage", () => ({
  QR_MAX_VERSION: 25,
  renderQr: vi.fn(async () => ({ ok: true, dataUrl: PNG, version: 3 })),
}));
// @capacitor/app has no alias in vitest.config.ts: the listeners are kept by
// event, and `fired` keeps every one ever added, removed or not.
const app = vi.hoisted(() => ({
  listeners: new Map<string, () => void>(),
  fired: new Map<string, () => void>(),
  removed: [] as string[],
}));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: vi.fn(async (event: string, fn: () => void) => {
      app.listeners.set(event, fn);
      app.fired.set(event, fn);
      return { remove: async () => { app.listeners.delete(event); app.removed.push(event); } };
    }),
  },
}));
const shareMock = vi.hoisted(() => vi.fn());
vi.mock("@capacitor/share", () => ({ Share: { share: shareMock } }));
const printMock = vi.hoisted(() => vi.fn());
vi.mock("../plugins/noteSharePlugin", () => ({
  NOTE_SHARE_CANCELLED: "CANCELLED",
  NoteShare: { print: printMock },
}));
const stageMock = vi.hoisted(() => vi.fn());
vi.mock("../services/share/noteShareFiles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/share/noteShareFiles")>()),
  stageShareData: stageMock,
}));

import { App as OwlApp, mount } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { registerBuiltinWriters } from "../components/options/nfc/writers/builtin";
import { OptionsQrComponent } from "../components/options/qr/options_qr_component";
import { QrOutputComponent, qrShareName } from "../components/options/qr/qr_output_component";
import { translations as en } from "../i18n/en";
import { qrTextOf } from "../services/card/qrDecode";
import { DatabaseService } from "../services/databaseService";
import { toWire } from "../services/nfc/ndef";
import { NfcStore } from "../services/nfc/nfcStore";
import { noteEnvelopeRecord, noteEnvelopeText } from "../services/nfc/noteCard";
import type { CardNote } from "../services/nfc/noteCard";

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 30));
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

/** « Share » then one choice of the sheet it opens, settled. */
async function shareAs(host: ParentNode, key: "card.share.image" | "card.share.text" | "card.share.cancel"): Promise<void> {
  button(host, en["qr.output.share"]).click();
  await flush();
  button(host, en[key]).click();
  await flush();
}

const SHOW = en["qr.write.show"];
const FULL = en["qr.output.fullscreen"];

describe("QrOutputComponent mounted › the outputs", () => {
  let db: DatabaseService;
  let screen: any;
  /** Every KeepAwakePlugin call, in order. */
  let awake: string[];
  /** What isEnabled answers: the keep-awake switch as the phone has it. */
  let enabled: boolean;

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem("app_lang", "en");
    db = new DatabaseService();
    await db.initialize();
    await db.createNfcTables();
    await db.addCardMediumColumns();
    vi.mocked(Dialog.confirm).mockClear();
    vi.mocked(Dialog.confirm).mockResolvedValue({ value: true });
    vi.mocked(Dialog.prompt).mockClear();
    vi.mocked(Dialog.alert).mockClear();
    shareMock.mockReset().mockResolvedValue(undefined);
    printMock.mockReset().mockResolvedValue(undefined);
    stageMock.mockReset().mockResolvedValue("file:///cache/share/qr.png");
    app.listeners.clear();
    app.fired.clear();
    app.removed.length = 0;
    awake = [];
    enabled = false;
    __setPluginMock("KeepAwakePlugin", {
      isEnabled: async () => { awake.push("isEnabled"); return { enabled }; },
      setEnabled: async (o: { enabled: boolean }) => { awake.push(`setEnabled(${o.enabled})`); enabled = o.enabled; return o; },
      setBrightness: async (o: { level: number | null }) => { awake.push(`setBrightness(${o.level})`); },
    });
    // jsdom's back is a traversal queued on timers: here it lands as one popstate on the screen's entry.
    window.history.replaceState(null, "");
    vi.spyOn(window.history, "back").mockImplementation(() => {
      setTimeout(() => window.dispatchEvent(new PopStateEvent("popstate", { state: null })), 0);
    });
  });

  afterEach(() => {
    for (const a of [...OwlApp.apps]) a.destroy();
    __clearPluginMocks();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  /** The QR screen on its Générer tab. */
  async function generator(): Promise<HTMLElement> {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const env = { databaseService: db, appService: { getApps: vi.fn(async () => []) } };
    screen = await mount(OptionsQrComponent as any, host, { env } as any);
    await flush();
    button(host, en["qr.tab.generate"]).click();
    await flush();
    return host;
  }

  /** A Wi-Fi QR code made: network Atelier-Exemple, password motdepasse1. */
  async function wifiOutput(): Promise<HTMLElement> {
    const host = await generator();
    tile(host, en["nfc.writer.wifi.label"]).click();
    await flush();
    button(host, en["nfc.wizard.continue"]).click();
    await flush();
    type(host.querySelector<HTMLInputElement>(".nfc-wifi__ssid")!, "Atelier-Exemple");
    type(host.querySelector<HTMLInputElement>(".nfc-wifi__password")!, "motdepasse1");
    await flush();
    button(host, SHOW).click();
    await flush();
    expect(host.querySelector(".qr-output")).not.toBeNull();
    return host;
  }

  /** A link QR code made: nothing secret in it. */
  async function linkOutput(): Promise<HTMLElement> {
    const host = await generator();
    tile(host, en["nfc.writer.link.label"]).click();
    await flush();
    button(host, en["nfc.wizard.continue"]).click();
    await flush();
    type(host.querySelector<HTMLInputElement>("input[type=url]")!, "https://example.org/a");
    await flush();
    button(host, SHOW).click();
    await flush();
    return host;
  }

  const full = (host: HTMLElement) => host.querySelector<HTMLElement>(".qr-full");

  it("full screen holds the screen and releases on close and on unmount", async () => {
    const host = await wifiOutput();
    button(host, FULL).click();
    await flush();
    const dialog = full(host)!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.querySelector("img")?.getAttribute("src")).toBe(PNG);
    expect(dialog.textContent).toContain("Wi-Fi · Atelier-Exemple");
    expect(dialog.textContent).not.toContain("motdepasse1");
    expect(window.history.state?.qrFullscreen).toBe(true);
    expect(awake).toEqual(["isEnabled", "setEnabled(true)", "setBrightness(1)"]);

    dialog.querySelector<HTMLButtonElement>(`button[aria-label="${en["qr.full.close"]}"]`)!.click();
    await flush();
    expect(full(host)).toBeNull();
    expect(awake.slice(3)).toEqual(["setBrightness(null)", "setEnabled(false)"]);

    // Keep-awake already on stays on; the screen going away releases.
    enabled = true;
    awake = [];
    button(host, FULL).click();
    await flush();
    expect(awake).toEqual(["isEnabled", "setEnabled(true)", "setBrightness(1)"]);
    screen.__owl__.app.destroy();
    await flush();
    expect(awake.slice(3)).toEqual(["setBrightness(null)", "setEnabled(true)"]);
    expect(app.removed.sort()).toEqual(["pause", "pause", "resume", "resume"]);
  });

  it("full screen releases on back and on pause, re-holds on resume only while open", async () => {
    const host = await wifiOutput();
    button(host, FULL).click();
    await flush();
    expect(awake).toEqual(["isEnabled", "setEnabled(true)", "setBrightness(1)"]);

    // Android's back: the popstate leaves the full screen's entry.
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    await flush();
    expect(full(host)).toBeNull();
    expect(awake.slice(3)).toEqual(["setBrightness(null)", "setEnabled(false)"]);
    expect(host.querySelector(".qr-output")).not.toBeNull();

    awake = [];
    button(host, FULL).click();
    await flush();
    expect(awake).toEqual(["isEnabled", "setEnabled(true)", "setBrightness(1)"]);

    app.listeners.get("pause")!();
    await flush();
    expect(awake.slice(3)).toEqual(["setBrightness(null)", "setEnabled(false)"]);

    app.listeners.get("resume")!();
    await flush();
    expect(full(host)).not.toBeNull();
    expect(awake.slice(5)).toEqual(["isEnabled", "setEnabled(true)", "setBrightness(1)"]);

    const resume = app.fired.get("resume")!;
    full(host)!.querySelector<HTMLButtonElement>(`button[aria-label="${en["qr.full.close"]}"]`)!.click();
    await flush();
    expect(full(host)).toBeNull();
    const closed = awake.length;
    expect(awake.slice(8)).toEqual(["setBrightness(null)", "setEnabled(false)"]);
    expect(app.listeners.size).toBe(0);

    // A resume that still reaches the closed full screen does nothing.
    resume();
    await flush();
    expect(awake).toHaveLength(closed);
  });

  it("the QR code made is a card in the wizard palette, outside the wizard", async () => {
    const host = await linkOutput();
    const output = host.querySelector<HTMLElement>(".qr-output")!;
    // The wizard carries the palette, but the output is not inside it: the card carries it itself.
    expect(output.closest(".nfc-wizard")).toBeNull();
    expect(output.classList.contains("nfc-card")).toBe(true);
    expect(output.classList.contains("nfc-palette")).toBe(true);
    expect(output.querySelector(".nfc__btn--primary")?.textContent?.trim()).toBe(FULL);
  });

  it("no template button when templates are off", async () => {
    localStorage.setItem("options.nfc.templates", "false");
    let host = await linkOutput();
    const output = () => host.querySelector(".qr-output")!;
    expect(labels(output())).not.toContain(en["qr.output.save_template"]);
    expect(labels(output())).toEqual([FULL, en["qr.output.share"], en["qr.output.print"], en["qr.output.edit"]]);
    expect(labels(host)).not.toContain(en["qr.output.save_template"]);
    screen.__owl__.app.destroy();
    document.body.innerHTML = "";

    localStorage.setItem("options.nfc.templates", "true");
    host = await linkOutput();
    expect(labels(output())).toContain(en["qr.output.save_template"]);
  });

  it("share and print ask about a Wi-Fi password first; full screen does not", async () => {
    const host = await wifiOutput();
    vi.mocked(Dialog.confirm).mockResolvedValue({ value: false });

    await shareAs(host, "card.share.image");
    await flush();
    expect(Dialog.confirm).toHaveBeenCalledTimes(1);
    const asked = vi.mocked(Dialog.confirm).mock.calls[0][0];
    expect(asked.title).toBe(en["qr.secret_title"]);
    expect(asked.message).toBe(en["qr.secret_warning"].replace("{keys}", en["card.wifi.secret"]));
    expect(asked.title + asked.message).not.toMatch(/card/i);
    expect(stageMock).not.toHaveBeenCalled();
    expect(shareMock).not.toHaveBeenCalled();

    button(host, en["qr.output.print"]).click();
    await flush();
    expect(Dialog.confirm).toHaveBeenCalledTimes(2);
    expect(printMock).not.toHaveBeenCalled();

    button(host, en["qr.output.save_template"]).click();
    await flush();
    expect(Dialog.confirm).toHaveBeenCalledTimes(3);
    expect(Dialog.prompt).not.toHaveBeenCalled();

    button(host, FULL).click();
    await flush();
    expect(Dialog.confirm).toHaveBeenCalledTimes(3);
    expect(full(host)).not.toBeNull();
  });

  it("an accepted share stages the PNG and hands it to the chooser", async () => {
    const host = await wifiOutput();
    await shareAs(host, "card.share.image");
    await flush();
    expect(stageMock).toHaveBeenCalledWith("qr-Wi-Fi-Atelier-Exemple.png", "iVBORw0KGgo=");
    expect(shareMock).toHaveBeenCalledWith({ files: ["file:///cache/share/qr.png"], title: "Wi-Fi · Atelier-Exemple" });
  });

  it("a link shares without any question", async () => {
    const host = await linkOutput();
    await shareAs(host, "card.share.image");
    await flush();
    expect(Dialog.confirm).not.toHaveBeenCalled();
    expect(shareMock).toHaveBeenCalledTimes(1);
  });

  it("a cancelled share says nothing", async () => {
    const host = await linkOutput();
    shareMock.mockRejectedValueOnce(new Error("Share canceled"));
    await shareAs(host, "card.share.image");
    await flush();
    expect(host.textContent).not.toContain(en["qr.output.share_failed"]);
    expect(Dialog.alert).not.toHaveBeenCalled();

    shareMock.mockRejectedValueOnce(Object.assign(new Error("stopped"), { code: "CANCELLED" }));
    await shareAs(host, "card.share.image");
    await flush();
    expect(host.textContent).not.toContain(en["qr.output.share_failed"]);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    shareMock.mockRejectedValueOnce(new Error("no app"));
    await shareAs(host, "card.share.image");
    await flush();
    expect(host.textContent).toContain(en["qr.output.share_failed"]);
    expect(warn).toHaveBeenCalled();
  });

  describe("the share choice", () => {
    const WIFI_TEXT = "WIFI:T:WPA;S:Atelier-Exemple;P:motdepasse-invente;;";

    it("Share opens the sheet and shares nothing; Cancel closes it", async () => {
      const host = await linkOutput();
      expect(host.querySelector(".card-link")).toBeNull();
      button(host, en["qr.output.share"]).click();
      await flush();
      const sheet = host.querySelector(".card-link")!;
      expect(sheet.getAttribute("role")).toBe("dialog");
      expect(sheet.textContent).toContain(en["card.share.title"]);
      expect(labels(sheet)).toEqual([en["card.share.cancel"], en["card.share.image"], en["card.share.text"]]);
      expect(shareMock).not.toHaveBeenCalled();
      expect(stageMock).not.toHaveBeenCalled();
      button(host, en["card.share.cancel"]).click();
      await flush();
      expect(host.querySelector(".card-link")).toBeNull();
      expect(shareMock).not.toHaveBeenCalled();
      expect(Dialog.confirm).not.toHaveBeenCalled();
    });

    it("As a QR image stages the PNG and closes the sheet first", async () => {
      const host = await linkOutput();
      await shareAs(host, "card.share.image");
      expect(host.querySelector(".card-link")).toBeNull();
      expect(stageMock).toHaveBeenCalledTimes(1);
      expect(shareMock).toHaveBeenCalledWith(expect.objectContaining({ files: ["file:///cache/share/qr.png"] }));
    });

    it("As text on a link shares the link", async () => {
      const host = await linkOutput();
      await shareAs(host, "card.share.text");
      expect(host.querySelector(".card-link")).toBeNull();
      expect(Dialog.confirm).not.toHaveBeenCalled();
      expect(stageMock).not.toHaveBeenCalled();
      expect(shareMock).toHaveBeenCalledTimes(1);
      const sent = shareMock.mock.calls[0][0];
      expect(sent.text).toMatch(/^https?:\/\//);
      expect(sent.dialogTitle).toBe(en["card.share.title"]);
      expect(sent.files).toBeUndefined();
    });

    it("As text on a Wi-Fi asks the include question only, and Leave out drops the password", async () => {
      const host = await wifiOutput();
      vi.mocked(Dialog.confirm).mockResolvedValue({ value: false });
      await shareAs(host, "card.share.text");
      expect(Dialog.confirm).toHaveBeenCalledTimes(1);
      const asked = vi.mocked(Dialog.confirm).mock.calls[0][0];
      expect(asked.title).toBe(en["card.wifi.include_title"]);
      expect(asked.okButtonTitle).toBe(en["card.wifi.include_yes"]);
      expect(asked.cancelButtonTitle).toBe(en["card.wifi.include_no"]);
      const text = shareMock.mock.calls[0][0].text as string;
      expect(text).toContain("S:Atelier-Exemple;");
      expect(text).toContain("T:WPA;");
      expect(text).not.toContain("motdepasse");
    });

    it("As text on a Wi-Fi keeps the password on Include", async () => {
      const host = await wifiOutput();
      vi.mocked(Dialog.confirm).mockResolvedValue({ value: true });
      await shareAs(host, "card.share.text");
      expect(Dialog.confirm).toHaveBeenCalledTimes(1);
      expect(shareMock.mock.calls[0][0].text).toContain("motdepasse1");
    });

    it("As text with a Wi-Fi line inside a text asks the include question, not the secret warning", async () => {
      const host = await textOutput(WIFI_TEXT);
      vi.mocked(Dialog.confirm).mockResolvedValue({ value: false });
      await shareAs(host, "card.share.text");
      expect(Dialog.confirm).toHaveBeenCalledTimes(1);
      expect(vi.mocked(Dialog.confirm).mock.calls[0][0].title).toBe(en["card.wifi.include_title"]);
      expect(shareMock.mock.calls[0][0].text).not.toContain("motdepasse-invente");
    });

    it("As text with another secret asks the QR warning naming it; No shares nothing", async () => {
      const host = await textOutput("password: hunter2");
      vi.mocked(Dialog.confirm).mockResolvedValue({ value: false });
      await shareAs(host, "card.share.text");
      expect(Dialog.confirm).toHaveBeenCalledTimes(1);
      const asked = vi.mocked(Dialog.confirm).mock.calls[0][0];
      expect(asked.title).toBe(en["qr.secret_title"]);
      expect(asked.message).not.toContain(en["card.wifi.secret"]);
      expect(shareMock).not.toHaveBeenCalled();

      vi.mocked(Dialog.confirm).mockResolvedValue({ value: true });
      await shareAs(host, "card.share.text");
      expect(shareMock).toHaveBeenCalledWith(expect.objectContaining({ text: "password: hunter2" }));
    });

    it("As text on a note holding a Wi-Fi password in JSON asks the QR warning naming it", async () => {
      const wifi = "WIFI:T:WPA;S:Atelier-Exemple;P:motdepasse-invente;H:false;;";
      const host = await noteOutput({ title: "Salle 12", entries: [{ type: "text", text: wifi }] });
      vi.mocked(Dialog.confirm).mockResolvedValue({ value: false });
      await shareAs(host, "card.share.text");
      expect(Dialog.confirm).toHaveBeenCalledTimes(1);
      const asked = vi.mocked(Dialog.confirm).mock.calls[0][0];
      expect(asked.title).toBe(en["qr.secret_title"]);
      expect(asked.message).toContain(en["card.wifi.secret"]);
      expect(shareMock).not.toHaveBeenCalled();
    });

    it("As text: a closed chooser says nothing, another refusal shows the failure", async () => {
      const host = await linkOutput();
      shareMock.mockRejectedValueOnce(new Error("Share canceled"));
      await shareAs(host, "card.share.text");
      expect(host.textContent).not.toContain(en["qr.output.share_failed"]);
      expect(Dialog.alert).not.toHaveBeenCalled();

      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      shareMock.mockRejectedValueOnce(new Error("no app"));
      await shareAs(host, "card.share.text");
      expect(host.textContent).toContain(en["qr.output.share_failed"]);
      expect(warn).toHaveBeenCalled();
    });
  });

  it("one made row per generation, none on re-display", async () => {
    const host = await wifiOutput();
    const store = new NfcStore(db);
    let reads = await store.listReads();
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ uid: "", chip: "qr", medium: "qr", origin: "made", masked: true });
    expect(qrTextOf(reads[0].records)).toContain("S:Atelier-Exemple;");
    expect(qrTextOf(reads[0].records)).not.toContain("motdepasse1");

    button(host, FULL).click();
    await flush();
    host.querySelector<HTMLButtonElement>(`button[aria-label="${en["qr.full.close"]}"]`)!.click();
    await flush();
    await shareAs(host, "card.share.image");
    await flush();
    button(host, en["qr.output.print"]).click();
    await flush();
    expect(await store.listReads()).toHaveLength(1);

    // « Modifier » then « Afficher le QR code » again is a second generation.
    button(host, en["qr.output.edit"]).click();
    await flush();
    button(host, SHOW).click();
    await flush();
    reads = await store.listReads();
    expect(reads).toHaveLength(2);
    expect(reads.every((r) => r.origin === "made" && r.medium === "qr")).toBe(true);
  });

  it("no made row when the history is off", async () => {
    localStorage.setItem("options.nfc.history", "false");
    await linkOutput();
    expect(await new NfcStore(db).listReads()).toHaveLength(0);
  });

  it("the print caption of a Wi-Fi QR holds the SSID and not the password", async () => {
    const host = await wifiOutput();
    button(host, en["qr.output.print"]).click();
    await flush();
    expect(printMock).toHaveBeenCalledTimes(1);
    const { html, title } = printMock.mock.calls[0][0];
    expect(html).toContain("<h1>Wi-Fi</h1>");
    expect(html).toContain("<p>Atelier-Exemple</p>");
    expect(html).toContain(`src="${PNG}"`);
    expect(html).toContain('<html lang="en">');
    expect(html).not.toContain("motdepasse1");
    expect(title).toBe("Wi-Fi · Atelier-Exemple");
  });

  /** A Text QR code of `text`, made. */
  async function textOutput(text: string): Promise<HTMLElement> {
    const host = await generator();
    tile(host, en["nfc.writer.text.label"]).click();
    await flush();
    button(host, en["nfc.wizard.continue"]).click();
    await flush();
    const area = host.querySelector<HTMLTextAreaElement>(".nfc-text-editor textarea")!;
    area.value = text;
    area.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    button(host, SHOW).click();
    await flush();
    expect(host.querySelector(".qr-output")).not.toBeNull();
    return host;
  }

  for (const [text, secret] of [
    ["WIFI:T:WPA;S:Lab;P:motdepasse1;;", "motdepasse1"],
    ["password: hunter2", "hunter2"],
  ]) {
    it(`a Text QR holding a secret goes out under the writer label alone (${secret})`, async () => {
      const host = await textOutput(text);
      await shareAs(host, "card.share.image");
      await flush();
      expect(Dialog.confirm).toHaveBeenCalledTimes(1);
      const [name] = stageMock.mock.calls[0];
      expect(name).toBe("qr-Text.png");
      expect(shareMock).toHaveBeenCalledWith({ files: ["file:///cache/share/qr.png"], title: en["nfc.writer.text.label"] });

      button(host, en["qr.output.print"]).click();
      await flush();
      const { html, title } = printMock.mock.calls[0][0];
      expect(title).toBe(en["nfc.writer.text.label"]);
      expect(html).toContain(`<h1>${en["nfc.writer.text.label"]}</h1>`);
      expect(html).not.toContain("<p>");
      for (const out of [name, JSON.stringify(shareMock.mock.calls[0][0]), html, title]) {
        expect(out).not.toContain(secret);
      }
    });
  }

  it("a Text QR without a secret keeps its title on the outputs", async () => {
    const host = await textOutput("Bonjour Atelier");
    await shareAs(host, "card.share.image");
    await flush();
    expect(Dialog.confirm).not.toHaveBeenCalled();
    expect(stageMock.mock.calls[0][0]).toBe("qr-Text-Bonjour-Atelier.png");
    button(host, en["qr.output.print"]).click();
    await flush();
    const { html, title } = printMock.mock.calls[0][0];
    expect(title).toBe(`${en["nfc.writer.text.label"]} · Bonjour Atelier`);
    expect(html).toContain("<p>Bonjour Atelier</p>");
  });

  it("a double tap opens one dialog and saves one template", async () => {
    const host = await wifiOutput();
    vi.mocked(Dialog.prompt).mockResolvedValue({ value: "Atelier", cancelled: false });
    const save = button(host, en["qr.output.save_template"]);
    save.click();
    save.click();
    await flush();
    expect(Dialog.confirm).toHaveBeenCalledTimes(1);
    expect(Dialog.prompt).toHaveBeenCalledTimes(1);
    expect(await new NfcStore(db).listTemplates()).toHaveLength(1);

    button(host, en["qr.output.share"]).click();
    await flush();
    const image = button(host, en["card.share.image"]);
    image.click();
    image.click();
    await flush();
    expect(Dialog.confirm).toHaveBeenCalledTimes(2);
    expect(shareMock).toHaveBeenCalledTimes(1);
  });

  it("a print that fails says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    printMock.mockRejectedValueOnce(new Error("no print service"));
    const host = await linkOutput();
    button(host, en["qr.output.print"]).click();
    await flush();
    expect(host.textContent).toContain(en["qr.output.print_failed"]);
    expect(warn).toHaveBeenCalled();
  });

  it("the output's template is a QR template, after the secret dialog", async () => {
    const host = await wifiOutput();
    vi.mocked(Dialog.prompt).mockResolvedValueOnce({ value: " Atelier ", cancelled: false });
    button(host, en["qr.output.save_template"]).click();
    await flush();
    expect(Dialog.confirm).toHaveBeenCalledTimes(1);
    const templates = await new NfcStore(db).listTemplates();
    expect(templates).toHaveLength(1);
    expect(templates[0]).toMatchObject({ name: "Atelier", medium: "qr" });
    // A template is stored as given, password included, once the user accepted.
    expect(qrTextOf(templates[0].records)).toBe("WIFI:T:WPA;S:Atelier-Exemple;P:motdepasse1;H:false;;");
    expect(host.textContent).toContain(en["nfc.template.saved"].replace("{name}", "Atelier"));
  });

  it("the wizard's own template in QR asks in QR words and is stored in QR", async () => {
    const host = await generator();
    tile(host, en["nfc.writer.wifi.label"]).click();
    await flush();
    button(host, en["nfc.wizard.continue"]).click();
    await flush();
    type(host.querySelector<HTMLInputElement>(".nfc-wifi__ssid")!, "Atelier-Exemple");
    type(host.querySelector<HTMLInputElement>(".nfc-wifi__password")!, "motdepasse1");
    await flush();
    vi.mocked(Dialog.prompt).mockResolvedValueOnce({ value: "Atelier", cancelled: false });
    const wizard = host.querySelector(".nfc-wizard")!;
    button(wizard, en["nfc.template.save"]).click();
    await flush();
    const asked = vi.mocked(Dialog.confirm).mock.calls[0][0];
    expect(asked.title).toBe(en["qr.secret_title"]);
    expect(asked.message).toBe(en["qr.secret_warning"].replace("{keys}", en["card.wifi.secret"]));
    const templates = await new NfcStore(db).listTemplates();
    expect(templates.map((t) => t.medium)).toEqual(["qr"]);
  });

  /** The output of a note QR code, mounted alone: its note envelope as records, its draft as the item. */
  async function noteOutput(card: CardNote): Promise<HTMLElement> {
    registerBuiltinWriters();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const text = noteEnvelopeText(card);
    const draft = { noteId: null, card, media: {}, odoo: null, format: "erplibre", off: [], lang: "fr" };
    await mount(QrOutputComponent as any, host, {
      env: { databaseService: db },
      props: {
        dataUrl: PNG,
        summary: { label: en["nfc.writer.note.label"], size: text.length, text, items: [{ writerId: "note", draft }] },
        reach: "erplibre",
        records: [toWire(noteEnvelopeRecord(card))],
        settings: { templates: true },
        onEdit: () => {},
        onToNfc: () => {},
      },
    } as any);
    await flush();
    return host;
  }

  it("a note holding a Wi-Fi password goes out under the writer label alone", async () => {
    const wifi = "WIFI:T:WPA;S:Atelier-Exemple;P:motdepasse-invente;H:false;;";
    const host = await noteOutput({ title: wifi, entries: [{ type: "text", text: wifi }] });
    await shareAs(host, "card.share.image");
    await flush();
    expect(Dialog.confirm).toHaveBeenCalledTimes(1);
    expect(vi.mocked(Dialog.confirm).mock.calls[0][0].message).toContain(en["card.wifi.secret"]);
    const [name] = stageMock.mock.calls[0];
    expect(name).toBe("qr-Note.png");
    button(host, en["qr.output.print"]).click();
    await flush();
    const { html, title } = printMock.mock.calls[0][0];
    expect(title).toBe(en["nfc.writer.note.label"]);
    for (const out of [name, JSON.stringify(shareMock.mock.calls[0][0]), html, title]) {
      expect(out).not.toContain("motdepasse-invente");
    }
  });

  it("a note without a secret keeps its title on the outputs", async () => {
    const host = await noteOutput({ title: "Salle 12", entries: [{ type: "text", text: "Clé au comptoir" }] });
    await shareAs(host, "card.share.image");
    await flush();
    expect(Dialog.confirm).not.toHaveBeenCalled();
    expect(stageMock.mock.calls[0][0]).toBe("qr-Note-Salle-12.png");
  });

  it("qrShareName keeps only the title", () => {
    expect(qrShareName("Wi-Fi · Atelier Exemple")).toBe("qr-Wi-Fi-Atelier-Exemple.png");
    expect(qrShareName("  ")).toBe("qr-code.png");
    expect(qrShareName("Contact · Jeanne Exemple")).toBe("qr-Contact-Jeanne-Exemple.png");
    expect(qrShareName("x".repeat(60))).toBe(`qr-${"x".repeat(40)}.png`);
    expect(qrShareName("../../é/x")).toBe("qr-é-x.png");
    // Letters outside the BMP count as one each: no lone surrogate at the cut.
    const cut = qrShareName("x" + "𝐀".repeat(40));
    expect(cut).toBe(`qr-x${"𝐀".repeat(39)}.png`);
    expect(cut).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});
