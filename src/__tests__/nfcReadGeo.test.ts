import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// @capacitor/app has no alias in vitest.config.ts; the tool screen only
// needs its appStateChange listener.
vi.mock("@capacitor/app", () => ({
  App: { addListener: vi.fn(async () => ({ remove: vi.fn() })) },
}));

import { Capacitor } from "@capacitor/core";
import { __setPluginMock, __clearPluginMocks } from "../__mocks__/@capacitor/core";
import { NfcRecordsViewComponent } from "../components/options/nfc/nfc_records_view_component";
import { NfcReceivedComponent } from "../components/options/nfc/nfc_received_component";
import { OptionsNfcComponent } from "../components/options/nfc/options_nfc_component";
import { OptionsNfcSettingsComponent } from "../components/options/nfc/options_nfc_settings_component";
import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";
import type { NfcWireTag } from "../plugins/nfcPlugin";
import { GEO_URI_MAX, geoUri } from "../services/nfc/geo";
import { toWire, uriRecord } from "../services/nfc/ndef";
import { NfcStore } from "../services/nfc/nfcStore";
import { setPendingReceived, takePendingReceived } from "../services/nfc/received";

const GEO = geoUri({ lat: 45.5, lon: -73.5, label: "Bureau" });
const GEO_RECORD = toWire(uriRecord(GEO));

const NO_MAP_APP =
  "No map app installed: install one (OsmAnd, Organic Maps…) or note the coordinates.";
const OPEN_FAILED = "The map app could not open: try again or note the coordinates.";

const TAG: NfcWireTag = {
  uid: "04:0B:0C:0D:0E:0F:10",
  techs: ["NfcA", "Ndef"],
  chip: "NTAG213",
  ndef: true,
  maxSize: 137,
  usedSize: 40,
  writable: true,
  canMakeReadOnly: true,
  ndefFormatable: false,
  records: [GEO_RECORD],
};

