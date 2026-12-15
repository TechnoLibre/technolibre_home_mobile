import { describe, it, expect } from "vitest";
import {
  applyValues, changedFields, dropTraceCopies, entrySlots, htmlToParagraphs, isAppLine, localValues, mediaOf,
  mergeFields, mirrorFields, orderOf, remoteDay, steadyOrder, tagFileRefs, textOf, titledValues, upgradeBase,
} from "../services/noteMirror";
import type { Note, NoteEntry } from "../models/note";

const note = (over: Partial<Note> = {}): Note => ({
  id: "n", title: "T", done: false, archived: false, pinned: false, tags: [], entries: [], ...over,
});

let counter = 0;
const newId = () => `id-${++counter}`;

/** A finished track entry, its line « 🗺️ Trace : 12.35 km — 1:02:05 » (see trackSummary). */
const track = (id: string): NoteEntry => ({
  id,
  type: "track",
  params: {
    name: "", state: "done", startedAt: 1_000, endedAt: 3_726_000, distanceM: 12_345.6, elapsedS: 3725,
    movingS: 3600, pointCount: 900, bbox: [20, 10, 20.1, 10.1],
  },
} as any);
const text = (id: string, value: string, over: Record<string, any> = {}): NoteEntry =>
  ({ id, type: "text", params: { text: value, readonly: false, ...over } } as any);
const photo = (id: string): NoteEntry => ({ id, type: "photo", params: { path: `${id}.jpg` } } as any);
const ids = (n: Note) => n.entries.map((e) => e.id);

describe("htmlToParagraphs", () => {
  it("reads blocks and line breaks as paragraphs, tags dropped, entities decoded", () => {
    expect(htmlToParagraphs("<p>One &amp; <b>two</b></p><div>Three<br/>Four</div><ul><li>Five</li></ul><p> </p>"))
      .toEqual(["One & two", "Three", "Four", "Five"]);
    expect(htmlToParagraphs(false)).toEqual([]);
  });

  it("tells the lines the app writes from entries", () => {
    expect(isAppLine("📷 Photo")).toBe(true);
    expect(isAppLine("📎 Fichier")).toBe(true);
    expect(isAppLine("📅 Date : 2026-11-01")).toBe(true);
    expect(isAppLine("erplibre-mobile:abc")).toBe(true);
    expect(isAppLine("Call the client")).toBe(false);
  });
});

describe("mirrored values", () => {
  it("reads the note's fields, its text apart from the app's lines, the marker left out", () => {
    const n = note({ title: " T  x ", tags: ["b", "a"], entries: [{ id: "d", type: "date", params: { date: "2026-11-01T14:00:00.000Z" } } as any] });
    const v = localValues(n, "<p>Hello</p>\n<p>📷 Photo</p>\n<p><small>erplibre-mobile:x</small></p>");
    expect(v).toMatchObject({ title: "T x", text: "Hello", media: "📷 Photo", tags: ["a", "b"], done: false });
    expect(v.date).toMatch(/^2026-11-0[12]$/);
  });

  it("reads the hidden marker paragraph as nothing", () => {
    const n = note({ title: " T  x ", tags: ["b", "a"], entries: [{ id: "d", type: "date", params: { date: "2026-11-01T14:00:00.000Z" } } as any] });
    const v = localValues(n, '<p>Hello</p>\n<p class="d-none"><small>erplibre-mobile:x</small></p>');
    expect(v.text).toBe("Hello");
    expect(v.order).toBe("T");
    expect(v.media).toBe("");
  });

  it("takes the title of a body whose first paragraph is bold, absent otherwise", () => {
    expect(titledValues("<p>Done</p>")).toEqual({ title: null, text: "Done", media: "", order: "T" });
  });

  it("reads a Date as is and a Datetime in the device's day", () => {
    expect(remoteDay("2026-11-01")).toBe("2026-11-01");
    expect(remoteDay(false)).toBeNull();
    expect(remoteDay("2026-11-01 12:00:00")).toMatch(/^2026-11-0[12]$/);
  });

  it("mirrors what each kind has", () => {
    expect(mirrorFields("task", 16)).not.toContain("done");
    expect(mirrorFields("task", 17)).toContain("done");
    expect(mirrorFields("invoice", 18)).toEqual(["title", "text", "media", "order"]);
    expect(mirrorFields("activity", 18)).toEqual(["title", "text", "media", "order", "date"]);
    expect(mirrorFields("task", 17)).toContain("order");
  });
});

