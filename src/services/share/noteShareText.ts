import type {
  NoteEntry, NoteEntryAudioParams, NoteEntryDateParams, NoteEntryGeolocationParams,
  NoteEntryTextParams, NoteEntryVideoParams,
} from "../../models/note";
import { formatLatLon, inRange, osmLink } from "../nfc/geo";
import type { ShareFormat, ShareNote, ShareOptions, ShareSelection } from "./noteShareTypes";

const SEPARATOR = "———";

/** A date value read at noon when it holds only a day, as the note screen does. */
function dayText(value: string, locale: string): string {
  const date = new Date(value.length <= 10 ? `${value}T12:00:00` : value);
  return date.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
}

/** The lines of a transcription and, when asked, its translation. */
function transcriptionLines(p: NoteEntryAudioParams | NoteEntryVideoParams, options: ShareOptions): string[] {
  const lines: string[] = [];
  if (!options.transcriptions || !p.transcription) return lines;
  lines.push(`« ${p.transcription} »`);
  if (options.translations && p.transcriptionTranslation) {
    lines.push(`↳ (${(p.transcriptionTranslationLang ?? "").toUpperCase()}) ${p.transcriptionTranslation}`);
  }
  return lines;
}

function entryLines(
  entry: NoteEntry, share: ShareNote, options: ShareOptions, format: ShareFormat, locale: string,
): string[] {
  const name = (): string => {
    const media = share.media.find((m) => m.entryId === entry.id);
    if (media) return media.name;
    const path = (entry.params as { path?: string }).path ?? "";
    return path.split("/").pop() ?? path;
  };
  switch (entry.type) {
    case "text": {
      const p = entry.params as NoteEntryTextParams;
      const lines = [p.text];
      if (options.translations && p.translation) {
        lines.push(`↳ (${(p.translationLang ?? "").toUpperCase()}) ${p.translation}`);
      }
      return lines;
    }
    case "date":
      return [`📅 ${dayText((entry.params as NoteEntryDateParams).date, locale)}`];
    case "geolocation": {
      const p = entry.params as NoteEntryGeolocationParams;
      let line = `📍 ${formatLatLon(p.latitude, p.longitude)}`;
      // osmLink refuses a point out of range: such a point keeps its line, without a link
      if (options.mapLink && inRange(p.latitude, p.longitude)) {
        const link = osmLink(p.latitude, p.longitude);
        line += format === "markdown" ? ` — [carte](${link})` : ` — ${link}`;
      }
      return [line];
    }
    case "photo":
      return [`📷 ${name()}`];
    case "audio":
      return [`🎤 ${name()}`, ...transcriptionLines(entry.params as NoteEntryAudioParams, options)];
    case "video":
      return [`🎬 ${name()}`, ...transcriptionLines(entry.params as NoteEntryVideoParams, options)];
    default:
      return [];
  }
}

/** The note's tags in the order the note lists them; unknown ids come last. */
export function orderedTags(share: ShareNote): ShareNote["tags"] {
  const rank = (id: string): number => {
    const i = share.note.tags.indexOf(id);
    return i < 0 ? share.note.tags.length : i;
  };
  return [...share.tags].sort((a, b) => rank(a.id) - rank(b.id));
}

/**
 * The text to share: for each note with something checked, its title and
 * tags (the "header" id), then its checked entries in the note's order, then
 * its Odoo links. Notes are separated by a ——— line; no trailing newline.
 */
export function composeShareText(
  notes: ShareNote[], selection: ShareSelection, options: ShareOptions,
  format: ShareFormat, locale: "fr" | "en",
): string {
  const blocks: string[] = [];
  for (const share of notes) {
    const checked = selection[share.note.id];
    if (!checked || checked.size === 0) continue;
    const lines: string[] = [];
    if (checked.has("header")) {
      lines.push(format === "markdown" ? `# ${share.note.title}` : share.note.title);
      if (options.tags && share.tags.length > 0) {
        lines.push(orderedTags(share).map((t) => `#${t.name.replace(/\s+/g, "_")}`).join(" "));
      }
    }
    for (const entry of share.note.entries) {
      if (checked.has(entry.id)) lines.push(...entryLines(entry, share, options, format, locale));
    }
    if (options.odooLink) for (const url of share.odooUrls) lines.push(`Odoo : ${url}`);
    blocks.push(lines.join("\n"));
  }
  return blocks.join(`\n${SEPARATOR}\n`);
}
