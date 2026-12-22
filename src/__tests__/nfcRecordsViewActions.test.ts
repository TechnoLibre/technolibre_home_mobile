// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the records view on the real Owl.
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("@capacitor/device", () => ({ Device: { getInfo: vi.fn() } }));
// The @capacitor/core mock says "web": the view's Android actions show through this helper.
vi.mock("../plugins/cardActionsPlugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../plugins/cardActionsPlugin")>()),
  cardActionsAvailable: vi.fn(() => true),
}));

import { mount } from "@odoo/owl";
import { Device } from "@capacitor/device";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { NfcRecordsViewComponent } from "../components/options/nfc/nfc_records_view_component";
import { translations as en } from "../i18n/en";
import { cardActionsAvailable } from "../plugins/cardActionsPlugin";
import { mediaTagRecord, textRecord, toWire, uriRecord } from "../services/nfc/ndef";
import type { WireRecord } from "../services/nfc/ndef";

const WIFI = "WIFI:T:WPA;S:Atelier-Exemple;P:exemple-secret;;";
const NETWORK = { ssid: "Atelier-Exemple", security: "wpa", password: "exemple-secret", hidden: false };

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 30));
};

async function mounted(records: WireRecord[], props: Record<string, unknown> = {}): Promise<HTMLElement> {
  localStorage.setItem("app_lang", "en");
  const host = document.createElement("div");
  document.body.appendChild(host);
  await mount(NfcRecordsViewComponent as any, host, { props: { records, ...props }, env: {} } as any);
  await flush();
  return host;
}

const labels = (root: ParentNode) => Array.from(root.querySelectorAll("button")).map((b) => b.textContent?.trim());

function button(root: ParentNode, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === label);
  if (!found) throw new Error(`no button « ${label} » among ${labels(root).join(", ")}`);
  return found;
}

async function click(root: ParentNode, label: string): Promise<void> {
  button(root, label).click();
  await flush();
}

