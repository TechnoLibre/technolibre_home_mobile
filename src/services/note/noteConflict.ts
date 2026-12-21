/**
 * What the conflict sheet shows and sends, as pure rules over the note's
 * conflicts (SyncService.conflictsOf): no read, no write.
 *
 * Each conflicted link is an item, each conflicting field of it a row with
 * both values as text, and for the text field the lines of each side
 * marked when changed since that side's base. A row starts with no choice:
 * the sheet applies nothing until every row has one (allChosen).
 */

import { getCurrentLocale, t } from "../../i18n";
import type { MirrorField, MirrorValues } from "../noteMirror";
import type { NoteConflict } from "../syncService";

export type ConflictChoice = "mine" | "theirs";

/** A line of a text value, changed when it is not one the base held at that place. */
export interface ConflictLine {
    text: string;
    changed: boolean;
}

/** One conflicting field: each side as shown, its raw value, and the choice made (null: none yet). */
export interface ConflictRow {
    field: MirrorField;
    mine: string;
    theirs: string;
    /** The text field only: each side's lines, see changedLines. */
    mineLines: ConflictLine[] | null;
    theirsLines: ConflictLine[] | null;
    rawMine: any;
    rawTheirs: any;
    choice: ConflictChoice | null;
}

/** One conflicted link: its header and its rows. */
export interface ConflictItem {
    linkId: string;
    configId: string;
    label: string;
    rows: ConflictRow[];
}

function same(a: any, b: any): boolean {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * A day "YYYY-MM-DD" in the app's language ("5 novembre 2026"), read in
 * UTC so the day shown is the day stored whatever the phone's zone; any
 * other text comes back as it is.
 */
function dayText(value: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!m) return value;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
        .toLocaleDateString(getCurrentLocale(), { dateStyle: "long", timeZone: "UTC" });
}

/**
 * A conflicting value of field as the sheet shows it: none as a dash,
 * tags joined, a flag as yes or no and a date in the app's language, an
 * order (one letter per body paragraph, see orderOf) as numbered lines,
 * "T" a paragraph of the user's, "A" an item of the app's.
 */
export function conflictValueText(field: string, value: any): string {
    if (value === null || value === undefined || value === "") return "—";
    if (Array.isArray(value)) return value.length > 0 ? value.join(", ") : "—";
    if (typeof value === "boolean") return t(value ? "label.conflict_yes" : "label.conflict_no");
    if (field === "date" && typeof value === "string") return dayText(value);
    if (field === "order" && typeof value === "string") {
        return [...value]
            .map((letter, i) => `${i + 1}. ${t(letter === "A" ? "label.conflict_order_app" : "label.conflict_order_text")}`)
            .join("\n");
    }
    return String(value);
}

/**
 * The lines of value, each marked changed unless it belongs to the
 * longest run of lines value keeps from base in the same order: a line
 * edited, added or moved reads as changed, the ones left in place do not.
 * No base (null) marks every line; an empty value has no line.
 */
export function changedLines(base: string | null | undefined, value: string | null | undefined): ConflictLine[] {
    const lines = value ? String(value).split("\n") : [];
    const from = base ? String(base).split("\n") : [];
    // Longest common subsequence, by suffix lengths
    const n = lines.length;
    const m = from.length;
    const len: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            len[i][j] = lines[i] === from[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
        }
    }
    const out: ConflictLine[] = [];
    let i = 0;
    let j = 0;
    while (i < n) {
        if (j < m && lines[i] === from[j]) {
            out.push({ text: lines[i], changed: false });
            i++;
            j++;
        } else if (j < m && len[i][j + 1] >= len[i + 1][j]) {
            j++;
        } else {
            out.push({ text: lines[i], changed: true });
            i++;
        }
    }
    return out;
}

/** The sheet's items for conflicts, each headed by heading(conflict), no row chosen. */
export function conflictItems(conflicts: NoteConflict[], heading: (c: NoteConflict) => string): ConflictItem[] {
    return conflicts.map((c) => ({
        linkId: c.linkId,
        configId: c.configId,
        label: heading(c),
        rows: (Object.entries(c.fields) as Array<[MirrorField, { mine: any; theirs: any }]>).map(([field, v]) => {
            const text = field === "text";
            const base = c.base?.[field];
            return {
                field,
                mine: conflictValueText(field, v.mine),
                theirs: conflictValueText(field, v.theirs),
                mineLines: text ? changedLines(base?.mine, v.mine) : null,
                theirsLines: text ? changedLines(base?.theirs, v.theirs) : null,
                rawMine: v.mine,
                rawTheirs: v.theirs,
                choice: null,
            };
        }),
    }));
}

/**
 * next with the choices of prev kept where the same link and field holds
 * the same two values: a pull that rewrote one field asks again for that
 * field only.
 */
export function carryChoices(prev: ConflictItem[], next: ConflictItem[]): ConflictItem[] {
    return next.map((item) => {
        const old = prev.find((p) => p.linkId === item.linkId);
        return {
            ...item,
            rows: item.rows.map((row) => {
                const was = old?.rows.find((r) => r.field === row.field);
                const kept = was && same(was.rawMine, row.rawMine) && same(was.rawTheirs, row.rawTheirs);
                return { ...row, choice: kept ? was!.choice : null };
            }),
        };
    });
}

/** Every row of every item has a choice, and there is at least one row. */
export function allChosen(items: ConflictItem[]): boolean {
    const rows = items.flatMap((i) => i.rows);
    return rows.length > 0 && rows.every((r) => r.choice !== null);
}

/** Sets choice on every row (« Tout garder de l'app », « Tout prendre d'Odoo »). */
export function chooseAll(items: ConflictItem[], choice: ConflictChoice): void {
    for (const item of items) for (const row of item.rows) row.choice = choice;
}

/** The item's choices, for SyncService.resolveConflict; a row not chosen is left out. */
export function choicesOf(item: ConflictItem): Partial<Record<MirrorField, ConflictChoice>> {
    const out: Partial<Record<MirrorField, ConflictChoice>> = {};
    for (const row of item.rows) if (row.choice) out[row.field] = row.choice;
    return out;
}

/** The server's values the item showed: resolveConflict refuses them once a pull has changed them. */
export function shownTheirs(item: ConflictItem): MirrorValues {
    const out: MirrorValues = {};
    for (const row of item.rows) out[row.field] = row.rawTheirs;
    return out;
}

/**
 * The route of a note screen that opens its conflict sheet once the note
 * is read: `/note/<encodeURIComponent(noteId)>?resolve=1` (see
 * resolveParam, NoteComponent.takeResolveParam).
 */
export function resolveRoute(noteId: string): string {
    return `/note/${encodeURIComponent(noteId)}?resolve=1`;
}

/** Whether a note screen's query string asks it to open its conflict sheet (resolveRoute). */
export function resolveParam(search: string): boolean {
    return new URLSearchParams(search).has("resolve");
}
