// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the records view on the real Owl.
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/device", () => ({ Device: { getInfo: vi.fn() } }));
const PNG = "data:image/png;base64,iVBORw0KGgo=";
vi.mock("../services/card/qrImage", () => ({
  QR_MAX_VERSION: 25,
  renderQr: vi.fn(async () => ({ ok: true, dataUrl: PNG, version: 3 })),
}));
const shareMock = vi.hoisted(() => vi.fn());
vi.mock("@capacitor/share", () => ({ Share: { share: shareMock } }));
vi.mock("../plugins/noteSharePlugin", () => ({
  NOTE_SHARE_CANCELLED: "CANCELLED",
  NoteShare: { print: vi.fn() },
}));
const stageMock = vi.hoisted(() => vi.fn());
vi.mock("../services/share/noteShareFiles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/share/noteShareFiles")>()),
  stageShareData: stageMock,
}));

import { Component, mount, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { NfcRecordsViewComponent } from "../components/options/nfc/nfc_records_view_component";
import { NoteService } from "../services/note/noteService";
import type { Note } from "../models/note";
import { renderQr } from "../services/card/qrImage";
import { noteEnvelopeRecord } from "../services/nfc/noteCard";
import { aarRecord, textRecord, toWire } from "../services/nfc/ndef";
import type { WireRecord } from "../services/nfc/ndef";

const WIFI = "WIFI:T:WPA;S:Maison;P:secret123;;";

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 30));
};

async function mounted(
  records: WireRecord[],
  props: Record<string, unknown> = {},
  env: Record<string, unknown> = {},
): Promise<HTMLElement> {
  localStorage.setItem("app_lang", "en");
  const host = document.createElement("div");
  document.body.appendChild(host);
  await mount(NfcRecordsViewComponent as any, host, { props: { records, ...props }, env } as any);
  await flush();
  return host;
}

const find = (root: ParentNode, label: string) =>
  Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === label);

const wifiRecords = () => [toWire(textRecord(WIFI, ""))];

