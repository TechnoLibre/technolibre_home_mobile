import { Filesystem } from "@capacitor/filesystem";

import type {
  NoteEntry, NoteEntryAudioParams, NoteEntryDateParams, NoteEntryGeolocationParams,
  NoteEntryTextParams, NoteEntryTrackParams, NoteEntryVideoParams,
} from "../../models/note";
import { trackSummary } from "../map/trackFormat";
import { formatLatLon, inRange, osmLink } from "../nfc/geo";
import { absolutePath, fileUri } from "./noteShareFiles";
import { dayText, orderedTags, shareLabels } from "./noteShareText";
import type { ShareNote, ShareOptions, ShareSelection } from "./noteShareTypes";

const STYLE = `
body { font-family: sans-serif; font-size: 12pt; margin: 0; }
section { page-break-inside: auto; margin-bottom: 2em; }
h1 { font-size: 18pt; margin: 0 0 0.2em; }
.tags { color: #555; margin: 0 0 0.8em; }
p { margin: 0.4em 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.quote, .translation { color: #444; }
img { display: block; max-width: 100%; height: auto; margin: 0.4em 0; }
`;

/** Text safe inside an element or a double-quoted attribute. */
export function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function transcription(p: NoteEntryAudioParams | NoteEntryVideoParams, options: ShareOptions, locale: string): string {
  if (!options.transcriptions || !p.transcription) return "";
  const { open, close } = shareLabels(locale);
  let html = `<p class="quote">${esc(open)}${esc(p.transcription)}${esc(close)}</p>`;
  if (options.translations && p.transcriptionTranslation) {
    html += `<p class="translation">↳ (${esc((p.transcriptionTranslationLang ?? "").toUpperCase())}) ${esc(p.transcriptionTranslation)}</p>`;
  }
  return html;
}

function entryHtml(
  entry: NoteEntry, share: ShareNote, options: ShareOptions, locale: string, thumbs: Map<string, string>,
): string {
  const media = share.media.find((m) => m.entryId === entry.id);
  const path = (entry.params as { path?: string }).path ?? "";
  const name = esc(media?.name ?? path.split("/").pop() ?? path);
  const image = thumbs.get(entry.id);
  switch (entry.type) {
    case "text": {
      const p = entry.params as NoteEntryTextParams;
      let html = `<p>${esc(p.text)}</p>`;
      if (options.translations && p.translation) {
        html += `<p class="translation">↳ (${esc((p.translationLang ?? "").toUpperCase())}) ${esc(p.translation)}</p>`;
      }
      return html;
    }
    case "date":
      return `<p>📅 ${esc(dayText((entry.params as NoteEntryDateParams).date, locale))}</p>`;
    case "geolocation": {
      const p = entry.params as NoteEntryGeolocationParams;
      let html = `📍 ${esc(formatLatLon(p.latitude, p.longitude))}`;
      if (options.mapLink && inRange(p.latitude, p.longitude)) {
        const link = esc(osmLink(p.latitude, p.longitude));
        html += ` — <a href="${link}">${link}</a>`;
      }
      return `<p>${html}</p>`;
    }
    case "photo":
      return image ? `<img src="${esc(image)}" alt="${name}"/>` : `<p>📷 ${name}</p>`;
    case "audio":
      return `<p>🎤 ${name}</p>${transcription(entry.params as NoteEntryAudioParams, options, locale)}`;
    case "video":
      return (image ? `<img src="${esc(image)}" alt="${name}"/>` : `<p>🎬 ${name}</p>`)
        + transcription(entry.params as NoteEntryVideoParams, options, locale);
    case "file":
      return `<p>📎 ${name}</p>`;
    case "track":
      return `<p>🗺️ ${esc(trackSummary(entry.params as NoteEntryTrackParams))}</p>`;
    default:
      return "";
  }
}

