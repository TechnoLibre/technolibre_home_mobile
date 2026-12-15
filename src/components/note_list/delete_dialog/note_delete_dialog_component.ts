import { onMounted, useState, xml } from "@odoo/owl";

import { Dialog } from "@capacitor/dialog";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { ErrorMessages } from "../../../constants/errorMessages";
import { Events } from "../../../constants/events";
import { t } from "../../../i18n";
import { Note } from "../../../models/note";
import type { NoteDeleteMode } from "../../../services/note/noteCrudSubservice";
import { noteCopiesLine } from "../../../services/note/noteFileCleanup";
import type { RemoteDeletion, RemoteRecord } from "../../../services/noteRemoteDelete";
import { BiometryUtils } from "../../../utils/biometryUtils";

/** The words for one record of the note in Odoo: by its id, or as a creation still pending. */
function recordLabel(record: RemoteRecord): string {
    if (record.model === "project.task") {
        return record.resId === null ? t("note.delete.task_pending") : t("note.delete.task", { id: record.resId });
    }
    return record.resId === null ? t("note.delete.lead_pending") : t("note.delete.lead", { id: record.resId });
}

/**
 * One line per server of what « Delete everywhere » deletes there: its
 * records in the order given, then its number of GPS tracks when there is
 * any, joined by ", " after the server's host.
 */
export function deletionLines(summary: RemoteDeletion[]): string[] {
    return summary.map((item) => {
        const items = item.records.map(recordLabel);
        if (item.tracks > 0) items.push(t("note.delete.tracks", { count: item.tracks }));
        return t("note.delete.server_line", { server: item.server, items: items.join(", ") });
    });
}

interface DeleteDialogState {
    /** The preview of what Odoo holds is being read: only « Cancel » shows. */
    loading: boolean;
    /** What each server holds of the note; [] when nothing, or when the read failed. */
    summary: RemoteDeletion[];
    /** The preview could not be read: what Odoo holds is unknown. */
    failed: boolean;
    /** A choice is running: the buttons are off until onDone. */
    busy: boolean;
    /** The app copies the deletion frees (noteCopiesLine); "" when none. */
    copies: string;
}

/**
 * The confirmation of a note's deletion, over the screen. On mount it reads
 * what the servers hold of the note (syncService.remoteDelete.preview).
 * A note Odoo never saw gets « Delete » (mode "everywhere", which then has
 * nothing to delete in Odoo) and « Cancel ». Otherwise, or when the read
 * fails, it names what « Delete everywhere » deletes on each server (or
 * says it is unknown) and offers « Delete everywhere », « Forget on this
 * phone » (mode "local", Odoo untouched) and « Cancel ». Either way, a
 * line names the app copies the deletion frees on the phone, read on
 * mount too (noteService.copiesFreedBy), when there is any.
 *
 * A choice asks for the fingerprint when the user turned it on, then
 * deletes through noteService.crud.delete with its mode; after a deletion
 * everywhere, Events.OUTBOX_QUEUED starts the flush of the rows it queued.
 * onDone(true) once the note is deleted; onDone(false) on « Cancel », a
 * refused fingerprint or a failed deletion (the last two with an alert).
 */
export class NoteDeleteDialogComponent extends EnhancedComponent {
    static props = {
        note: Object,
        onDone: Function,
    };