describe("mergeFields", () => {
  const base = { local: { title: "A", text: "x", tags: ["t"] }, remote: { title: "A", text: "x", tags: ["t"] } };

  it("never counts a pull-only field as the app's change, nor a push-only one as the server's", () => {
    const b = { local: { date: "2026-11-01", media: "📷 Photo" }, remote: { date: "2026-11-02", media: "📷 Photo" } };
    const m = mergeFields(["date", "media"], b, { date: "2026-11-05", media: "" }, { date: "2026-11-09", media: "x" }, ["date"], ["media"]);
    expect(m.apply).toEqual({ date: "2026-11-09" });
    expect(m.push).toEqual(["media"]);
    expect(m.conflicts).toEqual({});
  });

  it("takes the server's change, keeps the app's to send, and finds the conflicts", () => {
    const m = mergeFields(["title", "text", "tags"], base, { title: "A", text: "mine", tags: ["t", "u"] },
      { title: "B", text: "theirs", tags: ["t", "u"] });
    expect(m.apply).toEqual({ title: "B" });
    expect(m.conflicts).toEqual({ text: { mine: "mine", theirs: "theirs" } });
    expect(m.agreed).toEqual(["tags"]);
    expect(m.push).toEqual([]);
    expect(changedFields(["title", "text", "tags"], base, { title: "A", text: "y", tags: ["t"] })).toEqual(["text"]);
  });
});

describe("applyValues", () => {
  it("places each new line in the text slot it fills, keeping media, skipping app lines", () => {
    const n = note({ entries: [
      { id: "p", type: "photo", params: { path: "p.jpg" } },
      { id: "t1", type: "text", params: { text: "old", readonly: false } },
      { id: "a", type: "audio", params: { path: "a.m4a" } },
      { id: "t2", type: "text", params: { text: "old 2", readonly: false } },
    ] as any });
    const next = applyValues(n, { text: "📷 Photo\nnew one\nnew two\n🎙️ Enregistrement audio" }, newId);
    expect(next.entries.map((e) => (e.type === "text" ? (e.params as any).text : e.type)))
      .toEqual(["photo", "new one", "audio", "new two"]);
  });

  it("keeps an unchanged text entry, with its translation", () => {
    const kept = { id: "t1", type: "text", params: { text: "Same", readonly: true, translation: "Pareil" } } as any;
    const next = applyValues(note({ entries: [kept] }), { text: "Same\nNew" }, newId);
    expect(next.entries[0]).toBe(kept);
    expect((next.entries[1].params as any).text).toBe("New");
  });

  it("sets, moves and removes the date entry, and copies the other fields", () => {
    const withDate = applyValues(note(), { date: "2026-11-05", tags: ["x"], done: true, title: "N" }, newId);
    expect(withDate.entries[0].type).toBe("date");
    expect(withDate).toMatchObject({ tags: ["x"], done: true, title: "N" });
    const moved = applyValues(withDate, { date: "2026-12-01" }, newId);
    expect(moved.entries).toHaveLength(1);
    expect(applyValues(moved, { date: null }, newId).entries).toHaveLength(0);
  });
});

