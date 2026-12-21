import { Dialog } from "@capacitor/dialog";
import { onMounted, onWillStart, onWillUnmount, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { getCurrentLocale, t } from "../../i18n";
import { CoalescedRead, DATA_MAP_EVENTS } from "../../services/dataMapRefresh";
import { serverLabel } from "../../services/noteRemoteDelete";
import {
    canRestore, filterHistory, historyHeadline, historyLines, historySummary, restorePulled,
} from "../../services/syncHistory";
import type { SyncHistoryEntry, SyncHistoryFilter } from "../../services/syncHistory";
import { recordName } from "../../utils/syncLabels";
import { NoteConflictSheetComponent, sendResolved } from "../note/conflict_sheet/note_conflict_sheet_component";

type KindFilter = SyncHistoryFilter["kind"];

/** The kind filter's choices, in display order; each names `sync_history.kind_<kind>`. */
const KINDS: readonly KindFilter[] = ["all", "pulled", "pushed", "error"];

export interface HistoryOption {
    value: string;
    label: string;
}

interface SyncHistoryState {
    entries: SyncHistoryEntry[];
    /** Note id → its current title (« (Sans titre) » when empty), for the notes still stored. */
    titles: Record<string, string>;
    /** Tag id → its name. */
    tags: Record<string, string>;
    /** The first read has landed: before it, neither the rows nor « empty » show. */
    loaded: boolean;
    /** The id of the one row shown open, or null. */
    open: string | null;
    /** The filters of the global view; "" keeps every note or server. */
    note: string;
    server: string;
    kind: KindFilter;
    /** What came of the last restore, read by screen readers (role="status"). */
    message: string;
    busy: boolean;
    /** The records still in conflict, as conflictKey gives them: their conflict rows offer « Résoudre ». */
    openConflicts: string[];
    /** The note whose conflict sheet this view hosts (no props.onResolve), or null. */
    resolving: string | null;
}

/** A record of a note on a server, as a conflict row and a conflict name it. */
function conflictKey(noteId: string, configId: string | null, model: string | null, resId: number | null): string {
    return `${noteId}|${configId}|${model}|${resId}`;
}

/** A conflict row of the history: the first time a link held a conflict. */
function isConflictRow(entry: SyncHistoryEntry): boolean {
    return entry.kind === "error" && entry.action === "conflict";
}

/** The date and time of an ISO date in the app's locale. */
function when(iso: string): string {
    return new Date(iso).toLocaleString(getCurrentLocale(), { dateStyle: "medium", timeStyle: "short" });
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The history of the syncs, read from sync_history on the phone only.
 *
 * With props.noteId, it shows that note's rows (the « Synchro de cette
 * note » sheet), without filters nor the note's name on each row. Without,
 * it shows every row (« Où sont mes données ? ») with three filters: the
 * note (each note found in the rows, by its current title, else by the
 * title the row kept, marked « note supprimée »), the server and the kind,
 * whose « Ramenés d'Odoo » keeps the restores too (filterHistory).
 *
 * It reads getSyncHistory(props.noteId), the tags and, for the global
 * view, the notes before its first render, then again on each of
 * DATA_MAP_EVENTS (end of a sync, notes reloaded, a note pulled) until it
 * unmounts; CoalescedRead folds the signals that arrive during a read into
 * one more read, and a read landing after unmount writes nothing.
 *
 * Each row is a button (aria-expanded) giving the time, the headline, the
 * place (the note, then the server and the record) and the summary; one
 * row is open at a time, showing historyLines: before and after for a pull
 * or a restore, the fields sent, an error's full reason. An open pulled row
 * that canRestore offers « Restaurer la version d'avant »: after
 * Dialog.confirm, restorePulled puts back what that pull changed through
 * noteService.crud.editSince (a change made since stays, the note becomes
 * pending, so the next sync sends that version to Odoo) and writes its own
 * restored row; then Events.NOTE_PULLED tells the open note to merge it and
 * the list and this view to read again, props.onRestored (when given) lets
 * the host read the note's state again, and the role="status" line says
 * so, or that the restore failed (its cause goes to console.warn).
 * An open conflict row whose record still holds a conflict (conflictsOf,
 * read with the rows) offers « Résoudre »: props.onResolve(noteId) when
 * the host takes it (the note's sync sheet), else this view opens the
 * conflict sheet itself and, once it resolved, sendResolved sends the
 * note. A restore sends nothing to a server.
 */
export class SyncHistoryComponent extends EnhancedComponent {
    static components = { NoteConflictSheetComponent };

    static props = {
        noteId: { type: String, optional: true },
        /** Called once a restore has been written, the note now pending on its servers. */
        onRestored: { type: Function, optional: true },
        /** Takes « Résoudre » of a conflict row, with the row's note id. */
        onResolve: { type: Function, optional: true },
    };

    static template = xml`
    <div class="sync-history">
      <div t-if="!props.noteId and state.entries.length" class="sync-history__filters">
        <label class="sync-history__filter">
          <span class="sync-history__filter-label" t-esc="t('sync_history.filter_note')"/>
          <select data-filter="note" t-on-change="(ev) => this.setNote(ev.target.value)">
            <option value="" t-att-selected="state.note === ''" t-esc="t('sync_history.all_notes')"/>
            <option t-foreach="noteOptions" t-as="o" t-key="o.value" t-att-value="o.value"
                    t-att-selected="state.note === o.value" t-esc="o.label"/>
          </select>
        </label>
        <label class="sync-history__filter">
          <span class="sync-history__filter-label" t-esc="t('sync_history.filter_server')"/>
          <select data-filter="server" t-on-change="(ev) => this.setServer(ev.target.value)">
            <option value="" t-att-selected="state.server === ''" t-esc="t('sync_history.all_servers')"/>
            <option t-foreach="serverOptions" t-as="o" t-key="o.value" t-att-value="o.value"
                    t-att-selected="state.server === o.value" t-esc="o.label"/>
          </select>
        </label>
        <label class="sync-history__filter">
          <span class="sync-history__filter-label" t-esc="t('sync_history.filter_kind')"/>
          <select data-filter="kind" t-on-change="(ev) => this.setKind(ev.target.value)">
            <option t-foreach="kinds" t-as="k" t-key="k" t-att-value="k"
                    t-att-selected="state.kind === k" t-esc="t('sync_history.kind_' + k)"/>
          </select>
        </label>
      </div>
      <p class="sync-history__message" role="status" t-esc="state.message"/>
      <t t-if="state.loaded">
        <ul t-if="shown.length" class="sync-history__list">
          <li t-foreach="shown" t-as="entry" t-key="entry.id" class="sync-history__item">
            <button type="button" class="sync-history__row" t-att-data-kind="entry.kind"
                    t-att-aria-expanded="state.open === entry.id ? 'true' : 'false'"
                    t-on-click="() => this.toggle(entry.id)">
              <span class="sync-history__meta" t-esc="when(entry.at)"/>
              <span class="sync-history__headline" t-esc="headline(entry)"/>
              <span t-if="place(entry)" class="sync-history__meta" t-esc="place(entry)"/>
              <span t-if="summary(entry)" class="sync-history__summary" t-esc="summary(entry)"/>
            </button>
            <div t-if="state.open === entry.id" class="sync-history__detail">
              <ul t-if="lines(entry).length" class="sync-history__lines">
                <li t-foreach="lines(entry)" t-as="line" t-key="line_index" t-esc="line"/>
              </ul>
              <button t-if="restorable(entry)" type="button" class="sync-history__restore"
                      t-att-disabled="state.busy" t-on-click="() => this.restore(entry)"
                      t-esc="t('sync_history.restore')"/>
              <button t-if="resolvable(entry)" type="button" class="sync-history__resolve"
                      t-on-click="() => this.resolve(entry)" t-esc="t('label.conflict_resolve')"/>
            </div>
          </li>
        </ul>
        <p t-else="" class="sync-history__empty" t-esc="t('sync_history.empty')"/>
      </t>
      <NoteConflictSheetComponent t-if="state.resolving" noteId="state.resolving"
                                  onClose.bind="onConflictClose" onResolved.bind="onConflictResolved"/>
    </div>`;

    declare state: SyncHistoryState;
    readonly when = when;
    readonly kinds = KINDS;
    private reader!: CoalescedRead;
    private destroyed = false;
    /** The note of the conflict sheet that just closed, for onConflictResolved, which follows onClose. */
    private closedNote: string | null = null;
    private onSignal = () => { void this.reader.run(); };

    setup() {
        this.state = useState<SyncHistoryState>({
            entries: [], titles: {}, tags: {}, loaded: false, open: null,
            note: "", server: "", kind: "all", message: "", busy: false, openConflicts: [], resolving: null,
        });
        this.reader = new CoalescedRead(() => this.load());
        onWillStart(() => this.reader.run());
        onMounted(() => {
            for (const name of DATA_MAP_EVENTS) this.eventBus.addEventListener(name, this.onSignal);
        });
        onWillUnmount(() => {
            this.destroyed = true;
            for (const name of DATA_MAP_EVENTS) this.eventBus.removeEventListener(name, this.onSignal);
        });
    }

    /**
     * Reads the rows, the tags and, for the global view, the notes' titles.
     * A note or server filter whose value no row holds any more goes back
     * to « all ». A failure leaves the view as it was (CoalescedRead warns).
     */
    private async load(): Promise<void> {
        const [entries, notes, tags] = await Promise.all([
            this.databaseService.getSyncHistory(this.props.noteId),
            this.props.noteId ? Promise.resolve([]) : this.noteService.getNotes(),
            this.databaseService.getAllTags(),
        ]);
        if (this.destroyed) return;
        const titles: Record<string, string> = {};
        for (const n of notes) titles[n.id] = n.title || t("label.untitled");
        const tagNames: Record<string, string> = {};
        for (const tag of tags) tagNames[tag.id] = tag.name;
        const openConflicts = await this.openConflictsOf(entries);
        if (this.destroyed) return;
        this.state.entries = entries;
        this.state.openConflicts = openConflicts;
        this.state.titles = titles;
        this.state.tags = tagNames;
        if (!entries.some((e) => e.noteId === this.state.note)) this.state.note = "";
        if (!entries.some((e) => e.configId === this.state.server)) this.state.server = "";
        this.state.loaded = true;
    }

    /**
     * The records of the conflict rows that still hold a conflict, read
     * per note; a note whose conflicts cannot be read offers none.
     */
    private async openConflictsOf(entries: SyncHistoryEntry[]): Promise<string[]> {
        const notes = [...new Set(entries.filter(isConflictRow).map((e) => e.noteId))];
        const keys: string[] = [];
        for (const noteId of notes) {
            try {
                for (const c of await this.syncService.conflictsOf(noteId)) keys.push(conflictKey(noteId, c.configId, c.model, c.resId));
            } catch { /* names only: the row stays, without « Résoudre » */ }
        }
        return keys;
    }

    /** The rows the filters keep, newest first. */
    get shown(): SyncHistoryEntry[] {
        if (this.props.noteId) return this.state.entries;
        return filterHistory(this.state.entries, {
            noteId: this.state.note || null,
            configId: this.state.server || null,
            kind: this.state.kind,
        });
    }

    /** Each note of the rows, in their order, named by noteName. */
    get noteOptions(): HistoryOption[] {
        const out: HistoryOption[] = [];
        for (const e of this.state.entries) {
            if (!out.some((o) => o.value === e.noteId)) out.push({ value: e.noteId, label: this.noteName(e) });
        }
        return out;
    }

    /** Each server of the rows, in their order, by its host. */
    get serverOptions(): HistoryOption[] {
        const out: HistoryOption[] = [];
        for (const e of this.state.entries) {
            if (e.configId && !out.some((o) => o.value === e.configId)) {
                out.push({ value: e.configId, label: serverLabel(e.configId) });
            }
        }
        return out;
    }

    /** The note's current title, else the title the row kept, marked « (note supprimée) ». */
    noteName(entry: SyncHistoryEntry): string {
        const title = this.state.titles[entry.noteId];
        if (title !== undefined) return title;
        return `${entry.noteTitle || t("label.untitled")} (${t("sync_history.note_deleted")})`;
    }

    /** Where the row happened: the note (global view only), the server, the record; joined by « · ». */
    place(entry: SyncHistoryEntry): string {
        const parts: string[] = [];
        if (!this.props.noteId) parts.push(this.noteName(entry));
        if (entry.configId) parts.push(serverLabel(entry.configId));
        if (entry.model && entry.resId !== null) parts.push(recordName(t, entry.model, entry.resId));
        return parts.join(" · ");
    }

    headline(entry: SyncHistoryEntry): string {
        return historyHeadline(entry);
    }

    summary(entry: SyncHistoryEntry): string {
        return historySummary(entry);
    }

    lines(entry: SyncHistoryEntry): string[] {
        return historyLines(entry, (id) => this.state.tags[id] ?? id);
    }

    restorable(entry: SyncHistoryEntry): boolean {
        return canRestore(entry);
    }

    resolvable(entry: SyncHistoryEntry): boolean {
        return isConflictRow(entry)
            && this.state.openConflicts.includes(conflictKey(entry.noteId, entry.configId, entry.model, entry.resId));
    }

    /** « Résoudre » of a conflict row: to the host when it takes it, else the conflict sheet here. */
    resolve(entry: SyncHistoryEntry): void {
        if (this.props.onResolve) {
            this.props.onResolve(entry.noteId);
            return;
        }
        this.state.resolving = entry.noteId;
    }

    onConflictClose(): void {
        this.closedNote = this.state.resolving;
        this.state.resolving = null;
    }

    /** The sheet resolved (after its onClose): the note is sent, and the views read it again. */
    onConflictResolved(): void {
        // A refusal marks the server in error and writes its own row in this history
        if (this.closedNote) {
            void sendResolved(this, this.closedNote)
                .catch((e: unknown) => console.warn("[sync] resolved note not sent:", e instanceof Error ? e.name : typeof e));
        }
        this.closedNote = null;
    }

    setNote(value: string): void {
        this.state.note = value;
    }

    setServer(value: string): void {
        this.state.server = value;
    }

    setKind(value: string): void {
        this.state.kind = (KINDS as readonly string[]).includes(value) ? (value as KindFilter) : "all";
    }

    /** Opens the row of id, closing any other; the open one closes. */
    toggle(id: string): void {
        this.state.open = this.state.open === id ? null : id;
    }

    /** Asks, then restores the version before a pulled row; one restore at a time. */
    async restore(entry: SyncHistoryEntry): Promise<void> {
        if (this.state.busy) return;
        this.state.busy = true;
        this.state.message = "";
        try {
            const { value } = await Dialog.confirm({
                title: t("sync_history.restore_title"),
                message: t("sync_history.restore_text"),
                okButtonTitle: t("sync_history.restore"),
                cancelButtonTitle: t("button.cancel"),
            });
            if (!value) return;
            await restorePulled(
                this.databaseService,
                (id, mine, since) => this.noteService.crud.editSince(id, mine, since),
                entry,
            );
            this.eventBus.trigger(Events.NOTE_PULLED, { noteId: entry.noteId });
            this.state.message = t("sync_history.restored_notice");
            this.props.onRestored?.();
        } catch (e: unknown) {
            // restorePulled's messages are for developers: the user reads a translated line
            console.warn("[sync history] restore failed:", errorText(e));
            this.state.message = t("sync_history.restore_failed");
        } finally {
            this.state.busy = false;
        }
    }
}
