import { beforeEach, describe, expect, it, vi } from "vitest";

// @capacitor/geolocation has no alias in vitest.config.ts, so it is mocked by hand.
vi.mock("@capacitor/geolocation", () => ({
  Geolocation: {
    checkPermissions: vi.fn(),
    requestPermissions: vi.fn(),
    getCurrentPosition: vi.fn(),
  },
}));

import { Geolocation } from "@capacitor/geolocation";
import { getCurrentFix } from "../services/nfc/geoFix";
import { parseGeoInput } from "../services/nfc/geo";
import { decodeRecord, toWire, uriRecord } from "../services/nfc/ndef";
import { contentOfRecord, toNdef } from "../services/card/nfcEncode";
import { itemsFromRecords, registerWriter, unregisterWriter } from "../services/card/writerRegistry";
import { GEO_SOURCES, geoWriter, pointUri } from "../services/card/writers/geo";
import { linkWriter } from "../services/card/writers/link";
import type { GeoDraft } from "../services/card/writers/geo";

const geo = Geolocation as unknown as {
  checkPermissions: ReturnType<typeof vi.fn>;
  requestPermissions: ReturnType<typeof vi.fn>;
  getCurrentPosition: ReturnType<typeof vi.fn>;
};

function draft(over: Partial<GeoDraft> = {}): GeoDraft {
  return {
    source: "manual",
    format: "geo",
    lat: 45.5017,
    lon: -73.5673,
    label: "Bureau",
    labelOn: true,
    accuracy: null,
    ...over,
  };
}

const OSM = "https://www.openstreetmap.org/?mlat=45.501700&mlon=-73.567300#map=17/45.501700/-73.567300";
const GOOGLE = "https://www.google.com/maps/search/?api=1&query=45.501700,-73.567300";

/** The URI of the single record the draft composes. */
function composedUri(d: GeoDraft): string {
  const r = geoWriter.compose(d);
  if (!r.ok) throw new Error("compose failed");
  expect(r.contents).toHaveLength(1);
  const decoded = decodeRecord(toNdef(r.contents[0]));
  if (decoded.kind !== "uri") throw new Error("not a URI record");
  return decoded.uri;
}