describe("records view › Generate a QR / On an NFC card", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("Generate a QR hands the read Wi-Fi with its password to onReemit(\"qr\")", async () => {
    const confirm = vi.spyOn(Dialog, "confirm");
    const onReemit = vi.fn();
    const host = await mounted(wifiRecords(), { medium: "qr", onReemit });
    find(host, "Generate a QR")!.click();
    await flush();
    expect(onReemit).toHaveBeenCalledTimes(1);
    const [h, target] = onReemit.mock.calls[0];
    expect(target).toBe("qr");
    expect(h.masked).toBe(false);
    expect(h.items[0].writerId).toBe("wifi");
    expect(h.items[0].draft.password).toBe("secret123");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("On an NFC card is offered on the QR screen on native only", async () => {
    const spy = vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    const onReemit = vi.fn();
    expect(find(await mounted(wifiRecords(), { medium: "qr", onReemit }), "On an NFC card")).toBeUndefined();
    document.body.innerHTML = "";
    spy.mockReturnValue(true);
    const host = await mounted(wifiRecords(), { medium: "qr", onReemit });
    find(host, "On an NFC card")!.click();
    await flush();
    expect(onReemit).toHaveBeenCalledTimes(1);
    expect(onReemit.mock.calls[0][1]).toBe("nfc");
    expect(onReemit.mock.calls[0][0].items[0].writerId).toBe("wifi");
  });

  it("no NFC button on the NFC screen", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    const host = await mounted(wifiRecords(), { medium: "nfc", onReemit: vi.fn() });
    expect(find(host, "On an NFC card")).toBeUndefined();
    expect(find(host, "Generate a QR")).toBeDefined();
  });

  it("no handoff buttons without onReemit", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    const host = await mounted(wifiRecords(), { medium: "qr" });
    expect(find(host, "Generate a QR")).toBeUndefined();
    expect(find(host, "On an NFC card")).toBeUndefined();
  });

  it("an unknown record gives no Generate / NFC button", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    const host = await mounted([toWire(aarRecord("com.example.app"))], { medium: "qr", onReemit: vi.fn() });
    expect(find(host, "Generate a QR")).toBeUndefined();
    expect(find(host, "On an NFC card")).toBeUndefined();
  });

  it("a note envelope offers Generate a QR, with a note item, and keeps its import button", async () => {
    const onReemit = vi.fn();
    const records = [toWire(noteEnvelopeRecord({ title: "Liste", entries: [{ type: "text", text: "pain" }] }))];
    const host = await mounted(records, { medium: "qr", onReemit });
    expect(find(host, "Import into my notes")).toBeDefined();
    find(host, "Generate a QR")!.click();
    await flush();
    expect(onReemit).toHaveBeenCalledTimes(1);
    expect(onReemit.mock.calls[0][1]).toBe("qr");
    expect(onReemit.mock.calls[0][0].items.map((i: { writerId: string }) => i.writerId)).toEqual(["note"]);
  });

  it("a masked read hands its contents masked, and offers no handoff when its secret cannot be retyped", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    const onReemit = vi.fn();
    const masked = [toWire(textRecord("WIFI:T:WPA;S:Maison;P:;;", ""))];
    const host = await mounted(masked, { medium: "qr", onReemit, masked: true });
    find(host, "Generate a QR")!.click();
    await flush();
    expect(onReemit.mock.calls[0][0].masked).toBe(true);
    document.body.innerHTML = "";
    const lost = [toWire(textRecord("WIFI:T:nopass;S:Maison;P:;;", ""))];
    const none = await mounted(lost, { medium: "qr", onReemit, masked: true });
    expect(find(none, "Generate a QR")).toBeUndefined();
    expect(find(none, "On an NFC card")).toBeUndefined();
  });

  it("a note envelope imported says so once, as a success, and offers no New note / Add to a note", async () => {
    const { NoteService } = await import("../services/note/noteService");
    const service = new NoteService({ trigger: vi.fn() } as any, { addNote: vi.fn().mockResolvedValue(undefined) } as any);
    vi.spyOn(service, "getNewId").mockReturnValue("id-1");
    localStorage.setItem("app_lang", "en");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const records = [toWire(noteEnvelopeRecord({ title: "Liste", entries: [{ type: "text", text: "pain" }] }))];
    await mount(NfcRecordsViewComponent as any, host, {
      props: { records, medium: "qr", onReemit: vi.fn() },
      env: { noteService: service, eventBus: { dispatchEvent: vi.fn() } },
    } as any);
    await flush();
    expect(find(host, "New note")).toBeUndefined();
    expect(find(host, "Add to a note")).toBeUndefined();
    find(host, "Import into my notes")!.click();
    await flush();
    const said = Array.from(host.querySelectorAll("p")).filter((p) => p.textContent?.includes("added to your notes"));
    expect(said.map((p) => p.className)).toEqual(["nfc__message"]);
  });
});

