import { describe, it, expect } from "vitest";
import {
  formatCoord,
  formatLatLon,
  geoUri,
  googleMapsLink,
  inRange,
  osmLink,
  parseCoordinate,
  parseGeoInput,
  parseGeoUri,
  readMapLink,
} from "../services/nfc/geo";

const ok = (lat: number, lon: number, label?: string) => ({
  ok: true,
  point: label === undefined ? { lat, lon } : { lat, lon, label },
});

describe("geo", () => {
  it("writes 6 decimals, the label percent-encoded", () => {
    expect(geoUri({ lat: 45.5017, lon: -73.5673, label: "Salle (B) & co" })).toBe(
      "geo:45.501700,-73.567300?q=45.501700,-73.567300(Salle%20%28B%29%20%26%20co)",
    );
    expect(geoUri({ lat: 45.5017, lon: -73.5673 })).toBe("geo:45.501700,-73.567300?q=45.501700,-73.567300");
    expect(formatLatLon(45.5017, -73.5673)).toBe("45.501700, -73.567300");
  });

  it("never writes negative zero", () => {
    expect(formatCoord(-0.0000001)).toBe("0.000000");
    expect(geoUri({ lat: -0.0000001, lon: 0 }).startsWith("geo:0.000000,0.000000")).toBe(true);
  });

  it("refuses a point out of range", () => {
    expect(() => geoUri({ lat: 91, lon: 0 })).toThrow(RangeError);
    expect(inRange(-90, 180)).toBe(true);
    expect(inRange(0, -180.0001)).toBe(false);
    expect(inRange(NaN, 0)).toBe(false);
  });

  it("round-trips label and coordinates", () => {
    for (const label of ["Café #2", "(x)", ""]) {
      const p = label ? { lat: 45.5017, lon: -73.5673, label } : { lat: 45.5017, lon: -73.5673 };
      expect(parseGeoUri(geoUri(p))).toEqual(p);
    }
  });

  it("reads foreign geo URIs", () => {
    expect(parseGeoUri("geo:45.5,-73.5")).toEqual({ lat: 45.5, lon: -73.5 });
    expect(parseGeoUri("geo:45.5,-73.5;u=35")).toEqual({ lat: 45.5, lon: -73.5 });
    expect(parseGeoUri("geo:0,0?q=45.5,-73.5(Bureau)")).toEqual({ lat: 45.5, lon: -73.5, label: "Bureau" });
    expect(parseGeoUri("geo:0,0?q=1+rue+Exemple")).toBeNull();
    expect(parseGeoUri("geo:95,0")).toBeNull();
    expect(parseGeoUri("https://example.org")).toBeNull();
  });

  it("takes the pin of a Google place link", () => {
    expect(
      parseGeoInput("https://www.google.com/maps/place/Parc+Exemple/@45.50,-73.56,17z/data=!3d45.5017!4d-73.5673"),
    ).toEqual(ok(45.5017, -73.5673, "Parc Exemple"));
    expect(parseGeoInput("https://www.google.com/maps/@45.5,-73.5,15z")).toEqual(ok(45.5, -73.5));
    expect(parseGeoInput("https://maps.google.com/?q=45.5,-73.5")).toEqual(ok(45.5, -73.5));
    expect(parseGeoInput("https://www.google.com/maps/search/?api=1&query=45.5%2C-73.5")).toEqual(ok(45.5, -73.5));
  });

  it("reads OpenStreetMap links", () => {
    expect(parseGeoInput("https://www.openstreetmap.org/?mlat=45.5&mlon=-73.5#map=15/45.4/-73.4")).toEqual(
      ok(45.5, -73.5),
    );
    expect(parseGeoInput("https://www.openstreetmap.org/#map=15/45.5017/-73.5673")).toEqual(ok(45.5017, -73.5673));
  });

  it("sends short links back to the full link", () => {
    expect(parseGeoInput("https://maps.app.goo.gl/AbCd")).toEqual({ ok: false, error: "short_link" });
    expect(parseGeoInput("https://osm.org/go/ZZ")).toEqual({ ok: false, error: "short_link" });
  });

  it("reads bare pairs, dot or comma decimals", () => {
    for (const t of ["45.5017,-73.5673", "45.5017 -73.5673", "45,5017, -73,5673", "45,5017;-73,5673"]) {
      expect(parseGeoInput(t)).toEqual(ok(45.5017, -73.5673));
    }
    expect(parseGeoInput("45,5,-73")).toEqual({ ok: false, error: "unrecognised" });
    expect(parseGeoInput("95, 10")).toEqual({ ok: false, error: "out_of_range" });
    expect(parseCoordinate("45,5017")).toBe(45.5017);
    expect(parseCoordinate("abc")).toBeNull();
  });

  it("reads a map link only in the geo writer's exact form", () => {
    expect(readMapLink(osmLink(46.813878, -71.207981))).toEqual({
      format: "osm",
      lat: 46.813878,
      lon: -71.207981,
    });
    expect(readMapLink(googleMapsLink(-33.8688, 151.2093))).toEqual({
      format: "google",
      lat: -33.8688,
      lon: 151.2093,
    });
    expect(readMapLink("https://example.org")).toBeNull();
  });

  it("rewrites a spaced geo URI read from a card without whitespace or control chars", () => {
    const spaced = "geo:45.5,-73.5?q=45.5, -73.5(Le Bureau\t)";
    const point = parseGeoUri(spaced);
    expect(point).toEqual({ lat: 45.5, lon: -73.5, label: "Le Bureau\t" });
    const sent = geoUri(point!);
    expect(sent).toBe("geo:45.500000,-73.500000?q=45.500000,-73.500000(Le%20Bureau%09)");
    expect(/[\x00-\x20\x7f]/.test(sent)).toBe(false);
  });
});
