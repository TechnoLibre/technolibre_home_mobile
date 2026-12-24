// Media writer: a media tag (mediaTag.ts) that plays/pauses, skips, steps
// the volume, or plays an album of the library from one of its tracks. The
// album is named by its root id and relative path, with its name for the
// readers that fall back on it when the root changed. Pure: the editor reads
// the library and fills the draft.

import type { MediaAlbum } from "../../media/mediaLibraryStore";
import {
  MEDIA_TAG_LIMITS,
  MEDIA_TAG_MAX_BYTES,
  cutMediaName,
  encodeMediaTag,
  parseMediaTag,
  validMediaTag,
} from "../../media/mediaTag";
import type { MediaTag, MediaTagAction, MediaTagMode } from "../../media/mediaTag";
import type { Translate, WriterLogic, WriterPart } from "../writer";

export const MEDIA_WRITER_ID = "media";

/**
 * `album` is read only when `action` is "album", so switching to a control
 * action and back keeps the album chosen. `file` is the track to start at,
 * null for the album's first; `mode` says whether the rest of the album
 * plays after it.
 */
export interface MediaDraft {
  action: MediaTagAction;
  album: { rootId: string; relPath: string; name: string } | null;
  file: string | null;
  mode: MediaTagMode;
}

/** The label of an action; one literal key per action. */
export function mediaActionLabel(action: MediaTagAction, t: Translate): string {
  switch (action) {
    case "toggle":
      return t("media.tag.action.toggle");
    case "next":
      return t("media.tag.action.next");
    case "previous":
      return t("media.tag.action.previous");
    case "volume_down":
      return t("media.tag.action.volume_down");
    case "volume_up":
      return t("media.tag.action.volume_up");
    case "album":
      return t("media.tag.action.album");
  }
}

function modeLabel(mode: MediaTagMode, t: Translate): string {
  return mode === "single" ? t("media.tag.mode.single") : t("media.tag.mode.continue");
}

/** A file name without its last extension; a name that starts with its only dot is kept whole. */
export function fileStem(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

function fixed(key: string, label: string, detail: string): WriterPart {
  return { key, label, detail, on: true, fixed: true };
}

const utf8 = new TextEncoder();

export const mediaWriter: WriterLogic<MediaDraft> = {
  id: MEDIA_WRITER_ID,
  labelKey: "nfc.writer.media.label",
  hintKey: "nfc.writer.media.hint",
  icon: "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  tint: "#fbeaf3",
  ink: "#9d2463",
  order: 25,
  media: ["nfc", "qr"],
  available: () => true,
  newDraft: () => ({ action: "album", album: null, file: null, mode: "continue" }),
  // The album's name is cut as the resolver cuts the library's names. A tag
  // that validMediaTag refuses would be refused by every reader too, so it
  // is never composed: a path over its limit or a text over 512 bytes is
  // too long, any other refusal is a name the format cannot carry.
  compose(draft) {
    let tag: MediaTag;
    if (draft.action === "album") {
      const album = draft.album;
      if (!album) return { ok: false, error: "no_album" };
      if (album.relPath.length > MEDIA_TAG_LIMITS.path) return { ok: false, error: "media_too_long" };
      tag = {
        action: "album",
        rootId: album.rootId,
        relPath: album.relPath,
        name: cutMediaName(album.name),
        file: draft.file,
        mode: draft.mode,
      };
    } else {
      tag = { action: draft.action };
    }
    if (!validMediaTag(tag)) return { ok: false, error: "media_unsupported_name" };
    const text = encodeMediaTag(tag);
    if (utf8.encode(text).length > MEDIA_TAG_MAX_BYTES) return { ok: false, error: "media_too_long" };
    return { ok: true, contents: [{ kind: "media", text }] };
  },
  // Every part is fixed: a tag has nothing to leave out.
  parts(draft, t) {
    const parts = [fixed("action", t("media.tag.field.action"), mediaActionLabel(draft.action, t))];
    if (draft.action !== "album" || !draft.album) return parts;
    return [
      ...parts,
      fixed("album", t("media.tag.field.album"), draft.album.name),
      fixed("track", t("media.tag.field.track"), draft.file ? fileStem(draft.file) : t("media.tag.first_track")),
      fixed("mode", t("media.tag.field.mode"), modeLabel(draft.mode, t)),
    ];
  },
  setPart: () => undefined,
  title(draft, t) {
    if (draft.action !== "album" || !draft.album) return mediaActionLabel(draft.action, t);
    return draft.file ? `${draft.album.name} · ${fileStem(draft.file)}` : draft.album.name;
  },
  // Android dispatches a card on its first record: the open-app marker in
  // front would send the card to the app instead of the player.
  offersOpenApp: () => false,
  reach: () => "erplibre",
  wantsFirst: () => true,
  firstHintKey: "nfc.write.media_first",
  recognize(c) {
    if (c.kind !== "media") return null;
    const parsed = parseMediaTag(c.text);
    if (!parsed.ok) return null;
    const tag = parsed.tag;
    if (tag.action !== "album") return { action: tag.action, album: null, file: null, mode: "continue" };
    return {
      action: "album",
      album: { rootId: tag.rootId, relPath: tag.relPath, name: tag.name },
      file: tag.file,
      mode: tag.mode,
    };
  },
};

/** Binds the draft to `album`; the track goes back to the album's first. */
export function fillMediaAlbum(draft: MediaDraft, album: MediaAlbum): void {
  draft.album = { rootId: album.rootId, relPath: album.relPath, name: album.name };
  draft.file = null;
}
