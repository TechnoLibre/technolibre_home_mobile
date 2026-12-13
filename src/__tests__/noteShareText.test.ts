import { describe, it, expect } from "vitest";
import { osmLink } from "../services/nfc/geo";
import { composeShareText } from "../services/share/noteShareText";
import { DEFAULT_SHARE_SETTINGS } from "../services/share/noteShareSettings";
import type { NoteEntryTrackParams } from "../models/note";
import type { ShareNote, ShareOptions, ShareSelection } from "../services/share/noteShareTypes";

const ALL_ON: ShareOptions = { ...DEFAULT_SHARE_SETTINGS.options };
const ALL_OFF: ShareOptions = { tags: false, mapLink: false, transcriptions: false, translations: false, odooLink: false };

function note(id = "n1", title = "Visite chantier"): ShareNote {
  return {
    note: {
      id, title, done: false, archived: false, pinned: false, tags: ["t2", "t1"],
      entries: [
        { id: "e1", type: "text", params: { text: "Mur fissuré", readonly: false, translation: "Cracked wall", translationLang: "en" } },
        { id: "e2", type: "geolocation", params: { text: "Données de géolocalisation", latitude: 46.813878, longitude: -71.207981, timestamp: 0 } },
        { id: "e3", type: "audio", params: { path: "a/memo.m4a", transcription: "bonjour", transcriptionTranslation: "hello", transcriptionTranslationLang: "en" } },
        { id: "e4", type: "date", params: { date: "2026-03-05" } },
        { id: "e5", type: "photo", params: { path: "p/img.jpg" } },
      ],
    },
    tags: [{ id: "t1", name: "urgent", color: "#000" }, { id: "t2", name: "client", color: "#000" }],
    odooUrls: ["https://o.example/a", "https://o.example/b"],
    media: [{ entryId: "e3", path: "a/memo.m4a", name: "memo.m4a", mimetype: "audio/mp4", size: 10 }],
  };
}

function allChecked(n: ShareNote): ShareSelection {
  return { [n.note.id]: new Set(["header", ...n.note.entries.map((e) => e.id)]) };
}

const TRACK: NoteEntryTrackParams = { name: "Trajet <matin>", state: "done", startedAt: 1_000, endedAt: 3_726_000, distanceM: 12_345.6, elapsedS: 3725, movingS: 3600, pointCount: 900, bbox: [20, 10, 20.1, 10.1] };

const OSM = "https://www.openstreetmap.org/?mlat=46.813878&mlon=-71.207981#map=17/46.813878/-71.207981";

