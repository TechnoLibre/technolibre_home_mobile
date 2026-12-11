// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the QR screen on the real Owl.
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/camera", () => ({
  Camera: { chooseFromGallery: vi.fn() },
  MediaTypeSelection: { Photo: 0, Video: 1, All: 2 },
}));
// The @capacitor/core mock says "web": reading shows through this helper.
vi.mock("../plugins/qrScanPlugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../plugins/qrScanPlugin")>()),
  qrReadAvailable: vi.fn(() => true),
}));

import { mount } from "@odoo/owl";
import { Camera } from "@capacitor/camera";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { OptionsQrComponent } from "../components/options/qr/options_qr_component";
import { GALLERY_CANCELLED, scanErrorKey } from "../components/options/qr/qr_read_panel_component";
import { translations as en } from "../i18n/en";
import { QrScanPermissionError, QrScanUnavailableError, qrReadAvailable } from "../plugins/qrScanPlugin";
import { DatabaseService } from "../services/databaseService";
import { decodeRecord, fromWire } from "../services/nfc/ndef";
import { NfcStore } from "../services/nfc/nfcStore";
import { setNfcSetting } from "../services/nfc/nfcSettings";

const WIFI = "WIFI:T:WPA;S:Atelier-Exemple;P:exemple-secret;;";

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

const SCAN = "📷 " + en["qr.scan.action"];
const IMAGE = "🖼 " + en["qr.image.action"];

