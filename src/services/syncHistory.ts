import { t } from "../i18n";
import type { Note, NoteEntry } from "../models/note";
import type { DatabaseService } from "./databaseService";
import { diffPulled, movedOf, pulledSummary, type PulledChanges } from "./note/pullChanges";

/**
 * The history of a note's syncs, kept on the phone in sync_history (see
 * DatabaseService.addSyncHistory): what a pull changed, what a push sent,
 * what failed, and the restores of a pulled change. This module holds the
 * row's shape and what reads it; it imports only types from
 * databaseService, which imports its types and bounds back.
 */

/** pulled: brought from Odoo; pushed: sent to it; error: failed or blocked; restored: a pulled change undone. */
export type SyncHistoryKind = "pulled" | "pushed" | "error" | "restored";
export type PushAction = "create" | "update" | "delete";
export type ErrorCode = "conflict" | "refused" | "blocked" | "deleted" | "failed";
/** The newest rows kept: a write drops every row past them. */
export const SYNC_HISTORY_MAX = 500;
/** The age past which a write drops a row. */
export const SYNC_HISTORY_DAYS = 90;

/** One row of sync_history. */
export interface SyncHistoryEntry {
  id: string;
  at: string;                // ISO time of the write
  noteId: string;
  noteTitle: string;         // the note's title when written
  noteDeleted: boolean;      // the note was deleted since (or before, for a deletion row)
  configId: string | null;   // null: a local restore with no server
  model: string | null;
  resId: number | null;
  kind: SyncHistoryKind;
  action: PushAction | ErrorCode | null; // pushed: PushAction; error: ErrorCode
  changes: PulledChanges | null;         // pulled, restored
  fields: string[];                      // pushed update: the mirror fields sent; conflict error: the fields in conflict
  reason: string | null;                 // error: the message; pushed delete: "gone" when the record was already absent
  before: Note | null;                   // pulled, restored; null once the note is deleted or forgotten
  after: Note | null;                    // idem
  sourceId: string | null;               // restored: the pulled row it undid
}

/** A row to write: id and at come from the write, the rest defaults to empty. */
export type NewSyncHistoryEntry =
  Pick<SyncHistoryEntry, "noteId" | "noteTitle" | "configId" | "kind">
  & Partial<Omit<SyncHistoryEntry, "id" | "at" | "noteId" | "noteTitle" | "configId" | "kind">>;

/** null and "all" keep every row on that axis. */
export interface SyncHistoryFilter { noteId: string | null; configId: string | null; kind: "all" | "pulled" | "pushed" | "error" }

/** entries kept by filter, in their order; kind "pulled" keeps the restores too. */
export function filterHistory(entries: SyncHistoryEntry[], filter: SyncHistoryFilter): SyncHistoryEntry[] {
  return entries.filter((e) =>
    (filter.noteId === null || e.noteId === filter.noteId)
    && (filter.configId === null || e.configId === filter.configId)
    && (filter.kind === "all"
      || e.kind === filter.kind
      || (filter.kind === "pulled" && e.kind === "restored")));
}

export type HistoryLine =
  | { kind: "title"; before: string; after: string }
  | { kind: "tags"; before: string[]; after: string[] }
  | { kind: "done" | "archived" | "pinned"; after: boolean }
  | { kind: "added"; after: string }
  | { kind: "removed"; before: string }
  | { kind: "changed"; before: string; after: string }
  | { kind: "moved"; after: string };

const textOf = (e: NoteEntry): string => String((e.params as any)?.text ?? "");
const written = (e: NoteEntry): boolean => e.type === "text" && textOf(e).trim() !== "";

/**
 * What differs from before to after, for the detail of a row: title, tags
 * (names through tagName, sorted), done, archived, pinned, in that order;
 * then one line per entry in after's order: a text kept by id with other
 * text is changed (changed wins over moved), a written text on one side
 * only is paired in order with one of the other side as changed, the rest
 * added; an entry outside movedOf's kept run is moved (its text, or for an
 * app entry params.name ?? ""); then the removed texts in before's order.
 * Blank texts are ignored, as diffPulled does.
 */