describe("NfcRecordsViewComponent mounted › links, Wi-Fi and text", () => {
  /** What reached the clipboard and the plugin, in order. */
  let calls: string[];
  let actions: { addWifi: ReturnType<typeof vi.fn>; openUrl: ReturnType<typeof vi.fn> };
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    calls = [];
    writeText = vi.fn(async (text: string) => {
      calls.push(`clipboard:${text}`);
    });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    actions = {
      addWifi: vi.fn(async () => {
        calls.push("addWifi");
        return { outcome: "saved" };
      }),
      openUrl: vi.fn(async () => undefined),
    };
    __setPluginMock("CardActions", actions);
    vi.mocked(cardActionsAvailable).mockReturnValue(true);
    vi.mocked(Device.getInfo).mockResolvedValue({ androidSDKVersion: 30 } as any);
  });

  afterEach(() => {
    __clearPluginMocks();
    vi.mocked(Device.getInfo).mockReset();
    document.body.innerHTML = "";
  });

  it("offers Open only for http, https, mailto and tel", async () => {
    const uris = [
      "https://example.org/a",
      "http://example.org/b",
      "mailto:a@example.org",
      "tel:+15550199",
      "javascript:alert(1)",
      "intent://x#Intent;end",
      "geo:45.5,-73.5",
    ];
    const host = await mounted(uris.map((u) => toWire(uriRecord(u))));
    const items = Array.from(host.querySelectorAll(".nfc-records__item"));
    expect(items.map((li) => labels(li).includes(en["card.link.open"]))).toEqual([true, true, true, true, false, false, false]);
    // The point keeps its map button.
    expect(labels(items[6])).toContain(en["nfc.geo.open"]);
  });

  it("offers no Open where the plugin is missing", async () => {
    vi.mocked(cardActionsAvailable).mockReturnValue(false);
    const host = await mounted([toWire(uriRecord("https://example.org/a"))]);
    expect(labels(host)).not.toContain(en["card.link.open"]);
  });

  it("Open shows the whole address and the warning, then opens", async () => {
    const host = await mounted([toWire(uriRecord("http://example.org/x"))]);
    expect(host.querySelector("[role=dialog]")).toBeNull();

    await click(host, en["card.link.open"]);
    let dialog = host.querySelector("[role=dialog]") as HTMLElement;
    expect(dialog.textContent).toContain("http://example.org/x");
    expect(dialog.textContent).toContain(en["card.link.warn_http"]);
    expect(dialog.querySelector("strong")?.textContent).toBe("Domain: example.org");

    await click(dialog, en["card.link.cancel"]);
    expect(host.querySelector("[role=dialog]")).toBeNull();
    expect(actions.openUrl).not.toHaveBeenCalled();

    await click(host, en["card.link.open"]);
    dialog = host.querySelector("[role=dialog]") as HTMLElement;
    await click(dialog, en["card.link.confirm"]);
    expect(actions.openUrl).toHaveBeenCalledTimes(1);
    expect(actions.openUrl).toHaveBeenCalledWith({ url: "http://example.org/x" });
    expect(host.querySelector("[role=dialog]")).toBeNull();
  });

  it("names the real host behind an « @ », and omits the domain of a tel link", async () => {
    const host = await mounted([toWire(uriRecord("https://banque.example@autre.example/x")), toWire(uriRecord("tel:+15550199"))]);
    const [first, second] = Array.from(host.querySelectorAll(".nfc-records__item"));
    await click(first, en["card.link.open"]);
    expect(host.querySelector("[role=dialog]")?.textContent).toContain(
      en["card.link.warn_userinfo"].replace("{host}", "autre.example"),
    );
    await click(host.querySelector("[role=dialog]") as HTMLElement, en["card.link.cancel"]);
    await click(second, en["card.link.open"]);
    const dialog = host.querySelector("[role=dialog]") as HTMLElement;
    expect(dialog.querySelector("strong")).toBeNull();
    expect(dialog.textContent).toContain("tel:+15550199");
  });

  it("shows the domain in bold and the userinfo warning without opening the sheet", async () => {
    const host = await mounted([toWire(uriRecord("https://banque.example@autre.example/connexion"))]);
    expect(host.querySelector(".nfc-records__link-check strong")?.textContent).toBe("Domain: autre.example");
    expect(host.textContent).toContain("An « @ » comes before the domain: the real address is autre.example");
  });

  it("mailto shows its warnings but no domain line", async () => {
    const host = await mounted([toWire(uriRecord("mailto:a@b.example"))]);
    expect(host.querySelector(".nfc-records__link-check strong")).toBeNull();
  });

  it("a refused scheme shows no link check", async () => {
    const host = await mounted([toWire(uriRecord("javascript:alert(1)"))]);
    expect(host.querySelector(".nfc-records__link-check")).toBeNull();
  });

  it("says when no app opens the link", async () => {
    actions.openUrl.mockRejectedValue(Object.assign(new Error("no_app"), { code: "no_app" }));
    const host = await mounted([toWire(uriRecord("https://example.org/a"))]);
    await click(host, en["card.link.open"]);
    await click(host.querySelector("[role=dialog]") as HTMLElement, en["card.link.confirm"]);
    expect(host.textContent).toContain(en["card.link.no_app"]);
  });

  it("Wi-Fi: label, masked password, note buttons and Copy", async () => {
    const host = await mounted([toWire(textRecord(WIFI, ""))]);
    expect(host.querySelector(".nfc-records__kind")?.textContent).toBe(en["nfc.kind.wifi"]);
    expect(en["nfc.kind.wifi"]).toBe("Wi-Fi");
    expect(host.textContent).not.toContain("nfc.kind.wifi");
    expect(host.textContent).toContain("Atelier-Exemple");
    expect(host.textContent).toContain(en["card.wifi.sec.wpa"]);
    expect(host.textContent).not.toContain("exemple-secret");
    expect(host.textContent).toContain("••••••");
    expect(labels(host)).toEqual(
      expect.arrayContaining([en["nfc.record.new_note"], en["nfc.record.append"], en["card.wifi.copy_password"], en["card.wifi.connect"]]),
    );

    await click(host, en["card.wifi.show"]);
    expect(host.textContent).toContain("exemple-secret");
    await click(host, en["card.wifi.hide"]);
    expect(host.textContent).not.toContain("exemple-secret");

    await click(host, en["card.wifi.copy_password"]);
    expect(writeText).toHaveBeenCalledWith("exemple-secret");
    expect(host.textContent).toContain(en["card.wifi.copied"]);
  });

  it("Wi-Fi on Android 11+: Connect asks the system, the clipboard untouched", async () => {
    const host = await mounted([toWire(textRecord(WIFI, ""))]);
    await click(host, en["card.wifi.connect"]);
    expect(actions.addWifi).toHaveBeenCalledWith(NETWORK);
    expect(writeText).not.toHaveBeenCalled();
    expect(host.textContent).toContain(en["card.wifi.saved"]);
  });

  it("Wi-Fi on Android 11+ sent to the settings: the password was not copied, Copy stays", async () => {
    actions.addWifi.mockResolvedValue({ outcome: "settings" });
    const host = await mounted([toWire(textRecord(WIFI, ""))]);
    await click(host, en["card.wifi.connect"]);
    expect(writeText).not.toHaveBeenCalled();
    expect(host.textContent).toContain(en["card.wifi.settings_open"]);
    expect(labels(host)).toContain(en["card.wifi.copy_password"]);
  });

  it("Wi-Fi below Android 11: the password is copied before the settings open", async () => {
    vi.mocked(Device.getInfo).mockResolvedValue({ androidSDKVersion: 29 } as any);
    actions.addWifi.mockImplementation(async () => {
      calls.push("addWifi");
      return { outcome: "settings" };
    });
    const host = await mounted([toWire(textRecord(WIFI, ""))]);
    button(host, en["card.wifi.connect"]).click();
    // The clipboard write starts inside the tap, before any await.
    expect(writeText).toHaveBeenCalledWith("exemple-secret");
    await flush();
    expect(calls).toEqual(["clipboard:exemple-secret", "addWifi"]);
    expect(host.textContent).toContain(en["card.wifi.settings_copied"]);
  });

  it("Wi-Fi: Connect waits for the Android version to be read", async () => {
    let settle: (info: unknown) => void = () => undefined;
    vi.mocked(Device.getInfo).mockImplementation(() => new Promise((resolve) => (settle = resolve)) as any);
    const host = await mounted([toWire(textRecord(WIFI, ""))]);
    const connect = button(host, en["card.wifi.connect"]);
    expect(connect.disabled).toBe(true);
    connect.click();
    await flush();
    expect(actions.addWifi).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();

    settle({ androidSDKVersion: 30 });
    await flush();
    expect(button(host, en["card.wifi.connect"]).disabled).toBe(false);
    await click(host, en["card.wifi.connect"]);
    expect(actions.addWifi).toHaveBeenCalledWith(NETWORK);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("Wi-Fi with an unknown Android version takes the copy-first path", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(Device.getInfo).mockRejectedValue(new Error("unavailable"));
    const host = await mounted([toWire(textRecord(WIFI, ""))]);
    expect(button(host, en["card.wifi.connect"]).disabled).toBe(false);
    button(host, en["card.wifi.connect"]).click();
    expect(writeText).toHaveBeenCalledWith("exemple-secret");
    await flush();
    expect(calls).toEqual(["clipboard:exemple-secret", "addWifi"]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("Wi-Fi: each outcome gives its message, a dismissal none", async () => {
    for (const [outcome, key] of [
      ["exists", "card.wifi.exists"],
      ["failed", "card.wifi.failed"],
    ] as const) {
      actions.addWifi.mockResolvedValue({ outcome });
      const host = await mounted([toWire(textRecord(WIFI, ""))]);
      await click(host, en["card.wifi.connect"]);
      expect(host.textContent).toContain(en[key]);
      document.body.innerHTML = "";
    }
    actions.addWifi.mockResolvedValue({ outcome: "cancelled" });
    const host = await mounted([toWire(textRecord(WIFI, ""))]);
    const before = host.querySelectorAll(".nfc__message, .nfc-records__error").length;
    await click(host, en["card.wifi.connect"]);
    expect(host.querySelectorAll(".nfc__message, .nfc-records__error").length).toBe(before);
  });

  it("Wi-Fi without its password: not kept, no Connect, no Copy", async () => {
    const host = await mounted([toWire(textRecord("WIFI:T:WPA;S:Atelier-Exemple;P:;;", ""))], { masked: true });
    expect(host.textContent).toContain(en["card.wifi.not_kept"]);
    expect(labels(host)).not.toContain(en["card.wifi.connect"]);
    expect(labels(host)).not.toContain(en["card.wifi.copy_password"]);
    expect(labels(host)).not.toContain(en["card.wifi.show"]);
  });

  it("Wi-Fi open network: Connect without a password", async () => {
    const host = await mounted([toWire(textRecord("WIFI:T:nopass;S:Atelier-Exemple;H:true;;", ""))]);
    expect(host.textContent).not.toContain(en["card.wifi.not_kept"]);
    expect(host.textContent).toContain(en["card.wifi.hidden"]);
    await click(host, en["card.wifi.connect"]);
    expect(actions.addWifi).toHaveBeenCalledWith({ ssid: "Atelier-Exemple", security: "open", password: "", hidden: true });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("Wi-Fi enterprise network: connect by hand", async () => {
    const host = await mounted([toWire(textRecord("WIFI:T:WPA2-EAP;S:Atelier-Exemple;E:PEAP;P:exemple-secret;;", ""))]);
    expect(host.textContent).toContain(en["card.wifi.enterprise"]);
    expect(labels(host)).not.toContain(en["card.wifi.connect"]);
  });

  it("reads the Android version only when a view offers Connect", async () => {
    await mounted([toWire(textRecord("abc", "")), toWire(uriRecord("https://example.org/a"))]);
    expect(Device.getInfo).not.toHaveBeenCalled();
    vi.mocked(cardActionsAvailable).mockReturnValue(false);
    const host = await mounted([toWire(textRecord(WIFI, ""))]);
    expect(Device.getInfo).not.toHaveBeenCalled();
    expect(labels(host)).not.toContain(en["card.wifi.connect"]);
    expect(labels(host)).toContain(en["card.wifi.copy_password"]);
  });

  it("a text without language shows no parentheses", async () => {
    const host = await mounted([toWire(textRecord("abc", "")), toWire(textRecord("def", "fr"))]);
    const [bare, french] = Array.from(host.querySelectorAll(".nfc-records__text")).map((p) => p.textContent);
    expect(bare).not.toContain("(");
    expect(bare).toContain("abc");
    expect(french).toContain("(fr)");
  });

  it("a media tag shows its action, album, track and mode, an unreadable one its text", async () => {
    const album = '{"t":"erplibre.media","v":1,"a":"album","r":"saf-0123456789abcdef","p":"Kids/Album A","n":"Album A","m":"continue"}';
    const host = await mounted([
      toWire(mediaTagRecord('{"t":"erplibre.media","v":1,"a":"volume_up"}')),
      toWire(mediaTagRecord(album)),
      toWire(mediaTagRecord('{"t":"x"}')),
    ]);
    const [control, played, bad] = Array.from(host.querySelectorAll(".nfc-records__item"));
    const facts = (item: Element) => Array.from(item.querySelectorAll("dd")).map((d) => d.textContent?.trim());
    expect(control.querySelector(".nfc-records__kind")?.textContent).toBe(en["nfc.kind.media"]);
    expect(facts(control)).toEqual([en["media.tag.action.volume_up"]]);
    expect(facts(played)).toEqual([
      en["media.tag.action.album"],
      "Album A",
      en["media.tag.first_track"],
      en["media.tag.mode.continue"],
    ]);
    expect(bad.querySelector(".nfc-records__error")?.textContent).toBe(en["media.tag.invalid"]);
    expect(bad.querySelector(".nfc-records__pre")?.textContent).toBe('{"t":"x"}');
  });
});
