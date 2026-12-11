// Web link writer: one URI record that opens a page on touch. Pure.

import { readMapLink } from "../../nfc/geo";
import { decodeRecord, fromWire, uriRecord } from "../../nfc/ndef";
import type { WireRecord } from "../../nfc/ndef";
import type { WriterLogic } from "../writer";

export interface LinkDraft {
  url: string;
}

/**
 * The parsed URL when the trimmed text is an http(s) URL, else null. The text
 * must itself start with the scheme and "//" (any case) and hold no
 * whitespace, so what compose writes is what recognize reads back.
 */
function parseWebUrl(raw: string): URL | null {
  const text = raw.trim();
  if (!/^https?:\/\/[^\s]+$/i.test(text)) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** True when the link is valid but unencrypted; the editor shows a warning. */
export function isPlainHttp(draft: LinkDraft): boolean {
  return parseWebUrl(draft.url)?.protocol === "http:";
}

export const linkWriter: WriterLogic<LinkDraft> = {
  id: "link",
  labelKey: "nfc.writer.link.label",
  hintKey: "nfc.writer.link.hint",
  icon: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  tint: "#f3ecfb",
  ink: "#6b3fb5",
  order: 40,
  available: () => true,
  newDraft: () => ({ url: "" }),
  compose(draft) {
    if (!parseWebUrl(draft.url)) return { ok: false, error: "bad_url" };
    return { ok: true, records: [uriRecord(draft.url.trim())] };
  },
  parts: (draft, t) => [{ key: "link", label: t("nfc.part.link"), detail: draft.url.trim(), on: true, fixed: true }],
  setPart: () => undefined,
  title: (draft) => parseWebUrl(draft.url)?.host ?? "",
  offersOpenApp: () => false,
  reach: () => "anywhere",
  // The link writer comes before the geo writer in the registry, so it
  // leaves the map links the geo writer writes (readMapLink) to it.
  recognize(record: WireRecord) {
    const decoded = decodeRecord(fromWire(record));
    if (decoded.kind !== "uri" || readMapLink(decoded.uri)) return null;
    return parseWebUrl(decoded.uri) ? { url: decoded.uri } : null;
  },
};