export function historyDiff(before: Note, after: Note, tagName: (id: string) => string): HistoryLine[] {
  const lines: HistoryLine[] = [];
  if ((before.title ?? "") !== (after.title ?? "")) {
    lines.push({ kind: "title", before: before.title ?? "", after: after.title ?? "" });
  }
  const ids = (n: Note) => [...(n.tags ?? [])].sort();
  if (JSON.stringify(ids(before)) !== JSON.stringify(ids(after))) {
    const names = (n: Note) => ids(n).map(tagName).sort((a, b) => a.localeCompare(b));
    lines.push({ kind: "tags", before: names(before), after: names(after) });
  }
  for (const flag of ["done", "archived", "pinned"] as const) {
    if (!!before[flag] !== !!after[flag]) lines.push({ kind: flag, after: !!after[flag] });
  }

  const beforeAt = new Map(before.entries.map((e, i) => [e.id, i]));
  const afterIds = new Set(after.entries.map((e) => e.id));
  const onlyAfter = after.entries.filter((e) => written(e) && !beforeAt.has(e.id));
  const onlyBefore = before.entries.filter((e) => written(e) && !afterIds.has(e.id));
  const paired = Math.min(onlyAfter.length, onlyBefore.length);
  const moved = movedOf(after.entries
    .filter((e) => beforeAt.has(e.id))
    .map((entry) => ({ entry, at: beforeAt.get(entry.id)! })));

  for (const e of after.entries) {
    const at = beforeAt.get(e.id);
    if (at !== undefined) {
      const was = before.entries[at];
      const rewritten = e.type === "text" && textOf(was) !== textOf(e) && (written(was) || written(e));
      if (rewritten) lines.push({ kind: "changed", before: textOf(was), after: textOf(e) });
      else if (moved.has(e.id)) {
        lines.push({ kind: "moved", after: e.type === "text" ? textOf(e) : String((e.params as any)?.name ?? "") });
      }
    } else if (written(e)) {
      const k = onlyAfter.indexOf(e);
      if (k < paired) lines.push({ kind: "changed", before: textOf(onlyBefore[k]), after: textOf(e) });
      else lines.push({ kind: "added", after: textOf(e) });
    }
  }
  for (const e of onlyBefore.slice(paired)) lines.push({ kind: "removed", before: textOf(e) });
  return lines;
}

/** The headline of a row: its kind, and for a push its action. */
export function historyHeadline(entry: SyncHistoryEntry): string {
  if (entry.kind === "pushed") return t(`sync_history.pushed_${entry.action ?? "update"}`);
  return t(`sync_history.${entry.kind}`);
}

/** A mirror field sent, in the user's language; the raw name when no key names it. */
function fieldLabel(field: string): string {
  const key = `sync_history.field_${field}`;
  const label = t(key);
  return label === key ? field : label;
}

/**
 * The mirror fields a conflict row names: its fields, or for a row
 * written before conflicts kept them, its reason's comma-separated names.
 */
function conflictFields(entry: SyncHistoryEntry): string[] {
  if (entry.fields.length) return entry.fields;
  return (entry.reason ?? "").split(",").map((f) => f.trim()).filter(Boolean);
}

/**
 * The one-line summary of a row: what a pull or a restore changed
 * (pulledSummary), the fields an update sent, a deletion that found the
 * record already gone, an error's code then its reason, a conflict's code
 * then its fields (fieldLabel); "" otherwise.
 */
export function historySummary(entry: SyncHistoryEntry): string {
  switch (entry.kind) {
    case "pulled":
    case "restored":
      return entry.changes ? pulledSummary(entry.changes) : "";
    case "pushed":
      if (entry.action === "update" && entry.fields.length) {
        return t("sync_history.fields_sent", { fields: entry.fields.map(fieldLabel).join(", ") });
      }
      if (entry.action === "delete" && entry.reason === "gone") return t("sync_history.pushed_delete_gone");
      return "";
    case "error": {
      const code = t(`sync_history.error_${entry.action ?? "failed"}`);
      const reason = entry.action === "conflict" ? conflictFields(entry).map(fieldLabel).join(", ") : entry.reason;
      return reason ? t("sync_history.error_reason", { code, reason }) : code;
    }
  }
}