describe("the track line and the order", () => {
  const TRACE = "🗺️ Trace : 12.35 km — 1:02:05";

  it("reads the track line as an app line, never as text", () => {
    expect(isAppLine(TRACE)).toBe(true);
    expect(textOf([TRACE, "Maman"])).toBe("Maman");
    expect(mediaOf([TRACE, "Maman"])).toBe(TRACE);
    // The doublon's source: a pulled text holding the track line made a text entry of it
    const next = applyValues(note({ entries: [track("k"), text("m", "Maman")] }), { text: `Maman\n${TRACE}` }, newId);
    expect(next.entries.filter((e) => e.type === "text").map((e) => (e.params as any).text)).toEqual(["Maman"]);
  });

  it("orders the paragraphs: user text T, app line A, the marker left out", () => {
    expect(orderOf([TRACE, "Maman", "erplibre-mobile:x"])).toBe("AT");
    expect(orderOf(["Hello erplibre-file:3 world", "erplibre-file:4"])).toBe("TAA");
    expect(localValues(note(), `<p>${TRACE}</p>\n<p>Maman</p>`).order).toBe("AT");
    expect(titledValues("<p><b>Job  1</b></p><p>Done</p><p>📷 Photo</p>"))
      .toEqual({ title: "Job 1", text: "Done", media: "📷 Photo", order: "TA" });
  });

  it("reads the slots of entries as the body renders them", () => {
    expect(entrySlots([track("k"), text("m", "Maman\n\nPapa"), text("e", "  "), text("c", TRACE),
      { id: "d", type: "date", params: { date: "2026-11-01T09:00:00.000Z" } } as any])).toBe("ATTAA");
  });

  it("places a paragraph moved above the track", () => {
    const m = text("m", "Maman");
    const next = applyValues(note({ entries: [track("k"), m] }), { order: "TA" }, newId);
    expect(next.entries.map((e) => e.id)).toEqual(["m", "k"]);
    expect(next.entries[0]).toBe(m);
  });

  it("places new text by the order, a new paragraph after the track", () => {
    const next = applyValues(note({ entries: [track("k"), text("m", "Maman")] }), { text: "Maman\nNew", order: "TAT" }, newId);
    expect(next.entries.map((e) => (e.type === "text" ? (e.params as any).text : e.id))).toEqual(["Maman", "k", "New"]);
  });

  it("moves a multi-line entry whole when only the order changes", () => {
    const x = text("x", "a\nb", { translation: "tr" });
    const next = applyValues(note({ entries: [track("k"), x] }), { order: "TTA" }, newId);
    expect(next.entries.map((e) => e.id)).toEqual(["x", "k"]);
    expect(next.entries[0]).toBe(x);
  });

  it("an order whose app-line count differs from the note's moves nothing", () => {
    const n = note({ entries: [track("k"), text("o", "One"), text("t", "Two")] });
    expect(ids(applyValues(n, { order: "AATT" }, newId))).toEqual(["k", "o", "t"]);
    expect(ids(applyValues(n, { order: "T" }, newId))).toEqual(["k", "o", "t"]);
    // the text still applies, in the note's own slots, a new line after the last one placed
    expect(applyValues(n, { text: "One\nTwo\nNew", order: "TTT" }, newId).entries
      .map((e) => (e.type === "text" ? (e.params as any).text : e.id))).toEqual(["k", "One", "Two", "New"]);
  });

  it("an app line deleted in Odoo moves no paragraph and raises no conflict", () => {
    // note [photo, Maman, track] = "ATA"; Odoo deletes the « 📷 Photo » line → "TA"
    const n = note({ entries: [photo("p"), text("m", "Maman"), track("k")] });
    const base = { local: { text: "Maman", order: "ATA" }, remote: { text: "Maman", order: "ATA" } };
    const remote = steadyOrder(base, { text: "Maman", order: "TA" });
    expect(remote.order).toBe("ATA");
    const merge = mergeFields(["text", "order"], base, { text: "Maman", order: "ATA" }, remote);
    expect(merge).toEqual({ apply: {}, push: [], conflicts: {}, agreed: [] });
    expect(ids(applyValues(n, merge.apply, newId))).toEqual(["p", "m", "k"]);
    // a paragraph added on the phone meanwhile is sent, not an order conflict
    const mine = mergeFields(["text", "order"], base, { text: "Maman\nPapa", order: "ATAT" }, remote);
    expect(mine.conflicts).toEqual({});
    expect(mine.push).toEqual(["text", "order"]);
    // a duplicated app line is no move either; the same count is a real move
    expect(steadyOrder(base, { text: "Maman", order: "ATAA" }).order).toBe("ATA");
    const moved = { text: "Maman", order: "TAA" };
    expect(steadyOrder(base, moved)).toBe(moved);
  });

  it("drops a copy of the track line when text or order applies, and dropTraceCopies alone", () => {
    const n = note({ entries: [track("k"), text("c", TRACE), text("m", "Maman")] });
    expect(applyValues(n, { order: "TA" }, newId).entries.map((e) => e.id)).toEqual(["m", "k"]);
    expect(dropTraceCopies(n).entries.map((e) => e.id)).toEqual(["k", "m"]);
    const clean = note({ entries: [track("k")] });
    expect(dropTraceCopies(clean)).toBe(clean);
  });

  it("upgrades an old base: no app line in its text, each side's order seeded", () => {
    const old = { local: { text: `${TRACE}\nMaman`, media: "" }, remote: { text: `${TRACE}\nMaman`, media: "" } };
    const up = upgradeBase(old, { order: "AT" }, { order: "AAT" });
    expect(up.local).toMatchObject({ text: "Maman", order: "AT" });
    expect(up.remote).toMatchObject({ text: "Maman", order: "AAT" });
    const now = { local: { text: "Maman", order: "TA" }, remote: { text: "Maman", order: "TA" } };
    expect(upgradeBase(now, { order: "AT" }, { order: "AT" })).toEqual(now);
  });

  it("upgrades an old base's media to hold the track line its text held, a real media change kept", () => {
    const old = { local: { text: `${TRACE}\nMaman`, media: "📷 Photo" }, remote: { text: `${TRACE}\nMaman`, media: "📷 Photo" } };
    const current = { order: "AAT", media: `📷 Photo\n${TRACE}` };
    const up = upgradeBase(old, current, current);
    expect(up.local.media).toBe(`📷 Photo\n${TRACE}`);
    expect(up.remote.media).toBe(`📷 Photo\n${TRACE}`);
    // A photo added since the last exchange still reads as a change of media
    const added = upgradeBase(old, { order: "AAAT", media: `📷 Photo\n📷 Photo\n${TRACE}` }, current);
    expect(added.local.media).toBe("📷 Photo");
    // A base with an order is today's form: its media stays
    const now = { local: { text: "Maman", media: "", order: "AT" }, remote: { text: "Maman", media: "", order: "AT" } };
    expect(upgradeBase(now, current, current).local.media).toBe("");
  });
});

