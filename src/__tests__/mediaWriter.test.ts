import { describe, expect, it } from "vitest";
import type { CardContent } from "../services/card/content";
import { toNdef } from "../services/card/nfcEncode";
import type { WriterContext } from "../services/card/writer";
import { measurePart } from "../services/card/writerRegistry";
import { MEDIA_WRITER_ID, fillMediaAlbum, mediaWriter } from "../services/card/writers/media";
import type { MediaDraft } from "../services/card/writers/media";
import type { MediaAlbum } from "../services/media/mediaLibraryStore";
import { MEDIA_TAG_LIMITS, parseMediaTag } from "../services/media/mediaTag";
import type { MediaTagAction } from "../services/media/mediaTag";
import { messageSize } from "../services/nfc/ndef";

// The Media writer: a media tag composed from an action, or from an album
// of the library with its track and mode.

const t = (key: string) => key;
// The writer reads nothing of the context.
const ctx = { locale: "fr", medium: "nfc" } as WriterContext;

const ROOT = "saf-0123456789abcdef";
const ALBUM_TEXT = '{"t":"erplibre.media","v":1,"a":"album","r":"saf-0123456789abcdef","p":"Kids/Album A","n":"Album A","m":"continue"}';

function draft(over: Partial<MediaDraft> = {}): MediaDraft {
  return { ...mediaWriter.newDraft(ctx), ...over };
}

function albumDraft(over: Partial<MediaDraft> = {}): MediaDraft {
  return draft({ album: { rootId: ROOT, relPath: "Kids/Album A", name: "Album A" }, ...over });
}

