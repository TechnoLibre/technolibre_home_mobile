import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale, t } from "../../../i18n";
import {
	LocalReason, NotePlace, NoteWhere, OpView, PlaceState, RecordView, TrackPlace, TrackWhere,
	loadDataMapInput, noteWhere, trackWhere,
} from "../../../services/dataMap";
import { CoalescedRead, watchDataMapSignals } from "../../../services/dataMapRefresh";
import { GEO_TRACK_MODEL } from "../../../services/map/trackOdoo";
import { trackErrorText } from "../../../services/map/trackSync";
import type { RemoteDeletion } from "../../../services/noteRemoteDelete";
import { CardActions, cardActionsAvailable } from "../../../plugins/cardActionsPlugin";
import type { Application } from "../../../models/application";
import { syncConfigIdFor } from "../../../models/syncConfig";
import { RecordInApp, openRecordInApp, recordUrl } from "../../../utils/openRecordInApp";
import { recordName } from "../../../utils/syncLabels";
import { relativeTime } from "../../../utils/relativeTime";
import { deletionLines } from "../../note_list/delete_dialog/note_delete_dialog_component";

/** What the inspector is open on: a note, or a GPS track entry of a note. */
export type DataWhereTarget = { kind: "note"; noteId: string } | { kind: "track"; entryId: string };

export interface DataWhereState {
	/** The first read has not landed: only the loading line and « Fermer » show. */
	loading: boolean;
	/** The snapshot could not be read. */
	failed: boolean;
	note: NoteWhere | null;
	track: TrackWhere | null;
	/** What each deletion would do; [] for a note not stored yet. */
	deleteLines: string[];
	/** A stored note, or a track some note holds: only then do the → buttons lead somewhere. */
	stored: boolean;
	/** Why the last ↗ did not open; "" when none. */
	openError: string;
}

/** A page of the app the inspector leads to (→). */
export interface PageLink {
	url: string;
	label: string;
}

/**
 * An Odoo record the inspector opens in the app's web view (🔑) or in the
 * browser (↗). ariaLabel names the server and the browser, inAppAriaLabel
 * the server and the automatic login; configId, model and resId find the
 * application whose login opens it in the app (recordInAppOf).
 */
export interface OdooLink {
	url: string;
	label: string;
	ariaLabel: string;
	inAppAriaLabel: string;
	configId: string;
	model: string;
	resId: number;
}

/** The note page of the router (/note/:id). */
export function noteUrl(noteId: string): string {
	return `/note/${encodeURIComponent(noteId)}`;
}

/** The map centred on one track (/map/track/:entryId, MapComponent.routeEntryId). */
export function trackMapUrl(entryId: string): string {
	return `/map/track/${encodeURIComponent(entryId)}`;
}

/** The notes list, scrolled to the note and highlighting it (NoteListComponent reads ?highlight=). */
export function notesListUrl(noteId: string): string {
	return `/notes?highlight=${encodeURIComponent(noteId)}`;
}

/**
 * The pages of the app that show `where`, in the order of the buttons. A
 * note: its page, one map button per track (named after the track), then
 * the list. A track: its note's page, the map, then the list. A link
 * whose path (query dropped) is `currentPath` is left out, since that page
 * is already shown. Nothing for a note not stored yet (no page holds it)
 * or a track no note holds any more (`where` null).
 */
export function pageLinksOf(where: NoteWhere | TrackWhere | null, stored: boolean, currentPath: string): PageLink[] {
	if (!where || !stored) return [];
	let links: PageLink[];
	if ("entryId" in where) {
		links = [
			{ url: noteUrl(where.noteId), label: t("data_map.where.go_note") },
			{ url: trackMapUrl(where.entryId), label: t("data_map.where.go_map") },
			{ url: notesListUrl(where.noteId), label: t("data_map.where.go_list") },
		];
	} else {
		links = [
			{ url: noteUrl(where.noteId), label: t("data_map.where.go_note") },
			...where.tracks.map((tr) => ({
				url: trackMapUrl(tr.entryId),
				label: t("data_map.where.go_map_named", { name: tr.name }),
			})),
			{ url: notesListUrl(where.noteId), label: t("data_map.where.go_list") },
		];
	}
	return links.filter((l) => l.url.split("?")[0] !== currentPath);
}

