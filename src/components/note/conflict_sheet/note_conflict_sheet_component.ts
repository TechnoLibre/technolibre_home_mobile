import { onMounted, onWillStart, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { t } from "../../../i18n";
import { loadDataMapInput } from "../../../services/dataMap";
import { serverLabel } from "../../../services/noteRemoteDelete";
import { noteSyncServers, targetKindOfModel } from "../../../services/noteSyncSheet";
import type { NoteSyncServer } from "../../../services/noteSyncSheet";
import {
    allChosen, carryChoices, choicesOf, chooseAll, conflictItems, shownTheirs,
} from "../../../services/note/noteConflict";
import type { ConflictChoice, ConflictItem } from "../../../services/note/noteConflict";
import type { MirrorField } from "../../../services/noteMirror";
import { ConflictChangedError, RemoteRecordDeletedError, SyncConflictError, SyncService } from "../../../services/syncService";
import type { NoteConflict } from "../../../services/syncService";
import type { DatabaseService } from "../../../services/databaseService";
import { isServerUnreachable } from "../../../services/odoo/odooRpcClient";
import type { Application } from "../../../models/application";
import { syncConfigIdFor } from "../../../models/syncConfig";
import { BackEntry } from "../../chat/chatBackEntry";
import { SheetFocus } from "../../chat/chatSheetFocus";

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The two sides of a field, in the order the cards show them. */
const SIDES: readonly ConflictChoice[] = ["mine", "theirs"];

/**
 * The header of a conflicted link: « server · kind · name », the record's
 * name as the data map knows it, else its id; a server or record the map
 * does not hold reads from the link itself.
 */
function heading(c: NoteConflict, servers: NoteSyncServer[]): string {
    const server = servers.find((s) => s.configId === c.configId);
    const record = server?.records.find((r) => r.model === c.model && r.resId === c.resId);
    const kind = targetKindOfModel(c.model);
    const kindLabel = record?.kindLabel ?? (kind ? t("label.sync_kind_" + kind) : c.model);
    return [server?.server ?? serverLabel(c.configId), kindLabel, record?.name ?? `#${c.resId}`].join(" · ");
}

/** What sendResolved reads and calls: a component's services. */
interface ResolvedHost {
    eventBus: { trigger(name: string, payload?: any): void };
    appService: { getApps(): Promise<Application[]> };
    databaseService: Pick<DatabaseService, "getNotePerServerStatus" | "setNotePerServerStatus" | "refreshNoteSyncStatus">;
    syncService: Pick<SyncService, "pushNoteQueued">;
}

/**
 * Hosts that resolve outside the open note: the user tapped « Appliquer
 * et synchroniser », so the note is pushed now, in each server's queue
 * (SyncService.pushNoteQueued), to every server it is pending on, an app
 * with automatic sync off included: that tap is its sync button. A server
 * out of reach leaves it pending, for the next sync; a deleted record or a
 * new conflict is told by the note's status; any other refusal marks the
 * server in error. Then NOTE_PULLED lets an open note, the list and the
 * history read it again. Throws, after that, the refusals, one line each.
 */
export async function sendResolved(host: ResolvedHost, noteId: string): Promise<void> {
    const refused: string[] = [];
    try {
        const perServer = await host.databaseService.getNotePerServerStatus(noteId);
        for (const app of await host.appService.getApps()) {
            if (!app.database) continue;
            const configId = syncConfigIdFor(app.url, app.username, app.database);
            if (perServer[configId] !== "pending") continue;
            try {
                await host.syncService.pushNoteQueued(SyncService.credentialsFrom(app, app.database), noteId);
            } catch (e: unknown) {
                if (isServerUnreachable(e) || e instanceof RemoteRecordDeletedError || e instanceof SyncConflictError) continue;
                await host.databaseService.setNotePerServerStatus(noteId, configId, "error").catch(() => {});
                await host.databaseService.refreshNoteSyncStatus(noteId).catch(() => {});
                refused.push(`${serverLabel(configId)} : ${errorText(e)}`);
            }
        }
    } finally {
        host.eventBus.trigger(Events.NOTE_PULLED, { noteId });
    }
    if (refused.length > 0) throw new Error(refused.join("\n"));
}

/**
 * The sheet where the user settles the note's conflicts, field by field:
 * a panel at the bottom of the window drawn with the .action-sheet
 * classes, as the « Synchro de cette note » sheet.
 *
 * It reads SyncService.conflictsOf and the local data map (for each
 * link's header, see heading) on open, and again on NOTE_PULLED for its
 * note, saying then that Odoo changed the note again; a choice whose two
 * values are the same after the read is kept (carryChoices). Each field
 * shows the app's and Odoo's version as two radio cards, the text field's
 * lines changed since the last exchange marked. No card is chosen at
 * first; « Tout garder de l'app » and « Tout prendre d'Odoo » choose every
 * field, and « Appliquer et synchroniser » stays off until each has a
 * choice.
 *
 * Apply calls resolveConflict per link with the choices and the server's
 * values shown: a pull that rewrote the conflict since (ConflictChangedError)
 * reads the sheet again instead of applying a value the user did not see.
 * Once every link is settled, the sheet closes over its own history entry
 * (BackEntry "noteConflictSheet") and calls onClose, then onResolved: the
 * host sends the note (pushToOdoo in the note, sendResolved
 * elsewhere). Android's back, Escape, « Annuler » and a tap on the shade
 * close it with onClose only.
 */
export class NoteConflictSheetComponent extends EnhancedComponent {
    static props = {
        noteId: String,
        onClose: Function,
        onResolved: Function,
    };

    static template = xml`
    <div class="chat-sheet chat-sheet--fixed note-conflict-sheet" t-on-pointerdown.self="onShadeDown" t-on-click.self="onShade">
      <div class="chat-sheet__panel action-sheet__panel note-conflict-sheet__panel" role="dialog" aria-modal="true" tabindex="-1"
           t-ref="panel" aria-labelledby="note-conflict-sheet-title">
        <h2 id="note-conflict-sheet-title" class="action-sheet__title" t-esc="t('label.conflict_title')"/>
        <p class="action-sheet__text" t-esc="t('label.conflict_hint')"/>
        <p class="note-conflict-sheet__notice" role="status" t-esc="state.notice"/>
        <p t-if="state.loaded and !state.items.length" class="action-sheet__text note-conflict-sheet__none" t-esc="t('label.conflict_none')"/>
        <div t-if="state.items.length" class="note-conflict-sheet__shortcuts">
          <button type="button" class="note-conflict-sheet__shortcut" data-id="mine" t-att-disabled="state.busy"
                  t-on-click="() => this.chooseAll('mine')" t-esc="t('label.conflict_keep_all_mine')"/>
          <button type="button" class="note-conflict-sheet__shortcut" data-id="theirs" t-att-disabled="state.busy"
                  t-on-click="() => this.chooseAll('theirs')" t-esc="t('label.conflict_take_all_theirs')"/>
        </div>
        <div t-foreach="state.items" t-as="item" t-key="item.linkId" class="action-sheet__group note-conflict-sheet__item"
             role="group" t-att-aria-label="item.label">
          <h3 class="action-sheet__group-title note-conflict-sheet__record" t-esc="item.label"/>
          <fieldset t-foreach="item.rows" t-as="row" t-key="row.field" t-att-data-field="row.field"
                    t-att-class="'note-conflict-sheet__field' + (row.mineLines ? ' note-conflict-sheet__field--stacked' : '')">
            <legend class="note-conflict-sheet__legend" t-esc="t('label.conflict_field_' + row.field)"/>
            <div class="note-conflict-sheet__cards">
              <label t-foreach="sides" t-as="side" t-key="side" t-att-data-side="side"
                     t-att-class="'note-conflict-sheet__card' + (row.choice === side ? ' note-conflict-sheet__card--chosen' : '')">
                <input type="radio" class="note-conflict-sheet__radio" t-att-name="item.linkId + '|' + row.field" t-att-value="side"
                       t-att-checked="row.choice === side" t-att-disabled="state.busy"
                       t-on-change="() => this.choose(item.linkId, row.field, side)"/>
                <span class="note-conflict-sheet__side" t-esc="t(side === 'mine' ? 'label.conflict_mine' : 'label.conflict_theirs')"/>
                <t t-set="lines" t-value="side === 'mine' ? row.mineLines : row.theirsLines"/>
                <span t-if="lines and lines.length" class="note-conflict-sheet__lines">
                  <span t-foreach="lines" t-as="line" t-key="line_index"
                        t-att-class="'note-conflict-sheet__line' + (line.changed ? ' note-conflict-sheet__line--changed' : '')"><t t-esc="line.text"/><span t-if="line.changed" class="sr-only" t-esc="' (' + t('label.conflict_line_changed') + ')'"/></span>
                </span>
                <span t-else="" class="note-conflict-sheet__value" t-esc="side === 'mine' ? row.mine : row.theirs"/>
              </label>
            </div>
          </fieldset>
        </div>
        <p class="note-conflict-sheet__error" role="alert" t-esc="state.error"/>
        <p t-if="state.items.length and !ready" class="action-sheet__hint note-conflict-sheet__hint" t-esc="t('label.conflict_choose_each')"/>
        <button type="button" class="note-conflict-sheet__apply" t-att-disabled="!ready or state.busy" t-on-click="apply"
                t-esc="t('label.conflict_apply')"/>
        <button type="button" class="action-sheet__cancel" t-on-click="() => this.close()" t-esc="t('button.cancel')"/>
      </div>
    </div>`;

    declare state: {
        items: ConflictItem[];
        /** The first read has landed: before it, « no conflict left » does not show. */
        loaded: boolean;
        busy: boolean;
        /** Said once a pull changed the note while the sheet was open. */
        notice: string;
        error: string;
    };
    readonly sides = SIDES;
    private panel = useRef("panel");
    private entry!: BackEntry;
    private focus = new SheetFocus();
    /** Every link was settled: onResolved follows onClose. */
    private resolved = false;
    private shadeDown = false;
    private destroyed = false;
    private onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") this.close();
    };
    private onPulled = (ev: any) => {
        if (ev?.detail?.noteId !== this.props.noteId || this.state.busy) return;
        void this.reload();
    };

    setup() {
        this.state = useState({ items: [], loaded: false, busy: false, notice: "", error: "" });
        this.entry = new BackEntry("noteConflictSheet", () => this.closed());
        onWillStart(() => this.load());
        onMounted(() => {
            this.entry.open();
            document.addEventListener("keydown", this.onKey);
            this.eventBus.addEventListener(Events.NOTE_PULLED, this.onPulled);
            this.focus.take(this.panel.el);
        });
        onWillUnmount(() => {
            this.destroyed = true;
            document.removeEventListener("keydown", this.onKey);
            this.eventBus.removeEventListener(Events.NOTE_PULLED, this.onPulled);
            this.entry.dispose();
            this.focus.give(this.panel.el);
        });
    }

    /**
     * Reads the note's conflicts and their headers, keeping the choices
     * still valid. The data map only names things: when it cannot be read,
     * each header falls back to the link's own server and id.
     */
    private async load(): Promise<void> {
        const [conflicts, servers] = await Promise.all([
            this.syncService.conflictsOf(this.props.noteId),
            loadDataMapInput(this.databaseService)
                .then((input) => noteSyncServers(input, this.props.noteId))
                .catch((): NoteSyncServer[] => []),
        ]);
        if (this.destroyed) return;
        this.state.items = carryChoices(this.state.items, conflictItems(conflicts, (c) => heading(c, servers)));
        this.state.loaded = true;
    }

    /** Reads again after Odoo changed the note, and says so. */
    private async reload(): Promise<void> {
        try {
            await this.load();
            this.state.notice = t("label.conflict_changed");
        } catch (e: unknown) {
            this.state.error = errorText(e);
        }
    }

    get ready(): boolean {
        return allChosen(this.state.items);
    }

    choose(linkId: string, field: MirrorField, choice: ConflictChoice): void {
        const row = this.state.items.find((i) => i.linkId === linkId)?.rows.find((r) => r.field === field);
        if (row) row.choice = choice;
    }

    chooseAll(choice: ConflictChoice): void {
        chooseAll(this.state.items, choice);
    }

    /**
     * Settles each link with its choices and the server's values shown,
     * then closes. A conflict changed meanwhile reads the sheet again,
     * the links settled before it staying settled; any other failure
     * shows its message, the sheet open.
     */
    async apply(): Promise<void> {
        if (this.state.busy || !this.ready) return;
        this.state.busy = true;
        this.state.error = "";
        try {
            for (const item of this.state.items) {
                await this.syncService.resolveConflict(this.props.noteId, item.linkId, choicesOf(item), shownTheirs(item));
            }
            this.resolved = true;
            this.close();
        } catch (e: unknown) {
            if (e instanceof ConflictChangedError) await this.reload();
            else this.state.error = errorText(e);
        } finally {
            this.state.busy = false;
        }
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

    /** The entry went back: the host removes the sheet, then sends the note when it was resolved. */
    private closed(): void {
        const resolved = this.resolved;
        this.props.onClose();
        if (resolved) this.props.onResolved();
    }
}
