import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../services/nfc/geoFix", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/nfc/geoFix")>()),
  getCurrentFix: vi.fn(),
}));

import { GeoWriterEditor } from "../components/options/nfc/writers/geo_editor";
import type { Note } from "../models/note";
import { getCurrentFix } from "../services/nfc/geoFix";
import { getNfcSettings } from "../services/nfc/nfcSettings";
import type { WriterContext } from "../services/card/writer";
import { geoWriter } from "../services/card/writers/geo";
import type { GeoDraft } from "../services/card/writers/geo";

const fix = getCurrentFix as unknown as ReturnType<typeof vi.fn>;

function stubEnglish() {
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => (k === "app_lang" ? "en" : null),
    setItem: () => {},
    removeItem: () => {},
  });
}

function context(): WriterContext {
  return { settings: getNfcSettings(), apps: [], lastTag: null, locale: "en", medium: "nfc" };
}

function editor(draft: GeoDraft = geoWriter.newDraft(context())) {
  const c = new (GeoWriterEditor as any)();
  c.env = { noteService: { getNotes: vi.fn().mockResolvedValue([]) } };
  c.props = { draft, ctx: context() };
  c.setup();
  return c;
}

function point(id: string, text: string, latitude: number, longitude: number): Note["entries"][number] {
  return { id, type: "geolocation", params: { text, latitude, longitude, timestamp: 1764500000000 } };
}

function note(title: string, entries: Note["entries"]): Note {
  return { id: "note-3", title, done: false, archived: false, pinned: false, tags: [], entries };
}