describe("records view › Share…", () => {
  const URL_TEXT = "https://example.org/a";
  const urlRecords = () => [toWire(textRecord(URL_TEXT, ""))];
  /** Hosts the view under a parent whose `state.records` the test replaces: a new read. */
  async function mountedUnderParent(records: WireRecord[]) {
    localStorage.setItem("app_lang", "en");
    const host = document.createElement("div");
    document.body.appendChild(host);
    class Parent extends Component {
      static components = { NfcRecordsViewComponent };
      static template = xml`<NfcRecordsViewComponent records="state.records"/>`;
      state = useState({ records });
    }
    const parent = (await mount(Parent as any, host, { env: {} } as any)) as any;
    await flush();
    return { host, parent };
  }

  beforeEach(() => {
    shareMock.mockReset().mockResolvedValue(undefined);
    stageMock.mockReset().mockResolvedValue("file:///cache/share/qr-code.png");
    vi.mocked(renderQr).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("share as text sends the link", async () => {
    const host = await mounted(urlRecords());
    find(host, "Share…")!.click();
    await flush();
    expect(host.querySelector("[role=dialog]")).not.toBeNull();
    find(host, "As text")!.click();
    await flush();
    expect(shareMock).toHaveBeenCalledTimes(1);
    expect(shareMock.mock.calls[0][0]).toMatchObject({ text: URL_TEXT });
    expect(host.querySelector("[role=dialog]")).toBeNull();
  });

  it("share as image renders and stages the QR", async () => {
    const confirm = vi.spyOn(Dialog, "confirm");
    const host = await mounted(urlRecords());
    find(host, "Share…")!.click();
    await flush();
    find(host, "As a QR image")!.click();
    await flush();
    expect(renderQr).toHaveBeenCalledWith(URL_TEXT);
    expect(stageMock).toHaveBeenCalledWith("qr-code.png", "iVBORw0KGgo=");
    expect(shareMock).toHaveBeenCalledTimes(1);
    expect(shareMock.mock.calls[0][0]).toMatchObject({ files: ["file:///cache/share/qr-code.png"] });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("share as image of a Wi-Fi asks the secret question and stops on No", async () => {
    const confirm = vi.spyOn(Dialog, "confirm").mockResolvedValue({ value: false });
    const host = await mounted(wifiRecords());
    find(host, "Share…")!.click();
    await flush();
    find(host, "As a QR image")!.click();
    await flush();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(renderQr).not.toHaveBeenCalled();
    expect(shareMock).not.toHaveBeenCalled();
  });

  it("a masked row cannot share as image", async () => {
    const host = await mounted([toWire(textRecord("WIFI:T:WPA;S:Maison;P:;;", ""))], { masked: true });
    find(host, "Share…")!.click();
    await flush();
    expect(find(host, "As a QR image")!.disabled).toBe(true);
    expect(host.textContent).toContain("The hidden password must be retyped first");
    find(host, "As a QR image")!.click();
    await flush();
    expect(shareMock).not.toHaveBeenCalled();
  });

  it("a text too long for one QR code cannot share as image", async () => {
    const host = await mounted([toWire(textRecord("a".repeat(1200), ""))]);
    find(host, "Share…")!.click();
    await flush();
    expect(find(host, "As a QR image")!.disabled).toBe(true);
    expect(host.textContent).toContain("Too long for one QR code");
  });

  it("a record that cannot be decoded gives no Share… button and does not break the view", async () => {
    const host = await mounted([{ ...toWire(textRecord(URL_TEXT, "")), payload: "***not base64***" }]);
    expect(find(host, "Share…")).toBeUndefined();
  });

  it("a new read closes the share sheet", async () => {
    const { host, parent } = await mountedUnderParent(urlRecords());
    find(host, "Share…")!.click();
    await flush();
    expect(host.querySelector("[role=dialog]")).not.toBeNull();
    parent.state.records = [toWire(textRecord("https://example.org/b", ""))];
    await flush();
    expect(host.querySelector("[role=dialog]")).toBeNull();
  });

  it("cancelling the chooser says nothing, any other failure says so", async () => {
    const host = await mounted(urlRecords());
    shareMock.mockRejectedValueOnce({ message: "Share canceled" });
    find(host, "Share…")!.click();
    await flush();
    find(host, "As text")!.click();
    await flush();
    expect(host.textContent).not.toContain("Sharing failed");
    shareMock.mockRejectedValueOnce(new Error("x"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    find(host, "Share…")!.click();
    await flush();
    find(host, "As text")!.click();
    await flush();
    expect(host.textContent).toContain("Sharing failed");
  });
});

describe("records view › the Wi-Fi password question", () => {
  const PICKED = { id: "note-7", title: "Chantier", entries: [] } as unknown as Note;

  /** A note service whose writes are spies, so a test reads the text a note received. */
  function noteEnv() {
    let n = 0;
    const eventBus = { trigger: vi.fn() };
    const service = new NoteService(eventBus as any, { addNote: vi.fn().mockResolvedValue(undefined) } as any);
    vi.spyOn(service, "getNewId").mockImplementation(() => `id-${++n}`);
    const add = vi.spyOn(service.crud, "add");
    vi.spyOn(service, "getMatch").mockImplementation(async () => structuredClone(PICKED));
    const edit = vi.spyOn(service.crud, "editSince").mockImplementation(async (_id, mine) => ({ mine, saved: mine }));
    return { env: { noteService: service, eventBus: { dispatchEvent: vi.fn() } }, add, edit };
  }
  const textsOf = (note: Note) => note.entries.map((e) => (e.params as { text: string }).text).join("\n");

  beforeEach(() => {
    vi.mocked(Dialog.confirm).mockClear();
    shareMock.mockReset().mockResolvedValue(undefined);
    localStorage.setItem("app_lang", "en");
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => undefined) }, configurable: true });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("New note asks and leaves the password out on No", async () => {
    const confirm = vi.spyOn(Dialog, "confirm").mockResolvedValue({ value: false });
    const { env, add } = noteEnv();
    const host = await mounted(wifiRecords(), {}, env);
    find(host, "New note")!.click();
    await flush();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatchObject({
      title: "Include the Wi-Fi password?",
      okButtonTitle: "Include",
      cancelButtonTitle: "Leave out",
    });
    expect(confirm.mock.calls[0][0].message).toContain("Maison");
    const text = textsOf(add.mock.calls[0][0] as Note);
    expect(text).not.toContain("secret123");
    expect(text).toContain("S:Maison");
    expect(text).toContain("T:WPA");
  });

  it("New note keeps the password on Yes", async () => {
    vi.spyOn(Dialog, "confirm").mockResolvedValue({ value: true });
    const { env, add } = noteEnv();
    const host = await mounted(wifiRecords(), {}, env);
    find(host, "New note")!.click();
    await flush();
    expect(textsOf(add.mock.calls[0][0] as Note)).toContain("P:secret123");
  });

  it("a dismissed question counts as No", async () => {
    vi.spyOn(Dialog, "confirm").mockResolvedValue({ value: undefined as unknown as boolean });
    const { env, add } = noteEnv();
    const host = await mounted(wifiRecords(), {}, env);
    find(host, "New note")!.click();
    await flush();
    expect(textsOf(add.mock.calls[0][0] as Note)).not.toContain("secret123");
  });

  it("Add to a note asks too", async () => {
    const confirm = vi.spyOn(Dialog, "confirm").mockResolvedValue({ value: false });
    const { env, edit } = noteEnv();
    // The picker is a child component: mount the view itself and call the method its onPick calls.
    localStorage.setItem("app_lang", "en");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const view = (await mount(NfcRecordsViewComponent as any, host, {
      props: { records: wifiRecords() },
      env,
    } as any)) as any;
    await flush();
    await view.appendToNote(0, view.views[0], PICKED);
    expect(confirm).toHaveBeenCalledTimes(1);
    const text = textsOf(edit.mock.calls[0][1] as Note);
    expect(text).not.toContain("secret123");
    expect(text).toContain("S:Maison");
  });

  it("Share as text asks too", async () => {
    const confirm = vi.spyOn(Dialog, "confirm").mockResolvedValue({ value: false });
    const host = await mounted(wifiRecords());
    find(host, "Share…")!.click();
    await flush();
    find(host, "As text")!.click();
    await flush();
    expect(confirm).toHaveBeenCalledTimes(1);
    const shared = shareMock.mock.calls[0][0].text as string;
    expect(shared).not.toContain("secret123");
    expect(shared).toContain("T:WPA");
  });

  it("Share as text keeps the password on Yes", async () => {
    vi.spyOn(Dialog, "confirm").mockResolvedValue({ value: true });
    const host = await mounted(wifiRecords());
    find(host, "Share…")!.click();
    await flush();
    find(host, "As text")!.click();
    await flush();
    expect(shareMock.mock.calls[0][0].text).toBe(WIFI);
  });

  it("Copy the password does not ask", async () => {
    const confirm = vi.spyOn(Dialog, "confirm");
    const host = await mounted(wifiRecords());
    find(host, "Copy the password")!.click();
    await flush();
    expect(confirm).not.toHaveBeenCalled();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("secret123");
  });

  it("Generate a QR does not ask", async () => {
    const confirm = vi.spyOn(Dialog, "confirm");
    const onReemit = vi.fn();
    const host = await mounted(wifiRecords(), { medium: "nfc", onReemit });
    find(host, "Generate a QR")!.click();
    await flush();
    expect(confirm).not.toHaveBeenCalled();
    expect(onReemit).toHaveBeenCalled();
  });

  const WIFI_IN_TEXT = "Accès invité\nWIFI:T:WPA;S:Maison;P:secret123;;";
  const textWithWifi = () => [toWire(textRecord(WIFI_IN_TEXT, ""))];

  it("a text holding a WIFI: line asks before New note, and leaves the password out on No", async () => {
    const confirm = vi.spyOn(Dialog, "confirm").mockResolvedValue({ value: false });
    const { env, add } = noteEnv();
    const host = await mounted(textWithWifi(), {}, env);
    find(host, "New note")!.click();
    await flush();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatchObject({ title: "Include the Wi-Fi password?" });
    expect(textsOf(add.mock.calls[0][0] as Note)).toBe("Accès invité\nWIFI:T:WPA;S:Maison;P:;;");
  });

  it("a text holding a WIFI: line keeps the password on Yes", async () => {
    vi.spyOn(Dialog, "confirm").mockResolvedValue({ value: true });
    const { env, add } = noteEnv();
    const host = await mounted(textWithWifi(), {}, env);
    find(host, "New note")!.click();
    await flush();
    expect(textsOf(add.mock.calls[0][0] as Note)).toBe(WIFI_IN_TEXT);
  });

  it("a text holding a WIFI: line asks before Add to a note and Share as text", async () => {
    const confirm = vi.spyOn(Dialog, "confirm").mockResolvedValue({ value: false });
    const { env, edit } = noteEnv();
    localStorage.setItem("app_lang", "en");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const view = (await mount(NfcRecordsViewComponent as any, host, { props: { records: textWithWifi() }, env } as any)) as any;
    await flush();
    await view.appendToNote(0, view.views[0], PICKED);
    expect(textsOf(edit.mock.calls[0][1] as Note)).not.toContain("secret123");
    find(host, "Share…")!.click();
    await flush();
    find(host, "As text")!.click();
    await flush();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(shareMock.mock.calls[0][0].text).toBe("Accès invité\nWIFI:T:WPA;S:Maison;P:;;");
  });

  it("a note envelope holding a WIFI: line shares as text without asking", async () => {
    const confirm = vi.spyOn(Dialog, "confirm");
    const host = await mounted([toWire(noteEnvelopeRecord({ title: "Accès", entries: [{ type: "text", text: WIFI }] }))]);
    find(host, "Share…")!.click();
    await flush();
    find(host, "As text")!.click();
    await flush();
    expect(confirm).not.toHaveBeenCalled();
    expect(shareMock).toHaveBeenCalledTimes(1);
  });

  it("a Wi-Fi without password does not ask", async () => {
    const confirm = vi.spyOn(Dialog, "confirm");
    const { env, add } = noteEnv();
    const host = await mounted([toWire(textRecord("WIFI:T:WPA;S:Maison;P:;;", ""))], { masked: true }, env);
    find(host, "New note")!.click();
    await flush();
    expect(confirm).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledTimes(1);
  });
});
