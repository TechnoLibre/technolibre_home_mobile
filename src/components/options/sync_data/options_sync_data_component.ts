import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { DataMap, DeletionView, PlaceState, buildDataMap, loadDataMapInput } from "../../../services/dataMap";
import { GEO_TRACK_MODEL } from "../../../services/map/trackOdoo";
import { NoteEntryTrackParams } from "../../../models/note";
import { recordName } from "../../../utils/syncLabels";
import { CoalescedRead, watchDataMapSignals } from "../../../services/dataMapRefresh";
import { DataWhereDialogComponent, DataWhereTarget } from "./data_where_dialog_component";
import { SyncHistoryComponent } from "../../sync_history/sync_history_component";

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

/**
 * The actions the guide explains, in display order. Each id names the pair
 * `data_map.action.<id>.title` / `data_map.action.<id>.text` of the
 * dictionaries.
 */
export const GUIDE_ACTIONS = [
	"sync",
	"offline",
	"blocked",
	"delete_everywhere",
	"forget",
	"delete_track",
	"upload_off",
	"no_server",
] as const;

export type GuideAction = (typeof GUIDE_ACTIONS)[number];

/** The rows of a server group, in display order; each names `data_map.state.<row>`. */
export const STATE_ROWS = ["notes", "tasks", "tracks"] as const;
/** The counts of a row, in display order; each names `data_map.count.<bucket>`. */
export const STATE_BUCKETS: readonly PlaceState[] = ["synced", "pending", "error"];
/** The configId of the phone group in a list key. */
export const LOCAL_GROUP = "local";

export type ListGroup = "notes" | "tasks" | "tracks" | "deletions";

