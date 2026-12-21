import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { OptionsNfcSettingsComponent } from "../components/options/nfc/options_nfc_settings_component";
import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";
import { syncCardAlias } from "../services/nfc/cardAlias";
import { getNfcSettings } from "../services/nfc/nfcSettings";
import { contactWriter } from "../services/card/writers/contact";
import { copyWriter } from "../services/card/writers/copy";
import { geoWriter } from "../services/card/writers/geo";
import type { GeoDraft } from "../services/card/writers/geo";
import { jsonWriter } from "../services/card/writers/json";
import { linkWriter } from "../services/card/writers/link";
import { noteWriter } from "../services/card/writers/note";
import type { NoteDraft } from "../services/card/writers/note";
import { textWriter } from "../services/card/writers/text";

function stubStorage() {
  const store: Record<string, string> = { app_lang: "en" };
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
  });
}

function toggle(c: any, key: string, on: boolean) {
  c.onToggle(key, { target: { checked: on } } as unknown as Event);
}

describe("NFC › card alias follows the tool setting", () => {
  const getPlatform = Capacitor.getPlatform;
  let plugin: { setCardAlias: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    __clearPluginMocks();
    stubStorage();
    plugin = { setCardAlias: vi.fn().mockResolvedValue(undefined) };
    __setPluginMock("NfcPlugin", plugin);
    (Capacitor as any).getPlatform = () => "android";
  });

  afterEach(() => {
    (Capacitor as any).getPlatform = getPlatform;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("hands the setting to the plugin on Android", async () => {
    await syncCardAlias(true);
    await syncCardAlias(false);
    expect(plugin.setCardAlias.mock.calls).toEqual([[{ enabled: true }], [{ enabled: false }]]);
  });

  it("does nothing off Android", async () => {
    (Capacitor as any).getPlatform = () => "web";
    await syncCardAlias(true);
    expect(plugin.setCardAlias).not.toHaveBeenCalled();
  });

  it("logs a refusal of the plugin instead of throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    plugin.setCardAlias.mockRejectedValue(new Error("no_alias"));
    await expect(syncCardAlias(true)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it("sets the alias when the tool switch changes, and only then", () => {
    const c = new (OptionsNfcSettingsComponent as any)();
    c.env = {};
    c.setup();

    toggle(c, "history", false);
    expect(plugin.setCardAlias).not.toHaveBeenCalled();

    toggle(c, "tool", false);
    expect(getNfcSettings().tool).toBe(false);
    expect(plugin.setCardAlias).toHaveBeenLastCalledWith({ enabled: false });

    toggle(c, "tool", true);
    expect(plugin.setCardAlias).toHaveBeenLastCalledWith({ enabled: true });
    expect(plugin.setCardAlias).toHaveBeenCalledTimes(2);
  });

  it("says under the tool switch which cards the tool claims", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(resolve(here, "../components/options/nfc/options_nfc_settings_component.ts"), "utf-8");
    expect(source).toContain(`t-if="key === 'tool'" t-esc="t('nfc.setting.tool_hint')"`);
    expect(en["nfc.setting.tool_hint"]).toMatch(/text, contact or geo:/);
    expect(fr["nfc.setting.tool_hint"]).toMatch(/texte, contact ou geo:/);
  });
});

describe("NFC › writers offering \"Open ERPLibre on touch\"", () => {
  it("offers it for every content the app receives", () => {
    expect(contactWriter.offersOpenApp({} as never)).toBe(true);
    expect(textWriter.offersOpenApp({} as never)).toBe(true);
    expect(jsonWriter.offersOpenApp({} as never)).toBe(true);
    expect(geoWriter.offersOpenApp({ format: "geo" } as GeoDraft)).toBe(true);
    expect(noteWriter.offersOpenApp({ format: "erplibre" } as NoteDraft)).toBe(true);
    expect(noteWriter.offersOpenApp({ format: "text" } as NoteDraft)).toBe(true);
  });

  it("does not offer it for a link, an Odoo link note or a copy", () => {
    expect(linkWriter.offersOpenApp({ url: "https://example.org" })).toBe(false);
    expect(noteWriter.offersOpenApp({ format: "odoo_link" } as NoteDraft)).toBe(false);
    expect(copyWriter.offersOpenApp({} as never)).toBe(false);
  });

  it("offers it for a geo: point only, never for a map web link", () => {
    expect(geoWriter.offersOpenApp({ format: "osm" } as GeoDraft)).toBe(false);
    expect(geoWriter.offersOpenApp({ format: "google" } as GeoDraft)).toBe(false);
  });

  it("has its hints in both languages", () => {
    for (const key of ["nfc.write.open_app_hint"]) {
      expect(en[key]).toBeTruthy();
      expect(fr[key]).toBeTruthy();
    }
  });

  it("promises no Play Store: without ERPLibre, no app opens", () => {
    expect(en["nfc.write.open_app_hint"]).not.toMatch(/Play Store/);
    expect(fr["nfc.write.open_app_hint"]).not.toMatch(/Play Store/);
    expect(en["nfc.write.open_app_hint"]).toMatch(/without ERPLibre, no app opens/);
    expect(fr["nfc.write.open_app_hint"]).toMatch(/sans ERPLibre, aucune app ne s'ouvre/);
  });
});