function stubStorage(initial: Record<string, string> = {}) {
  const store: Record<string, string> = { app_lang: "en", ...initial };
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

function recordsView() {
  const c = new (NfcRecordsViewComponent as any)();
  c.env = {};
  c.props = { records: [GEO_RECORD] };
  c.setup();
  return c;
}

function toolScreen() {
  (Capacitor as any).isNativePlatform = () => true;
  const c = new (OptionsNfcComponent as any)();
  c.env = { databaseService: {} };
  c.setup();
  return c;
}

describe("NFC › reading a geographic point", () => {
  let plugin: Record<string, any>;

  beforeEach(() => {
    vi.restoreAllMocks();
    __clearPluginMocks();
    takePendingReceived();
    plugin = {
      openGeo: vi.fn().mockResolvedValue(undefined),
      addListener: vi.fn(async () => ({ remove: vi.fn() })),
    };
    __setPluginMock("NfcPlugin", plugin);
    vi.spyOn(NfcStore.prototype, "addRead").mockResolvedValue({} as any);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("opens the point in the map app on a tap", async () => {
    stubStorage();
    const c = recordsView();
    const [view] = c.views;

    expect(view.kind).toBe("geo");
    await c.openGeo(0, view);

    expect(plugin.openGeo).toHaveBeenCalledWith({ uri: GEO });
    expect(c.state.notes[0]).toBeUndefined();
  });

  function openedFrom(card: string) {
    const c = new (NfcRecordsViewComponent as any)();
    c.env = {};
    c.props = { records: [toWire(uriRecord(card))] };
    c.setup();
    return c;
  }

  it("sends the point shown, rebuilt by geoUri, never the card's raw URI", async () => {
    stubStorage();
    const cards: [string, string][] = [
      ["geo:45.501700,-73.567300?q=Une+autre+adresse", geoUri({ lat: 45.5017, lon: -73.5673 })],
      ["geo:45.5,-73.5;u=10?q=45.5,-73.5(Bureau)&z=3", geoUri({ lat: 45.5, lon: -73.5, label: "Bureau" })],
      ["geo:45.5,-73.5?q=45.5, -73.5(Le Bureau)", "geo:45.500000,-73.500000?q=45.500000,-73.500000(Le%20Bureau)"],
    ];
    for (const [card, sent] of cards) {
      plugin.openGeo.mockClear();
      const c = openedFrom(card);
      const [view] = c.views;

      expect(view.kind).toBe("geo");
      await c.openGeo(0, view);

      expect(plugin.openGeo).toHaveBeenCalledWith({ uri: sent });
    }
  });

  it("names the label on the open button, and only the one shown", () => {
    stubStorage();
    const named = openedFrom("geo:45.5,-73.5?q=45.5,-73.5(Bureau)");
    expect(named.openText(named.views[0])).toBe("Open \u201cBureau\u201d in the map app");
    const bare = openedFrom("geo:45.5,-73.5?q=Une+autre+adresse");
    expect(bare.views[0].label).toBeNull();
    expect(bare.openText(bare.views[0])).toBe("Open in the map app");
  });

  it("drops a label too long to send from the URI and from the button", async () => {
    stubStorage();
    const label = "\u00e9".repeat(400);
    const c = openedFrom(`geo:45.5,-73.5?q=45.5,-73.5(${label})`);
    const [view] = c.views;

    expect(geoUri({ lat: 45.5, lon: -73.5, label }).length).toBeGreaterThan(GEO_URI_MAX);
    expect(view.label).toBe(label);
    expect(view.labelSent).toBe(false);
    expect(c.openText(view)).toBe("Open in the map app");
    plugin.openGeo.mockClear();
    await c.openGeo(0, view);
    expect(plugin.openGeo).toHaveBeenCalledWith({ uri: geoUri({ lat: 45.5, lon: -73.5 }) });
  });

  it("keeps a label whose URI fits GEO_URI_MAX", () => {
    stubStorage();
    const label = "\u00e9".repeat(300);
    const [view] = openedFrom(`geo:45.5,-73.5?q=45.5,-73.5(${label})`).views;
    expect(view.uri.length).toBeLessThanOrEqual(GEO_URI_MAX);
    expect(view.uri).toBe(geoUri({ lat: 45.5, lon: -73.5, label }));
    expect(view.labelSent).toBe(true);
  });

  it("says what to do without a map app", async () => {
    stubStorage();
    plugin.openGeo.mockRejectedValue(new Error("no_map_app"));
    const c = recordsView();

    await c.openGeo(0, c.views[0]);

    expect(c.state.notes[0]).toBe(NO_MAP_APP);
  });

  it("says the map app could not open on any other refusal", async () => {
    stubStorage();
    plugin.openGeo.mockRejectedValue(new Error("bad_uri"));
    const c = recordsView();

    await c.openGeo(0, c.views[0]);
    expect(c.state.notes[0]).toBe(OPEN_FAILED);

    plugin.openGeo.mockResolvedValue(undefined);
    await c.openGeo(0, c.views[0]);
    expect(c.state.notes[0]).toBeUndefined();
  });

  it("never opens a point read in the tool by itself, even with auto stored", async () => {
    stubStorage({ "options.nfc.geoOpen": "auto" });
    const c = toolScreen();

    await c.onTag(TAG);

    expect(c.state.lastTag).toBe(TAG);
    expect(c.state.message).toBeNull();
    expect(plugin.openGeo).not.toHaveBeenCalled();
  });

  it("opens a point read in the tool on a tap of its button", async () => {
    stubStorage({ "options.nfc.geoOpen": "auto" });
    const tool = toolScreen();
    await tool.onTag(TAG);
    expect(plugin.openGeo).not.toHaveBeenCalled();
    const view = new (NfcRecordsViewComponent as any)();
    view.env = {};
    view.props = { records: tool.state.lastTag.records };
    view.setup();

    await view.openGeo(0, view.views[0]);

    expect(plugin.openGeo).toHaveBeenCalledTimes(1);
    expect(plugin.openGeo).toHaveBeenCalledWith({ uri: GEO });
  });

  it("never opens a point by itself on the received screen", () => {
    stubStorage({ "options.nfc.geoOpen": "auto" });
    setPendingReceived([GEO_RECORD]);
    const c = new (NfcReceivedComponent as any)();
    c.env = { databaseService: {} };
    c.setup();

    expect(c.state.records).toEqual([GEO_RECORD]);
    expect(plugin.openGeo).not.toHaveBeenCalled();
    c.stopWatching();
  });

  it("offers no geo open choice on the settings screen", () => {
    stubStorage();
    const c = new (OptionsNfcSettingsComponent as any)();
    c.env = {};
    c.setup();

    expect(c.state).not.toHaveProperty("geoOpen");
    expect(c.onGeoOpen).toBeUndefined();
    for (const dict of [en, fr]) {
      expect(Object.keys(dict).filter((k) => k.startsWith("nfc.setting.geoOpen"))).toEqual([]);
    }
  });
});