describe("file references in a body", () => {
  it("tags the images and links of known attachments only, a link's text included", () => {
    const html = '<p><img src="/web/image/12" alt="a.jpg"></p><p><a href="/web/content/13?download=true">b.m4a</a></p>'
      + '<p><a href="/web/content/14">c.pdf</a></p>';
    expect(htmlToParagraphs(tagFileRefs(html, new Set([12, 13])))).toEqual(["erplibre-file:12", "erplibre-file:13", "c.pdf"]);
    expect(htmlToParagraphs(tagFileRefs(html))).toEqual(["erplibre-file:12", "erplibre-file:13", "erplibre-file:14"]);
    expect(tagFileRefs('<img src="/web/image/120">', new Set([12]))).toBe('<img src="/web/image/120">');
  });

  it("leaves a file token out of the text and keeps it among the app lines", () => {
    const paragraphs = ["Hello erplibre-file:3 world", "erplibre-file:4", "🎙️ Enregistrement audio : erplibre-file:5", "erplibre-mobile:x"];
    expect(textOf(paragraphs)).toBe("Hello world");
    expect(mediaOf(paragraphs)).toBe("erplibre-file:3\nerplibre-file:4\n🎙️ Enregistrement audio : erplibre-file:5");
  });

  it("reads a note's own images as its media, never as text", () => {
    const values = localValues(note({ entries: [] }), '<p>Hi</p>\n<p><img src="/web/image/9" alt="x.jpg"></p>');
    expect(values).toMatchObject({ text: "Hi", media: "erplibre-file:9" });
  });
});

describe("tagFileRefs on a hostile description", () => {
  it("stays linear on many unclosed attachment links", () => {
    const html = '<a href="/web/content/1">x'.repeat(32000);
    const started = performance.now();
    tagFileRefs(html, new Set([1]));
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("still tags a closed link that follows an unclosed one", () => {
    const html = '<a href="/web/content/1">broken <a href="/web/content/2">clip.m4a</a>';
    expect(tagFileRefs(html, new Set([2]))).toContain("erplibre-file:2");
  });
});
