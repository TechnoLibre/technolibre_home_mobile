/**
 * The rows of a track's ⋯ sheet, pure: which actions a track offers and
 * the line that says where it stands with Odoo.
 *
 * The Odoo line has one tone, the first that applies:
 * - "note_stopped": the sync of the track's note is stopped, its text
 *   says whether the copy stays in Odoo or is removed, its detail that
 *   the note's sync menu resumes it;
 * - "held": the track is held back (trackHold), its text says whether
 *   the copy stays in Odoo or is removed;
 * - a LocalReason ("no_server", "note_not_synced", "recording",
 *   "no_line", "upload_off", "no_module"): the track has no place on any
 *   server, and the reason says why it stays on this phone;
 * - "blocked": a server refused it or one of its rows waits for the
 *   user, `detail` holding that refusal;
 * - "pending": a server still has to receive it;
 * - "sent": a server holds its copy;
 * - "not_sent": none of the above.
 *
 * « Envoyer maintenant » is offered for "blocked", "pending" and
 * "not_sent" only. A LocalReason never offers it, since sending now
 * changes none of them: the planner skips a server without geo.track,
 * never sends a track under two points, and queues nothing with the
 * upload switch off, while recording, without a server, or for a note
 * that syncs to no server. A held track
 * offers « Envoyer à nouveau », which clears the hold, in its place. A
 * track of a stopped note offers no Odoo action: plan() sends nothing of
 * a stopped note whatever the track's own hold, so only the note's
 * « Synchroniser à nouveau » sends it again.
 *
 * The line of "pending", "blocked" and "not_sent" is itself a menu item
 * (« Pourquoi, et que faire », id "why"): it opens the « why » sheet,
 * whose rows whyGroups builds from trackWhy. Every Odoo group ends with
 * « Synchro de la note › » (id "note_sync"), which opens the note's sync
 * sheet; a stopped note keeps it, its « Synchroniser à nouveau » living
 * in that sheet.
 */

import { t } from "../../i18n";
import type { LocalReason, TrackWhere } from "../../services/dataMap";
import type { TrackHold } from "../../services/map/trackOdoo";
import type { SheetAction, SheetGroup } from "../action_sheet/action_sheet_component";
import type { TrackWhy, TrackWhyStep } from "./trackWhy";

export type TrackActionId = "export" | "summary" | "open_app" | "copy" | "stats" | "rename" | "in_note" | "move"
    | "send_now" | "hold" | "send_again" | "delete"
    | "why" | "note_sync" | "where" | "recheck" | "map_settings" | "server_settings";

export type TrackOdooTone = "sent" | "pending" | "blocked" | "not_sent" | "held" | "note_stopped" | LocalReason;

export interface TrackOdooLine {
    tone: TrackOdooTone;
    text: string;
    detail: string | null;
    /** « Envoyer maintenant » can change something for this track. */
    canSendNow: boolean;
    /** A server holds a copy of the track (some place has a remoteId). */
    sent: boolean;
}

/** The text of each tone but "held" and "note_stopped", whose text depends on the hold. */
const TONE_TEXT: Record<Exclude<TrackOdooTone, "held" | "note_stopped">, () => string> = {
    sent: () => t("track.menu.odoo.sent"),
    pending: () => t("track.menu.odoo.pending"),
    blocked: () => t("track.menu.odoo.blocked"),
    not_sent: () => t("track.menu.odoo.not_sent"),
    no_server: () => t("track.menu.odoo.no_server"),
    note_not_synced: () => t("track.menu.odoo.note_not_synced"),
    recording: () => t("track.menu.odoo.recording"),
    no_line: () => t("track.menu.odoo.no_line"),
    upload_off: () => t("track.menu.odoo.upload_off"),
    no_module: () => t("track.menu.odoo.no_module"),
};

/**
 * The tone of the sheet's status dot for a line's tone: the sheet draws
 * "ok", "pending" and "error" in colour, any other tone grey.
 */