/**
 * The Odoo records of one server place to open in the app (🔑) or in the
 * browser (↗). A note
 * place gives one link per record it created that Odoo still holds
 * (kind "create", remoteState "ok"); an activity or a message is not a
 * form the user opens, and a deleted, dismissed or done record would open
 * an error page. A track place gives its geo.track when Odoo holds a copy.
 * The server URL is the part of the place's configId before the first
 * « | » (url|username|database), so no table is read; places exist only
 * for live servers, so a removed server never gets a link.
 */
export function odooLinksOf(place: NotePlace | TrackPlace): OdooLink[] {
	const appUrl = place.configId.split("|")[0];
	const targets: Array<{ model: string; resId: number }> = "records" in place
		? place.records.filter((r) => r.kind === "create" && r.remoteState === "ok")
		: place.remoteId !== null ? [{ model: GEO_TRACK_MODEL, resId: place.remoteId }] : [];
	return targets.map(({ model, resId }) => {
		const record = recordName(t, model, resId);
		return {
			url: recordUrl(appUrl, model, resId),
			label: t("data_map.where.go_odoo", { record }),
			ariaLabel: t("data_map.where.go_odoo_aria", { record, server: place.server }),
			inAppAriaLabel: t("data_map.where.open_in_app_aria", { record, server: place.server }),
			configId: place.configId, model, resId,
		};
	});
}

/**
 * The record of `link` to open in the app's web view, with the login of the
 * application whose sync config (syncConfigIdFor of its url, username and
 * database) is the link's configId; the first such application wins. Null
 * when none of `apps` has that config. An application that kept no
 * password still gets a target: the web view then stops on Odoo's login
 * page.
 */
