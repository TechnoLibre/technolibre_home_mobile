import { describe, expect, it } from "vitest";
import { toShareJson } from "../services/share/noteShareJson";
import { DEFAULT_SHARE_SETTINGS } from "../services/share/noteShareSettings";
import type { ShareNote, ShareOptions } from "../services/share/noteShareTypes";

const ON: ShareOptions = { ...DEFAULT_SHARE_SETTINGS.options };

function shareNote(): ShareNote {
  return {
    note: {
      id: "n1", title: "Visite chantier", date: "2026-03-05", done: true, archived: false, pinned: true,
      priority: 2, tags: ["t2", "t1"],
      entries: [
        { id: "e1", type: "text", params: { text: "Mur fissuré", readonly: false } },
        { id: "e2", type: "photo", params: { path: "file:///storage/emulated/0/DCIM/p.jpg" } },
        { id: "e3", type: "audio", params: { path: "rec/memo.aac", transcription: "bonjour" } },
        { id: "e4", type: "geolocation", params: { text: "", latitude: 46.8, longitude: -71.2, timestamp: 0 } },
      ],
    },
    tags: [{ id: "t1", name: "urgent", color: "#ff0000" }, { id: "t2", name: "client", color: "#00ff00" }],
    odooUrls: ["https://o.example/a"],
    media: [
      { entryId: "e2", path: "file:///storage/emulated/0/DCIM/p.jpg", name: "p.jpg", mimetype: "image/jpeg", size: 5 },
      { entryId: "e3", path: "rec/memo.aac", name: "memo.aac", mimetype: "audio/aac", size: 7 },
    ],
  };
}

const ZIP_NAMES = new Map([["e2", "p.jpg"], ["e3", "memo (2).aac"]]);

