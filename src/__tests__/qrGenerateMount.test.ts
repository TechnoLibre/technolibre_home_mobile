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

import { mount } from "@odoo/owl";
import { __clearPluginMocks } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { OptionsQrComponent } from "../components/options/qr/options_qr_component";
import { translations as en } from "../i18n/en";
import { renderQr } from "../services/card/qrImage";
import { DatabaseService } from "../services/databaseService";
import { MIME_ERPLIBRE_JSON, mimeRecord, textRecord, toWire } from "../services/nfc/ndef";
import { noteEnvelopeText } from "../services/nfc/noteCard";
import { NfcStore } from "../services/nfc/nfcStore";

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

/** The step-1 tile whose label is `label`. */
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

const SHOW = en["qr.write.show"];

describe("OptionsQrComponent mounted › the generator", () => {
  let db: DatabaseService;

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem("app_lang", "en");
    db = new DatabaseService();
    await db.initialize();
    await db.createNfcTables();
    await db.addCardMediumColumns();
    vi.mocked(renderQr).mockClear();
    vi.mocked(Dialog.confirm).mockClear();
  });

  afterEach(() => {
    __clearPluginMocks();
    document.body.innerHTML = "";
  });

  let screen: any;

  /** The QR screen on its Générer tab; the screen component is left in `screen`. */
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

  /** Picks the tile `label` and continues to step 2. */
  async function verify(host: HTMLElement, label: string): Promise<void> {
    tile(host, label).click();
    await flush();
    button(host, en["nfc.wizard.continue"]).click();
    await flush();
  }

  it("lists no copy tile, no add button, no open-app box", async () => {
    const host = await generator();
    const tiles = Array.from(host.querySelectorAll(".nfc-tile__label")).map((n) => n.textContent);
    const ids = ["contact", "note", "text", "link", "json", "geo", "wifi"];
    expect(tiles).toEqual(ids.map((id) => en[`nfc.writer.${id}.label` as keyof typeof en]));
    expect(tiles).not.toContain(en["nfc.writer.copy.label"]);

    await verify(host, en["nfc.writer.link.label"]);
    expect(labels(host)).not.toContain(en["nfc.write.add"]);
    expect(host.textContent).not.toContain(en["nfc.write.open_app"]);
    expect(labels(host)).toContain(SHOW);
    expect(labels(host)).not.toContain(en["nfc.write.submit"]);
    expect(host.querySelector(".nfc-wizard__title")?.textContent).toBe(en["nfc.writer.link.label"]);
    expect(host.textContent).toContain(en["qr.step.3"]);
    expect(host.textContent).not.toContain(en["nfc.step.3"]);

    type(host.querySelector<HTMLInputElement>("input[type=url]")!, "https://example.org/a");
    await flush();
    expect(host.textContent).toContain(en["qr.reach.anywhere"]);
    expect(host.querySelectorAll(".nfc-gauge__tier")).toHaveLength(4);
  });

  it("Wi-Fi: Show the QR code gives the PNG and the summary", async () => {
    const host = await generator();
    await verify(host, en["nfc.writer.wifi.label"]);
    expect(button(host, SHOW).disabled).toBe(true);

    type(host.querySelector<HTMLInputElement>(".nfc-wifi__ssid")!, "Atelier-Exemple");
    type(host.querySelector<HTMLInputElement>(".nfc-wifi__password")!, "motdepasse1");
    await flush();
    expect(button(host, SHOW).disabled).toBe(false);
    expect(host.textContent).not.toContain("motdepasse1");
    // The hidden flag measures -1 byte ("H:true" is shorter): its row shows no size.
    const hiddenRow = Array.from(host.querySelectorAll(".nfc-part")).find(
      (row) => row.querySelector(".nfc-part__label")?.textContent === en["nfc.part.hidden"],
    )!;
    expect(hiddenRow.querySelector(".nfc-part__size")).toBeNull();

    button(host, SHOW).click();
    await flush();

    expect(renderQr).toHaveBeenCalledWith("WIFI:T:WPA;S:Atelier-Exemple;P:motdepasse1;H:false;;");
    expect(Dialog.confirm).not.toHaveBeenCalled();
    const output = host.querySelector(".qr-output") as HTMLElement;
    expect(output.textContent).toContain(en["qr.output.ready"]);
    expect(output.querySelector<HTMLImageElement>("img.qr-output__img")?.getAttribute("src")).toBe(PNG);
    expect(output.textContent).toContain("Wi-Fi · Atelier-Exemple");
    expect(output.textContent).toContain(en["qr.reach.anywhere"]);
    expect(output.textContent).not.toContain("motdepasse1");
    expect(host.textContent).not.toContain("motdepasse1");
  });

  it("the Wi-Fi editor hides the password of an open network, shows it on demand, warns on a raw key", async () => {
    const host = await generator();
    await verify(host, en["nfc.writer.wifi.label"]);
    const radios = () => Array.from(host.querySelectorAll<HTMLInputElement>(".nfc-wifi__security input[type=radio]"));
    expect(radios().map((r) => r.value)).toEqual(["wpa", "sae", "open"]);

    const password = host.querySelector<HTMLInputElement>(".nfc-wifi__password")!;
    expect(password.type).toBe("password");
    const eye = host.querySelector<HTMLButtonElement>(".nfc-wifi__eye")!;
    expect(eye.getAttribute("aria-label")).toBe(en["nfc.wifi.show_password"]);
    eye.click();
    await flush();
    expect(host.querySelector<HTMLInputElement>(".nfc-wifi__password")!.type).toBe("text");
    expect(eye.getAttribute("aria-pressed")).toBe("true");

    type(host.querySelector<HTMLInputElement>(".nfc-wifi__password")!, "0123456789abcdef".repeat(4));
    await flush();
    expect(host.textContent).toContain(en["nfc.wifi.hex_key"]);

    const open = radios().find((r) => r.value === "open")!;
    open.checked = true;
    open.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
    expect(host.querySelector(".nfc-wifi__password")).toBeNull();
    expect(host.textContent).not.toContain(en["nfc.wifi.hex_key"]);
    const parts = Array.from(host.querySelectorAll(".nfc-part__label")).map((n) => n.textContent);
    expect(parts).toEqual([en["nfc.part.ssid"], en["nfc.part.hidden"]]);
  });

  it("a template of two contents is greyed: a QR code holds one", async () => {
    await new NfcStore(db).saveTemplate("Deux", [textRecord("un", "fr"), textRecord("deux", "fr")].map(toWire));
    const host = await generator();
    // The wizard reads its templates from the database once mounted, then renders them.
    await flush();
    const recent = host.querySelector<HTMLButtonElement>(".nfc-recent")!;
    expect(recent.classList.contains("nfc-recent--off")).toBe(true);
    expect(recent.textContent).toContain(en["card.template.nfc_only"].replace("{count}", "2"));
    recent.click();
    await flush();
    expect(host.querySelector(".nfc-steps [aria-current=step]")?.textContent).toBe(en["nfc.step.1"]);

    button(host, en["nfc.template.title"]).click();
    await flush();
    const row = host.querySelector(".nfc-write__template")!;
    expect(row.classList.contains("nfc-write__template--off")).toBe(true);
    expect(row.textContent).toContain(en["card.template.origin_nfc"]);
    expect(row.textContent).toContain(en["card.template.nfc_only"].replace("{count}", "2"));
    expect(button(row, en["nfc.template.load"]).disabled).toBe(true);
  });

  it("a too dense text keeps the wizard and says so", async () => {
    vi.mocked(renderQr).mockResolvedValueOnce({ ok: false, error: "too_dense" });
    const host = await generator();
    await verify(host, en["nfc.writer.link.label"]);
    type(host.querySelector<HTMLInputElement>("input[type=url]")!, "https://example.org/a");
    await flush();
    button(host, SHOW).click();
    await flush();
    expect(host.querySelector(".qr-output")).toBeNull();
    expect(host.textContent).toContain(en["qr.error.too_dense"]);
  });

  it("a too large note is refused with its heaviest part", async () => {
    const card = { title: "Atelier", entries: [{ type: "text" as const, text: "x".repeat(1000) }] };
    await new NfcStore(db).saveTemplate("Longue", [toWire(mimeRecord(MIME_ERPLIBRE_JSON, noteEnvelopeText(card)))]);
    const host = await generator();
    button(host, en["nfc.template.title"]).click();
    await flush();
    button(host, en["nfc.template.load"]).click();
    await flush();

    expect(host.textContent).toContain(en["qr.gauge.too_big"]);
    expect(host.textContent).toContain(en["nfc.gauge.largest"].replace("{part}", en["nfc.part.text"]));
    expect(button(host, SHOW).disabled).toBe(true);

    const text = Array.from(host.querySelectorAll<HTMLLabelElement>(".nfc-part")).find(
      (row) => row.querySelector(".nfc-part__label")?.textContent === en["nfc.part.text"],
    )!;
    const check = text.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    check.checked = false;
    check.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();

    expect(host.textContent).not.toContain(en["qr.gauge.too_big"]);
    expect(button(host, SHOW).disabled).toBe(false);
  });

  it("Edit returns to the wizard with its drafts", async () => {
    const host = await generator();
    await verify(host, en["nfc.writer.link.label"]);
    type(host.querySelector<HTMLInputElement>("input[type=url]")!, "https://example.org/a");
    await flush();
    const wizard = host.querySelector(".nfc-wizard");

    button(host, SHOW).click();
    await flush();
    expect(renderQr).toHaveBeenCalledWith("https://example.org/a");
    expect(host.querySelector(".qr-output")).not.toBeNull();
    expect(wizard?.closest(".nfc__hidden")).not.toBeNull();
    expect(screen.state.items).toEqual([{ writerId: "link", draft: { url: "https://example.org/a" } }]);

    button(host, en["qr.output.edit"]).click();
    await flush();
    expect(host.querySelector(".qr-output")).toBeNull();
    expect(host.querySelector(".nfc-wizard")).toBe(wizard);
    expect(wizard?.closest(".nfc__hidden")).toBeNull();
    expect(host.querySelector<HTMLInputElement>("input[type=url]")?.value).toBe("https://example.org/a");
    expect(labels(host)).toContain(SHOW);

    // The items kept for the hand-off are copies: an edit leaves them as shown.
    type(host.querySelector<HTMLInputElement>("input[type=url]")!, "https://example.org/b");
    await flush();
    expect(screen.state.items[0].draft.url).toBe("https://example.org/a");
  });
});