export function recordInAppOf(link: OdooLink, apps: Application[]): RecordInApp | null {
	const app = apps.find((a) => syncConfigIdFor(a.url, a.username, a.database) === link.configId);
	if (!app) return null;
	return {
		label: link.label, appUrl: app.url, username: app.username, password: app.password,
		model: link.model, resId: link.resId,
	};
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
 * screen. It reads the snapshot of the local tables (loadDataMapInput: no
 * network call, no write) and asks noteWhere or trackWhere where the
 * target lives: on mount, then again on each signal of watchDataMapSignals
 * (end of a sync, notes reloaded, a note pulled, the app back in the
 * foreground, a network change) until it unmounts, the signals that arrive
 * during a read folded into one more read (CoalescedRead). Only the first
 * read shows the loading line: a reread keeps the body shown until its
 * result lands, then replaces it in one go. For a stored note it also reads what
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
 *
 * At the top of the body, → buttons lead to the pages of the app that
 * show the data (pageLinksOf): the note, each of its tracks on the map,
 * the notes list with the note highlighted; the button to the page
 * already shown is left out. A → button calls onClose first, then
 * navigates, so the dialog never stays over the new page. Each server
 * block, and each track place of the note's track list, has one row per
 * Odoo record it still holds (odooLinksOf): the record's label, then
 * « Ouvrir dans l'appli 🔑 » and a small ↗. 🔑 opens the record in the
 * app's web view with the login of the matching application
 * (recordInAppOf, openRecordInApp) and leaves the dialog open, since the
 * web view lies over the app; it shows only when an application of this
 * phone has the place's sync config, read with the snapshot. ↗ opens the
 * record outside the app: CardActions.openUrl on Android, window.open
 * elsewhere. A button that fails shows one error line above « Fermer ».
 */
export class DataWhereDialogComponent extends EnhancedComponent {
	private reader!: CoalescedRead;
	/** The applications of this phone, read with each snapshot; held outside the state, as they carry passwords. */
	private apps: Application[] = [];
	private stopSignals: (() => void) | null = null;
	private destroyed = false;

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
            <nav t-if="pageLinks.length" class="data-where-dialog__go" t-att-aria-label="t('data_map.where.go_title')">
              <button
                t-foreach="pageLinks" t-as="link" t-key="link.url"
                type="button"
                class="data-where-dialog__go-btn"
                t-on-click.stop.prevent="() => this.go(link.url)"
              >
                <span t-esc="link.label"/>
                <span aria-hidden="true">→</span>
              </button>
            </nav>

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
              <div t-if="odooLinks(place).length" class="data-where-dialog__odoo">
                <div t-foreach="odooLinks(place)" t-as="link" t-key="link.url" class="data-where-dialog__odoo-row">
                  <span class="data-where-dialog__odoo-label" t-esc="link.label"/>
                  <div class="data-where-dialog__odoo-btns">
                    <button
                      t-if="canOpenInApp(link)"
                      type="button"
                      class="data-where-dialog__go-btn data-where-dialog__in-app"
                      t-att-aria-label="link.inAppAriaLabel"
                      t-on-click.stop.prevent="() => this.openInApp(link)"
                    >
                      <span t-esc="t('data_map.where.open_in_app')"/>
                      <span aria-hidden="true">🔑</span>
                    </button>
                    <button
                      type="button"
                      class="data-where-dialog__go-btn data-where-dialog__external"
                      t-att-aria-label="link.ariaLabel"
                      t-on-click.stop.prevent="() => this.openOdoo(link.url)"
                    ><span aria-hidden="true">↗</span></button>
                  </div>
                </div>
              </div>
              <p t-if="place.error" class="data-where-dialog__line data-where-dialog__line--error" t-esc="place.error"/>
              <p t-if="place.lastSyncedAt" class="data-where-dialog__line" t-esc="lastSyncText(place.lastSyncedAt)"/>
              <p t-if="place.stale" class="data-where-dialog__line" t-esc="t('data_map.where.stale')"/>
              <ul t-if="place.ops.length" class="data-where-dialog__ops">
                <li t-foreach="place.ops" t-as="op" t-key="op.id" class="data-where-dialog__op">
                  <span class="data-where-dialog__op-line" t-esc="opLine(op)"/>
                  <span t-if="op.lastError" class="data-where-dialog__op-error" t-esc="opError(op.lastError)"/>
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
                    <div t-if="odooLinks(tp).length" class="data-where-dialog__odoo">
                      <div t-foreach="odooLinks(tp)" t-as="link" t-key="link.url" class="data-where-dialog__odoo-row">
                        <span class="data-where-dialog__odoo-label" t-esc="link.label"/>
                        <div class="data-where-dialog__odoo-btns">
                          <button
                            t-if="canOpenInApp(link)"
                            type="button"
                            class="data-where-dialog__go-btn data-where-dialog__in-app"
                            t-att-aria-label="link.inAppAriaLabel"
                            t-on-click.stop.prevent="() => this.openInApp(link)"
                          >
                            <span t-esc="t('data_map.where.open_in_app')"/>
                            <span aria-hidden="true">🔑</span>
                          </button>
                          <button
                            type="button"
                            class="data-where-dialog__go-btn data-where-dialog__external"
                            t-att-aria-label="link.ariaLabel"
                            t-on-click.stop.prevent="() => this.openOdoo(link.url)"
                          ><span aria-hidden="true">↗</span></button>
                        </div>
                      </div>
                    </div>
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
        <p t-if="state.openError" class="data-where-dialog__line data-where-dialog__line--error data-where-dialog__open-error" t-esc="state.openError"/>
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
		this.state = useState<DataWhereState>({
			loading: true, failed: false, note: null, track: null, deleteLines: [], stored: false, openError: "",
		});
		this.reader = new CoalescedRead(() => this.load());
		onMounted(() => {
			void this.reader.run();
			this.stopSignals = watchDataMapSignals(this.eventBus, () => { void this.reader.run(); });
		});
		onWillUnmount(() => {
			this.destroyed = true;
			this.stopSignals?.();
			this.stopSignals = null;
		});
	}

	get target(): DataWhereTarget {
		return this.props.target;
	}

	/**
	 * Reads the snapshot and writes the whole state at once when the read
	 * lands, so a reread never blanks what is shown. A stored note's
	 * deletion lines come from its preview, null when preview rejects; a
	 * note id no stored note has gets no preview and no lines. A track gets
	 * trackDeleteLines, or nothing when no note holds it any more. A read
	 * that succeeds clears failed; one that fails empties the body and sets
	 * failed. loading turns false when the first read lands and is never
	 * set again. The applications of this phone are read with the
	 * snapshot (none when that read fails: no 🔑 button) and land with
	 * the state. A read that lands after the dialog unmounted writes
	 * nothing.
	 */
	async load(): Promise<void> {
		let note: NoteWhere | null = null;
		let track: TrackWhere | null = null;
		let deleteLines: string[] = [];
		let stored = false;
		let failed = false;
		let apps: Application[] = [];
		try {
			const input = await loadDataMapInput(this.databaseService);
			try {
				apps = await this.appService.getApps();
			} catch (e) {
				console.warn("[data_where] applications not read, no in-app button:", e);
			}
			const target = this.target;
			if (target.kind === "track") {
				track = trackWhere(input, target.entryId);
				stored = track !== null;
				deleteLines = track ? trackDeleteLines(track) : [];
			} else {
				note = noteWhere(input, target.noteId);
				const storedNote = input.notes.find((n) => n.id === target.noteId);
				stored = storedNote !== undefined;
				if (storedNote) {
					let preview: RemoteDeletion[] | null = null;
					try {
						preview = await this.syncService.remoteDelete.preview(storedNote);
					} catch (e) {
						console.warn("[data_where] what Odoo holds of the note not read:", e);
					}
					deleteLines = noteDeleteLines(note, preview);
				}
			}
		} catch (e) {
			if (!this.destroyed) console.warn("[data_where] data map load failed:", e);
			note = null;
			track = null;
			deleteLines = [];
			stored = false;
			failed = true;
		}
		if (this.destroyed) return;
		this.apps = apps;
		Object.assign(this.state, { note, track, deleteLines, stored, failed });
		if (this.state.loading) this.state.loading = false;
	}

	close(): void {
		this.props.onClose();
	}

	/** The → buttons of the body: pageLinksOf on the page the router shows. */
	get pageLinks(): PageLink[] {
		return pageLinksOf(this.where, this.state.stored, window.location.pathname);
	}

	odooLinks(place: NotePlace | TrackPlace): OdooLink[] {
		return odooLinksOf(place);
	}

	/** Whether an application of this phone can open `link` in the app (the 🔑 button shows). */
	canOpenInApp(link: OdooLink): boolean {
		return recordInAppOf(link, this.apps) !== null;
	}

	/**
	 * Opens `link` in the app's web view with the login of its application
	 * (openRecordInApp: same http policy, login script bound to the
	 * server's origin). The dialog stays open under the web view. Nothing
	 * happens when no application matches any more; a failure sets
	 * openError to card.link.failed, each try clearing the previous error.
	 */
	async openInApp(link: OdooLink): Promise<void> {
		const target = recordInAppOf(link, this.apps);
		if (!target) return;
		this.state.openError = "";
		try {
			await openRecordInApp(target);
		} catch (e) {
			console.warn("[data_where] Odoo record not opened in the app:", e);
			this.state.openError = t("card.link.failed");
		}
	}

	/** Closes the dialog, then asks the router for `url`: the dialog never outlives the page it was opened on. */
	go(url: string): void {
		this.props.onClose();
		this.navigate(url);
	}

	/**
	 * Opens an Odoo record's URL outside the app: CardActions.openUrl where
	 * the native plugin exists (Android), window.open elsewhere. A failure
	 * sets openError to card.link.no_app when no app handles the URL,
	 * card.link.failed otherwise; each try clears the previous error first.
	 */
	async openOdoo(url: string): Promise<void> {
		this.state.openError = "";
		try {
			if (cardActionsAvailable()) {
				await CardActions.openUrl({ url });
			} else {
				window.open(url, "_blank", "noopener");
			}
		} catch (e) {
			if ((e as { code?: unknown } | null)?.code === "no_app") {
				this.state.openError = t("card.link.no_app");
			} else {
				console.warn("[data_where] Odoo record not opened:", e);
				this.state.openError = t("card.link.failed");
			}
		}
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

	/** An outbox row's last error as the user reads it (trackErrorText). */
	opError(error: string): string {
		return trackErrorText(error);
	}
}
