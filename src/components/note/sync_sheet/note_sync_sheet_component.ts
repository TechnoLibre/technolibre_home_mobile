import { onMounted, onWillStart, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { getCurrentLocale, t } from "../../../i18n";
import type { Application } from "../../../models/application";
import { syncConfigIdFor } from "../../../models/syncConfig";
import { CardActions, cardActionsAvailable } from "../../../plugins/cardActionsPlugin";
import type { NoteSyncStop } from "../../../services/databaseService";
import { loadDataMapInput } from "../../../services/dataMap";
import { noteSyncServers, odooRecordWebUrl } from "../../../services/noteSyncSheet";
import type { NoteSyncRecord, NoteSyncServer, NoteSyncState } from "../../../services/noteSyncSheet";
import { credentialsOf, isServerUnreachable } from "../../../services/odoo/odooRpcClient";
import type { TrackHold } from "../../../services/map/trackOdoo";
import { BackEntry } from "../../chat/chatBackEntry";
import { SheetFocus } from "../../chat/chatSheetFocus";
import { ActionSheetComponent } from "../../action_sheet/action_sheet_component";
import type { SheetGroup } from "../../action_sheet/action_sheet_component";
import { SyncHistoryComponent } from "../../sync_history/sync_history_component";
import { NoteConflictSheetComponent, sendResolved } from "../conflict_sheet/note_conflict_sheet_component";

/** The dot tone of each state, as .action-sheet__dot--<tone> draws it. */
const TONE: Record<NoteSyncState, string> = { synced: "ok", pending: "pending", conflict: "error", error: "error" };

/** The keep / remove choice of « Ne plus synchroniser ». */
const STOP_GROUPS = (): SheetGroup[] => [{
    title: null,
    actions: [
        { id: "keep", label: t("note_sync.keep"), icon: "📌" },
        { id: "remove", label: t("note_sync.remove"), icon: "🗑", danger: true },
    ],
}];

/** The date and time of an ISO date in the app's locale. */
function when(iso: string): string {
    return new Date(iso).toLocaleString(getCurrentLocale(), { dateStyle: "medium", timeStyle: "short" });
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The « Synchro de cette note » sheet the ⋯ beside the note's ⟳ opens: a
 * panel at the bottom of the window drawn with the .action-sheet classes.
 *
 * On open it reads the local tables only: the note's servers and records
 * (noteSyncServers over loadDataMapInput), its stop (getNoteSyncStop) and
 * the applications, for each server's url and Odoo version. Per server:
 * its host and state; per record a row with a dot and the text of its own
 * state, its kind and name, its last sync, and « Odoo ↗ » while its link
 * is ok, which opens odooRecordWebUrl through CardActions.openUrl on
 * Android (the phone's browser) and window.open elsewhere.
 *
 * Actions: « Résoudre le conflit », while a server or record is in
 * conflict, as the « Résoudre » of a record's row and of a conflict row of
 * the history: with props.onResolve the host takes it (the note opens its
 * own conflict sheet) and this sheet closes; without, the conflict sheet
 * opens above this one (NoteConflictSheetComponent), and once it resolved,
 * sendResolved pushes the note to the servers it is pending on and tells
 * the open note, then onChanged and a new read; a refusal shows in the
 * status line. « Ramener depuis Odoo » runs pullNote on each server
 * holding an ok link and says what came of it in a status line: updated
 * from n records, the conflicts left to resolve, nothing new, or out of
 * reach when a server could not be reached and nothing changed. « Ne plus synchroniser » opens a keep /
 * remove choice (ActionSheetComponent); the choice runs stopNoteSync once
 * that sheet has closed, then Events.OUTBOX_QUEUED to flush what stop
 * queued. A stopped note shows the date of its stop and
 * « Synchroniser à nouveau » (resumeNoteSync, then Events.OUTBOX_QUEUED
 * to flush what resume queued) in place of both. Each write calls
 * onChanged and reads the sheet again. One action at a time.
 *
 * Under the actions, « Historique de cette note » shows the note's rows of
 * sync_history (SyncHistoryComponent with its noteId), which read again by
 * themselves after a sync or a pull. A restore made there leaves the note
 * pending: onRestored calls onChanged and reads the sheet again, so the
 * servers' state no longer says « Envoyée » under the restore's notice.
 *
 * The sheet closes over its own history entry (BackEntry "noteSyncSheet"):
 * Android's back, Escape, « Annuler » and a tap on the shade (when the
 * press started there) all end in onClose, once. The choice sheet opened
 * above it has an entry of its own, so a back closes that one first.
 */
export class NoteSyncSheetComponent extends EnhancedComponent {
    static components = { ActionSheetComponent, NoteConflictSheetComponent, SyncHistoryComponent };

    static props = {
        noteId: String,
        onClose: Function,
        onChanged: Function,
        /** Takes « Résoudre » over (see the class comment); this sheet then closes. */
        onResolve: { type: Function, optional: true },
    };

    static template = xml`
    <div class="chat-sheet chat-sheet--fixed note-sync-sheet" t-on-pointerdown.self="onShadeDown" t-on-click.self="onShade">
      <div class="chat-sheet__panel action-sheet__panel note-sync-sheet__panel" role="dialog" aria-modal="true" tabindex="-1"
           t-ref="panel" aria-labelledby="note-sync-sheet-title">
        <h2 id="note-sync-sheet-title" class="action-sheet__title" t-esc="t('note_sync.title')"/>
        <div t-if="state.servers.length" class="action-sheet__group" role="group" t-att-aria-label="t('note_sync.group_state')">
          <h3 class="action-sheet__group-title" t-esc="t('note_sync.group_state')"/>
          <t t-foreach="state.servers" t-as="server" t-key="server.configId">
            <p class="action-sheet__status note-sync-sheet__server">
              <span t-att-class="'action-sheet__dot action-sheet__dot--' + tone(server.state)" aria-hidden="true"/>
              <span class="note-sync-sheet__host" t-esc="server.server"/>
              <span class="action-sheet__status-detail" t-esc="stateText(server.state)"/>
            </p>
            <ul class="note-sync-sheet__records">
              <li t-foreach="server.records" t-as="record" t-key="record.model + '|' + record.resId"
                  class="note-sync-sheet__record">
                <span t-att-class="'action-sheet__dot action-sheet__dot--' + tone(record.state)" aria-hidden="true"/>
                <span class="note-sync-sheet__body">
                  <span class="note-sync-sheet__state" t-esc="stateText(record.state)"/>
                  <span class="note-sync-sheet__name" t-esc="recordTitle(record)"/>
                  <span class="action-sheet__hint" t-esc="lastSync(record)"/>
                </span>
                <button t-if="record.state === 'conflict'" type="button" class="note-sync-sheet__resolve"
                        t-att-disabled="state.busy" t-on-click="() => this.resolve()" t-esc="t('label.conflict_resolve')"/>
                <button t-if="record.open and appOf(server.configId)" type="button" class="note-sync-sheet__open"
                        t-att-aria-label="t('note_sync.open_record', { kind: record.kindLabel, id: record.resId })"
                        t-on-click="() => this.openRecord(server.configId, record)">Odoo ↗</button>
              </li>
            </ul>
          </t>
          <p class="action-sheet__hint note-sync-sheet__note" t-esc="t('note_sync.open_hint')"/>
        </div>
        <div class="action-sheet__group" role="group" t-att-aria-label="t('note_sync.group_actions')">
          <h3 class="action-sheet__group-title" t-esc="t('note_sync.group_actions')"/>
          <button t-if="hasConflict" type="button" class="action-sheet__item note-sync-sheet__action" data-id="resolve"
                  t-att-disabled="state.busy" t-on-click="() => this.resolve()">
            <span class="action-sheet__icon" aria-hidden="true">⇄</span>
            <span class="action-sheet__body">
              <span class="action-sheet__label" t-esc="t('note_sync.resolve')"/>
              <span class="action-sheet__hint" t-esc="t('note_sync.resolve_hint')"/>
            </span>
          </button>
          <t t-if="state.stop">
            <p class="action-sheet__status note-sync-sheet__stopped" t-esc="t('note_sync.stopped', { date: when(state.stop.at) })"/>
            <button type="button" class="action-sheet__item note-sync-sheet__action" data-id="resume"
                    t-att-disabled="state.busy" t-on-click="resume">
              <span class="action-sheet__icon" aria-hidden="true">⟳</span>
              <span class="action-sheet__body"><span class="action-sheet__label" t-esc="t('note_sync.resume')"/></span>
            </button>
          </t>
          <t t-else="">
            <button type="button" class="action-sheet__item note-sync-sheet__action" data-id="pull"
                    t-att-disabled="state.busy or !pullTargets().length" t-on-click="pull">
              <span class="action-sheet__icon" aria-hidden="true">⬇</span>
              <span class="action-sheet__body">
                <span class="action-sheet__label" t-esc="t('note_sync.pull')"/>
                <span class="action-sheet__hint" t-esc="t('note_sync.pull_hint')"/>
              </span>
            </button>
            <button type="button" class="action-sheet__item note-sync-sheet__action" data-id="stop"
                    t-att-disabled="state.busy" t-on-click="askStop">
              <span class="action-sheet__icon" aria-hidden="true">⏸</span>
              <span class="action-sheet__body">
                <span class="action-sheet__label" t-esc="t('note_sync.stop')"/>
                <span class="action-sheet__hint" t-esc="t('note_sync.stop_hint')"/>
              </span>
            </button>
          </t>
          <p class="note-sync-sheet__result" role="status" t-esc="state.result"/>
        </div>
        <div class="action-sheet__group note-sync-sheet__history" role="group" t-att-aria-label="t('sync_history.title_note')">
          <h3 class="action-sheet__group-title" t-esc="t('sync_history.title_note')"/>
          <SyncHistoryComponent noteId="props.noteId" onRestored.bind="onRestored" onResolve.bind="resolve"/>
        </div>
        <button type="button" class="action-sheet__cancel" t-on-click="() => this.close()" t-esc="t('button.cancel')"/>
      </div>
      <ActionSheetComponent t-if="state.stopChoice" title="t('note_sync.stop_title')" text="t('note_sync.stop_text')"
                            groups="stopGroups" onChoose.bind="onStopChoose" onClose.bind="onStopClose"/>
      <NoteConflictSheetComponent t-if="state.conflictSheet" noteId="props.noteId"
                                  onClose.bind="onConflictClose" onResolved.bind="onConflictResolved"/>
    </div>`;

    declare state: {
        servers: NoteSyncServer[];
        stop: NoteSyncStop | null;
        busy: boolean;
        result: string;
        stopChoice: boolean;
        conflictSheet: boolean;
    };
    readonly stopGroups = STOP_GROUPS();
    readonly when = when;
    private apps: Application[] = [];
    private panel = useRef("panel");
    private entry!: BackEntry;
    private focus = new SheetFocus();
    /** The press on the shade started there (not a tap that began on the panel). */
    private shadeDown = false;
    /** The keep / remove choice made, run once its sheet has closed. */
    private stopMode: TrackHold | null = null;
    private onKey = (ev: KeyboardEvent) => {
        // The sheets above handle their own Escape
        if (ev.key === "Escape" && !this.state.stopChoice && !this.state.conflictSheet) this.close();
    };

    setup() {
        this.state = useState({ servers: [], stop: null, busy: false, result: "", stopChoice: false, conflictSheet: false });
        this.entry = new BackEntry("noteSyncSheet", () => this.props.onClose());
        onWillStart(() => this.load());
        onMounted(() => {
            this.entry.open();
            document.addEventListener("keydown", this.onKey);
            this.focus.take(this.panel.el);
        });
        onWillUnmount(() => {
            document.removeEventListener("keydown", this.onKey);
            this.entry.dispose();
            this.focus.give(this.panel.el);
        });
    }

    /** Reads the note's servers, its stop and the applications again. */
    private async load(): Promise<void> {
        const [input, stop, apps] = await Promise.all([
            loadDataMapInput(this.databaseService),
            this.databaseService.getNoteSyncStop(this.props.noteId),
            this.appService.getApps(),
        ]);
        this.apps = apps;
        this.state.servers = noteSyncServers(input, this.props.noteId);
        this.state.stop = stop;
    }

    /** After a restore in the history: the host and the servers' state learn the note is pending. */
    async onRestored(): Promise<void> {
        try {
            this.props.onChanged();
            await this.load();
        } catch (e: unknown) {
            this.state.result = errorText(e);
        }
    }

    tone(state: NoteSyncState): string {
        return TONE[state];
    }

    stateText(state: NoteSyncState): string {
        return t("note_sync.state_" + state);
    }

    recordTitle(record: NoteSyncRecord): string {
        return `${record.kindLabel} · ${record.name ?? "#" + record.resId}`;
    }

    lastSync(record: NoteSyncRecord): string {
        return record.lastSyncedAt ? t("note_sync.last_sync", { date: when(record.lastSyncedAt) }) : t("note_sync.never");
    }

    /** The application behind a sync config id, or null when none is configured any more. */
    appOf(configId: string): Application | null {
        return this.apps.find((a) => syncConfigIdFor(a.url, a.username, a.database) === configId) ?? null;
    }

    /** A server or a record of the note is in conflict: « Résoudre » shows. */
    get hasConflict(): boolean {
        return this.state.servers.some((s) => s.state === "conflict" || s.records.some((r) => r.state === "conflict"));
    }

    /** « Résoudre »: handed to the host when it takes it, else the conflict sheet opens above. */
    resolve(): void {
        if (this.state.busy || this.state.conflictSheet) return;
        if (this.props.onResolve) {
            this.props.onResolve();
            this.close();
            return;
        }
        this.state.result = "";
        this.state.conflictSheet = true;
    }

    onConflictClose(): void {
        this.state.conflictSheet = false;
    }

    /** The conflict sheet resolved: the note is sent, the open note and this sheet read it again. */
    onConflictResolved(): Promise<void> {
        return this.run(async () => {
            this.state.result = "";
            // A refusal is said here, the sheet read again all the same: the server's state changed
            await sendResolved(this, this.props.noteId).catch((e: unknown) => { this.state.result = errorText(e); });
        }, true);
    }

    /** The servers where the note holds a record that is still in Odoo: what « Ramener » reads. */
    pullTargets(): string[] {
        return this.state.servers.filter((s) => s.records.some((r) => r.open) && this.appOf(s.configId)).map((s) => s.configId);
    }

    openRecord(configId: string, record: NoteSyncRecord): void {
        const app = this.appOf(configId);
        if (!app) return;
        const url = odooRecordWebUrl(app.url, record.model, record.resId, app.odooVersion);
        if (cardActionsAvailable()) {
            CardActions.openUrl({ url }).catch((e: unknown) => { this.state.result = errorText(e); });
        } else {
            window.open(url, "_blank");
        }
    }

    /** Runs `fn` as the one action under way, then tells the host and reads the sheet again. */
    private async run(fn: () => Promise<void>, changes: boolean): Promise<void> {
        if (this.state.busy) return;
        this.state.busy = true;
        try {
            await fn();
            if (changes) this.props.onChanged();
            await this.load();
        } catch (e: unknown) {
            this.state.result = errorText(e);
        } finally {
            this.state.busy = false;
        }
    }

    pull(): Promise<void> {
        return this.run(async () => {
            this.state.result = "";
            let changed = 0;
            let conflicts = 0;
            let unreachable = false;
            for (const configId of this.pullTargets()) {
                const app = this.appOf(configId)!;
                try {
                    const res = await this.syncService.pullNote(credentialsOf(app, app.database), this.props.noteId);
                    if (res.changed) changed += res.read;
                    conflicts += res.conflicts ?? 0;
                } catch (e: unknown) {
                    if (!isServerUnreachable(e)) throw e;
                    unreachable = true;
                }
            }
            const said: string[] = [];
            if (changed > 0) said.push(t("note_sync.pulled", { n: changed }));
            if (conflicts > 0) said.push(t(`note_sync.pull_conflict_${conflicts === 1 ? "one" : "other"}`, { count: conflicts }));
            if (said.length > 0) this.state.result = said.join(" · ");
            else this.state.result = unreachable ? t("note_sync.pull_offline") : t("note_sync.pull_nothing");
        }, true);
    }

    askStop(): void {
        if (this.state.busy) return;
        this.stopMode = null;
        this.state.result = "";
        this.state.stopChoice = true;
    }

    onStopChoose(id: string): void {
        this.stopMode = id === "remove" ? "remove" : "keep";
    }

    /**
     * The choice sheet has closed: removes it, then stops with the choice
     * made, if any, and fires Events.OUTBOX_QUEUED so the record.unlink rows
     * and track copy deletions that stop queued run now, not at the next
     * resume or reconnect.
     */
    onStopClose(): void {
        this.state.stopChoice = false;
        const mode = this.stopMode;
        this.stopMode = null;
        if (!mode) return;
        void this.run(async () => {
            await this.syncService.stopNoteSync(this.props.noteId, mode);
            this.eventBus.trigger(Events.OUTBOX_QUEUED, {});
        }, true);
    }

    resume(): Promise<void> {
        return this.run(async () => {
            this.state.result = "";
            await this.syncService.resumeNoteSync(this.props.noteId);
            this.eventBus.trigger(Events.OUTBOX_QUEUED, {});
        }, true);
    }

    onShadeDown(): void {
        this.shadeDown = true;
    }

    onShade(): void {
        if (this.shadeDown) this.close();
        this.shadeDown = false;
    }

    close(): void {
        this.entry.close();
    }
}
