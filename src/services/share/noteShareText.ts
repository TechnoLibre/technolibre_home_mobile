import type {
  NoteEntry, NoteEntryAudioParams, NoteEntryDateParams, NoteEntryGeolocationParams,
  NoteEntryTextParams, NoteEntryTrackParams, NoteEntryVideoParams,
} from "../../models/note";
import { trackSummary } from "../map/trackFormat";
import { formatLatLon, inRange, osmLink } from "../nfc/geo";
import type { ShareFormat, ShareNote, ShareOptions, ShareSelection } from "./noteShareTypes";

const SEPARATOR = "———";

/** The words the shared text and the print write around the note's data, per locale. */
export interface ShareLabels {
  /** The text of a geolocation's Markdown map link. */
  map: string;
  /** What precedes an Odoo link, its colon included. */
  odoo: string;
  /** The quotes around a transcription. */
  open: string;
  close: string;
}

const LABELS: Record<"fr" | "en", ShareLabels> = {
  fr: { map: "carte", odoo: "Odoo :", open: "« ", close: " »" },
  en: { map: "map", odoo: "Odoo:", open: "“", close: "”" },
};

/** The labels of a locale; any locale but French gets the English ones. */
export function shareLabels(locale: string): ShareLabels {
  return locale === "fr" ? LABELS.fr : LABELS.en;
}

/** A date value read at noon when it holds only a day, as the note screen does. */
export function dayText(value: string, locale: string): string {
  const date = new Date(value.length <= 10 ? `${value}T12:00:00` : value);
  return date.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
}

/** The lines of a transcription and, when asked, its translation. */
function transcriptionLines(
  p: NoteEntryAudioParams | NoteEntryVideoParams, options: ShareOptions, labels: ShareLabels,
): string[] {
  const lines: string[] = [];
  if (!options.transcriptions || !p.transcription) return lines;
  lines.push(`${labels.open}${p.transcription}${labels.close}`);
  if (options.translations && p.transcriptionTranslation) {
    lines.push(`↳ (${(p.transcriptionTranslationLang ?? "").toUpperCase()}) ${p.transcriptionTranslation}`);
  }
  return lines;
}

function entryLines(
  entry: NoteEntry, share: ShareNote, options: ShareOptions, format: ShareFormat, locale: string,
): string[] {
  const labels = shareLabels(locale);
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
        line += format === "markdown" ? ` — [${labels.map}](${link})` : ` — ${link}`;
      }
      return [line];
    }
    case "photo":
      return [`📷 ${name()}`];
    case "audio":
      return [`🎤 ${name()}`, ...transcriptionLines(entry.params as NoteEntryAudioParams, options, labels)];
    case "video":
      return [`🎬 ${name()}`, ...transcriptionLines(entry.params as NoteEntryVideoParams, options, labels)];
    case "file":
      return [`📎 ${name()}`];
    case "track":
      return [`🗺️ ${trackSummary(entry.params as NoteEntryTrackParams)}`];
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
 * its Odoo links, its labels in the locale's language (shareLabels). Notes
 * are separated by a ——— line; no trailing newline. Plain text puts one
 * line under the other; Markdown puts a blank line between two lines and
 * around the ——— line, so each renders as a paragraph of its own.
 */
export function composeShareText(
  notes: ShareNote[], selection: ShareSelection, options: ShareOptions,
  format: ShareFormat, locale: "fr" | "en",
): string {
  const gap = format === "markdown" ? "\n\n" : "\n";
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
    if (options.odooLink) for (const url of share.odooUrls) lines.push(`${shareLabels(locale).odoo} ${url}`);
    blocks.push(lines.join(gap));
  }
  return blocks.join(`${gap}${SEPARATOR}${gap}`);
}
