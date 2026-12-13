import { beforeEach, describe, it, expect, vi } from "vitest";

const { fs } = vi.hoisted(() => ({ fs: { getUri: vi.fn(), stat: vi.fn() } }));
vi.mock("@capacitor/filesystem", () => ({
  Filesystem: fs,
  Directory: { Data: "DATA", Cache: "CACHE" },
}));

import { composePrintHtml, composeQrPrintHtml, esc, printThumbs } from "../services/share/noteSharePrint";
import { DEFAULT_SHARE_SETTINGS } from "../services/share/noteShareSettings";
import type { NoteEntryTrackParams } from "../models/note";
import type { ShareNote, ShareOptions, ShareSelection } from "../services/share/noteShareTypes";

const ON: ShareOptions = { ...DEFAULT_SHARE_SETTINGS.options };
const OFF: ShareOptions = { tags: false, mapLink: false, transcriptions: false, translations: false, odooLink: false };

function note(title = "Visite <chantier> & \"co\""): ShareNote {
  return {
    note: {
      id: "n1", title, done: false, archived: false, pinned: false, tags: ["t1"],
      entries: [
        { id: "e1", type: "text", params: { text: "a < b & c > \"d\"", readonly: false } },
        { id: "e2", type: "photo", params: { path: "p/img.jpg" } },
        { id: "e3", type: "video", params: { path: "v/clip.mp4", thumbnailPath: "file:///t/clip.jpg", transcription: "salut" } },
        { id: "e4", type: "video", params: { path: "v/bare.mp4" } },
        { id: "e5", type: "audio", params: { path: "a/memo.m4a", transcription: "bonjour" } },
        { id: "e6", type: "text", params: { text: "unchecked entry", readonly: false } },
      ],
    },
    tags: [{ id: "t1", name: "urgent", color: "#000" }],
    odooUrls: [],
    media: [
      { entryId: "e2", path: "p/img.jpg", name: "img.jpg", mimetype: "image/jpeg", size: 1 },
      { entryId: "e3", path: "v/clip.mp4", name: "clip.mp4", mimetype: "video/mp4", size: 1 },
      { entryId: "e4", path: "v/bare.mp4", name: "bare.mp4", mimetype: "video/mp4", size: 1 },
      { entryId: "e5", path: "a/memo.m4a", name: "memo.m4a", mimetype: "audio/mp4", size: 1 },
    ],
  };
}

const TRACK: NoteEntryTrackParams = { name: "Trajet <matin>", state: "done", startedAt: 1_000, endedAt: 3_726_000, distanceM: 12_345.6, elapsedS: 3725, movingS: 3600, pointCount: 900, bbox: [20, 10, 20.1, 10.1] };

const sel = (n: ShareNote, ids: string[]): ShareSelection => ({ [n.note.id]: new Set(ids) });
const THUMBS = new Map([["e2", "file:///data/img%20a.jpg"], ["e3", "file:///t/clip.jpg"]]);

describe("composePrintHtml", () => {
  it("escapes < > & \" in titles and text", () => {
    const n = note();
    const html = composePrintHtml([n], sel(n, ["header", "e1"]), ON, "fr", THUMBS);
    expect(html).toContain("Visite &lt;chantier&gt; &amp; &quot;co&quot;");
    expect(html).toContain("a &lt; b &amp; c &gt; &quot;d&quot;");
    expect(html).not.toContain("<chantier>");
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
  });

  it("photo becomes <img src=file://…>", () => {
    const n = note();
    const html = composePrintHtml([n], sel(n, ["e2"]), ON, "en", THUMBS);
    expect(html).toContain('<img src="file:///data/img%20a.jpg"');
    expect(html).toContain("max-width: 100%");
  });

  it("video uses its thumbnail, audio a line plus transcription when on", () => {
    const n = note();
    const ids = ["e3", "e4", "e5"];
    const on = composePrintHtml([n], sel(n, ids), ON, "en", THUMBS);
    expect(on).toContain('<img src="file:///t/clip.jpg"');
    expect(on).toContain("🎬 bare.mp4");
    expect(on).toContain("🎤 memo.m4a");
    expect(on).toContain("“bonjour”");
    expect(composePrintHtml([n], sel(n, ids), ON, "fr", THUMBS)).toContain("« bonjour »");
    const off = composePrintHtml([n], sel(n, ids), OFF, "en", THUMBS);
    expect(off).toContain("🎤 memo.m4a");
    expect(off).not.toContain("bonjour");
  });

  it("writes the Odoo label in the locale's language", () => {
    const n = note();
    n.odooUrls = ["https://o.example/a?x=1&y=2"];
    const link = '<a href="https://o.example/a?x=1&amp;y=2">https://o.example/a?x=1&amp;y=2</a>';
    expect(composePrintHtml([n], sel(n, ["e1"]), ON, "fr", THUMBS)).toContain(`<p>Odoo : ${link}</p>`);
    expect(composePrintHtml([n], sel(n, ["e1"]), ON, "en", THUMBS)).toContain(`<p>Odoo: ${link}</p>`);
    expect(composePrintHtml([n], sel(n, ["e1"]), OFF, "en", THUMBS)).not.toContain("Odoo");
  });

  it("unchecked entries absent", () => {
    const n = note();
    const html = composePrintHtml([n], sel(n, ["e1"]), ON, "en", THUMBS);
    expect(html).not.toContain("unchecked entry");
    expect(html).not.toContain("img.jpg");
    expect(html).not.toContain("Visite");
    expect(composePrintHtml([n], { n1: new Set() }, ON, "en", THUMBS)).not.toContain("<section");
  });
});

