import { onMounted, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale, t } from "../../../i18n";
import {
	LocalReason, NotePlace, NoteWhere, OpView, PlaceState, RecordView, TrackPlace, TrackWhere,
	loadDataMapInput, noteWhere, trackWhere,
} from "../../../services/dataMap";
import { GEO_TRACK_MODEL } from "../../../services/map/trackOdoo";
import type { RemoteDeletion } from "../../../services/noteRemoteDelete";
import { recordName } from "../../../utils/syncLabels";
import { relativeTime } from "../../../utils/relativeTime";
import { deletionLines } from "../../note_list/delete_dialog/note_delete_dialog_component";

/** What the inspector is open on: a note, or a GPS track entry of a note. */
export type DataWhereTarget = { kind: "note"; noteId: string } | { kind: "track"; entryId: string };

export interface DataWhereState {
	/** The snapshot is being read: only the loading line and « Fermer » show. */
	loading: boolean;
	/** The snapshot could not be read. */
	failed: boolean;
	note: NoteWhere | null;
	track: TrackWhere | null;
	/** What each deletion would do; [] for a note not stored yet. */
	deleteLines: string[];
}

/**
 * What deleting the note would do, from what preview says Odoo holds:
 * nothing there → the plain « Supprimer » line; records there → « Supprimer
 * partout », one line per server (deletionLines), then « Oublier sur ce
 * téléphone »; preview null (unread) → the unknown line, then forgetting.
 * When the note has outbox rows on live servers, a last line counts the
 * sends that would be dropped.
 */
export function noteDeleteLines(where: NoteWhere, preview: RemoteDeletion[] | null): string[] {
	let lines: string[];
	if (preview === null) {
		lines = [t("note.delete.unknown"), t("data_map.where.forget")];
	} else if (preview.length === 0) {
		lines = [t("data_map.where.delete_plain")];
	} else {
		lines = [t("data_map.where.delete_everywhere"), ...deletionLines(preview), t("data_map.where.forget")];
	}
	if (where.queuedOps > 0) lines.push(t("data_map.where.drops_queued", { count: where.queuedOps }));
	return lines;
}

/**
 * What deleting the track from its note would do: a server holding a copy
 * (a place with a remote id) gets it deleted at the next sync, and
 * forgetting the note keeps it there; with no copy anywhere, it only
 * leaves this phone.
 */
export function trackDeleteLines(where: TrackWhere): string[] {
	const servers = where.places.filter((p) => p.remoteId !== null).map((p) => p.server);
	if (servers.length === 0) return [t("data_map.where.track_delete_local")];
	return [
		t("data_map.where.track_delete_copies", { servers: servers.join(", ") }),
		t("data_map.where.track_forget_keeps"),
	];
}

/** The largest whole unit of a time span, minute to day, as [count, unit]. */
const AHEAD_UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [["day", 86400], ["hour", 3600], ["minute", 60]];

/**
 * How far ahead `then` is, in `locale`: « dans 5 min », "in 2 hr.", in
 * the largest whole unit from day down to minute. Minutes round up, so a
 * retry 30 seconds away reads « dans 1 min »; a time already past reads
 * « maintenant » / "now". Null for a date that
 * does not parse. relativeTime covers the past only.
 */
export function timeAhead(then: string, locale: string, now: Date = new Date()): string | null {
	const at = Date.parse(then);
	if (Number.isNaN(at)) return null;
	const seconds = (at - now.getTime()) / 1000;
	const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
	if (seconds <= 0) return format.format(0, "second");
	for (const [unit, length] of AHEAD_UNITS) {
		if (unit === "minute") return format.format(Math.ceil(seconds / length), unit);
		if (seconds >= length) return format.format(Math.floor(seconds / length), unit);
	}
	return null;
}

/**
 * Read-only inspector of where one note or one GPS track lives, over the
 * screen. On mount it reads the snapshot of the local tables once
 * (loadDataMapInput: no network call, no write) and asks noteWhere or
 * trackWhere where the target lives. For a stored note it also reads what
 * Odoo holds of it (syncService.remoteDelete.preview, local tables only) to
 * say what each deletion would do; a note not stored yet asks no preview
 * and has no deletion lines. A preview that rejects shows the unknown
 * line; a snapshot that cannot be read shows the error line.
 *
 * The body says « Sur ce téléphone », then why the data is there only,
 * then one block per live server: its state, the records the note is
 * linked to, the last sync, a stale track copy, and the outbox rows with
 * their status, error and next try. Servers no longer configured that
 * received the note are named. A note lists its tracks with their own
 * places. « Fermer » calls onClose.
 */
