/**
 * The summary an entry of the trace in Odoo carries when the server asks
 * for it (SyncTraceService): the fields of TRACE_FIELDS a send or a
 * receive touched, and the paragraphs added, changed, moved and removed,
 * counted as the banner of a pull counts them. It never holds any text of
 * the note.
 */
import type { NoteEntry } from "../models/note";
import type { MirrorField, MirrorValues } from "./noteMirror";
import { diffEntries, type PulledChanges } from "./note/pullChanges";

/** A field of a note the trace names when it changed. */
export type TraceField = "title" | "tags" | "date" | "done" | "archived" | "pinned";

/** The fields a summary may name, in the order it names them. */
export const TRACE_FIELDS: readonly TraceField[] = ["title", "tags", "date", "done", "archived", "pinned"];

/** The fields changed and the count per kind of paragraph change. */
export interface TraceChanges {
  fields: TraceField[];
  added: number;
  changed: number;
  moved: number;
  removed: number;
}

/** The values of a note that has none yet: the base a creation compares to. */
export const EMPTY_VALUES: Readonly<MirrorValues> = Object.freeze({
  title: "",
  text: "",
  media: "",
  order: "",
  tags: [],
  date: null,
  done: false,
  archived: false,
  pinned: false,
});

const COUNTS = ["added", "changed", "moved", "removed"] as const;

function same(a: any, b: any): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function lines(value: unknown): string[] {
  return String(value ?? "").split("\n").filter((line) => line !== "");
}

/**
 * The body of values as entries diffEntries compares: one per letter of
 * order (T the next text line, A the next app line) when order counts as
 * many T as text lines and as many A as app lines; otherwise the text lines
 * alone, so that an order kept before it existed, or one that does not fit,
 * never reads as moves. An entry's id is its type, its line and the
 * occurrence of that pair so far: a repeated line pairs by occurrence, and
 * a paragraph rewritten gets a new id, so diffEntries counts it changed as
 * it counts the new entries of a pull.
 */
function bodyEntries(values: MirrorValues): NoteEntry[] {
  const texts = lines(values.text);
  const media = lines(values.media);
  const order = typeof values.order === "string" ? values.order : "";
  const count = (letter: string) => [...order].filter((c) => c === letter).length;
  const fits = count("T") === texts.length && count("A") === media.length;
  const seen = new Map<string, number>();
  const entry = (type: "text" | "file", line: string): NoteEntry => {
    const key = `${type}:${line}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return { id: `${key}#${n}`, type, params: { text: line } as any };
  };
  if (!fits) return texts.map((line) => entry("text", line));
  let t = 0;
  let a = 0;
  const entries: NoteEntry[] = [];
  for (const letter of order) {
    if (letter === "T") entries.push(entry("text", texts[t++]));
    else if (letter === "A") entries.push(entry("file", media[a++]));
  }
  return entries;
}

/**
 * What a send changed. before is the link's base (EMPTY_VALUES for a
 * creation), after the values written, sent the fields the write carried
 * (sentFields). A field is named when it was sent and differs from before:
 * one sent unchanged is not. The paragraphs are counted only when the body
 * was sent (text or order), by diffEntries over both bodies, so a body
 * re-sent whole with no paragraph different counts nothing.
 */
export function sendChanges(before: MirrorValues, after: MirrorValues, sent: readonly MirrorField[]): TraceChanges {
  const fields = TRACE_FIELDS.filter((f) => sent.includes(f) && !same(before[f], after[f]));
  const body = sent.includes("text") || sent.includes("order");
  const diff = body ? diffEntries(bodyEntries(before), bodyEntries(after)) : null;
  return {
    fields,
    added: diff?.added ?? 0,
    changed: diff?.changed ?? 0,
    moved: diff?.moved ?? 0,
    removed: diff?.removed ?? 0,
  };
}

/**
 * What a receive changed: the fields and counts of pulled (diffPulled's),
 * without its entry ids. A pull never applies a date, so date is never
 * named here.
 */
export function receiveChanges(pulled: PulledChanges): TraceChanges {
  const fields = pulled.fields as string[];
  return {
    fields: TRACE_FIELDS.filter((f) => fields.includes(f)),
    added: pulled.added,
    changed: pulled.changed,
    moved: pulled.moved,
    removed: pulled.removed,
  };
}

/**
 * Whether value is a TraceChanges: an object (not an array) whose fields
 * are distinct members of TRACE_FIELDS and whose four counts are
 * non-negative safe integers.
 */
export function isTraceChanges(value: unknown): value is TraceChanges {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const fields = v.fields;
  if (!Array.isArray(fields)) return false;
  if (new Set(fields).size !== fields.length) return false;
  if (!fields.every((f) => (TRACE_FIELDS as readonly unknown[]).includes(f))) return false;
  return COUNTS.every((k) => {
    const n = v[k];
    return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  });
}
