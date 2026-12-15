import type { Note, NoteEntry, NoteEntryDateParams, NoteEntryTextParams } from "../models/note";

/**
 * The fields of a note a remote record mirrors, each in a form both sides
 * compare: title (spaces collapsed); text (the paragraphs the user wrote,
 * one per line: the lines the app writes from other entries and its
 * marker left out); media (those app lines: they change the record's text
 * but are rebuilt from entries, never read back); order (the sequence of
 * the body's paragraphs, one letter each, see orderOf: where the user's
 * text stands among the app lines, compared like text); tags (names,
 * sorted); date ("YYYY-MM-DD" of the first date entry, null for none);
 * done, archived, pinned.
 */
export type MirrorField = "title" | "text" | "media" | "order" | "tags" | "date" | "done" | "archived" | "pinned";
export type MirrorValues = Partial<Record<MirrorField, any>>;

/** What a kind of record mirrors, two ways unless listed in PULL_ONLY. */
export type MirrorKind = "task" | "lead" | "invoice" | "activity";

/**
 * The values of a link's last exchange: the note's (local) and the
 * record's (remote), field by field. A field changed on one side since
 * is that side's change; on both, a conflict.
 */
export interface MirrorBase {
  local: MirrorValues;
  remote: MirrorValues;
}

/**
 * The fields each kind mirrors; a task's done needs Odoo 17+ (state).
 * Every kind's body is one HTML, so each mirrors its order.
 */
export function mirrorFields(kind: MirrorKind, odooVersion: number): MirrorField[] {
  if (kind === "task") {
    return ["title", "text", "media", "order", "tags", "date", ...(odooVersion >= 17 ? ["done" as const] : []), "archived", "pinned"];
  }
  if (kind === "lead") return ["title", "text", "media", "order", "tags", "date"];
  if (kind === "invoice") return ["title", "text", "media", "order"];
  return ["title", "text", "media", "order", "date"];
}

/** Fields a kind brings back from the server but never sends: an activity's deadline is chosen at its creation. */
export const PULL_ONLY: Partial<Record<MirrorKind, MirrorField[]>> = { activity: ["date"] };

/** Fields a kind sends but never brings back: the app lines, rebuilt from the note's entries. */
export const PUSH_ONLY: Partial<Record<MirrorKind, MirrorField[]>> = {
  task: ["media"], lead: ["media"], invoice: ["media"], activity: ["media"],
};

/** Lines the app writes itself from entries (media, date, position, track) or as its marker. */
const APP_LINE = /^(📅 Date :|📍 Géolocalisation|🎙️ Enregistrement audio|📷 Photo|🎥 Vidéo|📎 Fichier|🗺️ Trace :)|erplibre-mobile:/u;

/** The start of the line a track entry renders as (see SyncService.buildHtml). */
const TRACE_LINE = "🗺️ Trace :";

export function isAppLine(line: string): boolean {
  return APP_LINE.test(line);
}

/**
 * The text a file the app shows in a record body reads as once tagged
 * (see tagFileRefs): one token per attachment, never written to a server.
 */
const FILE_TOKEN = /erplibre-file:\d+/g;