const DOT_TONE: Partial<Record<TrackOdooTone, string>> = { sent: "ok", pending: "pending", blocked: "error" };

/** The tones whose line opens the « why » sheet: the track still waits for a server. */
const WHY_TONES = new Set<TrackOdooTone>(["pending", "blocked", "not_sent"]);

/**
 * Where the track stands with Odoo, from its place on the live servers
 * (`where`, null when no note holds it), its own hold and the stop of its
 * note's sync (`noteStop`). See the module comment for the order of the
 * tones.
 */
export function trackOdooLine(
    where: TrackWhere | null, hold: TrackHold | null, noteStop: TrackHold | null = null,
): TrackOdooLine {
    const places = where?.places ?? [];
    const sent = places.some((p) => p.remoteId !== null);
    if (noteStop) {
        const text = noteStop === "keep"
            ? t("track.menu.odoo.note_stopped_keep") : t("track.menu.odoo.note_stopped_remove");
        return { tone: "note_stopped", text, detail: t("track.menu.odoo.note_stopped_hint"), canSendNow: false, sent };
    }
    if (hold) {
        const text = hold === "keep" ? t("track.menu.odoo.held_keep") : t("track.menu.odoo.held_remove");
        return { tone: "held", text, detail: null, canSendNow: false, sent };
    }
    if (where && places.length === 0 && where.reason) {
        return { tone: where.reason, text: TONE_TEXT[where.reason](), detail: null, canSendNow: false, sent: false };
    }
    const error = places.find((p) => p.state === "error");
    if (error) return { tone: "blocked", text: TONE_TEXT.blocked(), detail: error.error, canSendNow: true, sent };
    if (places.some((p) => p.state === "pending")) {
        return { tone: "pending", text: TONE_TEXT.pending(), detail: null, canSendNow: true, sent };
    }
    if (sent) return { tone: "sent", text: TONE_TEXT.sent(), detail: null, canSendNow: false, sent };
    return { tone: "not_sent", text: TONE_TEXT.not_sent(), detail: null, canSendNow: true, sent: false };
}

/** The row of `id`, its label and fixed icon; « Dans la note » needs its title (inNote). */
function action(id: Exclude<TrackActionId, "in_note" | "why">): SheetAction {
    switch (id) {
        case "export": return { id, label: t("track.menu.export"), icon: "⤓", hint: t("track.menu.export_hint") };
        case "summary": return { id, label: t("track.menu.summary"), icon: "✉" };
        case "open_app": return { id, label: t("track.menu.open_app"), icon: "↗" };
        case "copy": return { id, label: t("track.menu.copy"), icon: "⧉" };
        case "stats": return { id, label: t("track.menu.stats"), icon: "📈" };
        case "rename": return { id, label: t("track.menu.rename"), icon: "✎" };
        case "move": return { id, label: t("track.menu.move"), icon: "↪" };
        case "send_now": return { id, label: t("track.menu.send_now"), icon: "⟳" };
        case "hold": return { id, label: t("track.menu.hold"), icon: "⊘" };
        case "send_again": return { id, label: t("track.menu.send_again"), icon: "⟳" };
        case "delete": return { id, label: t("track.menu.delete"), icon: "🗑", danger: true };
        case "note_sync": return { id, label: t("track.menu.note_sync"), icon: "⚙", chevron: true };
        case "recheck": return { id, label: t("server_recheck.button"), icon: "↻" };
        case "map_settings": return { id, label: t("map.settings"), icon: "🗺", chevron: true };
        case "server_settings": return { id, label: t("track.why.server_settings"), icon: "🔧", chevron: true };
        case "where": return { id, label: t("data_map.where.open_track"), icon: "ℹ", chevron: true };
    }
}

/** « Dans la note « … » › », the row that opens the note holding the track; an empty title reads « (Sans titre) ». */
function inNote(title: string): SheetAction {
    return {
        id: "in_note",
        label: t("track.menu.in_note", { title: title.trim() || t("label.untitled") }),
        icon: "📒",
        chevron: true,
    };
}