export class DataWhereDialogComponent extends EnhancedComponent {
	static props = {
		target: Object,
		onClose: Function,
	};

	static template = xml`
    <div class="error-dialog-overlay data-where-dialog" role="presentation">
      <div
        class="error-dialog data-where-dialog__box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="data-where-dialog-title"
        t-on-click.stop=""
      >
        <h2 id="data-where-dialog-title" class="data-where-dialog__title" t-esc="title"/>
        <div class="data-where-dialog__body">
          <p t-if="state.loading" class="data-where-dialog__line" t-esc="t('data_map.where.loading')"/>
          <p t-elif="state.failed" class="data-where-dialog__line data-where-dialog__line--error" t-esc="t('data_map.where.load_error')"/>
          <p t-elif="!where" class="data-where-dialog__line" t-esc="t('data_map.where.track_gone')"/>
          <t t-else="">
            <section class="data-where-dialog__section data-where-dialog__phone">
              <h3 class="data-where-dialog__server" t-esc="t('data_map.where.phone')"/>
              <t t-if="where.localOnly">
                <p class="data-where-dialog__line" t-esc="t('data_map.where.phone_only')"/>
                <p t-if="where.reason" class="data-where-dialog__line data-where-dialog__reason" t-esc="reasonText(where.reason)"/>
              </t>
              <p t-else="" class="data-where-dialog__line" t-esc="t('data_map.where.phone_also')"/>
            </section>

            <section t-foreach="where.places" t-as="place" t-key="place.configId" class="data-where-dialog__section data-where-dialog__place">
              <h3 class="data-where-dialog__server" t-esc="place.server"/>
              <p t-att-class="'data-where-dialog__state data-where-dialog__state--' + place.state" t-esc="stateText(place.state)"/>
              <ul t-if="recordLines(place).length" class="data-where-dialog__records">
                <li t-foreach="recordLines(place)" t-as="line" t-key="line_index" t-esc="line"/>
              </ul>
              <p t-if="place.error" class="data-where-dialog__line data-where-dialog__line--error" t-esc="place.error"/>
              <p t-if="place.lastSyncedAt" class="data-where-dialog__line" t-esc="lastSyncText(place.lastSyncedAt)"/>
              <p t-if="place.stale" class="data-where-dialog__line" t-esc="t('data_map.where.stale')"/>
              <ul t-if="place.ops.length" class="data-where-dialog__ops">
                <li t-foreach="place.ops" t-as="op" t-key="op.id" class="data-where-dialog__op">
                  <span class="data-where-dialog__op-line" t-esc="opLine(op)"/>
                  <span t-if="op.lastError" class="data-where-dialog__op-error" t-esc="op.lastError"/>
                  <span t-if="op.retryAt" class="data-where-dialog__op-retry" t-esc="retryText(op.retryAt)"/>
                </li>
              </ul>
            </section>

            <p t-foreach="removedServers" t-as="server" t-key="server" class="data-where-dialog__line data-where-dialog__removed"
               t-esc="t('data_map.where.removed_server', { server: server })"/>

            <section t-if="noteTracks.length" class="data-where-dialog__section data-where-dialog__tracks">
              <h3 class="data-where-dialog__server" t-esc="t('data_map.where.tracks')"/>
              <div t-foreach="noteTracks" t-as="tr" t-key="tr.entryId" class="data-where-dialog__track">
                <p class="data-where-dialog__track-name" t-esc="tr.name"/>
                <t t-if="tr.localOnly">
                  <p class="data-where-dialog__line" t-esc="t('data_map.where.phone_only')"/>
                  <p t-if="tr.reason" class="data-where-dialog__line data-where-dialog__reason" t-esc="reasonText(tr.reason)"/>
                </t>
                <ul t-else="" class="data-where-dialog__records">
                  <li t-foreach="tr.places" t-as="tp" t-key="tp.configId">
                    <t t-esc="trackPlaceLine(tp)"/>
                    <span t-if="tp.stale" class="data-where-dialog__stale" t-esc="' ' + t('data_map.where.stale')"/>
                  </li>
                </ul>
              </div>
            </section>

            <section t-if="state.deleteLines.length" class="data-where-dialog__section data-where-dialog__deletions">
              <h3 class="data-where-dialog__server" t-esc="t('data_map.where.deletions')"/>
              <ul class="data-where-dialog__records">
                <li t-foreach="state.deleteLines" t-as="line" t-key="line_index" t-esc="line"/>
              </ul>
            </section>
          </t>
        </div>
        <div class="error-dialog__actions">
          <button
            type="button"
            class="error-dialog__btn error-dialog__btn--close data-where-dialog__close"
            t-on-click.stop.prevent="close"
            t-esc="t('button.close')"
          />
        </div>
      </div>
    </div>
  `;