describe("file entries in print", () => {
  it("a track entry prints as its summary line, its name escaped", () => {
    const n = note();
    n.note.entries.push({ id: "e7", type: "track", params: TRACK });
    const html = composePrintHtml([n], sel(n, ["e7"]), OFF, "fr", new Map());
    expect(html).toContain("<p>🗺️ Trajet &lt;matin&gt; — 12.35 km — 1:02:05</p>");
    expect(html).not.toContain("<matin>");
  });

  it("a file entry prints as its name line", () => {
    const n = note();
    n.note.entries.push({ id: "e7", type: "file", params: { path: "content://com.example.docs/document/43", name: "devis.pdf" } });
    n.media.push({ entryId: "e7", path: "content://com.example.docs/document/43", name: "devis.pdf", mimetype: "application/pdf", size: 1 });
    expect(composePrintHtml([n], sel(n, ["e7"]), ON, "fr", new Map())).toContain("<section><p>📎 devis.pdf</p></section>");
  });
});

describe("printThumbs", () => {
  /** The encoded file:// URI of each file that exists, as Android's getUri writes it. */
  let existing: Set<string>;
  const encoded = (path: string): string => `file://${path.split("/").map(encodeURIComponent).join("/")}`;

  beforeEach(() => {
    fs.getUri.mockReset();
    fs.stat.mockReset();
    fs.getUri.mockImplementation(async ({ path }: { path: string }) => ({ uri: encoded(`/data/files/${path}`) }));
    fs.stat.mockImplementation(async ({ path }: { path: string }) => {
      if (!existing.has(path)) throw new Error("File does not exist");
      return { size: 1 };
    });
  });

  it("maps a checked photo to its file and a checked video to its thumbnail", async () => {
    existing = new Set([encoded("/data/files/p/img.jpg"), encoded("/t/clip.jpg")]);
    const n = note();
    const thumbs = await printThumbs([n], sel(n, ["e2", "e3", "e4", "e5"]));
    expect(thumbs).toEqual(new Map([["e2", "file:///data/files/p/img.jpg"], ["e3", "file:///t/clip.jpg"]]));
  });

  it("keeps a content URI photo as is", async () => {
    const uri = "content://com.example.docs/document/42";
    fs.getUri.mockClear();
    fs.stat.mockReset();
    fs.stat.mockResolvedValue({ size: 1 });
    const n = note();
    n.note.entries[1].params = { path: uri } as any;
    const thumbs = await printThumbs([n], sel(n, ["e2"]));
    expect(thumbs.get("e2")).toBe(uri);
    expect(fs.stat).toHaveBeenCalledWith({ path: uri });
  });

  it("leaves out an unchecked entry and a file that is gone", async () => {
    existing = new Set([encoded("/t/clip.jpg")]);
    const n = note();
    const thumbs = await printThumbs([n], sel(n, ["e2"]));
    expect(thumbs.size).toBe(0);
    expect(fs.stat).toHaveBeenCalledTimes(1);
    expect(await printThumbs([n], { n1: new Set() })).toEqual(new Map());
  });

  it("checks and prints a name holding # or % through its encoded URI", async () => {
    existing = new Set([encoded("/data/files/p/a#1 50%.jpg")]);
    const n = note();
    n.note.entries[1].params = { path: "p/a#1 50%.jpg" };
    const thumbs = await printThumbs([n], sel(n, ["e2"]));
    expect(fs.stat).toHaveBeenCalledWith({ path: "file:///data/files/p/a%231%2050%25.jpg" });
    expect(thumbs.get("e2")).toBe("file:///data/files/p/a%231%2050%25.jpg");
  });
});

describe("composeQrPrintHtml", () => {
  it("composeQrPrintHtml escapes and sizes the QR at 8 cm", () => {
    const h = composeQrPrintHtml("<b>Lab</b>", "Wi-Fi · Lab", "data:image/png;base64,AAA", "fr");
    expect(h).toContain("&lt;b&gt;Lab&lt;/b&gt;");
    expect(h).toContain('src="data:image/png;base64,AAA"');
    expect(h).toContain("width:8cm");
    expect(h).toContain("height:8cm");
    expect(h).not.toContain("<script");
    expect(h.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(h).toContain('<html lang="fr">');
    expect(h).toContain("<h1>&lt;b&gt;Lab&lt;/b&gt;</h1>");
    expect(h).toContain("Wi-Fi · Lab");
  });

  it("escapes a caption and an image source that try to leave their place", () => {
    const h = composeQrPrintHtml("T", "a</p><script>x</script>", 'data:image/png;base64,A" onerror="x', "en");
    expect(h).not.toContain("<script");
    expect(h).not.toContain('" onerror="');
    expect(h).toContain('<html lang="en">');
  });

  it("an empty caption prints no caption line", () => {
    const h = composeQrPrintHtml("Text", "", "data:image/png;base64,AAA", "en");
    expect(h).toContain("<h1>Text</h1>");
    expect(h).not.toContain("<p>");
  });

  it("esc covers the five markup characters", () => {
    expect(esc(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });
});
