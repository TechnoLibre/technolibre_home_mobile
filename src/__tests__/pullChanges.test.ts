import { describe, it, expect, vi, afterEach } from "vitest";
import {
  diffPulled, mergePulled, isEmptyPulled, pulledSummary, PULLED_GLOW_MS, PULLED_BANNER_MS, PULLED_RUN_MS,
} from "../services/note/pullChanges";
import type { Note, NoteEntry } from "../models/note";

const note = (over: Partial<Note> = {}): Note => ({
  id: "n", title: "T", done: false, archived: false, pinned: false, tags: [], entries: [], ...over,
});

/** A finished track entry, rendered as one app line. */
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

/** Makes t() read lang as the user's language. */
const speak = (lang: "fr" | "en") =>
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? lang : null), setItem: () => {} });

afterEach(() => vi.unstubAllGlobals());

describe("diffPulled", () => {
  it("a paragraph moved above the track is one move, the track stays", () => {
    const c = diffPulled(note({ entries: [track("k"), text("m", "Maman")] }), note({ entries: [text("m", "Maman"), track("k")] }));
    expect(c).toEqual({ entryIds: ["m"], fields: [], added: 0, changed: 0, moved: 1, removed: 0 });
  });

  it("a paragraph rewritten counts as changed, a new one as added", () => {
    const before = note({ entries: [text("a", "One"), text("b", "Two")] });
    expect(diffPulled(before, note({ entries: [text("a", "One"), text("c", "Two v2")] })))
      .toMatchObject({ entryIds: ["c"], changed: 1, added: 0, removed: 0 });
    expect(diffPulled(before, note({ entries: [text("a", "One"), text("b", "Two"), text("d", "Three")] })))
      .toMatchObject({ entryIds: ["d"], added: 1 });
  });

  it("names the fields changed, tags in any order", () => {
    const c = diffPulled(note({ title: "A", tags: ["a", "b"] }), note({ title: "B", tags: ["b", "a"] }));
    expect(c.fields).toEqual(["title"]);
    expect(isEmptyPulled(diffPulled(note(), note()))).toBe(true);
  });

  it("counts a text removed, and an entry kept by id with other params as changed", () => {
    const before = note({ entries: [text("a", "One"), text("b", "Two")] });
    expect(diffPulled(before, note({ entries: [text("a", "One")] })))
      .toEqual({ entryIds: [], fields: [], added: 0, changed: 0, moved: 0, removed: 1 });
    expect(diffPulled(before, note({ entries: [text("a", "One!"), text("b", "Two")] })))
      .toEqual({ entryIds: ["a"], fields: [], added: 0, changed: 1, moved: 0, removed: 0 });
  });

  it("lists the added, changed and moved entries in their order after the pull", () => {
    const before = note({ entries: [text("a", "A"), text("b", "B"), text("c", "C")] });
    const after = note({ entries: [text("c", "C"), text("a", "A"), text("x", "X"), text("b", "B2")] });
    expect(diffPulled(before, after)).toEqual({ entryIds: ["c", "x", "b"], fields: [], added: 1, changed: 1, moved: 1, removed: 0 });
  });

  it("a blank text entry on one side only is neither added, removed nor changed", () => {
    // A text entry left blank is never sent, and a pull that writes text drops it
    const before = note({ entries: [text("a", "One"), text("e", "")] });
    expect(diffPulled(before, note({ entries: [text("a", "One"), text("b", "Two")] })))
      .toEqual({ entryIds: ["b"], fields: [], added: 1, changed: 0, moved: 0, removed: 0 });
    expect(isEmptyPulled(diffPulled(before, note({ entries: [text("a", "One")] })))).toBe(true);
    expect(isEmptyPulled(diffPulled(note({ entries: [text("a", "One")] }), note({ entries: [text("a", "One"), text("w", "  ")] })))).toBe(true);
  });

  it("names done, archived and pinned", () => {
    expect(diffPulled(note(), note({ done: true, archived: true, pinned: true })).fields)
      .toEqual(["done", "archived", "pinned"]);
  });
});

describe("mergePulled", () => {
  it("merges two pulls: ids once, counts summed, fields joined", () => {
    const m = mergePulled({ entryIds: ["m"], fields: ["title"], added: 0, changed: 0, moved: 1, removed: 0 },
      { entryIds: ["m", "n"], fields: ["tags"], added: 1, changed: 0, moved: 0, removed: 0 });
    expect(m).toEqual({ entryIds: ["m", "n"], fields: ["title", "tags"], added: 1, changed: 0, moved: 1, removed: 0 });
    expect(mergePulled(null, m)).toEqual(m);
  });
});

describe("pulledSummary", () => {
  it("sums it up in the user's language", () => {
    speak("fr");
    expect(pulledSummary({ entryIds: ["m"], fields: ["title"], added: 0, changed: 0, moved: 1, removed: 0 }))
      .toBe("1 paragraphe déplacé, titre modifié");
    expect(pulledSummary({ entryIds: [], fields: [], added: 0, changed: 2, moved: 0, removed: 1 }))
      .toBe("2 paragraphes modifiés, 1 paragraphe retiré");
    speak("en");
    expect(pulledSummary({ entryIds: ["m"], fields: ["title"], added: 0, changed: 0, moved: 1, removed: 0 }))
      .toBe("1 paragraph moved, title changed");
  });

  it("puts the parts in order: changed, added, moved, removed, then each field", () => {
    speak("en");
    expect(pulledSummary({
      entryIds: [], fields: ["tags", "done", "archived", "pinned"], added: 3, changed: 1, moved: 2, removed: 1,
    })).toBe("1 paragraph changed, 3 paragraphs added, 2 paragraphs moved, 1 paragraph removed, "
      + "tags changed, done state changed, archiving changed, pinning changed");
  });
});

describe("pulled change timings", () => {
  it("glow 3 s, banner 10 s, run message 8 s", () => {
    expect([PULLED_GLOW_MS, PULLED_BANNER_MS, PULLED_RUN_MS]).toEqual([3000, 10_000, 8000]);
  });
});