    static template = xml`
        <div class="error-dialog-overlay note-delete-dialog" role="presentation">
            <div
                class="error-dialog note-delete-dialog__box"
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="note-delete-dialog-title"
                t-on-click.stop=""
            >
                <h2 id="note-delete-dialog-title" class="note-delete-dialog__title" t-esc="title"/>
                <p t-if="state.copies" class="note-delete-dialog__copies" t-esc="state.copies"/>
                <div t-if="threeChoices" class="note-delete-dialog__text">
                    <p t-esc="t('note.delete.odoo_intro')"/>
                    <p t-if="state.failed" class="note-delete-dialog__unknown" t-esc="t('note.delete.unknown')"/>
                    <ul t-else="" class="note-delete-dialog__lines">
                        <li t-foreach="lines" t-as="line" t-key="line_index" t-esc="line"/>
                    </ul>
                    <p class="note-delete-dialog__hint" t-esc="t('note.delete.offline_hint')"/>
                    <p class="note-delete-dialog__hint" t-esc="t('note.delete.forget_help')"/>
                </div>
                <div class="error-dialog__actions">
                    <t t-if="!state.loading">
                        <t t-if="threeChoices">
                            <button
                                type="button"
                                class="error-dialog__btn note-delete-dialog__btn--danger note-delete-dialog__everywhere"
                                t-att-disabled="state.busy"
                                t-on-click.stop.prevent="() => this.choose('everywhere')"
                                t-esc="t('note.delete.everywhere')"
                            />
                            <button
                                type="button"
                                class="error-dialog__btn error-dialog__btn--copy note-delete-dialog__forget"
                                t-att-disabled="state.busy"
                                t-on-click.stop.prevent="() => this.choose('local')"
                                t-esc="t('note.delete.forget')"
                            />
                        </t>
                        <button
                            t-else=""
                            type="button"
                            class="error-dialog__btn note-delete-dialog__btn--danger note-delete-dialog__delete"
                            t-att-disabled="state.busy"
                            t-on-click.stop.prevent="() => this.choose('everywhere')"
                            t-esc="t('button.delete')"
                        />
                    </t>
                    <button
                        type="button"
                        class="error-dialog__btn error-dialog__btn--close note-delete-dialog__cancel"
                        t-att-disabled="state.busy"
                        t-on-click.stop.prevent="cancel"
                        t-esc="t('button.cancel')"
                    />
                </div>
            </div>
        </div>
    `;

    setup() {
        this.state = useState<DeleteDialogState>({ loading: true, summary: [], failed: false, busy: false, copies: "" });
        onMounted(() => { void this.load(); });
    }

    get note(): Note {
        return this.props.note;
    }

    get title(): string {
        return t("note.delete.title", { title: this.note.title || t("label.untitled") });
    }

    /** Odoo holds something of the note, or what it holds is unknown: delete everywhere and forget differ. */
    get threeChoices(): boolean {
        return !this.state.loading && (this.state.failed || this.state.summary.length > 0);
    }

    get lines(): string[] {
        return deletionLines(this.state.summary);
    }

    private async load() {
        const copies = noteCopiesLine(() => this.noteService.copiesFreedBy(this.note.id));
        try {
            this.state.summary = await this.syncService.remoteDelete.preview(this.note);
        } catch (e) {
            console.warn("[note] what Odoo holds of the note not read:", e);
            this.state.failed = true;
        }
        this.state.copies = await copies;
        this.state.loading = false;
    }

    cancel() {
        if (this.state.busy) return;
        this.props.onDone(false);
    }

    async choose(mode: NoteDeleteMode) {
        if (this.state.busy) return;
        this.state.busy = true;
        this.props.onDone(await this.deleteNote(mode));
    }

    /** The fingerprint, then the deletion with its mode; true once the note is deleted. */
    private async deleteNote(mode: NoteDeleteMode): Promise<boolean> {
        let allowed = false;
        try {
            allowed = await BiometryUtils.authenticateIfAvailable();
        } catch {
            allowed = false;
        }
        if (!allowed) {
            void Dialog.alert({ message: ErrorMessages.BIOMETRIC_AUTH });
            return false;
        }
        let deleted = false;
        try {
            deleted = await this.noteService.crud.delete(this.note.id, mode);
        } catch (e) {
            console.warn("[note] deletion failed:", e);
            deleted = false;
        }
        if (!deleted) {
            void Dialog.alert({ message: ErrorMessages.NOTE_DELETE });
            return false;
        }
        if (mode === "everywhere") this.eventBus.trigger(Events.OUTBOX_QUEUED, {});
        return true;
    }
}