/**
 * The complete HTML document the print service renders: for each note with
 * something checked, a section with its title and tags (the "header" id),
 * its checked entries in the note's order and its Odoo links, as the share
 * text lays them out, with the labels of the locale (shareLabels). Every
 * datum is escaped. thumbs maps an entry id to the file:// URI of the
 * picture to print: the photo itself, or a video's thumbnail; an entry
 * without one prints as its « icon name » line.
 */
export function composePrintHtml(
  notes: ShareNote[], selection: ShareSelection, options: ShareOptions,
  locale: "fr" | "en", thumbs: Map<string, string>,
): string {
  const sections: string[] = [];
  let title = "";
  for (const share of notes) {
    const checked = selection[share.note.id];
    if (!checked || checked.size === 0) continue;
    const parts: string[] = [];
    if (checked.has("header")) {
      title = title === "" ? share.note.title : `${title}, ${share.note.title}`;
      parts.push(`<h1>${esc(share.note.title)}</h1>`);
      if (options.tags && share.tags.length > 0) {
        parts.push(`<p class="tags">${orderedTags(share).map((t) => `#${esc(t.name.replace(/\s+/g, "_"))}`).join(" ")}</p>`);
      }
    }
    for (const entry of share.note.entries) {
      if (checked.has(entry.id)) parts.push(entryHtml(entry, share, options, locale, thumbs));
    }
    if (options.odooLink) {
      for (const url of share.odooUrls) parts.push(`<p>${esc(shareLabels(locale).odoo)} <a href="${esc(url)}">${esc(url)}</a></p>`);
    }
    sections.push(`<section>${parts.join("")}</section>`);
  }
  return `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8"/>`
    + `<title>${esc(title)}</title><style>${STYLE}</style></head><body>${sections.join("")}</body></html>`;
}

/**
 * The file:// URI of the picture each checked photo or video prints as:
 * the photo's file, or the video's thumbnail. The same encoded URI serves
 * the existence check and the image, so a « # » or « % » in a file name
 * stays part of the path. An entry whose file cannot be resolved is left
 * out and prints as its name line.
 */
export async function printThumbs(notes: ShareNote[], selection: ShareSelection): Promise<Map<string, string>> {
  const thumbs = new Map<string, string>();
  for (const share of notes) {
    const checked = selection[share.note.id];
    if (!checked) continue;
    for (const entry of share.note.entries) {
      if (!checked.has(entry.id)) continue;
      const params = entry.params as { path?: string; thumbnailPath?: string };
      const source = entry.type === "photo" ? params.path : entry.type === "video" ? params.thumbnailPath : undefined;
      if (!source) continue;
      try {
        const abs = await absolutePath(source);
        const uri = abs.startsWith("content://") ? abs : fileUri(abs);
        await Filesystem.stat({ path: uri });
        thumbs.set(entry.id, uri);
      } catch {
        // A file that is gone prints as its name
      }
    }
  }
  return thumbs;
}

const QR_STYLE = `
body { font-family: sans-serif; font-size: 12pt; margin: 0; text-align: center; }
h1 { font-size: 18pt; margin: 0 0 0.6em; overflow-wrap: anywhere; }
img { display: block; margin: 0 auto; image-rendering: pixelated; }
p { margin: 0.6em 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
`;

/**
 * The complete HTML document that prints one QR code: the title as its
 * heading, the PNG of `dataUrl` centred at 8 × 8 cm, the caption below
 * (no caption line when it is empty), in the `locale` language. Every
 * datum is escaped; the document holds no script.
 */
export function composeQrPrintHtml(title: string, caption: string, dataUrl: string, locale: string): string {
  return `<!DOCTYPE html><html lang="${esc(locale)}"><head><meta charset="utf-8"/>`
    + `<title>${esc(title)}</title><style>${QR_STYLE}</style></head><body>`
    + `<h1>${esc(title)}</h1>`
    + `<img src="${esc(dataUrl)}" alt="${esc(title)}" style="width:8cm;height:8cm"/>`
    + (caption === "" ? "" : `<p>${esc(caption)}</p>`)
    + `</body></html>`;
}