describe("NFC geographic point editor", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    fix.mockReset();
    stubEnglish();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("fills the point from GPS with its accuracy", async () => {
    fix.mockResolvedValue({ ok: true, lat: 45.5017, lon: -73.5673, accuracy: 12.4 });
    const c = editor();

    const pending = c.locate();
    expect(c.state.locating).toBe(true);
    await pending;

    expect(c.state.locating).toBe(false);
    expect(c.props.draft).toMatchObject({ lat: 45.5017, lon: -73.5673, accuracy: 12.4 });
    expect(c.state.fill).toEqual({ source: "gps", name: "45.501700, -73.567300", detail: "Accuracy: ± 12 m" });
    expect(c.bannerSource).toBe("GPS");
    expect(c.poorAccuracy).toBeNull();

    fix.mockResolvedValue({ ok: true, lat: 45.5017, lon: -73.5673, accuracy: 250 });
    await c.changeSource();

    expect(c.props.draft.accuracy).toBe(250);
    expect(c.poorAccuracy).toBe(
      "Poor accuracy (± 250 m): wait in the open and try again, or type the point in.",
    );
  });

  it("says what to do when no fix comes", async () => {
    fix.mockResolvedValue({ ok: false, error: "denied" });
    const c = editor();

    await c.locate();

    expect(c.state.fixError).toBe("Location denied: allow it in the app settings, or type the point in.");
    expect(c.state.locating).toBe(false);
    expect(c.props.draft.lat).toBeNull();
    expect(c.state.fill).toBeNull();
  });

  it("drops a fix that arrives after the source changed", async () => {
    let resolveFix: (value: unknown) => void = () => {};
    fix.mockReturnValue(new Promise((resolve) => (resolveFix = resolve)));
    const c = editor();

    const pending = c.locate();
    c.setSource("manual");
    expect(c.state.locating).toBe(false);
    c.setLat("10");
    resolveFix({ ok: true, lat: 12.3456, lon: 23.4567, accuracy: 8 });
    await pending;

    expect(c.props.draft).toMatchObject({ source: "manual", lat: 10, accuracy: null });
    expect(c.state.latText).toBe("10");
    expect(c.state.fill).toBeNull();
    expect(c.state.locating).toBe(false);
  });

  it("drops a failed fix that arrives after the source changed", async () => {
    let resolveFix: (value: unknown) => void = () => {};
    fix.mockReturnValue(new Promise((resolve) => (resolveFix = resolve)));
    const c = editor();

    const pending = c.locate();
    c.setSource("manual");
    resolveFix({ ok: false, error: "timeout" });
    await pending;

    expect(c.state.fixError).toBeNull();
  });

  it("keeps the newer fix when two requests overlap", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    fix.mockImplementation(() => new Promise((resolve) => resolvers.push(resolve)));
    const c = editor();

    const first = c.locate();
    const second = c.locate();
    resolvers[1]({ ok: true, lat: 12.3456, lon: 23.4567, accuracy: 8 });
    await second;
    resolvers[0]({ ok: true, lat: 34.5678, lon: 45.6789, accuracy: 90 });
    await first;

    expect(c.props.draft).toMatchObject({ lat: 12.3456, lon: 23.4567, accuracy: 8 });
    expect(c.state.locating).toBe(false);
  });

  it("takes a note's only point and its title", () => {
    const c = editor();
    c.setSource("note");
    expect(c.state.picking).toBe(true);
    expect(c.hasPoint(note("Sans point", []))).toBe(false);

    c.pickNote(note("Jardin communautaire", [point("g1", "Entrée nord", 45.5321, -73.6012)]));

    expect(c.state.picking).toBe(false);
    expect(c.props.draft).toMatchObject({
      source: "note",
      lat: 45.5321,
      lon: -73.6012,
      accuracy: null,
      label: "Jardin communautaire",
    });
    expect(c.state.fill).toEqual({ source: "note", name: "Jardin communautaire", detail: "45.532100, -73.601200" });
    expect(c.bannerSource).toBe("the note");
  });

  it("lists a note's points when it holds several, and reopens the picker on Change", () => {
    const c = editor();
    c.setSource("note");
    c.pickNote(
      note("Tournée", [
        point("g1", "Premier arrêt", 45.51, -73.55),
        { id: "t1", type: "text", params: { text: "Notes", readonly: false } },
        point("g2", "Second arrêt", 45.52, -73.56),
      ]),
    );

    expect(c.state.notePoints).toEqual([
      { text: "Premier arrêt", latitude: 45.51, longitude: -73.55 },
      { text: "Second arrêt", latitude: 45.52, longitude: -73.56 },
    ]);
    expect(c.props.draft.lat).toBeNull();
    expect(c.state.fill).toBeNull();

    c.usePoint(c.state.notePoints[1]);
    expect(c.props.draft).toMatchObject({ lat: 45.52, lon: -73.56, label: "Tournée" });

    c.changeSource();
    expect(c.state.picking).toBe(true);
  });

  it("reads a pasted link and keeps a typed label", () => {
    const c = editor();
    c.setSource("manual");
    c.setLabel("Bureau");
    c.state.paste = "https://www.google.com/maps/place/Parc+Exemple/@45.49,-73.58,17z/data=!3m1!4b1!4m6!3m5!8m2!3d45.4932!4d-73.5811";

    c.readPaste();

    expect(c.state.pasteError).toBeNull();
    expect(c.props.draft).toMatchObject({ lat: 45.4932, lon: -73.5811, label: "Bureau" });
    expect(c.state.latText).toBe("45.493200");

    c.setLabel("");
    c.readPaste();
    expect(c.props.draft.label).toBe("Parc Exemple");

    c.state.paste = "https://maps.app.goo.gl/AbCdEf123";
    c.readPaste();
    expect(c.state.pasteError).toBe("Short link: open it, then copy the page's full link or the coordinates.");
  });

  it("accepts a decimal comma in the fields", () => {
    const c = editor();
    c.setSource("manual");

    c.setLat("45,5017");
    c.setLon("x");

    expect(c.props.draft.lat).toBe(45.5017);
    expect(c.props.draft.lon).toBeNull();
    expect(c.state.lonText).toBe("x");
    expect(geoWriter.compose(c.props.draft)).toEqual({ ok: false, error: "missing_point" });
  });

  it("offers the three formats, OpenStreetMap first and chosen", () => {
    const c = editor();
    expect(c.props.draft.format).toBe("osm");
    expect(c.formats.map((f: any) => [f.id, f.label])).toEqual([
      ["osm", "OpenStreetMap link"],
      ["google", "Google Maps link"],
      ["geo", "geo: URI"],
    ]);
    expect(c.formats.every((f: any) => f.hint && !f.hint.startsWith("nfc."))).toBe(true);

    c.setFormat("geo");
    expect(c.props.draft.format).toBe("geo");
    c.setFormat("kml");
    expect(c.props.draft.format).toBe("geo");
  });

  it("refuses the map source until it exists", () => {
    const c = editor();
    expect(c.sources).toEqual(["current", "note", "manual"]);

    c.setSource("map");

    expect(c.props.draft.source).toBe("current");
  });
});