/** One HistoryLine as text; tag names come sorted from historyDiff, « aucune » for none. */
function lineText(line: HistoryLine): string {
  switch (line.kind) {
    case "title":
      return t("sync_history.line_title", { before: line.before, after: line.after });
    case "tags": {
      const names = (list: string[]) => (list.length ? list.join(", ") : t("sync_history.no_tags"));
      return t("sync_history.line_tags", { before: names(line.before), after: names(line.after) });
    }
    case "done":
    case "archived":
    case "pinned":
      return t(`sync_history.line_${line.kind}_${line.after ? "on" : "off"}`);
    case "added":
      return t("sync_history.line_added", { text: line.after });
    case "removed":
      return t("sync_history.line_removed", { text: line.before });
    case "changed":
      return t("sync_history.line_changed", { before: line.before, after: line.after });
    case "moved":
      return line.after ? t("sync_history.line_moved", { text: line.after }) : t("sync_history.line_moved_item");
  }
}

/**
 * The detail of a row, one text per line: the historyDiff of its two
 * snapshots when both are kept (tag ids named through tagName), the
 * summary of a pushed update or of a conflict naming its fields, the full
 * reason of another error; [] otherwise,
 * among them a pull or a restore whose snapshots the note's deletion
 * cleared, whose summary still says what changed.
 */
export function historyLines(entry: SyncHistoryEntry, tagName: (id: string) => string): string[] {
  if (entry.kind === "pulled" || entry.kind === "restored") {
    return entry.before && entry.after ? historyDiff(entry.before, entry.after, tagName).map(lineText) : [];
  }
  if ((entry.kind === "pushed" && entry.action === "update")
    || (entry.kind === "error" && entry.action === "conflict" && conflictFields(entry).length)) {
    const summary = historySummary(entry);
    return summary ? [summary] : [];
  }
  if (entry.kind === "error" && entry.reason) return [entry.reason];
  return [];
}

/** A pulled row with both snapshots, whose note was not deleted. */
export function canRestore(entry: SyncHistoryEntry): boolean {
  return entry.kind === "pulled" && !!entry.before && !!entry.after && !entry.noteDeleted;
}

/**
 * Puts back what the pulled row changed: editSince(noteId, entry.before,
 * entry.after), i.e. mergeLocalEdit(after, before, stored): what the pull
 * changed takes its before value, what changed only since keeps the
 * stored value, and the note is pending on its servers; the links are not
 * touched. Writes a "restored" row (before: the note as it was stored,
 * after: as saved, changes: diffPulled of the two, sourceId: entry.id).
 * Rejects when !canRestore(entry) or the note is gone.
 */
export async function restorePulled(
  db: Pick<DatabaseService, "getNoteById" | "addSyncHistory">,
  editSince: (noteId: string, mine: Note, since: Note) => Promise<{ mine: Note; saved: Note }>,
  entry: SyncHistoryEntry,
  now?: Date,
): Promise<Note> {
  if (!canRestore(entry)) throw new Error(`sync_history row ${entry.id} cannot be restored`);
  const current = await db.getNoteById(entry.noteId);
  if (!current) throw new Error(`note ${entry.noteId} is not stored`);
  const { saved } = await editSince(entry.noteId, entry.before!, entry.after!);
  await db.addSyncHistory({
    noteId: entry.noteId,
    noteTitle: saved.title ?? "",
    configId: entry.configId,
    model: entry.model,
    resId: entry.resId,
    kind: "restored",
    changes: diffPulled(current, saved),
    before: current,
    after: saved,
    sourceId: entry.id,
  }, now);
  return saved;
}