describe("OptionsQrComponent mounted › the reader", () => {
  let db: DatabaseService;
  let qr: { scan: ReturnType<typeof vi.fn>; decodeImage: ReturnType<typeof vi.fn>; openAppSettings: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem("app_lang", "en");
    db = new DatabaseService();
    await db.initialize();
    await db.createNfcTables();
    await db.addCardMediumColumns();
    qr = { scan: vi.fn(), decodeImage: vi.fn(), openAppSettings: vi.fn(async () => undefined) };
    __setPluginMock("QrScan", qr);
    vi.mocked(qrReadAvailable).mockReturnValue(true);
  });

  afterEach(() => {
    __clearPluginMocks();
    vi.mocked(Camera.chooseFromGallery).mockReset();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  async function screen(): Promise<HTMLElement> {
    const host = document.createElement("div");
    document.body.appendChild(host);
    await mount(OptionsQrComponent as any, host, { env: { databaseService: db } } as any);
    await flush();
    return host;
  }

  it("shows the Read tab and the screen title", async () => {
    const host = await screen();
    expect(host.querySelector("h1")?.textContent?.trim()).toBe(en["heading.qr"]);
    const tab = host.querySelector("[role=tab]") as HTMLElement;
    expect(tab.textContent).toBe(en["qr.tab.read"]);
    expect(tab.getAttribute("aria-selected")).toBe("true");
  });

  it("on web the reader shows only the generate-only line", async () => {
    vi.mocked(qrReadAvailable).mockReturnValue(false);
    const host = await screen();
    expect(labels(host)).not.toContain(SCAN);
    expect(labels(host)).not.toContain(IMAGE);
    expect(host.textContent).toContain(en["qr.web.generate_only"]);
  });

  it("a scan stores a masked QR read", async () => {
    qr.scan.mockResolvedValue({ value: WIFI });
    const host = await screen();
    button(host, SCAN).click();
    await flush();

    expect(host.textContent).toContain(en["qr.read.last"]);
    expect(host.textContent).toContain("Atelier-Exemple");
    expect(host.querySelector(".nfc-records__kind")?.textContent).toBe(en["nfc.kind.wifi"]);
    const rows = await new NfcStore(db).listReads();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ uid: "", chip: "qr", medium: "qr", origin: "read", masked: true });
    expect(decodeRecord(fromWire(rows[0].records[0]))).toMatchObject({ kind: "text", text: "WIFI:T:WPA;S:Atelier-Exemple;P:;;" });
  });

  it("a cancelled scan says nothing; a double tap scans once", async () => {
    let finish: (v: unknown) => void = () => undefined;
    qr.scan.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const host = await screen();
    button(host, SCAN).click();
    button(host, SCAN).click();
    await flush();
    expect(qr.scan).toHaveBeenCalledTimes(1);
    finish(Promise.reject(Object.assign(new Error("cancelled"), { code: "CANCELLED" })));
    await flush();
    expect(host.querySelector(".nfc__message")).toBeNull();
    expect(host.textContent).not.toContain(en["qr.read.last"]);
    expect(await new NfcStore(db).listReads()).toEqual([]);
  });

  it("scan errors give the translated text", () => {
    expect(scanErrorKey(new QrScanPermissionError(false))).toBe("qr.scan.camera_denied");
    expect(scanErrorKey(new QrScanPermissionError(true))).toBe("qr.scan.camera_blocked");
    expect(scanErrorKey(new QrScanUnavailableError("x"))).toBe("qr.scan.unavailable");
    expect(scanErrorKey(new Error("x"))).toBe("qr.scan.unavailable");
  });

  it("a refused camera says so; once blocked it offers the app settings", async () => {
    qr.scan.mockRejectedValue(Object.assign(new Error("denied"), { code: "CAMERA_DENIED" }));
    const host = await screen();
    button(host, SCAN).click();
    await flush();
    expect(host.textContent).toContain(en["qr.scan.camera_denied"]);
    expect(labels(host)).not.toContain(en["qr.scan.open_settings"]);

    qr.scan.mockRejectedValue(Object.assign(new Error("blocked"), { code: "CAMERA_BLOCKED" }));
    button(host, SCAN).click();
    await flush();
    expect(host.textContent).toContain(en["qr.scan.camera_blocked"]);
    button(host, en["qr.scan.open_settings"]).click();
    await flush();
    expect(qr.openAppSettings).toHaveBeenCalledTimes(1);

    qr.scan.mockRejectedValue(Object.assign(new Error("no camera"), { code: "UNAVAILABLE" }));
    button(host, SCAN).click();
    await flush();
    expect(host.textContent).toContain(en["qr.scan.unavailable"]);
    expect(labels(host)).not.toContain(en["qr.scan.open_settings"]);
  });

  it("an image is decoded and shown", async () => {
    vi.mocked(Camera.chooseFromGallery).mockResolvedValue({ results: [{ type: 0, uri: "file:///x/a.png" }] } as any);
    qr.decodeImage.mockResolvedValue({ text: "https://example.org/a" });
    const host = await screen();
    button(host, IMAGE).click();
    await flush();
    expect(Camera.chooseFromGallery).toHaveBeenCalledWith({ mediaType: 0, limit: 1 });
    expect(qr.decodeImage).toHaveBeenCalledWith({ path: "file:///x/a.png" });
    expect(host.textContent).toContain("https://example.org/a");
    expect(await new NfcStore(db).listReads()).toHaveLength(1);
  });

  it("an image without QR says so", async () => {
    vi.mocked(Camera.chooseFromGallery).mockResolvedValue({ results: [{ type: 0, uri: "file:///x/a.png" }] } as any);
    qr.decodeImage.mockResolvedValue({ text: null });
    const host = await screen();
    button(host, IMAGE).click();
    await flush();
    expect(host.textContent).toContain(en["qr.image.none"]);
  });

  it("an image that cannot be read says so; a picker closed without a choice says nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(Camera.chooseFromGallery).mockResolvedValue({ results: [{ type: 0, uri: "file:///x/a.png" }] } as any);
    qr.decodeImage.mockRejectedValue(new Error("decodeImage failed"));
    const host = await screen();
    button(host, IMAGE).click();
    await flush();
    expect(host.textContent).toContain(en["qr.image.failed"]);
    expect(warn).toHaveBeenCalled();

    warn.mockClear();
    const cancelled = Object.assign(new Error("Couldn't choose media from the gallery because the process was canceled."), {
      code: GALLERY_CANCELLED,
    });
    vi.mocked(Camera.chooseFromGallery).mockRejectedValue(cancelled);
    button(host, IMAGE).click();
    await flush();
    expect(host.querySelector(".nfc__message")).toBeNull();
    expect(warn).toHaveBeenCalledWith("[qr] gallery:", cancelled);
    vi.mocked(Camera.chooseFromGallery).mockResolvedValue({ results: [] } as any);
    button(host, IMAGE).click();
    await flush();
    expect(host.querySelector(".nfc__message")).toBeNull();
    expect(qr.decodeImage).toHaveBeenCalledTimes(1);
  });

  it("a picker that fails says the image could not be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failure = Object.assign(new Error("Couldn't choose media from the gallery."), { code: "OS-PLUG-CAMR-0018" });
    vi.mocked(Camera.chooseFromGallery).mockRejectedValue(failure);
    const host = await screen();
    button(host, IMAGE).click();
    await flush();
    expect(host.textContent).toContain(en["qr.image.failed"]);
    expect(warn).toHaveBeenCalledWith("[qr] gallery:", failure);
    expect(qr.decodeImage).not.toHaveBeenCalled();
  });

  it("history off stores nothing", async () => {
    setNfcSetting("history", false);
    qr.scan.mockResolvedValue({ value: "abc" });
    const host = await screen();
    button(host, SCAN).click();
    await flush();
    expect(host.textContent).toContain("abc");
    expect(await new NfcStore(db).listReads()).toEqual([]);
  });
});