describe("toShareJson", () => {
  it("wraps the note in the ERPLibre envelope, type note, version 1", () => {
    const parsed = JSON.parse(toShareJson(shareNote(), new Set(["header", "e1"]), ZIP_NAMES, ON));
    expect(Object.keys(parsed).sort()).toEqual(["data", "type", "version"]);
    expect(parsed.type).toBe("note");
    expect(parsed.version).toBe(1);
    expect(parsed.data).toEqual({
      title: "Visite chantier", date: "2026-03-05", done: true, priority: 2,
      tags: [{ name: "client", color: "#00ff00" }, { name: "urgent", color: "#ff0000" }],
      entries: [{ type: "text", params: { text: "Mur fissuré", readonly: false } }],
    });
  });

  it("writes tags by name and colour, in the note's order, never their id", () => {
    const text = toShareJson(shareNote(), new Set(["header"]), ZIP_NAMES, ON);
    expect(JSON.parse(text).data.tags).toEqual([
      { name: "client", color: "#00ff00" }, { name: "urgent", color: "#ff0000" }]);
    expect(text).not.toContain("t1");
  });

  it("writes each media's path as its media/ path in the zip", () => {
    const data = JSON.parse(toShareJson(shareNote(), new Set(["e2", "e3"]), ZIP_NAMES, ON)).data;
    expect(data.entries).toEqual([
      { type: "photo", params: { path: "media/p.jpg" } },
      { type: "audio", params: { path: "media/memo (2).aac", transcription: "bonjour" } },
    ]);
    expect(JSON.stringify(data)).not.toContain("storage");
  });

  it("leaves out unchecked entries, the tags of an unchecked header, and a media with no zip name", () => {
    const sn = shareNote();
    delete sn.note.date;
    delete sn.note.priority;
    const data = JSON.parse(toShareJson(sn, new Set(["e3", "e4"]), new Map(), ON)).data;
    expect(data).toEqual({
      title: "Visite chantier", done: true, tags: [],
      entries: [{ type: "geolocation", params: { text: "", latitude: 46.8, longitude: -71.2, timestamp: 0 } }],
    });
  });

  it("leaves out transcriptions, translations and tags the options turn off", () => {
    const sn = shareNote();
    sn.note.entries[0].params = { text: "Mur fissuré", readonly: false, translation: "Cracked wall", translationLang: "en" };
    sn.note.entries[2].params = {
      path: "rec/memo.aac", transcription: "bonjour", transcriptionTranslation: "hello", transcriptionTranslationLang: "en",
    };
    const ids = new Set(["header", "e1", "e3"]);
    const off = JSON.parse(toShareJson(sn, ids, ZIP_NAMES, { ...ON, tags: false, transcriptions: false, translations: false })).data;
    expect(off.tags).toEqual([]);
    expect(off.entries).toEqual([
      { type: "text", params: { text: "Mur fissuré", readonly: false } },
      { type: "audio", params: { path: "media/memo (2).aac" } },
    ]);
    const noTranslation = JSON.parse(toShareJson(sn, ids, ZIP_NAMES, { ...ON, translations: false })).data;
    expect(noTranslation.entries).toEqual([
      { type: "text", params: { text: "Mur fissuré", readonly: false } },
      { type: "audio", params: { path: "media/memo (2).aac", transcription: "bonjour" } },
    ]);
    const all = JSON.parse(toShareJson(sn, ids, ZIP_NAMES, ON)).data;
    expect(all.entries[0].params.translation).toBe("Cracked wall");
    expect(all.entries[1].params).toEqual({
      path: "media/memo (2).aac", transcription: "bonjour", transcriptionTranslation: "hello", transcriptionTranslationLang: "en",
    });
  });

  it("writes a file entry and a linked video by their zip name, without link marks", () => {
    const sn = shareNote();
    const link = { linked: true, originalUri: "content://com.example.docs/document/9", addedAt: "2026-01-01T00:00:00.000Z", copiedAt: "2026-01-02T00:00:00.000Z" };
    sn.note.entries.push(
      { id: "e5", type: "file", params: { path: "content://com.example.docs/document/43", name: "devis.pdf", mimeType: "application/pdf", ...link } },
      { id: "e6", type: "video", params: { path: "content://com.example.docs/document/42", name: "VID_20260101120000.mp4", mimeType: "video/mp4", ...link } },
    );
    const text = toShareJson(sn, new Set(["e5", "e6"]), new Map([["e5", "devis.pdf"], ["e6", "VID_20260101120000.mp4"]]), ON);
    expect(JSON.parse(text).data.entries).toEqual([
      { type: "file", params: { path: "media/devis.pdf", name: "devis.pdf", mimeType: "application/pdf" } },
      { type: "video", params: { path: "media/VID_20260101120000.mp4", name: "VID_20260101120000.mp4", mimeType: "video/mp4" } },
    ]);
    expect(text).not.toContain("content://");
  });

  it("never writes a video's thumbnailPath, a device path out of the zip", () => {
    const sn = shareNote();
    sn.note.entries.push({
      id: "e5", type: "video",
      params: { path: "file:///storage/emulated/0/v.mp4", thumbnailPath: "file:///storage/emulated/0/files/v.jpg", transcription: "salut" },
    });
    const text = toShareJson(sn, new Set(["e5"]), new Map([["e5", "v.mp4"]]), ON);
    expect(JSON.parse(text).data.entries).toEqual([
      { type: "video", params: { path: "media/v.mp4", transcription: "salut" } },
    ]);
    expect(text).not.toContain("thumbnailPath");
    expect(text).not.toContain("storage");
  });
  it("writes a track entry with its summary params; a track holds no file for the zip", () => {
    const sn = shareNote();
    const track = { name: "Trajet", state: "done" as const, startedAt: 1_000, endedAt: 3_726_000, distanceM: 12_345.6, elapsedS: 3725, movingS: 3600, pointCount: 900, bbox: [20, 10, 20.1, 10.1] as [number, number, number, number] };
    sn.note.entries.push({ id: "e5", type: "track", params: track });
    const parsed = JSON.parse(toShareJson(sn, new Set(["e5"]), ZIP_NAMES, ON));
    expect(parsed.data.entries).toEqual([{ type: "track", params: track }]);
  });
});
