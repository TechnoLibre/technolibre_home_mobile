// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the views on the real Owl.
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("@capacitor/device", () => ({ Device: { getInfo: vi.fn(async () => ({ androidSDKVersion: 30 })) } }));
// The @capacitor/core mock says "web": the player and the reader show through these helpers.
vi.mock("../plugins/mediaPlayerPlugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../plugins/mediaPlayerPlugin")>()),
  mediaPlayerAvailable: vi.fn(() => true),
}));
vi.mock("../plugins/qrScanPlugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../plugins/qrScanPlugin")>()),
  qrReadAvailable: vi.fn(() => true),
}));

import { mount } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { NfcRecordsViewComponent } from "../components/options/nfc/nfc_records_view_component";
import { QrReadPanelComponent } from "../components/options/qr/qr_read_panel_component";
import { translations as en } from "../i18n/en";
import { mediaPlayerAvailable } from "../plugins/mediaPlayerPlugin";
import type { PlayOutcome } from "../services/media/mediaPlayerService";
import { mediaTagRecord, toWire } from "../services/nfc/ndef";
import type { WireRecord } from "../services/nfc/ndef";
import { DatabaseService } from "../services/databaseService";
import { NfcStore } from "../services/nfc/nfcStore";
import { getNfcSettings } from "../services/nfc/nfcSettings";

const ALBUM =
  '{"t":"erplibre.media","v":1,"a":"album","r":"saf-0123456789abcdef","p":"Kids/Album A","n":"Album A","m":"continue"}';
const TOGGLE = '{"t":"erplibre.media","v":1,"a":"toggle"}';

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 30));
};

/** The app's media player as the views see it: tagAction answers `outcome`. */
function fakePlayer(outcome: PlayOutcome = { kind: "playing" }) {
  return { tagAction: vi.fn(async (_text: string): Promise<PlayOutcome> => outcome) };
}

type Player = ReturnType<typeof fakePlayer>;

let host: HTMLElement;

async function records(list: WireRecord[], player: Player): Promise<void> {
  await mount(NfcRecordsViewComponent, host, { props: { records: list, medium: "nfc" }, env: { mediaPlayer: player } });
  await flush();
}

async function panel(player: Player, text: string, db: DatabaseService | null = null): Promise<void> {
  __setPluginMock("QrScan", { scan: vi.fn(async () => ({ value: text })) });
  const settings = { ...getNfcSettings(), history: db !== null };
  await mount(QrReadPanelComponent, host, {
    props: { settings, onStored: () => undefined },
    env: { mediaPlayer: player, databaseService: db },
  });
  await flush();
  host.querySelector<HTMLButtonElement>(".qr-read__actions button")!.click();
  await flush();
}

const runButton = (index: number) =>
  host.querySelector<HTMLButtonElement>(`button.nfc-records__media-run[data-index="${index}"]`);
const result = (index: number) => host.querySelector(`p.nfc-records__media-result[data-index="${index}"]`);

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("app_lang", "en");
  vi.mocked(mediaPlayerAvailable).mockReturnValue(true);
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(() => {
  __clearPluginMocks();
  document.body.innerHTML = "";
});

describe("media tags read in the app", () => {
  it("a media record offers Run and says what happened", async () => {
    const player = fakePlayer();
    await records([toWire(mediaTagRecord(TOGGLE)), toWire(mediaTagRecord(ALBUM))], player);
    expect(runButton(0)?.textContent?.trim()).toBe(en["media.tag.run"]);
    expect(result(1)).toBeNull();

    runButton(1)!.click();
    await flush();
    expect(player.tagAction).toHaveBeenCalledTimes(1);
    expect(player.tagAction).toHaveBeenCalledWith(ALBUM);
    expect(result(1)?.getAttribute("role")).toBe("status");
    expect(result(1)?.textContent).toBe(en["media.tag.result.done"]);
    expect(result(0)).toBeNull();
  });

  it("a refusal shows its own text, an unknown code the failure's", async () => {
    await records([toWire(mediaTagRecord(ALBUM))], fakePlayer({ kind: "failed", code: "not_found" }));
    runButton(0)!.click();
    await flush();
    expect(result(0)?.textContent).toBe(en["media.tag.result.not_found"]);

    document.body.innerHTML = "";
    host = document.createElement("div");
    document.body.appendChild(host);
    await records([toWire(mediaTagRecord(ALBUM))], fakePlayer({ kind: "failed", code: "uri_not_allowed" }));
    runButton(0)!.click();
    await flush();
    expect(result(0)?.textContent).toBe(en["media.tag.result.failed"]);
  });

  it("one run at a time per record", async () => {
    let finish: (o: PlayOutcome) => void = () => undefined;
    const player = { tagAction: vi.fn((_text: string) => new Promise<PlayOutcome>((r) => (finish = r))) };
    await records([toWire(mediaTagRecord(TOGGLE))], player);
    runButton(0)!.click();
    await flush();
    expect(runButton(0)!.disabled).toBe(true);
    runButton(0)!.click();
    await flush();
    expect(player.tagAction).toHaveBeenCalledTimes(1);

    finish({ kind: "failed", code: "nothing_playing" });
    await flush();
    expect(runButton(0)!.disabled).toBe(false);
    expect(result(0)?.textContent).toBe(en["media.tag.result.nothing_playing"]);
  });

  it("an unreadable media record offers nothing", async () => {
    const player = fakePlayer();
    await records([toWire(mediaTagRecord('{"t":"x"}'))], player);
    expect(host.querySelector("button.nfc-records__media-run")).toBeNull();
    expect(player.tagAction).not.toHaveBeenCalled();
  });

  it("a scanned media QR runs once", async () => {
    const player = fakePlayer({ kind: "failed", code: "not_found" });
    await panel(player, TOGGLE);
    expect(player.tagAction).toHaveBeenCalledTimes(1);
    expect(player.tagAction).toHaveBeenCalledWith(TOGGLE);
    const said = host.querySelector("p#qr-media-result");
    expect(said?.getAttribute("role")).toBe("status");
    expect(said?.textContent).toBe(en["media.tag.result.not_found"]);
  });

  it("a scanned media QR is stored in the history as before", async () => {
    const db = new DatabaseService();
    await db.initialize();
    await db.createNfcTables();
    await db.addCardMediumColumns();
    const player = fakePlayer();
    await panel(player, ALBUM, db);
    expect(player.tagAction).toHaveBeenCalledWith(ALBUM);
    expect(host.querySelector("p#qr-media-result")?.textContent).toBe(en["media.tag.result.done"]);
    const reads = await new NfcStore(db).listReads();
    expect(reads.map((r) => r.medium)).toEqual(["qr"]);
  });

  it("a scanned text QR runs nothing", async () => {
    const player = fakePlayer();
    await panel(player, "hello");
    expect(host.querySelector(".nfc-records__item")).not.toBeNull();
    expect(player.tagAction).not.toHaveBeenCalled();
    expect(host.querySelector("p#qr-media-result")).toBeNull();
  });

  it("off Android nothing runs", async () => {
    vi.mocked(mediaPlayerAvailable).mockReturnValue(false);
    const player = fakePlayer();
    await records([toWire(mediaTagRecord(ALBUM))], player);
    expect(host.querySelector("button.nfc-records__media-run")).toBeNull();

    document.body.innerHTML = "";
    host = document.createElement("div");
    document.body.appendChild(host);
    await panel(player, TOGGLE);
    expect(player.tagAction).not.toHaveBeenCalled();
    expect(host.querySelector("p#qr-media-result")).toBeNull();
  });
});
