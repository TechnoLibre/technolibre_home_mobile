import type { ShareFormat, ShareMode, ShareOptions, ShareSettings } from "./noteShareTypes";

/** localStorage key of the note share settings. */
export const NOTE_SHARE_SETTINGS_KEY = "options.note_share";

export const DEFAULT_SHARE_SETTINGS: ShareSettings = {
  options: { tags: true, mapLink: true, transcriptions: true, translations: true, odooLink: true },
  format: "text",
  mode: "files",
};

const OPTION_KEYS = Object.keys(DEFAULT_SHARE_SETTINGS.options) as Array<keyof ShareOptions>;

function defaults(): ShareSettings {
  return { ...DEFAULT_SHARE_SETTINGS, options: { ...DEFAULT_SHARE_SETTINGS.options } };
}

/**
 * The stored settings, or the defaults. Each option is on unless stored as
 * false; a format or mode outside its type reads as its default. Unreadable
 * storage counts as the defaults.
 */
export function noteShareSettings(): ShareSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(NOTE_SHARE_SETTINGS_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return defaults();
    const stored = raw.options && typeof raw.options === "object" ? raw.options : {};
    const options = { ...DEFAULT_SHARE_SETTINGS.options };
    for (const key of OPTION_KEYS) options[key] = stored[key] !== false;
    const format: ShareFormat = raw.format === "markdown" ? "markdown" : "text";
    const mode: ShareMode = raw.mode === "zip" ? "zip" : "files";
    return { options, format, mode };
  } catch {
    return defaults();
  }
}

export function setNoteShareSettings(settings: ShareSettings): void {
  try {
    localStorage.setItem(NOTE_SHARE_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Not kept: the defaults apply next time
  }
}