/** An image of an attachment, as <img src="/web/image/<id>…">; the origin may be absolute. */
const IMAGE_REF = /<img\b[^>]*?\bsrc\s*=\s*["'](?:https?:\/\/[^/"']+)?\/web\/image\/(\d+)(?!\d)[^>]*>/gi;

/**
 * A link to an attachment, <a href="/web/content/<id>…">…</a>, its text
 * included. The text stops at the next "<a": an unclosed link never scans
 * past the following one, which keeps a hostile description linear.
 */
const LINK_REF = /<a\b[^>]*?\bhref\s*=\s*["'](?:https?:\/\/[^/"']+)?\/web\/content\/(\d+)(?!\d)[^>]*>(?:(?!<a\b|<\/a>)[\s\S])*<\/a>/gi;

/**
 * html with each image of /web/image/<id> and each link to
 * /web/content/<id> (its text included) replaced by the token
 * erplibre-file:<id>, when known holds id; every one when known is
 * omitted. A token stays inside its paragraph: textOf leaves it out of
 * the text, mediaOf keeps it among the app lines, so a file the app put
 * in a body reads as its entry, never as text.
 */
export function tagFileRefs(html: string, known?: ReadonlySet<number>): string {
  const tag = (ref: string, id: string) => (!known || known.has(Number(id)) ? ` erplibre-file:${id} ` : ref);
  return html.replace(LINK_REF, tag).replace(IMAGE_REF, tag);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * The paragraphs of an HTML text, as plain text: a block (p, div, li,
 * h1-h6) or a line break ends one; tags are dropped, entities decoded,
 * spaces collapsed; empty ones are left out.
 */
export function htmlToParagraphs(html: string | false | null | undefined): string[] {
  if (!html) return [];
  return String(html)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .split("\n")
    .map((line) => decodeEntities(line).replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * The text form of paragraphs: the user's, one per line (app lines, the
 * marker and file tokens left out, see tagFileRefs).
 */
export function textOf(paragraphs: string[]): string {
  return paragraphs
    .filter((p) => !isAppLine(p))
    .map((p) => p.replace(FILE_TOKEN, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/**
 * The app lines of paragraphs (media, date, position), one per line, the
 * marker left out; a file token in a line of the user's counts as a line
 * of its own.
 */
export function mediaOf(paragraphs: string[]): string {
  const lines: string[] = [];
  for (const p of paragraphs) {
    if (p.includes("erplibre-mobile:")) continue;
    if (isAppLine(p)) lines.push(p);
    else lines.push(...(p.match(FILE_TOKEN) ?? []));
  }
  return lines.join("\n");
}

/**
 * The order of paragraphs, one letter each as textOf and mediaOf read
 * them: a paragraph holding the marker gives nothing; an app line gives
 * "A"; any other gives "T" when text remains once its file tokens are
 * removed, then one "A" per file token (each an entry of the app's).
 */
export function orderOf(paragraphs: string[]): string {
  let order = "";
  for (const p of paragraphs) {
    if (p.includes("erplibre-mobile:")) continue;
    if (isAppLine(p)) {
      order += "A";
      continue;
    }
    if (p.replace(FILE_TOKEN, " ").trim()) order += "T";
    order += "A".repeat((p.match(FILE_TOKEN) ?? []).length);
  }
  return order;
}

/** The entry types SyncService.buildHtml renders as one app line each. */
const APP_ENTRY_TYPES = new Set(["date", "geolocation", "audio", "photo", "video", "file", "track"]);

/** The non-empty lines of a text entry, spaces collapsed, as its paragraphs read in a body. */
function textLines(entry: NoteEntry): string[] {
  return String((entry.params as NoteEntryTextParams).text ?? "")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * The letters of orderOf computed from entries as SyncService.buildHtml
 * renders them: a text entry gives one per non-empty line ("A" for an app
 * line, else "T"); a date, position, audio, photo, video, file or track
 * entry gives one "A".
 */
export function entrySlots(entries: NoteEntry[]): string {
  let slots = "";
  for (const e of entries) {
    if (e.type === "text") slots += textLines(e).map((l) => (isAppLine(l) ? "A" : "T")).join("");
    else if (APP_ENTRY_TYPES.has(e.type)) slots += "A";
  }
  return slots;
}

/** How many app lines ("A") an order holds. */
function appCount(order: string): number {
  return (order.match(/A/g) ?? []).length;
}

/**
 * A text entry that only repeats the line of a track: every non-empty
 * line starts with the track line. It is what a pull that read the track
 * line as text makes of it: buildHtml renders it beside the track's own
 * line, which doubles that line in the record.
 */
function isTraceCopy(entry: NoteEntry): boolean {
  if (entry.type !== "text") return false;
  const lines = textLines(entry);
  return lines.length > 0 && lines.every((l) => l.startsWith(TRACE_LINE));
}

/** The note without its copies of a track line (see isTraceCopy); the same object when it has none. */
export function dropTraceCopies(note: Note): Note {
  if (!note.entries.some(isTraceCopy)) return note;
  return { ...note, entries: note.entries.filter((e) => !isTraceCopy(e)) };
}

/**
 * remote with the base's remote order kept when the two orders count a
 * different number of app lines, else remote itself (the same object).
 * The server never adds an app line of its own: a different count is an
 * app line deleted in the record (media being push-only, the deletion is
 * otherwise ignored) or duplicated there, and neither is a move. Accepted
 * limit: a move made in the record while it misses an app line is not
 * taken; the base keeps its order until the app's next push rewrites the
 * body.
 */
export function steadyOrder(base: MirrorBase, remote: MirrorValues): MirrorValues {
  const before = base.remote.order;
  const after = remote.order;
  if (typeof before !== "string" || typeof after !== "string" || appCount(before) === appCount(after)) return remote;
  return { ...remote, order: before };
}

/** The non-empty lines of a text value, trimmed; none for a value that is no string. */
function linesOf(value: unknown): string[] {
  return typeof value === "string" ? value.split("\n").map((l) => l.trim()).filter(Boolean) : [];
}

/**
 * A base kept before the order and the track line existed, brought to
 * today's form: app lines removed from the text of both sides (the track
 * line was read as text), and a side without an order taking the one of
 * local or remote, so the first comparison after the update counts no
 * change of either. Such a side's media lacks the app lines its text
 * held: when its media and those lines list the same lines as the
 * current media, in any order, it takes the current media; any other
 * difference (a file added or removed since) stays a change of media.
 */
export function upgradeBase(base: MirrorBase, local: MirrorValues, remote: MirrorValues): MirrorBase {
  const sorted = (lines: string[]) => JSON.stringify([...lines].sort());
  const side = (values: MirrorValues, current: MirrorValues): MirrorValues => {
    const next: MirrorValues = { ...values };
    const moved = linesOf(next.text).filter((l) => isAppLine(l));
    if (typeof next.text === "string") {
      next.text = next.text.split("\n").filter((l: string) => !isAppLine(l.trim())).join("\n");
    }
    if (next.order == null) {
      next.order = current.order;
      if (typeof current.media === "string"
        && sorted([...linesOf(next.media), ...moved]) === sorted(linesOf(current.media))) {
        next.media = current.media;
      }
    }
    return next;
  };
  return { local: side(base.local, local), remote: side(base.remote, remote) };
}

/** A title as both sides compare it: spaces collapsed, trimmed. */
export function titleOf(title: string | null | undefined): string {
  return String(title ?? "").replace(/\s+/g, " ").trim();
}

/** "YYYY-MM-DD" in the device's time zone of an ISO date-time, or null. */
function localDayOfIso(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The day of a server date or date-time: a Date ("YYYY-MM-DD") as is; a
 * Datetime ("YYYY-MM-DD HH:MM:SS", UTC) in the device's time zone; false
 * or empty as none.
 */
export function remoteDay(value: string | false | null | undefined): string | null {
  if (!value) return null;
  const text = String(value);
  if (text.length <= 10) return text;
  return localDayOfIso(`${text.replace(" ", "T")}Z`);
}

/**
 * The note's mirrored values; html renders its entries as the app sends
 * them. Every file reference in it is the app's own (see tagFileRefs):
 * a user's text reaches html escaped, never as a tag.
 */
export function localValues(note: Note, html: string): MirrorValues {
  const first = note.entries.find((e) => e.type === "date");
  const paragraphs = htmlToParagraphs(tagFileRefs(html));
  return {
    title: titleOf(note.title),
    text: textOf(paragraphs),
    media: mediaOf(paragraphs),
    order: orderOf(paragraphs),
    tags: [...note.tags].sort(),
    date: localDayOfIso(first ? (first.params as NoteEntryDateParams).date : null),
    done: !!note.done,
    archived: !!note.archived,
    pinned: !!note.pinned,
  };
}

/**
 * The mirrored values of a record body sent as HTML with the title as its
 * first paragraph, in bold (an invoice's narration): the title, and the
 * text after it.
 */
export function titledValues(
  html: string | false | null | undefined
): { title: string | null; text: string; media: string; order: string } {
  const raw = String(html || "");
  const bold = raw.match(/^\s*<p>\s*<b>([\s\S]*?)<\/b>\s*<\/p>/i);
  const rest = htmlToParagraphs(bold ? raw.slice(bold[0].length) : raw);
  return {
    title: bold ? titleOf(htmlToParagraphs(bold[1]).join(" ")) : null,
    text: textOf(rest),
    media: mediaOf(rest),
    order: orderOf(rest),
  };
}

function same(a: any, b: any): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export interface MergeResult {
  /** Changed on the server only: the note takes them. */
  apply: MirrorValues;
  /** Changed in the app only: the next push sends them. */
  push: MirrorField[];
  /** Changed on both sides to different values: the user chooses. */
  conflicts: Partial<Record<MirrorField, { mine: any; theirs: any }>>;
  /** Changed on both sides to the same value: nothing to do but the base. */
  agreed: MirrorField[];
}

/**
 * The three-way merge of fields (see MergeResult). A field in pullOnly
 * never counts as changed in the app (a change of the server's is taken,
 * the app's is never sent); one in pushOnly never counts as changed on
 * the server (the app's goes out, what the server holds is not read back).
 */
export function mergeFields(
  fields: MirrorField[],
  base: MirrorBase,
  local: MirrorValues,
  remote: MirrorValues,
  pullOnly: MirrorField[] = [],
  pushOnly: MirrorField[] = []
): MergeResult {
  const result: MergeResult = { apply: {}, push: [], conflicts: {}, agreed: [] };
  for (const f of fields) {
    const localChanged = !pullOnly.includes(f) && !same(local[f], base.local[f]);
    const remoteChanged = !pushOnly.includes(f) && !same(remote[f], base.remote[f]);
    if (remoteChanged && !localChanged) result.apply[f] = remote[f];
    else if (localChanged && !remoteChanged) result.push.push(f);
    else if (localChanged && remoteChanged) {
      if (same(local[f], remote[f])) result.agreed.push(f);
      else result.conflicts[f] = { mine: local[f], theirs: remote[f] };
    }
  }
  return result;
}

/** The fields whose local value differs from the base: what a push must send. */
export function changedFields(fields: MirrorField[], base: MirrorBase, local: MirrorValues): MirrorField[] {
  return fields.filter((f) => !same(local[f], base.local[f]));
}

/**
 * The note with values applied: the title; the tags; done, archived,
 * pinned; the day of the first date entry (created when missing, removed
 * for none). newId makes the ids of new entries.
 *
 * With a text or an order, the note's text entries are placed slot by
 * slot (see placeEntries): a text replaces them, one entry per line (app
 * lines skipped), a line equal to an existing entry's text keeping that
 * entry (its id, translation, read-only flag), the others new; an order
 * alone moves the existing entries, a multi-line one whole. The order
 * followed is values.order when it counts as many app lines as the note
 * (its copies of a track line left out), else the note's own: a different
 * count is an app line deleted or duplicated in the record, never a move,
 * and no app entry then takes another's slot. Copies of a track line
 * (see isTraceCopy) are dropped.
 */
export function applyValues(note: Note, values: MirrorValues, newId: () => string): Note {
  const next: Note = { ...note, entries: [...note.entries] };
  if ("title" in values) next.title = values.title ?? "";
  if ("tags" in values) next.tags = [...(values.tags ?? [])];
  if ("done" in values) next.done = !!values.done;
  if ("archived" in values) next.archived = !!values.archived;
  if ("pinned" in values) next.pinned = !!values.pinned;
  if ("text" in values || "order" in values) next.entries = placeEntries(note.entries, values, newId);
  if ("date" in values) {
    const index = next.entries.findIndex((e) => e.type === "date");
    const day: string | null = values.date ?? null;
    if (day === null) {
      if (index >= 0) next.entries.splice(index, 1);
    } else {
      const current = index >= 0 ? (next.entries[index].params as NoteEntryDateParams).date : null;
      if (localDayOfIso(current) !== day) {
        const date = new Date(`${day}T09:00:00`).toISOString();
        if (index >= 0) next.entries[index] = { ...next.entries[index], params: { date } };
        else next.entries.unshift({ id: newId(), type: "date", params: { date } });
      }
    }
  }
  return next;
}

/** A text entry to place, with the width-0 text entries that stay right after it. */
interface TextUnit {
  entries: NoteEntry[];
  /** How many "T" slots it fills. */
  width: number;
}

/**
 * The entries of applyValues with a text or an order. Units are the
 * pulled lines (width 1, matched to the note's text entries) when values
 * has a text, else the note's text entries (width: their "T" count, see
 * entrySlots; an entry of width 0 stays right after the entry before it).
 * The non-text entries ("others") keep their relative order. The slots
 * are walked letter by letter: "A" takes the next of others; "T" takes
 * the next unit, which then fills up to width - 1 more consecutive "T".
 * A letter left without an entry is skipped; units left over go right
 * after the last unit placed (at the end when none was), others left over
 * at the end. Text entries not placed are dropped.
 */
function placeEntries(entries: NoteEntry[], values: MirrorValues, newId: () => string): NoteEntry[] {
  const kept = entries.filter((e) => !isTraceCopy(e));
  // after.get(e): the width-0 text entries that stay right after e; null for the note's start
  const after = new Map<NoteEntry | null, NoteEntry[]>();
  const others: NoteEntry[] = [];
  const units: TextUnit[] = [];
  let previous: NoteEntry | null = null;
  for (const e of kept) {
    if (e.type !== "text") {
      others.push(e);
      previous = e;
      continue;
    }
    if ("text" in values) continue;
    const width = entrySlots([e]).replace(/A/g, "").length;
    if (width === 0) {
      after.set(previous, [...(after.get(previous) ?? []), e]);
      continue;
    }
    units.push({ entries: [e], width });
    previous = e;
  }
  if ("text" in values) {
    const unused = kept.filter((e) => e.type === "text");
    const lines = String(values.text ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !isAppLine(l));
    for (const line of lines) {
      const i = unused.findIndex((e) => String((e.params as any).text ?? "").replace(/\s+/g, " ").trim() === line);
      const entry: NoteEntry = i >= 0
        ? unused.splice(i, 1)[0]
        : { id: newId(), type: "text", params: { text: line, readonly: false } };
      units.push({ entries: [entry], width: 1 });
    }
  } else {
    for (const unit of units) unit.entries.push(...(after.get(unit.entries[0]) ?? []));
  }
  const withFollowers = (e: NoteEntry) => [e, ...(after.get(e) ?? [])];

  // The note's own slots: a text entry gives its "T" only (an app line it
  // holds is no entry to place), any other entry one "A"
  const own = kept.map((e) => (e.type === "text" ? entrySlots([e]).replace(/A/g, "") : "A")).join("");
  const slots = typeof values.order === "string" && appCount(values.order) === others.length ? values.order : own;

  const placed: NoteEntry[] = [...(after.get(null) ?? [])];
  let nextOther = 0;
  let nextUnit = 0;
  let afterLastUnit = -1;
  for (let i = 0; i < slots.length; i++) {
    if (slots[i] === "A") {
      if (nextOther < others.length) placed.push(...withFollowers(others[nextOther++]));
      continue;
    }
    if (nextUnit >= units.length) continue;
    const unit = units[nextUnit++];
    for (let more = unit.width - 1; more > 0 && slots[i + 1] === "T"; more--) i++;
    placed.push(...unit.entries);
    afterLastUnit = placed.length;
  }
  const leftUnits = units.slice(nextUnit).flatMap((u) => u.entries);
  placed.splice(afterLastUnit < 0 ? placed.length : afterLastUnit, 0, ...leftUnits);
  for (const e of others.slice(nextOther)) placed.push(...withFollowers(e));
  return placed;
}
