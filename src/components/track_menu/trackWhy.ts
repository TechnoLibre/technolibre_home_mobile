/**
 * Why a track waits for Odoo, and what can change it, pure: the « why »
 * sheet the Odoo line of the track's ⋯ sheet opens.
 *
 * The causes come only from the snapshot (DataMapInput: the outbox rows,
 * the track_uploads refusals, the note's sync state, the upload switch),
 * the online state and the stored geo.track probe of each server. Nothing
 * is guessed: each line restates a fact the data holds, and when none
 * applies the « unknown » line says so rather than leaving the sheet
 * silent. A retry time already past is never shown as a future one
 * (retryAtOf drops it): the row then goes at the next send.
 */

import { t } from "../../i18n";
import type { DataMapInput } from "../../services/dataMap";
import { noteWhere, trackWhere } from "../../services/dataMap";
import type { OutboxOp, ServerCapability } from "../../services/databaseService";
import { retryAtOf } from "../../services/outboxService";
import { TRACK_DELETE, TRACK_SERVER_REFUSED, TRACK_UPLOAD, trackErrorText } from "../../services/map/trackSync";

export type TrackWhyStep = "send_now" | "recheck" | "note_sync" | "map_settings" | "server_settings";

/** The order the steps are offered in. */
const STEP_ORDER: TrackWhyStep[] = ["send_now", "recheck", "note_sync", "map_settings", "server_settings"];

export interface TrackWhy {
    /** The causes, one sentence each; one « unknown » line when the data shows none. */
    lines: string[];
    /** What can change them, each once, in the order of TrackWhyStep above. */
    steps: TrackWhyStep[];
    /** Live servers a recheck or their settings may change, in liveConfigIds order. */
    servers: string[];
}

export interface TrackWhyInput {
    input: DataMapInput;
    entryId: string;
    online: boolean;
    /** The geo.track probe of each live server that has one. */
    probes: Map<string, ServerCapability>;
    /** How a time reads (see whyTime). */
    time: (iso: string) => string;
}

/**
 * The causes of the wait of track `entryId`. A track with no place whose
 * note syncs to no server (reason « note_not_synced ») has that one line,
 * with the note's sync as what to do. Otherwise, per place not yet
 * synced, the first that applies:
 * - a row waiting for the user (blocked, incomplete): the server's
 *   refusal of the connection (blockedReason TRACK_SERVER_REFUSED), else
 *   Odoo's refusal; recheck, server settings;
 * - a signature Odoo refused (the place in error): its message; send
 *   now, recheck, server settings;
 * - a failed row: its tries and error (trackErrorText), then its next try,
 *   or « at the next send » when that time is past; send now, recheck;
 * - a queued row: since when; send now;
 * - a running row: being sent;
 * - no row: the note's sync on that server is pending or in error (its
 *   place there, noteWhere: a status, a push row or a conflict), its
 *   link maybe not made yet, or the upload switch is off, so the track
 *   goes with the note's sync (note sync); else not queued yet (send
 *   now).
 * A failed geo.track probe of the server adds its error (recheck). Being
 * offline and the switch off (map settings) come first. Rows counted are
 * the track's track.upload rows (only with the switch on, as trackPlace
 * counts them) and its track.delete rows on that server, oldest first.
 * No cause but offline reads « unknown », with send now; a track no note
 * holds reads « unknown » and offers nothing.
 */
export function trackWhy(w: TrackWhyInput): TrackWhy {
    const { input, entryId } = w;
    const unknown = t("track.why.unknown");
    const where = trackWhere(input, entryId);
    if (!where) return { lines: [unknown], steps: [], servers: [] };
    const note = input.notes.find((n) => n.id === where.noteId);
    const title = note?.title.trim() || t("label.untitled");
    if (where.places.length === 0 && where.reason === "note_not_synced") {
        return { lines: [t("track.why.note_not_synced", { title })], steps: ["note_sync"], servers: [] };
    }

    const lines: string[] = [];
    const steps = new Set<TrackWhyStep>();
    const servers = new Set<string>();
    let causes = 0;
    const cause = (line: string): void => {
        lines.push(line);
        causes++;
    };

    if (!w.online) lines.push(t("track.why.offline"));
    if (!input.trackUploadEnabled) {
        cause(t("track.why.upload_off"));
        steps.add("map_settings");
    }

    const noteState = new Map(noteWhere(input, where.noteId).places.map((p) => [p.configId, p.state]));

    for (const place of where.places) {
        if (place.state === "synced") continue;
        const { configId, server } = place;
        const rows = input.ops
            .filter((o) => o.noteId === entryId && o.configId === configId
                && (o.kind === TRACK_DELETE || (o.kind === TRACK_UPLOAD && input.trackUploadEnabled)))
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const first = (...statuses: OutboxOp["status"][]): OutboxOp | undefined =>
            rows.find((o) => statuses.includes(o.status));

        const stuck = first("blocked", "incomplete");
        const failed = first("failed");
        const queued = first("queued");
        const running = first("running");
        if (stuck) {
            const error = stuck.lastError ?? "";
            cause(stuck.params?.blockedReason === TRACK_SERVER_REFUSED
                ? t("track.why.server_refused", { server, error })
                : t("track.why.refused", { server, error }));
            steps.add("recheck").add("server_settings");
            servers.add(configId);
        } else if (place.state === "error") {
            cause(t("track.why.refused", { server, error: place.error ?? "" }));
            steps.add("send_now").add("recheck").add("server_settings");
            servers.add(configId);
        } else if (failed) {
            const error = trackErrorText(failed.lastError);
            cause(failed.attempts === 1
                ? t("track.why.failed_one", { server, error })
                : t("track.why.failed", { server, count: failed.attempts, error }));
            const retryAt = retryAtOf(failed, input.now);
            lines.push(retryAt !== null ? t("track.why.retry_at", { time: w.time(retryAt) }) : t("track.why.retry_next"));
            steps.add("send_now").add("recheck");
            servers.add(configId);
        } else if (queued) {
            cause(t("track.why.queued", { server, time: w.time(queued.createdAt) }));
            steps.add("send_now");
        } else if (running) {
            cause(t("track.why.running", { server }));
        } else if (noteState.get(configId) === "pending" || noteState.get(configId) === "error" || !input.trackUploadEnabled) {
            cause(t("track.why.note_waits", { server, title }));
            steps.add("note_sync");
        } else {
            cause(t("track.why.not_queued", { server }));
            steps.add("send_now");
        }

        const probeError = w.probes.get(configId)?.error;
        if (probeError) {
            cause(t("track.why.probe_failed", { server, error: probeError }));
            steps.add("recheck");
            servers.add(configId);
        }
    }

    if (causes === 0) {
        lines.push(unknown);
        steps.add("send_now");
    }
    return {
        lines,
        steps: STEP_ORDER.filter((s) => steps.has(s)),
        servers: input.liveConfigIds.filter((c) => servers.has(c)),
    };
}

/** hh:mm of `iso` when it falls on the day of `now`, else the short date and time, in `locale`. */
export function whyTime(iso: string, now: number, locale: string): string {
    const at = new Date(iso);
    const today = new Date(now);
    const sameDay = at.getFullYear() === today.getFullYear()
        && at.getMonth() === today.getMonth() && at.getDate() === today.getDate();
    return sameDay
        ? at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
        : at.toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
}
