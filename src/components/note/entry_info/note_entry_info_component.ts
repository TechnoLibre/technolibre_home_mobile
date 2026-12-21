import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { getCurrentLocale } from "../../../i18n";
import type { NoteEntry, NoteFileRef } from "../../../models/note";
import { NoteFile, noteFileAvailable } from "../../../plugins/noteFilePlugin";
import type { FileInfo } from "../../../plugins/noteFilePlugin";
import {
    fileState,
    formatDateTime,
    formatDuration,
    isFileEntry,
    isFileGone,
    odooState,
} from "../../../services/note/noteFileEntry";
import { formatBytes } from "../../../utils/formatBytes";
import { openWithOtherApp } from "../../note_entry/missing/note_entry_missing_component";

/** One row of the panel: a label and one or more lines of value. */
interface InfoRow {
    key: string;
    label: string;
    lines: string[];
}

/**
 * The « i » panel of a photo, video, file or audio entry, over the note
 * (fixed overlay, role dialog). Props: note, entry, links (the note's
 * NoteLinks, for the Odoo row), onClose, and onCopy (optional: « Copy into
 * the app », offered for a linked file that is there, on Android).
 *
 * On mount it runs a full probe of the entry's file where the native
 * plugin exists; the rows read the probe first and the params remembered
 * at pick time after. Rows with no value are left out: type, size,
 * duration, resolution and rotation, bit rate, capture and modification
 * dates, storage (linked, with or without a lasting permission; in the
 * app, with the copy date and the original's URI), location (with a
 * button that copies it to the clipboard), date added, and the Odoo
 * state (odooState). A GPS position is never shown, whatever the probe
 * carries. A file gone or whose access was removed says so and offers
 * « Link again… » (RELINK_ENTRY), which also closes the panel.
 * « Open with… » is never offered for audio, nor for a file gone, nor off
 * Android. Close, Escape and a tap on the shade call onClose.
 */
export class NoteEntryInfoComponent extends EnhancedComponent {
    static props = {
        note: Object,
        entry: Object,
        links: Array,
        onClose: Function,
        onCopy: { type: Function, optional: true },
    };

    static template = xml`
    <div class="note-entry-info" t-on-click.self="() => this.props.onClose()">
      <div class="note-entry-info__panel" role="dialog" aria-modal="true" tabindex="-1" t-ref="panel"
           aria-labelledby="note-entry-info-title">
        <p id="note-entry-info-title" class="note-entry-info__title">
          <span class="note-entry-info__icon" aria-hidden="true">ℹ</span>
          <span class="note-entry-info__name" t-esc="title"/>
        </p>
        <p t-if="gone" class="note-entry-info__gone" role="status" t-esc="goneLabel"/>
        <dl class="note-entry-info__rows">
          <div t-foreach="rows" t-as="row" t-key="row.key" t-att-class="'note-entry-info__row note-entry-info__' + row.key">
            <dt class="note-entry-info__label" t-esc="row.label"/>
            <dd class="note-entry-info__value">
              <span t-foreach="row.lines" t-as="line" t-key="line_index" class="note-entry-info__line" t-esc="line"/>
              <button t-if="row.key === 'location'" type="button" class="note-entry-info__clipboard"
                      t-on-click.stop.prevent="copyLocation" t-esc="t('button.copy')"/>
            </dd>
          </div>
        </dl>
        <div class="note-entry-info__actions">
          <button t-if="canRelink" type="button" class="note-entry-info__relink"
                  t-on-click.stop.prevent="relink" t-esc="t('note_file.relink')"/>
          <button t-if="canCopy" type="button" class="note-entry-info__copy"
                  t-on-click.stop.prevent="() => this.props.onCopy()" t-esc="t('note_file.copy_into_app')"/>
          <button t-if="canOpen" type="button" class="note-entry-info__open"
                  t-on-click.stop.prevent="openWith" t-esc="t('note_file.open_with')"/>
          <button type="button" class="note-entry-info__close"
                  t-on-click.stop.prevent="() => this.props.onClose()" t-esc="t('button.close')"/>
        </div>
      </div>
    </div>`;