describe("composeShareText", () => {
  it("plain text: title, tags, text with translation, geo with OSM link", () => {
    const n = note();
    const sel = { n1: new Set(["header", "e1", "e2"]) };
    expect(composeShareText([n], sel, ALL_ON, "text", "fr")).toBe(
      `Visite chantier\n#client #urgent\nMur fissuré\n↳ (EN) Cracked wall\n📍 46.813878, -71.207981 — ${OSM}\nOdoo : https://o.example/a\nOdoo : https://o.example/b`);
  });

  it("markdown: # title, [carte](...) link, a blank line between two lines", () => {
    const n = note();
    const sel = { n1: new Set(["header", "e2", "e3"]) };
    expect(composeShareText([n], sel, ALL_ON, "markdown", "fr")).toBe(
      `# Visite chantier\n\n#client #urgent\n\n📍 46.813878, -71.207981 — [carte](${OSM})`
      + "\n\n🎤 memo.m4a\n\n« bonjour »\n\n↳ (EN) hello"
      + "\n\nOdoo : https://o.example/a\n\nOdoo : https://o.example/b");
  });

  it("markdown: the ——— line between two notes stands between blank lines", () => {
    const a = note("n1", "A");
    const b = note("n2", "B");
    const sel = { n1: new Set(["header", "e1"]), n2: new Set(["header"]) };
    expect(composeShareText([a, b], sel, ALL_OFF, "markdown", "fr")).toBe("# A\n\nMur fissuré\n\n———\n\n# B");
  });

  it("English labels: map link, transcription quotes and Odoo prefix", () => {
    const n = note();
    const sel = { n1: new Set(["e2", "e3"]) };
    expect(composeShareText([n], sel, ALL_ON, "markdown", "en")).toBe(
      `📍 46.813878, -71.207981 — [map](${OSM})\n\n🎤 memo.m4a\n\n“bonjour”\n\n↳ (EN) hello`
      + "\n\nOdoo: https://o.example/a\n\nOdoo: https://o.example/b");
    expect(composeShareText([n], { n1: new Set(["e1"]) }, { ...ALL_OFF, odooLink: true }, "text", "en")).toBe(
      "Mur fissuré\nOdoo: https://o.example/a\nOdoo: https://o.example/b");
  });

  it("a track entry: map icon, name, distance and elapsed time, in text and Markdown", () => {
    const n = note();
    n.note.entries.push({ id: "e6", type: "track", params: TRACK });
    const sel = { n1: new Set(["e1", "e6"]) };
    expect(composeShareText([n], sel, ALL_OFF, "text", "fr")).toBe(
      "Mur fissuré\n🗺️ Trajet <matin> — 12.35 km — 1:02:05");
    expect(composeShareText([n], sel, ALL_OFF, "markdown", "en")).toBe(
      "Mur fissuré\n\n🗺️ Trajet <matin> — 12.35 km — 1:02:05");
  });

  it("a point out of range keeps its line without a map link", () => {
    const n = note();
    n.note.entries[1].params = { text: "", latitude: 91, longitude: 0, timestamp: 0 };
    expect(composeShareText([n], { n1: new Set(["e2"]) }, ALL_ON, "text", "fr")).toBe(
      "📍 91.000000, 0.000000\nOdoo : https://o.example/a\nOdoo : https://o.example/b");
  });

  it("media lines, transcription, date and fallback name", () => {
    const n = note();
    const sel = { n1: new Set(["e3", "e4", "e5"]) };
    expect(composeShareText([n], sel, { ...ALL_ON, odooLink: false }, "text", "fr")).toBe(
      "🎤 memo.m4a\n« bonjour »\n↳ (EN) hello\n📅 5 mars 2026\n📷 img.jpg");
  });

  it("a file entry gives its name line", () => {
    const n = note();
    n.note.entries.push({ id: "e6", type: "file", params: { path: "content://com.example.docs/document/43", name: "devis.pdf" } });
    n.media.push({ entryId: "e6", path: "content://com.example.docs/document/43", name: "devis.pdf", mimetype: "application/pdf", size: 1 });
    expect(composeShareText([n], { n1: new Set(["e6"]) }, ALL_OFF, "text", "fr")).toBe("📎 devis.pdf");
  });

  it("options off drop tags, map link, transcriptions, translations, odoo", () => {
    const n = note();
    expect(composeShareText([n], allChecked(n), ALL_OFF, "text", "fr")).toBe(
      "Visite chantier\nMur fissuré\n📍 46.813878, -71.207981\n🎤 memo.m4a\n📅 5 mars 2026\n📷 img.jpg");
  });

  it("unchecked entries and header are left out; a note with nothing checked is skipped", () => {
    const a = note("n1", "A");
    const b = note("n2", "B");
    const out = composeShareText([a, b], { n1: new Set(["e1"]), n2: new Set() }, ALL_OFF, "text", "fr");
    expect(out).toBe("Mur fissuré");
  });

  it("two notes are separated by ———", () => {
    const a = note("n1", "A");
    const b = note("n2", "B");
    const sel = { n1: new Set(["header"]), n2: new Set(["header"]) };
    expect(composeShareText([a, b], sel, ALL_OFF, "text", "fr")).toBe("A\n———\nB");
  });

  it("odoo urls listed one per line at the end", () => {
    const n = note();
    const out = composeShareText([n], { n1: new Set(["e1"]) }, { ...ALL_OFF, odooLink: true }, "text", "fr");
    expect(out).toBe("Mur fissuré\nOdoo : https://o.example/a\nOdoo : https://o.example/b");
  });
});

describe("osmLink", () => {
  it("rounds to 6 decimals and keeps -0 as 0", () => {
    expect(osmLink(46.81387849, -71.2079814)).toBe(OSM);
    expect(osmLink(-0.0000001, 0)).toBe("https://www.openstreetmap.org/?mlat=0.000000&mlon=0.000000#map=17/0.000000/0.000000");
  });
});