/** The hour and minute of `at` (ms since the epoch) in `locale`'s format: « 14:05 », "2:05 PM". */
export function clockTime(at: number, locale: string): string {
	return new Date(at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

export interface SyncDataState {
	map: DataMap | null;
	failed: boolean;
	/** When the last read that succeeded landed (ms since the epoch); null before it. */
	updatedAt: number | null;
	/** The key of the one list shown open, or null. */
	open: string | null;
	/** Note id → its title (« Sans titre » when empty); track entry id → its name, else its note's. */
	labels: Record<string, string>;
	/** What the inspector of where the data lives is open on; null while it is closed. */
	whereTarget: DataWhereTarget | null;
}

export interface ListItem {
	id: string;
	label: string;
}

/**
 * Guide page « Où sont mes données ? », route `/options/sync_data`.
 *
 * It renders static text only: an introduction, a diagram in plain HTML
 * where the phone, the outbox and the Odoo servers are three boxes joined by
 * arrows hidden from assistive technologies (the order of the boxes already
 * reads as the path), the two notes on what lives on one side only, then one
 * definition list whose `<dt>` is an action's title and `<dd>` its effect on
 * where the data lives.
 *
 * Below the guide, « État actuel » shows a read-only snapshot of the local
 * tables (loadDataMapInput then buildDataMap: no network call): per live
 * server, the notes, tasks and GPS tracks synced, pending or in error, and
 * the deletions it still has to run; then what lives on this phone only.
 * The snapshot is read when the page opens, then again on each signal of
 * watchDataMapSignals (end of a sync, notes reloaded, a note pulled, the
 * app back in the foreground, a network change) until the page unmounts;
 * CoalescedRead folds the signals that arrive during a read into one more
 * read. A reread replaces the counts in place: the open list and the
 * inspector stay open, and a line under the title gives the time of the
 * last read that succeeded (« Mis à jour à 14:05 »).
 *
 * Each count above 0 is a button that opens the list of what it counts,
 * one list at a time; a count of 0 is plain text. An open list whose count
 * falls to 0 shows nothing and shows again if it refills. Each note or
 * track of an open list is a button that opens the inspector of where it
 * lives (DataWhereDialogComponent); a pending deletion is plain text: what
 * it deletes is already gone from this phone.
 *
 * Last, « Historique des synchros » lists every row of sync_history,
 * filterable by note, server and kind (SyncHistoryComponent without
 * noteId); it reads the phone only, so it shows offline and without server.
 */
export class OptionsSyncDataComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-sync-data-component">
      <HeadingComponent title="t('heading.sync_data')" breadcrumbs="breadcrumbs" />

      <div class="sync-data__body">
        <p class="sync-data__intro" t-esc="t('data_map.intro')" />

        <div class="sync-data__diagram">
          <div class="sync-data__path">
            <div class="sync-data__box sync-data__box--phone" t-esc="t('data_map.diagram.phone')" />
            <span class="sync-data__arrow" aria-hidden="true">→</span>
            <div class="sync-data__box sync-data__box--queue" t-esc="t('data_map.diagram.queue')" />
            <span class="sync-data__arrow" aria-hidden="true">→</span>
            <div class="sync-data__box sync-data__box--odoo" t-esc="t('data_map.diagram.odoo')" />
          </div>
          <p class="sync-data__note sync-data__note--phone-only" t-esc="t('data_map.diagram.phone_only')" />
          <p class="sync-data__note sync-data__note--odoo-only" t-esc="t('data_map.diagram.odoo_only')" />
        </div>

        <dl class="sync-data__actions">
          <t t-foreach="actions" t-as="id" t-key="id">
            <dt class="sync-data__action-title" t-esc="t('data_map.action.' + id + '.title')" />
            <dd class="sync-data__action-text" t-esc="t('data_map.action.' + id + '.text')" />
          </t>
        </dl>

        <section class="sync-data__state">
          <h2 class="sync-data__state-title" t-esc="t('data_map.state.title')" />
          <p t-if="state.map and state.updatedAt" class="sync-data__updated" t-esc="updatedText" />
          <p t-if="state.failed" class="sync-data__state-line sync-data__state-line--error" t-esc="t('data_map.state.load_error')" />
          <t t-elif="state.map">
            <p t-if="!state.map.trackUploadEnabled" class="sync-data__state-line" t-esc="t('data_map.state.upload_off')" />
            <p t-if="!state.map.servers.length" class="sync-data__state-line" t-esc="t('data_map.state.no_server')" />

            <div t-foreach="state.map.servers" t-as="srv" t-key="srv.configId" class="sync-data__group">
              <h3 class="sync-data__group-title" t-esc="srv.server" />
              <t t-foreach="rows" t-as="row" t-key="row">
                <div class="sync-data__row">
                  <span class="sync-data__row-label" t-esc="t('data_map.state.' + row)" />
                  <span class="sync-data__counts">
                    <t t-foreach="buckets" t-as="bucket" t-key="bucket">
                      <button t-if="srv[row][bucket].length" type="button"
                        t-att-class="'sync-data__count sync-data__count--' + bucket"
                        t-att-aria-expanded="state.open === listKey(srv.configId, row, bucket) ? 'true' : 'false'"
                        t-on-click="() => this.toggle(this.listKey(srv.configId, row, bucket))"
                        t-esc="t('data_map.count.' + bucket, { count: srv[row][bucket].length })" />
                      <span t-else="" class="sync-data__count sync-data__count--zero"
                        t-esc="t('data_map.count.' + bucket, { count: 0 })" />
                    </t>
                  </span>
                </div>
                <t t-foreach="buckets" t-as="bucket" t-key="bucket">
                  <ul t-if="state.open === listKey(srv.configId, row, bucket) and items(state.open).length" class="sync-data__list">
                    <li t-foreach="items(state.open)" t-as="item" t-key="item.id">
                      <button type="button" class="sync-data__item" t-on-click="() => this.openItem(row, item.id)"
                        t-esc="item.label" />
                    </li>
                  </ul>
                </t>
              </t>
              <t t-if="srv.deletions.length">
                <button type="button" class="sync-data__count sync-data__count--deletions"
                  t-att-aria-expanded="state.open === listKey(srv.configId, 'deletions', 'all') ? 'true' : 'false'"
                  t-on-click="() => this.toggle(this.listKey(srv.configId, 'deletions', 'all'))"
                  t-esc="t('data_map.state.deletions', { count: srv.deletions.length })" />
                <ul t-if="state.open === listKey(srv.configId, 'deletions', 'all') and items(state.open).length" class="sync-data__list">
                  <li t-foreach="items(state.open)" t-as="item" t-key="item.id" t-esc="item.label" />
                </ul>
              </t>
            </div>

            <div class="sync-data__group sync-data__group--local">
              <h3 class="sync-data__group-title" t-esc="t('data_map.state.local')" />
              <t t-foreach="localRows" t-as="local" t-key="local.group">
                <div class="sync-data__row">
                  <button t-if="local.ids.length" type="button" class="sync-data__count"
                    t-att-aria-expanded="state.open === listKey('local', local.group, 'all') ? 'true' : 'false'"
                    t-on-click="() => this.toggle(this.listKey('local', local.group, 'all'))"
                    t-esc="t(local.labelKey, { count: local.ids.length })" />
                  <span t-else="" class="sync-data__count sync-data__count--zero"
                    t-esc="t(local.labelKey, { count: 0 })" />
                </div>
                <ul t-if="state.open === listKey('local', local.group, 'all') and items(state.open).length" class="sync-data__list">
                  <li t-foreach="items(state.open)" t-as="item" t-key="item.id">
                    <button type="button" class="sync-data__item" t-on-click="() => this.openItem(local.group, item.id)"
                      t-esc="item.label" />
                  </li>
                </ul>
              </t>
            </div>
          </t>
        </section>

        <section class="sync-data__history" aria-labelledby="sync-data-history-title">
          <h2 id="sync-data-history-title" class="sync-data__state-title" t-esc="t('sync_history.title_all')" />
          <SyncHistoryComponent />
        </section>
      </div>
      <DataWhereDialogComponent t-if="state.whereTarget" target="state.whereTarget" onClose.bind="closeWhere" />
    </div>
  `;

	static components = { DataWhereDialogComponent, HeadingComponent, SyncHistoryComponent };

	private reader!: CoalescedRead;
	private stopSignals: (() => void) | null = null;
	private destroyed = false;

	setup() {
		this.state = useState<SyncDataState>({
			map: null, failed: false, updatedAt: null, open: null, labels: {}, whereTarget: null,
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

	/**
	 * Reads the local tables and builds the map and the labels its lists
	 * show, then stamps updatedAt. Any failure leaves map null and sets
	 * failed, so the page shows the error line instead of counts. A read
	 * that lands after the page unmounted writes nothing.
	 */
	async load(): Promise<void> {
		try {
			const input = await loadDataMapInput(this.databaseService);
			if (this.destroyed) return;
			const labels: Record<string, string> = {};
			for (const n of input.notes) {
				const title = n.title || this.t("label.untitled");
				labels[n.id] = title;
				for (const e of n.entries) {
					if (e.type === "track") labels[e.id] = (e.params as NoteEntryTrackParams).name || title;
				}
			}
			this.state.labels = labels;
			this.state.map = buildDataMap(input);
			this.state.failed = false;
			this.state.updatedAt = Date.now();
		} catch (e) {
			if (this.destroyed) return;
			console.warn("[sync_data] data map load failed", e);
			this.state.map = null;
			this.state.failed = true;
		}
	}

	/** The key of one list: `<configId>|<group>|<bucket>`; the phone group uses configId "local". */
	listKey(configId: string, group: ListGroup, bucket: PlaceState | "all"): string {
		return `${configId}|${group}|${bucket}`;
	}

	/** Opens the list of key, closing any other; the open one closes. */
	toggle(key: string): void {
		this.state.open = this.state.open === key ? null : key;
	}

	/**
	 * Opens the inspector on one entry of an open list. group is the one in
	 * the list's key: notes and tasks hold note ids, tracks hold track entry
	 * ids.
	 */
	openItem(group: "notes" | "tasks" | "tracks", id: string): void {
		this.state.whereTarget = group === "tracks" ? { kind: "track", entryId: id } : { kind: "note", noteId: id };
	}

	closeWhere(): void {
		this.state.whereTarget = null;
	}

	/**
	 * The entries of one list, labelled for display. A configId holds "|"
	 * itself, so the key is read from its end. Notes and tasks both hold
	 * note ids; deletions are labelled by their record.
	 */
	items(key: string): ListItem[] {
		const map = this.state.map as DataMap | null;
		if (!map) return [];
		const parts = key.split("|");
		const bucket = parts.pop() as PlaceState | "all";
		const group = parts.pop() as ListGroup;
		const configId = parts.join("|");
		const named = (ids: string[]): ListItem[] => ids.map((id) => ({ id, label: this.state.labels[id] ?? "" }));
		if (configId === LOCAL_GROUP) {
			if (group === "notes") return named(map.localNotes);
			if (group === "tracks") return named(map.localTracks);
			return [];
		}
		const server = map.servers.find((s) => s.configId === configId);
		if (!server) return [];
		if (group === "deletions") return server.deletions.map((d) => ({ id: d.op.id, label: this.deletionLabel(d) }));
		if (bucket === "all") return [];
		return named(server[group][bucket]);
	}

	/**
	 * A pending deletion named by its record (« la tâche #41 »); with no id
	 * yet, the record is found by marker when the row runs, so it reads as
	 * the one being created.
	 */
	private deletionLabel(d: DeletionView): string {
		if (d.resId !== null) return recordName(this.t, d.model, d.resId);
		if (d.model === "crm.lead") return this.t("note.delete.lead_pending");
		if (d.model === GEO_TRACK_MODEL) return this.t("data_map.state.track_unknown");
		return this.t("note.delete.task_pending");
	}

	get rows(): readonly string[] {
		return STATE_ROWS;
	}

	get buckets(): readonly PlaceState[] {
		return STATE_BUCKETS;
	}

	/** The two counts of the phone group, in display order. */
	get localRows(): Array<{ group: ListGroup; labelKey: string; ids: string[] }> {
		const map = this.state.map as DataMap | null;
		return [
			{ group: "notes", labelKey: "data_map.state.local_notes", ids: map?.localNotes ?? [] },
			{ group: "tracks", labelKey: "data_map.state.local_tracks", ids: map?.localTracks ?? [] },
		];
	}

	/** « Mis à jour à 14:05 »: the time of the last read that succeeded. */
	get updatedText(): string {
		return this.t("data_map.state.updated_at", { time: clockTime(this.state.updatedAt, getCurrentLocale()) });
	}

	get breadcrumbs() {
		return BREADCRUMBS;
	}

	get actions(): readonly GuideAction[] {
		return GUIDE_ACTIONS;
	}
}
