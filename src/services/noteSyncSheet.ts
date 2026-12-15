/**
 * What the « Synchro de cette note » sheet shows: per live server where
 * the note has a place (noteWhere), the server's state and the records
 * the note holds there, each with a state of its own. Pure rules over a
 * DataMapInput snapshot: no network call, no write.
 *
 * A server's state is "conflict" when the note's per-server status there
 * is "conflict", else its place state (synced, pending, error).
 *
 * The records are the note's "create" links (its task, opportunity, draft
 * invoice) and "activity" links there, a dismissed link left out. A
 * record's state is the first that applies:
 * - "conflict": its link holds a conflict (params.conflict);
 * - "error": its link is deleted in Odoo, or an outbox row of the note on
 *   that server naming it is blocked, incomplete or failed;
 * - else what the server's status and rows say of it: "error" when the
 *   per-server status is "error", "pending" when it is "pending" or a row
 *   the outbox still runs (queued, running, failed) names no other record
 *   of the list, else "synced". A conflict or a stuck row of another
 *   record never colours this one.
 *
 * A row names a record when it is the creation of its kind (task.create
 * for a task, activity.create for an activity), or when its params name
 * the record's id (params.resId, the model checked when params.model is
 * set). The params of an activity or a message row name the record it goes
 * ON, not the row's own record: they are matched by kind only.
 *
 * A record opens in Odoo (open) only while its link is ok.
 */

import type { NoteLink, OutboxOp, OutboxStatus } from "./databaseService";
import type { DataMapInput, NotePlace, PlaceState } from "./dataMap";
import { noteWhere } from "./dataMap";
import { ACTIVITY_CREATE, KINDS, MESSAGE_POST, TARGET_KINDS } from "./syncService";
import type { TargetKind } from "./syncService";
import { recordUrl } from "../utils/openRecordInApp";
import { t } from "../i18n";

export type NoteSyncState = "synced" | "pending" | "conflict" | "error";

export interface NoteSyncRecord {
    model: string;
    resId: number;
    kindLabel: string;
    name: string | null;
    state: NoteSyncState;
    lastSyncedAt: string | null;
    open: boolean;
}

export interface NoteSyncServer {
    configId: string;
    server: string;
    state: NoteSyncState;
    records: NoteSyncRecord[];
}

/** Rows whose params name the record they go on, not their own: matched by kind only. */
const ATTACHED_OPS = [ACTIVITY_CREATE, MESSAGE_POST];

/** A row that names its record as an error: stuck for the user, or failed. */
const ERROR_STATUSES: OutboxStatus[] = ["blocked", "incomplete", "failed"];

/** A row the outbox runs, or runs again, by itself. */
const WAITING_STATUSES: OutboxStatus[] = ["queued", "running", "failed"];

/** The target kind whose records live in `model`, or null for any other model. */
export function targetKindOfModel(model: string): TargetKind | null {
    return TARGET_KINDS.find((k) => KINDS[k].model === model) ?? null;
}

/** The outbox kind that creates the record of `link`, or null when none does. */
function creationKind(link: NoteLink): string | null {
    if (link.kind === "activity") return ACTIVITY_CREATE;
    const kind = targetKindOfModel(link.model);
    return kind ? KINDS[kind].opKind : null;
}

/** Whether the outbox row `op` names the record of `link` (see the module comment). */
function names(op: OutboxOp, link: NoteLink): boolean {
    if (op.kind === creationKind(link)) return true;
    if (ATTACHED_OPS.includes(op.kind)) return false;
    const model = op.params?.model;
    return op.params?.resId === link.resId && (model === undefined || model === link.model);
}

function kindLabel(link: NoteLink): string {
    if (link.kind === "activity") return t("note_sync.kind_activity");
    const kind = targetKindOfModel(link.model);
    return kind ? t("label.sync_kind_" + kind) : link.model;
}

/** The record's state: its own conflict or error first, else what the server's status and rows say of it. */
function recordState(
    link: NoteLink, others: NoteLink[], rows: OutboxOp[], status: string | undefined,
): NoteSyncState {
    if (link.params?.conflict) return "conflict";
    const own = rows.filter((o) => names(o, link));
    if (link.remoteState === "deleted" || own.some((o) => ERROR_STATUSES.includes(o.status))) return "error";
    if (status === "error") return "error";
    const unrelated = rows.filter((o) => !others.some((l) => names(o, l)) || own.includes(o));
    if (status === "pending" || unrelated.some((o) => WAITING_STATUSES.includes(o.status))) return "pending";
    return "synced";
}

function serverOf(input: DataMapInput, noteId: string, place: NotePlace): NoteSyncServer {
    const status = input.syncRows.find((r) => r.id === noteId)?.perServer[place.configId];
    const links = input.links.filter((l) => l.noteId === noteId && l.configId === place.configId
        && (l.kind === "create" || l.kind === "activity") && l.remoteState !== "dismissed");
    const rows = input.ops.filter((o) => o.noteId === noteId && o.configId === place.configId);
    const view = new Map(place.records.map((r) => [`${r.model}|${r.resId}|${r.kind}`, r]));
    const state: PlaceState | "conflict" = status === "conflict" ? "conflict" : place.state;
    return {
        configId: place.configId,
        server: place.server,
        state,
        records: links.map((l) => ({
            model: l.model,
            resId: l.resId,
            kindLabel: kindLabel(l),
            name: view.get(`${l.model}|${l.resId}|${l.kind}`)?.name ?? null,
            state: recordState(l, links.filter((x) => x !== l), rows, status),
            lastSyncedAt: l.lastSyncedAt,
            open: l.remoteState === "ok",
        })),
    };
}

/** The note's live servers, in liveConfigIds order, as the sheet shows them. */
export function noteSyncServers(input: DataMapInput, noteId: string): NoteSyncServer[] {
    return noteWhere(input, noteId).places.map((place) => serverOf(input, noteId, place));
}

/**
 * The record's page in Odoo's web client: /odoo/<model>/<id> from Odoo 18
 * on, the /web# form before it or when the version is unknown. A url
 * without a scheme gets https:// (recordUrl).
 */
export function odooRecordWebUrl(appUrl: string, model: string, resId: number, odooVersion: string): string {
    return parseInt(odooVersion, 10) >= 18
        ? recordUrl(appUrl, model, resId, `/odoo/${model}/${resId}`)
        : recordUrl(appUrl, model, resId);
}