describe("geographic point writer", () => {
  it("composes a geo URI record with or without its label", () => {
    const withLabel = geoWriter.compose(draft());
    expect(withLabel.ok && withLabel.contents).toHaveLength(1);
    if (withLabel.ok) {
      expect(decodeRecord(toNdef(withLabel.contents[0]))).toEqual({
        kind: "uri",
        uri: "geo:45.501700,-73.567300?q=45.501700,-73.567300(Bureau)",
      });
    }
    const bare = geoWriter.compose(draft({ labelOn: false }));
    if (!bare.ok) throw new Error("compose failed");
    expect(decodeRecord(toNdef(bare.contents[0]))).toEqual({ kind: "uri", uri: "geo:45.501700,-73.567300?q=45.501700,-73.567300" });
  });

  it("refuses a missing or out-of-range point", () => {
    expect(geoWriter.compose(draft({ lat: null }))).toEqual({ ok: false, error: "missing_point" });
    expect(geoWriter.compose(draft({ lat: 91 }))).toEqual({ ok: false, error: "out_of_range" });
  });

  it("lists the point, then the label only once it has text", () => {
    const t = (key: string, params?: Record<string, unknown>) => (params ? `${key}:${params.m}` : key);
    const parts = geoWriter.parts(draft({ accuracy: 12.4 }), t);
    expect(parts).toEqual([
      { key: "point", label: "nfc.part.point", detail: "45.501700, -73.567300 · nfc.geo.accuracy:12", on: true, fixed: true },
      { key: "label", label: "nfc.part.label", detail: "Bureau", on: true },
    ]);
    const unnamed = draft({ label: "  " });
    expect(geoWriter.parts(unnamed, t).map((p) => p.key)).toEqual(["point"]);
    expect(geoWriter.title(unnamed, t)).toBe("45.501700, -73.567300");
    const d = draft();
    geoWriter.setPart(d, "label", false);
    expect(d.labelOn).toBe(false);
    expect(geoWriter.title(draft(), t)).toBe("Bureau");
    expect(geoWriter.offersOpenApp(d)).toBe(true);
    expect(geoWriter.newDraft({} as never)).toEqual({
      source: "current",
      format: "osm",
      lat: null,
      lon: null,
      label: "",
      labelOn: true,
      accuracy: null,
    });
  });

  it("writes an OpenStreetMap or Google Maps link without the label", () => {
    expect(composedUri(draft({ format: "osm" }))).toBe(OSM);
    expect(composedUri(draft({ format: "google" }))).toBe(GOOGLE);
    for (const format of ["osm", "google", "geo"] as const) {
      expect(pointUri(draft({ format }), 45.5017, -73.5673)).toBe(composedUri(draft({ format })));
    }
    expect(composedUri(draft({ format: "osm", lat: -0.0000001, lon: 0 }))).toBe(
      "https://www.openstreetmap.org/?mlat=0.000000&mlon=0.000000#map=17/0.000000/0.000000",
    );
  });

  it("compresses the https://www. prefix of a map link", () => {
    for (const format of ["osm", "google"] as const) {
      const r = geoWriter.compose(draft({ format }));
      if (!r.ok) throw new Error("compose failed");
      const record = toNdef(r.contents[0]);
      expect(record.payload[0]).toBe(0x02);
      expect(record.payload.length).toBe(1 + composedUri(draft({ format })).length - "https://www.".length);
    }
  });

  it("reads each format back to the same point", () => {
    for (const format of ["geo", "osm", "google"] as const) {
      const uri = composedUri(draft({ format }));
      expect(parseGeoInput(uri)).toMatchObject({ ok: true, point: { lat: 45.5017, lon: -73.5673 } });
      expect(geoWriter.recognize!(contentOfRecord(toWire(uriRecord(uri))))).toMatchObject({ format, lat: 45.5017, lon: -73.5673 });
    }
  });

  it("shows the label as not written with a web link, the title keeping it", () => {
    const t = (key: string) => key;
    for (const format of ["osm", "google"] as const) {
      const d = draft({ format });
      expect(geoWriter.parts(d, t)[1]).toEqual({
        key: "label",
        label: "nfc.part.label",
        on: false,
        disabledReason: "nfc.geo.label_geo_only",
      });
      expect(geoWriter.title(d, t)).toBe("Bureau");
    }
  });

  it("reaches any phone and leaves the open-app option out with a web link", () => {
    expect(geoWriter.reach(draft({ format: "osm" }), "nfc")).toBe("anywhere");
    expect(geoWriter.reach(draft({ format: "google" }), "nfc")).toBe("anywhere");
    expect(geoWriter.reach(draft({ format: "geo" }), "nfc")).toBe("nfc_app");
    expect(geoWriter.offersOpenApp(draft({ format: "osm" }))).toBe(false);
    expect(geoWriter.offersOpenApp(draft({ format: "google" }))).toBe(false);
    expect(geoWriter.offersOpenApp(draft({ format: "geo" }))).toBe(true);
  });

  it("keeps the map source ready but hidden", () => {
    expect(GEO_SOURCES.find((s) => s.id === "map")?.available).toBe(false);
  });

  it("recognizes a geo record and nothing else", () => {
    const rec = contentOfRecord(toWire(uriRecord("geo:45.501700,-73.567300?q=45.501700,-73.567300(Bureau)")));
    expect(geoWriter.recognize!(rec)).toMatchObject({ source: "manual", lat: 45.5017, lon: -73.5673, label: "Bureau" });
    expect(geoWriter.recognize!(contentOfRecord(toWire(uriRecord("https://example.org"))))).toBeNull();
  });

  it("claims only map links in its own form, the others staying links", () => {
    const others = [
      "https://www.google.com/maps/search/?api=1&query=45.5017,-73.5673",
      "https://www.google.com/maps/@45.501700,-73.567300,17z",
      "https://maps.google.com/?q=45.501700,-73.567300",
      "https://www.openstreetmap.org/?mlat=45.501700&mlon=-73.567300#map=15/45.501700/-73.567300",
      "https://www.openstreetmap.org/#map=17/45.501700/-73.567300",
    ];
    for (const uri of others) {
      expect(geoWriter.recognize!(contentOfRecord(toWire(uriRecord(uri))))).toBeNull();
      expect(linkWriter.recognize!(contentOfRecord(toWire(uriRecord(uri))))).toEqual({ url: uri });
    }
    expect(linkWriter.recognize!(contentOfRecord(toWire(uriRecord(OSM))))).toBeNull();
    expect(linkWriter.recognize!(contentOfRecord(toWire(uriRecord(GOOGLE))))).toBeNull();
  });

  it("gives a map link in its own form to the geo writer in the registry", () => {
    registerWriter({ ...linkWriter, editor: null });
    registerWriter({ ...geoWriter, editor: null });
    try {
      const other = "https://www.google.com/maps/@45.501700,-73.567300,17z";
      const { items } = itemsFromRecords([OSM, GOOGLE, other].map((u) => toWire(uriRecord(u))));
      expect(items.map((i) => i.writerId)).toEqual(["geo", "geo", "link"]);
      expect((items[0].draft as GeoDraft).format).toBe("osm");
      expect((items[1].draft as GeoDraft).format).toBe("google");
    } finally {
      unregisterWriter("link");
      unregisterWriter("geo");
    }
  });
});

describe("GPS fix", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("gets a fix with its accuracy", async () => {
    geo.checkPermissions.mockResolvedValue({ location: "granted", coarseLocation: "granted" });
    geo.getCurrentPosition.mockResolvedValue({ coords: { latitude: 45.5, longitude: -73.5, accuracy: 12.4 } });
    await expect(getCurrentFix()).resolves.toEqual({ ok: true, lat: 45.5, lon: -73.5, accuracy: 12.4 });
    expect(geo.requestPermissions).not.toHaveBeenCalled();
    expect(geo.getCurrentPosition).toHaveBeenCalledWith({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });

  it("asks once, then says denied", async () => {
    geo.checkPermissions.mockResolvedValue({ location: "prompt", coarseLocation: "prompt" });
    geo.requestPermissions.mockResolvedValue({ location: "denied", coarseLocation: "denied" });
    await expect(getCurrentFix()).resolves.toEqual({ ok: false, error: "denied" });
    expect(geo.requestPermissions).toHaveBeenCalledTimes(1);
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });

  it("tells a timeout from an unavailable position", async () => {
    geo.checkPermissions.mockResolvedValue({ location: "granted", coarseLocation: "granted" });
    geo.getCurrentPosition.mockRejectedValueOnce(new Error("Timeout expired"));
    await expect(getCurrentFix()).resolves.toEqual({ ok: false, error: "timeout" });
    geo.getCurrentPosition.mockRejectedValueOnce(new Error("location disabled"));
    await expect(getCurrentFix()).resolves.toEqual({ ok: false, error: "unavailable" });
  });
});