    private panel = useRef("panel");
    private onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") this.props.onClose();
    };

    setup() {
        this.state = useState({ info: undefined as FileInfo | undefined });
        onMounted(() => {
            document.addEventListener("keydown", this.onKey);
            this.panel.el?.focus();
            void this.probe();
        });
        onWillUnmount(() => document.removeEventListener("keydown", this.onKey));
    }

    /** The full probe of the entry's file; none off Android or when the probe rejects. */
    private async probe(): Promise<void> {
        if (!noteFileAvailable() || !this.params.path) return;
        try {
            this.state.info = await NoteFile.probe({ path: this.params.path });
        } catch (e: unknown) {
            console.warn("[NoteFile] probe failed:", e instanceof Error ? e.message : String(e));
        }
    }

    get params(): NoteFileRef & { addedAt?: string } {
        return (this.props.entry as NoteEntry).params as NoteFileRef;
    }

    get info(): FileInfo | undefined {
        return this.state.info;
    }

    get title(): string {
        return this.info?.name || this.params.name || this.params.path?.split("/").pop() || this.t("label.file");
    }

    get gone(): boolean {
        return isFileGone(this.info);
    }

    get goneLabel(): string {
        return fileState(this.info) === "denied" ? this.t("note_file.access_removed") : this.t("note_file.missing");
    }

    get available(): boolean {
        return noteFileAvailable();
    }

    get canOpen(): boolean {
        return this.available && this.props.entry.type !== "audio" && !this.gone;
    }

    /** « Copy into the app », for a linked file that is there, when the note gives onCopy. */
    get canCopy(): boolean {
        return this.available && !!this.props.onCopy && !!this.params.linked && !this.gone;
    }

    get canRelink(): boolean {
        return this.available && this.gone && isFileEntry(this.props.entry);
    }

    get rows(): InfoRow[] {
        const info = this.info;
        const params = this.params;
        const lang = getCurrentLocale();
        const rows: InfoRow[] = [];
        const add = (key: string, label: string, lines: string[]) => {
            const kept = lines.filter((l) => l !== "");
            if (kept.length) rows.push({ key, label, lines: kept });
        };
        add("type", this.t("note_file.info_type"), [info?.mimeType ?? params.mimeType ?? ""]);
        const size = info?.size ?? params.size;
        add("size", this.t("note_file.info_size"), [size === undefined ? "" : formatBytes(size, lang)]);
        add("duration", this.t("note_file.info_duration"), [info?.durationMs ? formatDuration(info.durationMs) : ""]);
        add("resolution", this.t("note_file.info_resolution"), [
            info?.width && info?.height
                ? this.t("note_file.info_resolution_value", { width: info.width, height: info.height, rotation: info.rotation ?? 0 })
                : "",
        ]);
        add("bitrate", this.t("note_file.info_bitrate"), [
            info?.bitrate ? this.t("note_file.info_bitrate_value", { mbps: (Math.round(info.bitrate / 100_000) / 10).toLocaleString(lang) }) : "",
        ]);
        add("captured", this.t("note_file.info_captured"), [info?.capturedAt ? formatDateTime(info.capturedAt) : ""]);
        add("modified", this.t("note_file.info_modified"), [info?.lastModified ? formatDateTime(info.lastModified) : ""]);
        add("storage", this.t("note_file.info_storage"), this.storageLines());
        add("location", this.t("note_file.info_location"), [params.path ?? ""]);
        add("added", this.t("note_file.info_added"), [params.addedAt ? formatDateTime(params.addedAt) : ""]);
        add("odoo", this.t("note_file.info_odoo"), [this.odooLabel()]);
        return rows;
    }

    /** What the sync did with the file, from the note's links (odooState). */
    private odooLabel(): string {
        switch (odooState(this.props.entry.id, this.props.links ?? [])) {
            case "sent":
                return this.t("note_file.info_odoo_sent");
            case "too_big":
                return this.t("note_file.info_odoo_too_big");
            case "missing":
                return this.t("note_file.info_odoo_missing");
            default:
                return this.t("note_file.info_odoo_none");
        }
    }

    /** Linked (lasting permission or not), or in the app, a copy naming its date and original. */
    private storageLines(): string[] {
        const params = this.params;
        if (params.linked) {
            return [this.info?.persisted === false ? this.t("note_file.info_linked_temporary") : this.t("note_file.info_linked")];
        }
        const lines = [this.t("note_file.info_in_app")];
        if (params.copiedAt) lines.push(this.t("note_file.info_copied", { date: formatDateTime(params.copiedAt) }));
        if (params.originalUri) lines.push(this.t("note_file.info_original", { uri: params.originalUri }));
        return lines;
    }

    async copyLocation(): Promise<void> {
        try {
            await navigator.clipboard.writeText(this.params.path);
        } catch {
            // No clipboard in this WebView: nothing to copy to
        }
    }

    async openWith(): Promise<void> {
        await openWithOtherApp(this.params);
    }

    relink(): void {
        this.eventBus.trigger(Events.RELINK_ENTRY, { entryId: this.props.entry.id });
        this.props.onClose();
    }
}