	setup() {
		this.state = useState<DataWhereState>({ loading: true, failed: false, note: null, track: null, deleteLines: [] });
		onMounted(() => { void this.load(); });
	}

	get target(): DataWhereTarget {
		return this.props.target;
	}

	/**
	 * Reads the snapshot and settles the state once. A stored note's
	 * deletion lines come from its preview, null when preview rejects; a
	 * note id no stored note has gets no preview and no lines. A track gets
	 * trackDeleteLines, or nothing when no note holds it any more.
	 */
	async load(): Promise<void> {
		try {
			const input = await loadDataMapInput(this.databaseService);
			const target = this.target;
			if (target.kind === "track") {
				const track = trackWhere(input, target.entryId);
				this.state.track = track;
				this.state.deleteLines = track ? trackDeleteLines(track) : [];
			} else {
				const where = noteWhere(input, target.noteId);
				this.state.note = where;
				const stored = input.notes.find((n) => n.id === target.noteId);
				if (stored) {
					let preview: RemoteDeletion[] | null = null;
					try {
						preview = await this.syncService.remoteDelete.preview(stored);
					} catch (e) {
						console.warn("[data_where] what Odoo holds of the note not read:", e);
					}
					this.state.deleteLines = noteDeleteLines(where, preview);
				}
			}
		} catch (e) {
			console.warn("[data_where] data map load failed:", e);
			this.state.note = null;
			this.state.track = null;
			this.state.deleteLines = [];
			this.state.failed = true;
		}
		this.state.loading = false;
	}

	close(): void {
		this.props.onClose();
	}

	get title(): string {
		return t(this.target.kind === "track" ? "data_map.where.title_track" : "data_map.where.title_note");
	}

	/** The note or the track the body describes, or null before the load or when the track is gone. */
	get where(): NoteWhere | TrackWhere | null {
		return (this.state.note as NoteWhere | null) ?? (this.state.track as TrackWhere | null);
	}

	get removedServers(): string[] {
		return (this.state.note as NoteWhere | null)?.removedServers ?? [];
	}

	get noteTracks(): TrackWhere[] {
		return (this.state.note as NoteWhere | null)?.tracks ?? [];
	}

	reasonText(reason: LocalReason): string {
		return t(`data_map.where.reason.${reason}`);
	}

	stateText(state: PlaceState): string {
		return t(`data_map.where.state.${state}`);
	}

	/**
	 * The records of a place, one line each: a note's links, named
	 * (« la tâche #41 « Tournée » ») and marked when Odoo deleted or
	 * dismissed them; a track's copy, as its geo.track.
	 */
	recordLines(place: NotePlace | TrackPlace): string[] {
		if ("records" in place) return place.records.map((r) => this.recordLine(r));
		return place.remoteId !== null ? [recordName(t, GEO_TRACK_MODEL, place.remoteId)] : [];
	}

	private recordLine(r: RecordView): string {
		const record = recordName(t, r.model, r.resId);
		let line = r.name ? t("data_map.where.record_named", { record, name: r.name }) : record;
		if (r.remoteState === "deleted" || r.remoteState === "dismissed") {
			line += ` — ${t("data_map.where.record_deleted")}`;
		}
		return line;
	}

	/** A track's place in the note's track list: its server and state. */
	trackPlaceLine(place: TrackPlace): string {
		return t("data_map.where.track_place", { server: place.server, state: this.stateText(place.state) });
	}

	/** An outbox row: what it does, then its status; a kind with no label shows as it is stored. */
	opLine(op: OpView): string {
		const key = `data_map.op.${op.kind}`;
		const label = t(key);
		return t("data_map.where.op_line", {
			op: label === key ? op.kind : label,
			status: t(`data_map.op_status.${op.status}`),
		});
	}

	lastSyncText(at: string): string {
		return t("data_map.where.last_sync", { when: relativeTime(at, getCurrentLocale()) ?? at });
	}

	retryText(at: string): string {
		return t("data_map.where.retry", { when: timeAhead(at, getCurrentLocale()) ?? at });
	}
}
