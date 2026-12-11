import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  DEFAULT_SHARE_SETTINGS, NOTE_SHARE_SETTINGS_KEY, noteShareSettings, setNoteShareSettings,
} from "../services/share/noteShareSettings";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => { items.set(k, String(v)); },
    removeItem: (k: string) => { items.delete(k); },
  };
}

describe("noteShareSettings", () => {
  beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));

  it("defaults when the key is empty", () => {
    expect(noteShareSettings()).toEqual(DEFAULT_SHARE_SETTINGS);
    expect(DEFAULT_SHARE_SETTINGS).toEqual({
      options: { tags: true, mapLink: true, transcriptions: true, translations: true, odooLink: true },
      format: "text", mode: "files",
    });
    expect(NOTE_SHARE_SETTINGS_KEY).toBe("options.note_share");
  });

  it("defaults when the JSON is invalid", () => {
    localStorage.setItem(NOTE_SHARE_SETTINGS_KEY, "{bad");
    expect(noteShareSettings()).toEqual(DEFAULT_SHARE_SETTINGS);
  });

  it("replaces an invalid field by its default", () => {
    localStorage.setItem(NOTE_SHARE_SETTINGS_KEY, JSON.stringify({
      options: { tags: false, mapLink: "no" }, format: "html", mode: 3,
    }));
    expect(noteShareSettings()).toEqual({
      options: { ...DEFAULT_SHARE_SETTINGS.options, tags: false },
      format: "text", mode: "files",
    });
  });

  it("round-trips", () => {
    const s = {
      options: { tags: false, mapLink: true, transcriptions: false, translations: true, odooLink: false },
      format: "markdown" as const, mode: "zip" as const,
    };
    setNoteShareSettings(s);
    expect(noteShareSettings()).toEqual(s);
  });
});