function libraryAlbum(over: Partial<MediaAlbum> = {}): MediaAlbum {
  return {
    id: "0123456789abcdef01234567",
    rootId: ROOT,
    relPath: "Kids/Album A",
    name: "Album A",
    trackCount: 2,
    audioCount: 2,
    videoCount: 0,
    durationMs: 0,
    artist: null,
    coverUri: null,
    signature: "s",
    searchText: "album a",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

function textOf(d: MediaDraft): string {
  const result = mediaWriter.compose(d);
  if (!result.ok) throw new Error(`compose failed: ${result.error}`);
  expect(result.contents).toHaveLength(1);
  const content = result.contents[0];
  if (content.kind !== "media") throw new Error(`not a media content: ${content.kind}`);
  return content.text;
}

const CONTROLS: MediaTagAction[] = ["toggle", "next", "previous", "volume_down", "volume_up"];

describe("Media writer", () => {
  it("declares its place, media and draft", () => {
    expect(MEDIA_WRITER_ID).toBe("media");
    expect(mediaWriter).toMatchObject({
      id: "media",
      labelKey: "nfc.writer.media.label",
      hintKey: "nfc.writer.media.hint",
      order: 25,
      media: ["nfc", "qr"],
    });
    expect(mediaWriter.available(ctx)).toBe(true);
    expect(mediaWriter.newDraft(ctx)).toEqual({ action: "album", album: null, file: null, mode: "continue" });
  });

  it("a control action composes a 41-byte tag", () => {
    const text = textOf(draft({ action: "toggle" }));
    expect(text).toBe('{"t":"erplibre.media","v":1,"a":"toggle"}');
    expect(new TextEncoder().encode(text).length).toBe(41);
    expect(messageSize([toNdef({ kind: "media", text })])).toBe(61);
  });

  it("an album without one is no_album", () => {
    expect(mediaWriter.compose(draft())).toEqual({ ok: false, error: "no_album" });
    // A control action ignores the album slot, empty or not.
    expect(mediaWriter.compose(draft({ action: "next" })).ok).toBe(true);
  });

  it("an album composes its canonical tag, track and mode included", () => {
    expect(textOf(albumDraft())).toBe(ALBUM_TEXT);
    expect(textOf(albumDraft({ file: "01 Intro.mp3", mode: "single" }))).toBe(
      '{"t":"erplibre.media","v":1,"a":"album","r":"saf-0123456789abcdef","p":"Kids/Album A","n":"Album A",'
        + '"f":"01 Intro.mp3","m":"single"}',
    );
    const parsed = parseMediaTag(textOf(albumDraft({ file: "01 Intro.mp3" })));
    expect(parsed).toEqual({
      ok: true,
      tag: { action: "album", rootId: ROOT, relPath: "Kids/Album A", name: "Album A", file: "01 Intro.mp3", mode: "continue" },
    });
  });

  it("a long name is cut without splitting a surrogate pair", () => {
    const long = "😀".repeat(121);
    const text = textOf(albumDraft({ album: { rootId: ROOT, relPath: "Kids/Album A", name: long } }));
    const parsed = parseMediaTag(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.tag.action !== "album") throw new Error("not an album tag");
    expect(parsed.tag.name).toBe("😀".repeat(60));
    expect(parsed.tag.name.length).toBe(MEDIA_TAG_LIMITS.name);
    // 61 pairs fill 122 units: the cut at 120 falls between two pairs.
    const odd = "a" + "😀".repeat(61);
    const oddText = textOf(albumDraft({ album: { rootId: ROOT, relPath: "Kids/Album A", name: odd } }));
    const oddParsed = parseMediaTag(oddText);
    if (!oddParsed.ok || oddParsed.tag.action !== "album") throw new Error("not an album tag");
    expect(oddParsed.tag.name).toBe("a" + "😀".repeat(59));
  });

  it("a path too long is media_too_long", () => {
    const deep = Array.from({ length: 31 }, (_, i) => `Folder ${String(i).padStart(2, "0")}`).join("/");
    expect(deep.length).toBeGreaterThan(MEDIA_TAG_LIMITS.path);
    expect(mediaWriter.compose(albumDraft({ album: { rootId: ROOT, relPath: deep, name: "Album A" } }))).toEqual({
      ok: false,
      error: "media_too_long",
    });
    // Within each limit, but over 512 bytes once encoded.
    const wide = Array.from({ length: 4 }, () => "é".repeat(74)).join("/");
    expect(wide.length).toBeLessThanOrEqual(MEDIA_TAG_LIMITS.path);
    const big = albumDraft({ album: { rootId: ROOT, relPath: wide, name: "Album A" }, file: "é".repeat(200) });
    expect(mediaWriter.compose(big)).toEqual({ ok: false, error: "media_too_long" });
  });

  it("compose refuses what parseMediaTag would refuse", () => {
    const bell = albumDraft({ album: { rootId: ROOT, relPath: "Kids/Album A", name: "Album\u0007A" } });
    expect(mediaWriter.compose(bell)).toEqual({ ok: false, error: "media_unsupported_name" });
    const dot = albumDraft({ album: { rootId: ROOT, relPath: "Kids/./Album A", name: "Album A" } });
    expect(mediaWriter.compose(dot)).toEqual({ ok: false, error: "media_unsupported_name" });
    const uri = albumDraft({ album: { rootId: ROOT, relPath: "Kids/Album A", name: "content://album" } });
    expect(mediaWriter.compose(uri)).toEqual({ ok: false, error: "media_unsupported_name" });
    expect(mediaWriter.compose(albumDraft({ file: "a/b.mp3" }))).toEqual({ ok: false, error: "media_unsupported_name" });

    const colon = albumDraft({ album: { rootId: ROOT, relPath: "Mozart:Requiem", name: "Mozart:Requiem" }, file: "Act2:Finale.mp3" });
    const text = textOf(colon);
    expect(parseMediaTag(text).ok).toBe(true);
    expect(mediaWriter.recognize?.({ kind: "media", text })).toEqual(colon);
  });

  it("recognize reads back what compose wrote", () => {
    for (const action of CONTROLS) {
      const d = draft({ action });
      expect(mediaWriter.recognize?.({ kind: "media", text: textOf(d) })).toEqual(d);
    }
    for (const d of [albumDraft(), albumDraft({ file: "01 Intro.mp3", mode: "single" })]) {
      expect(mediaWriter.recognize?.({ kind: "media", text: textOf(d) })).toEqual(d);
    }
    const json: CardContent = { kind: "json", text: '{"type":"demo","version":1,"data":{}}' };
    expect(mediaWriter.recognize?.(json)).toBeNull();
    expect(mediaWriter.recognize?.({ kind: "media", text: '{"t":"erplibre.media","v":1,"a":"shuffle"}' })).toBeNull();
  });

  it("a media content goes first and never with the open-app marker", () => {
    for (const d of [draft({ action: "toggle" }), albumDraft()]) {
      expect(mediaWriter.offersOpenApp(d)).toBe(false);
      expect(mediaWriter.wantsFirst?.(d)).toBe(true);
      expect(mediaWriter.reach(d, "nfc")).toBe("erplibre");
      expect(mediaWriter.reach(d, "qr")).toBe("erplibre");
    }
    expect(mediaWriter.firstHintKey).toBe("nfc.write.media_first");
  });

  it("title names the album and the track", () => {
    expect(mediaWriter.title(albumDraft(), t)).toBe("Album A");
    expect(mediaWriter.title(albumDraft({ file: "01 Intro.mp3" }), t)).toBe("Album A · 01 Intro");
    expect(mediaWriter.title(draft({ action: "volume_up" }), t)).toBe("media.tag.action.volume_up");
    expect(mediaWriter.title(draft(), t)).toBe("media.tag.action.album");
  });

  it("parts are all fixed", () => {
    expect(mediaWriter.parts(draft({ action: "next" }), t)).toEqual([
      { key: "action", label: "media.tag.field.action", detail: "media.tag.action.next", on: true, fixed: true },
    ]);
    const parts = mediaWriter.parts(albumDraft({ mode: "single" }), t);
    expect(parts).toEqual([
      { key: "action", label: "media.tag.field.action", detail: "media.tag.action.album", on: true, fixed: true },
      { key: "album", label: "media.tag.field.album", detail: "Album A", on: true, fixed: true },
      { key: "track", label: "media.tag.field.track", detail: "media.tag.first_track", on: true, fixed: true },
      { key: "mode", label: "media.tag.field.mode", detail: "media.tag.mode.single", on: true, fixed: true },
    ]);
    expect(mediaWriter.parts(albumDraft({ file: "02 Song.ogg" }), t)[2].detail).toBe("02 Song");
    const d = albumDraft();
    mediaWriter.setPart(d, "album", false);
    expect(d).toEqual(albumDraft());
  });

  it("measurePart of every part is null or 0", () => {
    for (const d of [draft(), draft({ action: "toggle" }), albumDraft({ file: "01 Intro.mp3" })]) {
      for (const part of mediaWriter.parts(d, t)) {
        for (const medium of ["nfc", "qr"] as const) {
          expect([null, 0]).toContain(measurePart(mediaWriter, d, part.key, medium));
        }
      }
    }
  });

  it("fillMediaAlbum binds the album and clears the track", () => {
    const d = albumDraft({ file: "01 Intro.mp3", mode: "single" });
    fillMediaAlbum(d, libraryAlbum({ rootId: "phone", relPath: "Music/Disc 2", name: "Disc 2" }));
    expect(d).toEqual({
      action: "album",
      album: { rootId: "phone", relPath: "Music/Disc 2", name: "Disc 2" },
      file: null,
      mode: "single",
    });
  });
});
