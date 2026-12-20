import type { Note, NoteEntry } from "../../models/note";
import { t } from "../../i18n";

/** A note field a pull can change, besides its entries. */
export type PulledField = "title" | "tags" | "done" | "archived" | "pinned";

/**
 * What one or more pulls changed in a note: the entries to show (added,
 * changed or moved, in the note's order after the pull), the fields
 * changed, and a count per kind of paragraph change.
 */
export interface PulledChanges {
  entryIds: string[];
  fields: PulledField[];
  added: number;
  changed: number;
  moved: number;
  removed: number;
}

/** How long the open note lights up the entries a pull changed. */
export const PULLED_GLOW_MS = 3000;
/** How long the open note offers « Voir » and « Annuler » after a pull. */
export const PULLED_BANNER_MS = 10_000;
/** How long the message after a sync run stays (RootComponent.showPulledRun). */
export const PULLED_RUN_MS = 8000;

const FIELDS: PulledField[] = ["title", "tags", "done", "archived", "pinned"];
const KINDS = ["changed", "added", "moved", "removed"] as const;

/** The value of field compared by diffPulled: tags in any order, flags as booleans. */
function fieldValue(note: Note, field: PulledField): unknown {
  if (field === "title") return note.title ?? "";
  if (field === "tags") return [...(note.tags ?? [])].sort();
  return !!note[field];
}

/**
 * The entries of `common` (in after-order, each with its before-position)
 * outside the heaviest subsequence whose before-positions increase: those
 * are the ones that moved. A non-text entry weighs 2 and a text 1, so when
 * a paragraph and an app line swap places the paragraph is the one moved.
 */
export function movedOf(common: { entry: NoteEntry; at: number }[]): Set<string> {
  const weight = (e: NoteEntry) => (e.type === "text" ? 1 : 2);
  const best: number[] = [];
  const prev: number[] = [];
  for (let i = 0; i < common.length; i++) {
    best[i] = weight(common[i].entry);
    prev[i] = -1;
    for (let j = 0; j < i; j++) {
      if (common[j].at < common[i].at && best[j] + weight(common[i].entry) > best[i]) {
        best[i] = best[j] + weight(common[i].entry);
        prev[i] = j;
      }
    }
  }
  let end = -1;
  for (let i = 0; i < common.length; i++) if (end < 0 || best[i] > best[end]) end = i;
  const kept = new Set<string>();
  for (let i = end; i >= 0; i = prev[i]) kept.add(common[i].entry.id);
  return new Set(common.filter((c) => !kept.has(c.entry.id)).map((c) => c.entry.id));
}

/**
 * What a pull changed from before to after (the note as stored, then as
 * written by the pull). Fields compare by value, tags in any order; the
 * entries compare as diffEntries does.
 */
export function diffPulled(before: Note, after: Note): PulledChanges {
  const fields = FIELDS.filter((f) => JSON.stringify(fieldValue(before, f)) !== JSON.stringify(fieldValue(after, f)));
  return { ...diffEntries(before.entries, after.entries), fields };
}

/**
 * What changed from the entries before to those after. A text entry found
 * on one side only is added or removed; as many of them as both sides have
 * are paired into changed (a paragraph rewritten gets a new entry). An
 * entry kept by id with other params is changed too. moved counts the
 * entries kept on both sides whose relative place changed (see movedOf).
 * Non-text entries on one side only are not counted: a pull writes text
 * entries only. Nor are blank texts on one side only: one is never sent,
 * and a pull that writes text drops it (placeEntries in noteMirror), so it
 * would read as a paragraph removed or rewritten.
 */
export function diffEntries(before: NoteEntry[], after: NoteEntry[]): Omit<PulledChanges, "fields"> {
  const beforeAt = new Map(before.map((e, i) => [e.id, i]));
  const afterIds = new Set(after.map((e) => e.id));
  const written = (e: NoteEntry) => e.type === "text" && String((e.params as any)?.text ?? "").trim() !== "";
  const onlyAfter = after.filter((e) => written(e) && !beforeAt.has(e.id));
  const onlyBefore = before.filter((e) => written(e) && !afterIds.has(e.id));
  const paired = Math.min(onlyAfter.length, onlyBefore.length);
  const common = after.filter((e) => beforeAt.has(e.id)).map((entry) => ({ entry, at: beforeAt.get(entry.id)! }));
  const rewritten = new Set(common
    .filter((c) => JSON.stringify(before[c.at].params) !== JSON.stringify(c.entry.params))
    .map((c) => c.entry.id));
  const moved = movedOf(common);
  const shown = new Set([...onlyAfter.map((e) => e.id), ...rewritten, ...moved]);
  return {
    entryIds: after.filter((e) => shown.has(e.id)).map((e) => e.id),
    added: onlyAfter.length - paired,
    changed: paired + rewritten.size,
    moved: moved.size,
    removed: onlyBefore.length - paired,
  };
}

/** a then b, as one: each entry id once (a's first), counts summed, fields joined. null is no change. */
export function mergePulled(a: PulledChanges | null, b: PulledChanges): PulledChanges {
  if (!a) return { ...b, entryIds: [...b.entryIds], fields: [...b.fields] };
  return {
    entryIds: [...new Set([...a.entryIds, ...b.entryIds])],
    fields: [...new Set([...a.fields, ...b.fields])],
    added: a.added + b.added,
    changed: a.changed + b.changed,
    moved: a.moved + b.moved,
    removed: a.removed + b.removed,
  };
}

/** Whether c names no entry, no field and no count. */
export function isEmptyPulled(c: PulledChanges): boolean {
  return c.entryIds.length === 0 && c.fields.length === 0 && KINDS.every((k) => c[k] === 0);
}

/**
 * c in the user's language: the paragraph counts (changed, added, moved,
 * removed, each when above 0), then each field changed, joined by ", ".
 */
export function pulledSummary(c: PulledChanges): string {
  const parts = KINDS.filter((k) => c[k] > 0)
    .map((k) => t(`note_pulled.${k}_${c[k] === 1 ? "one" : "other"}`, { count: c[k] }));
  for (const f of FIELDS) if (c.fields.includes(f)) parts.push(t(`note_pulled.field_${f}`));
  return parts.join(", ");
}