/**
 * The groups of the ⋯ sheet, in this order: « Partager » (export,
 * summary, open in an app, copy), « Trace » (« Dans la note « … » › »
 * when `noteTitle` is given, stats, « Où est cette trace ? › », rename,
 * « Déplacer vers une autre note… »), « Odoo » when `odoo` is given (a
 * server exists), then the delete row under a separator. While the track
 * records, « Partager » holds only copy, « Trace » has no move (a
 * recording entry cannot leave its note), and there is neither an Odoo
 * group nor the delete row; « Où est cette trace ? › » stays, the
 * inspector reading a recording track too. The
 * Odoo group of a track of a stopped note holds its line and only
 * « Synchro de la note › ».
 */
export function trackActionGroups(o: {
    recording: boolean;
    odoo: TrackOdooLine | null;
    hold: TrackHold | null;
    /** The title of the note holding the track, for « Dans la note « … » › »; null or absent hides it. */
    noteTitle?: string | null;
}): SheetGroup[] {
    const share = t("track.menu.group_share");
    const track: SheetGroup = {
        title: t("track.menu.group_track"),
        actions: [
            ...(o.noteTitle != null ? [inNote(o.noteTitle)] : []),
            action("stats"),
            action("where"),
            action("rename"),
            ...(o.recording ? [] : [action("move")]),
        ],
    };
    if (o.recording) return [{ title: share, actions: [action("copy")] }, track];
    const groups: SheetGroup[] = [
        { title: share, actions: [action("export"), action("summary"), action("open_app"), action("copy")] },
        track,
    ];
    if (o.odoo) {
        const odooActions: SheetAction[] = o.odoo.tone === "note_stopped"
            ? []
            : o.hold
            ? [action("send_again")]
            : [...(o.odoo.canSendNow ? [action("send_now")] : []), action("hold")];
        groups.push({
            title: t("track.menu.group_odoo"),
            status: {
                tone: DOT_TONE[o.odoo.tone] ?? o.odoo.tone,
                text: o.odoo.text,
                detail: o.odoo.detail,
                ...(WHY_TONES.has(o.odoo.tone) ? { actionId: "why", actionHint: t("track.why.hint") } : {}),
            },
            actions: [...odooActions, action("note_sync")],
        });
    }
    groups.push({ title: null, actions: [action("delete")] });
    return groups;
}

/**
 * The rows of the « why » sheet: its steps under « Que faire », in the
 * order trackWhy gives them, then « Où est cette trace ? › » under a
 * separator. Without a step (a row being sent, a track no note holds)
 * there is no « Que faire » group, whose title would head nothing. The
 * step ids are TrackActionIds of their own.
 */
export function whyGroups(why: TrackWhy): SheetGroup[] {
    return [
        ...(why.steps.length
            ? [{ title: t("track.why.group_do"), actions: why.steps.map((step: TrackWhyStep) => action(step)) }]
            : []),
        { title: null, actions: [action("where")] },
    ];
}

/** The format choice of « Exporter… »: ids "gpx", "kml", "geojson". */
export function exportGroups(): SheetGroup[] {
    return [{
        title: null,
        actions: [
            { id: "gpx", label: t("track.menu.format_gpx"), icon: "⤓" },
            { id: "kml", label: t("track.menu.format_kml"), icon: "⤓" },
            { id: "geojson", label: t("track.menu.format_geojson"), icon: "⤓" },
        ],
    }];
}

/** The choice for a track Odoo already holds: ids "remove", then "keep". */
export function holdGroups(): SheetGroup[] {
    return [{
        title: null,
        actions: [
            { id: "remove", label: t("track.menu.hold_remove"), icon: "⊘", danger: true },
            { id: "keep", label: t("track.menu.hold_keep"), icon: "⊘" },
        ],
    }];
}
