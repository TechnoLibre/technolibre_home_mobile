import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import type { PluginListenerHandle } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { Share } from "@capacitor/share";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import { putHandoff } from "../../../services/card/handoff";
import type { WriterContext } from "../../../services/card/writer";
import { fillNoteDraft, noteWriter } from "../../../services/card/writers/note";
import { getNfcSettings } from "../../../services/nfc/nfcSettings";
import type {
    NoteEntry, NoteEntryDateParams, NoteEntryGeolocationParams, NoteEntryTextParams, NoteEntryTrackParams,
} from "../../../models/note";
import { trackSummary } from "../../../services/map/trackFormat";
import { noteShareSettings, setNoteShareSettings } from "../../../services/share/noteShareSettings";
import { NoteShare } from "../../../plugins/noteSharePlugin";
import type { NoteShareProgress, ZipText } from "../../../plugins/noteSharePlugin";
import {
    fileUri, noteFolderNames, shareFileNames, stageShareFiles, zipPaths,
} from "../../../services/share/noteShareFiles";
import { isShareCancelled } from "../../../services/share/shareCancel";
import { toShareJson } from "../../../services/share/noteShareJson";
import { composePrintHtml, printThumbs } from "../../../services/share/noteSharePrint";
import { composeShareText } from "../../../services/share/noteShareText";
import type {
    ShareFormat, ShareMedia, ShareMode, ShareNote, ShareOptions, ShareSelection,
} from "../../../services/share/noteShareTypes";
import { BackEntry } from "../../chat/chatBackEntry";
import { SheetFocus } from "../../chat/chatSheetFocus";

/** Above this total of checked files, mail and SMS may refuse the send. */
export const SHARE_WARN_BYTES = 25 * 1024 * 1024;

/** How long « Copied », or the copy's refusal, stays in view. */
const FLASH_MS = 1500;

/** Sequence of the zip ids this app run hands to NoteShare. */
let zipSeq = 0;

/** The options in the order the sheet lists them, with their label key. */
const OPTION_ROWS: Array<{ key: keyof ShareOptions; label: string }> = [
    { key: "tags", label: "note_share.option.tags" },
    { key: "mapLink", label: "note_share.option.map_link" },
    { key: "transcriptions", label: "note_share.option.transcriptions" },
    { key: "translations", label: "note_share.option.translations" },
    { key: "odooLink", label: "note_share.option.odoo_link" },
];

interface SheetState {
    /** Per note id, per checkable id: checked or not. */
    checked: Record<string, Record<string, boolean>>;
    /** Per note id, with several notes: its elements are shown. */
    expanded: Record<string, boolean>;
    options: ShareOptions;
    format: ShareFormat;
    mode: ShareMode;
    /** A share is running: the actions wait for it. */
    busy: boolean;
    /** « Copied », or the copy's refusal, for FLASH_MS; "" otherwise. */
    flash: string;
    /** The zip being written, in bytes; null when none is. */
    zip: { done: number; total: number } | null;
}

/** The ids a note offers to check: "header" (title and tags), then each entry's. */
function noteIds(share: ShareNote): string[] {
    return ["header", ...share.note.entries.map((e) => e.id)];
}

/**
 * The share sheet of one or more notes, a sheet at the bottom of the window
 * (.chat-sheet, fixed). From top to bottom: « All », then per note a box for
 * the title and tags block and one per entry, all checked on open; with
 * several notes, each note first shows a box that checks or unchecks the
 * whole note and a chevron that unfolds those boxes, folded on open; the
 * options; the text format; the send mode, « Text and files » or « .zip »;
 * each attached file shows its size, a missing one is unchecked and off,
 * and the total warns over SHARE_WARN_BYTES (the send stays allowed); then
 * Share, Copy, Print and « As QR ». While a zip is written, a
 * progress bar and Cancel show.
 *
 * The options, format and mode come from noteShareSettings and each change
 * is stored back at once (setNoteShareSettings); the selection lives only
 * in this sheet. With nothing checked the three actions are off. Share
 * hands Android the composed text and the checked files, copied into the
 * cache's share folder, or a zip written natively (shareZip), with the
 * title as subject; leaving the chooser or cancelling the zip is no error,
 * any other failure shows in an alert. Copy writes the
 * composed text to the clipboard inside the tap and flashes the outcome.
 * Print opens Android's print dialog (print or save as PDF) on the checked
 * elements, photos and video thumbnails included. « As QR », on only
 * while exactly one note has something checked, hands that whole note to
 * the QR generator (putHandoff "qr"), as an ERPLibre envelope with every
 * part on, whatever the sheet checked, then closes the sheet and opens
 * /options/qr.
 *
 * Android's back, Escape and a tap on the shade close the sheet through its
 * own history entry (BackEntry "noteShare"), cancelling a zip being
 * written; onClose comes with the popstate. The focus moves to the panel
 * and comes back on close.
 */
export class NoteShareSheetComponent extends EnhancedComponent {
    static props = {
        notes: Array,
        onClose: Function,
    };

    static template = xml`
    <div class="chat-sheet chat-sheet--fixed note-share-sheet" t-on-pointerdown.self="onShadeDown" t-on-click.self="onShade">
      <div class="chat-sheet__panel note-share" role="dialog" aria-modal="true" tabindex="-1" t-ref="panel"
           t-att-aria-label="t('note_share.dialog_title')">
        <label class="note-share__row note-share__all">
          <input type="checkbox" t-att-checked="allChecked" t-on-change="(ev) => this.toggleAll(ev.target.checked)"/>
          <span t-esc="t('note_share.all')"/>
        </label>
        <div t-foreach="props.notes" t-as="share" t-key="share.note.id" class="note-share__note">
          <div t-if="several" class="note-share__note-row">
            <label class="note-share__row note-share__note-check">
              <input type="checkbox" t-att-checked="noteChecked(share)"
                     t-on-change="(ev) => this.toggleNote(share.note.id, ev.target.checked)"/>
              <span class="note-share__label" t-esc="share.note.title || t('label.untitled')"/>
            </label>
            <button type="button" class="note-share__expand"
                    t-att-aria-expanded="state.expanded[share.note.id] ? 'true' : 'false'"
                    t-att-aria-label="t('note_share.note_items', { title: share.note.title || t('label.untitled') })"
                    t-on-click="() => this.toggleExpanded(share.note.id)">
              <span class="note-share__chevron" aria-hidden="true">›</span>
            </button>
          </div>
          <t t-if="!several or state.expanded[share.note.id]">
            <label class="note-share__row note-share__item note-share__item--header">
              <input type="checkbox" t-att-checked="isChecked(share.note.id, 'header')"
                     t-on-change="() => this.toggle(share.note.id, 'header')"/>
              <span class="note-share__label">
                <t t-esc="t('note_share.header')"/>
                <t t-if="headerText(share)"> — <t t-esc="headerText(share)"/></t>
              </span>
            </label>
            <label t-foreach="share.note.entries" t-as="entry" t-key="entry.id" class="note-share__row note-share__item">
              <input type="checkbox" t-att-checked="isChecked(share.note.id, entry.id)"
                     t-att-disabled="isMissing(share, entry.id)"
                     t-on-change="() => this.toggle(share.note.id, entry.id)"/>
              <span class="note-share__label" t-esc="entryLabel(share, entry)"/>
              <span t-if="mediaOf(share, entry.id)" class="note-share__size" t-esc="sizeText(mediaOf(share, entry.id))"/>
            </label>
          </t>
        </div>
        <fieldset class="note-share__group note-share__options">
          <t t-foreach="optionRows" t-as="row" t-key="row.key">
            <label t-if="row.key !== 'odooLink' or hasOdooLink"
                   t-att-class="'note-share__row note-share__option note-share__option--' + row.key">
              <input type="checkbox" t-att-checked="state.options[row.key]"
                     t-on-change="(ev) => this.setOption(row.key, ev.target.checked)"/>
              <span t-esc="t(row.label)"/>
            </label>
          </t>
        </fieldset>
        <fieldset class="note-share__group note-share__format">
          <label class="note-share__row">
            <input type="radio" name="note-share-format" value="text" t-att-checked="state.format === 'text'"
                   t-on-change="() => this.setFormat('text')"/>
            <span t-esc="t('note_share.format.text')"/>
          </label>
          <label class="note-share__row">
            <input type="radio" name="note-share-format" value="markdown" t-att-checked="state.format === 'markdown'"
                   t-on-change="() => this.setFormat('markdown')"/>
            <span t-esc="t('note_share.format.markdown')"/>
          </label>
        </fieldset>
        <fieldset class="note-share__group note-share__mode">
          <label class="note-share__row">
            <input type="radio" name="note-share-mode" value="files" t-att-checked="state.mode === 'files'"
                   t-on-change="() => this.setMode('files')"/>
            <span t-esc="t('note_share.mode.files')"/>
          </label>
          <label class="note-share__row">
            <input type="radio" name="note-share-mode" value="zip" t-att-checked="state.mode === 'zip'"
                   t-on-change="() => this.setMode('zip')"/>
            <span t-esc="t('note_share.mode.zip')"/>
          </label>
        </fieldset>
        <p t-if="checkedBytes > 0 or hasMissing" class="note-share__total" t-esc="t('note_share.size_total', { size: megabytes(checkedBytes) })"/>
        <p t-if="overLimit" class="note-share__warning" role="alert" t-esc="t('note_share.over_limit')"/>
        <p t-if="state.flash" class="note-share__flash" role="status" t-esc="state.flash"/>
        <div t-if="state.zip" class="note-share__progress" role="status">
          <span t-esc="t('note_share.zipping')"/>
          <progress t-att-max="state.zip.total || 1" t-att-value="state.zip.done"/>
          <button type="button" class="note-share__btn note-share__cancel" t-on-click="() => this.cancelZip()"
                  t-esc="t('note_share.cancel')"/>
        </div>
        <div class="note-share__actions">
          <button type="button" class="note-share__btn note-share__share" t-att-disabled="!canSend"
                  t-on-click="() => this.share()" t-esc="t('note_share.share')"/>
          <button type="button" class="note-share__btn note-share__copy" t-att-disabled="!canSend"
                  t-on-click="() => this.copy()" t-esc="t('note_share.copy')"/>
          <button type="button" class="note-share__btn note-share__print" t-att-disabled="!canSend"
                  t-on-click="() => this.print()" t-esc="t('note_share.print')"/>
          <button type="button" class="note-share__btn note-share__to-qr" t-att-disabled="!qrNote or state.busy"
                  t-on-click="() => this.toQr()" t-esc="t('note_share.to_qr')"/>
        </div>
        <button type="button" class="note-share__close" t-on-click="() => this.close()" t-esc="t('button.close')"/>
      </div>
    </div>`;

    optionRows = OPTION_ROWS;

    declare state: SheetState;

    private panel = useRef("panel");
    private entry!: BackEntry;
    private focus = new SheetFocus();
    private flashTimer: ReturnType<typeof setTimeout> | null = null;
    /** The id of the zip being written; null when none is, or once it is cancelled. */
    private zipId: string | null = null;
    /** The press on the shade started there (not a tap that began on the panel). */
    shadeDown = false;
    /** « As QR » was tapped: the sheet is leaving, a second tap does nothing. */
    private leaving = false;
    private onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") this.close();
    };

    setup() {
        const settings = noteShareSettings();
        const checked: Record<string, Record<string, boolean>> = {};
        for (const share of this.props.notes as ShareNote[]) {
            checked[share.note.id] = Object.fromEntries(
                noteIds(share).map((id) => [id, !share.media.some((m) => m.entryId === id && m.size === null)]));
        }
        this.state = useState<SheetState>({
            checked,
            expanded: {},
            options: settings.options,
            format: settings.format,
            mode: settings.mode,
            busy: false,
            flash: "",
            zip: null,
        });
        this.entry = new BackEntry("noteShare", () => {
            this.cancelZip();
            this.props.onClose();
        });
        onMounted(() => {
            this.entry.open();
            document.addEventListener("keydown", this.onKey);
            this.focus.take(this.panel.el);
        });
        onWillUnmount(() => {
            document.removeEventListener("keydown", this.onKey);
            this.cancelZip();
            if (this.flashTimer !== null) clearTimeout(this.flashTimer);
            this.entry.dispose();
            this.focus.give(this.panel.el);
        });
    }

    private get notes(): ShareNote[] {
        return this.props.notes as ShareNote[];
    }

    isChecked(noteId: string, id: string): boolean {
        return this.state.checked[noteId]?.[id] === true;
    }

    /** The media of an entry, if it has one. */
    mediaOf(share: ShareNote, entryId: string): ShareMedia | undefined {
        return share.media.find((m) => m.entryId === entryId);
    }

    /** The entry's file was not found: its box stays unchecked and off. */
    isMissing(share: ShareNote, id: string): boolean {
        return this.mediaOf(share, id)?.size === null;
    }

    get hasMissing(): boolean {
        return this.notes.some((share) => share.media.some((m) => m.size === null));
    }

    /** A size in megabytes, one decimal, in the language of the app. */
    megabytes(bytes: number): string {
        const nf = new Intl.NumberFormat(getCurrentLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
        return this.t("note_share.size_mb", { mb: nf.format(bytes / (1024 * 1024)) });
    }

    /** A media's size, or « not found ». */
    sizeText(media: ShareMedia | undefined): string {
        if (!media) return "";
        return media.size === null ? this.t("note_share.missing") : this.megabytes(media.size);
    }

    /** Every box that can be checked is checked. */
    get allChecked(): boolean {
        return this.notes.every((share) =>
            noteIds(share).every((id) => this.isMissing(share, id) || this.isChecked(share.note.id, id)));
    }

    /** The number of checked boxes, over all the notes. */
    get selectedCount(): number {
        let count = 0;
        for (const share of this.notes) {
            count += noteIds(share).filter((id) => this.isChecked(share.note.id, id)).length;
        }
        return count;
    }

    /** The total size of the checked media files; a file not found counts 0. */
    get checkedBytes(): number {
        let total = 0;
        for (const share of this.notes) {
            for (const media of share.media) {
                if (this.isChecked(share.note.id, media.entryId)) total += media.size ?? 0;
            }
        }
        return total;
    }

    /** The checked files weigh more than SHARE_WARN_BYTES. */
    get overLimit(): boolean {
        return this.checkedBytes > SHARE_WARN_BYTES;
    }

    /** Something is checked and no share is running. */
    get canSend(): boolean {
        return this.selectedCount > 0 && !this.state.busy;
    }

    /** The one note with something checked, or null when none or several have. */
    get qrNote(): ShareNote | null {
        const checked = this.notes.filter((share) => noteIds(share).some((id) => this.isChecked(share.note.id, id)));
        return checked.length === 1 ? checked[0] : null;
    }

    /** The « Odoo link » option shows only when a note has a record in Odoo. */
    get hasOdooLink(): boolean {
        return this.notes.some((share) => share.odooUrls.length > 0);
    }

    /** The title, then the tags as #names, as the header box sums them up. */
    headerText(share: ShareNote): string {
        const tags = share.tags.map((tag) => `#${tag.name}`).join(" ");
        return [share.note.title, tags].filter(Boolean).join(" ");
    }

    /**
     * What an entry's box shows: its text's first line, its date, its point,
     * a track's name, distance and elapsed time, or its file name.
     */
    entryLabel(share: ShareNote, entry: NoteEntry): string {
        switch (entry.type) {
            case "text":
                return ((entry.params as NoteEntryTextParams).text ?? "").split("\n")[0];
            case "date": {
                const value = (entry.params as NoteEntryDateParams).date ?? "";
                const date = new Date(value.length <= 10 ? `${value}T12:00:00` : value);
                return `📅 ${isNaN(date.getTime()) ? value : date.toLocaleDateString(getCurrentLocale())}`;
            }
            case "geolocation": {
                const p = entry.params as NoteEntryGeolocationParams;
                return `📍 ${p.latitude.toFixed(6)}, ${p.longitude.toFixed(6)}`;
            }
            case "track":
                return `🗺️ ${trackSummary(entry.params as NoteEntryTrackParams)}`;
            default: {
                const icon = entry.type === "photo" ? "📷" : entry.type === "audio" ? "🎤" : entry.type === "file" ? "📎" : "🎬";
                const media = share.media.find((m) => m.entryId === entry.id);
                const path = (entry.params as { path?: string }).path ?? "";
                return `${icon} ${media?.name ?? path.split("/").pop() ?? ""}`;
            }
        }
    }

    /** The sheet holds several notes: each gets a box of its own and folds its elements. */
    get several(): boolean {
        return this.notes.length > 1;
    }

    /** Every box of the note that can be checked is checked. */
    noteChecked(share: ShareNote): boolean {
        return noteIds(share).every((id) => this.isMissing(share, id) || this.isChecked(share.note.id, id));
    }

    /** Checks or unchecks the whole note; a missing file stays unchecked. */
    toggleNote(noteId: string, on: boolean): void {
        const share = this.notes.find((n) => n.note.id === noteId);
        if (!share) return;
        for (const id of noteIds(share)) this.state.checked[noteId][id] = on && !this.isMissing(share, id);
    }

    toggleExpanded(noteId: string): void {
        this.state.expanded[noteId] = !this.state.expanded[noteId];
    }

    toggleAll(on: boolean): void {
        for (const share of this.notes) this.toggleNote(share.note.id, on);
    }

    toggle(noteId: string, id: string): void {
        const boxes = this.state.checked[noteId];
        const share = this.notes.find((n) => n.note.id === noteId);
        if (boxes && share && !this.isMissing(share, id)) boxes[id] = !boxes[id];
    }

    setOption(key: keyof ShareOptions, on: boolean): void {
        this.state.options[key] = on;
        this.saveSettings();
    }

    setFormat(format: ShareFormat): void {
        this.state.format = format;
        this.saveSettings();
    }

    setMode(mode: ShareMode): void {
        this.state.mode = mode;
        this.saveSettings();
    }

    private saveSettings(): void {
        setNoteShareSettings({ options: { ...this.state.options }, format: this.state.format, mode: this.state.mode });
    }

    /** The checked ids per note, as composeShareText reads them. */
    private selection(): ShareSelection {
        const selection: ShareSelection = {};
        for (const share of this.notes) {
            selection[share.note.id] = new Set(noteIds(share).filter((id) => this.isChecked(share.note.id, id)));
        }
        return selection;
    }

    /** The checked media whose file exists, in the notes' order. */
    private checkedMedia(): ShareMedia[] {
        return this.notes.flatMap((share) =>
            share.media.filter((m) => m.size !== null && this.isChecked(share.note.id, m.entryId)));
    }

    private composedText(): string {
        return composeShareText(this.notes, this.selection(), { ...this.state.options }, this.state.format, getCurrentLocale());
    }

    /** The note titles, as the chooser's subject and the zip's name. */
    private get shareTitle(): string {
        return this.notes.map((share) => share.note.title).filter(Boolean).join(", ");
    }

    /**
     * Android's chooser, the note titles as subject: in « Text and files »
     * mode the composed text and the checked files, copied to cache/share;
     * in « .zip » mode the single zip of shareZip.
     */
    async share(): Promise<void> {
        if (!this.canSend) return;
        this.state.busy = true;
        try {
            if (this.state.mode === "zip") {
                await this.shareZip();
                return;
            }
            const files = await stageShareFiles(this.checkedMedia());
            await Share.share({
                title: this.shareTitle,
                text: this.composedText(),
                ...(files.length > 0 ? { files } : {}),
                dialogTitle: this.t("note_share.dialog_title"),
            });
        } catch (e: any) {
            if (!isShareCancelled(e)) {
                console.warn("note share: share failed", e);
                await Dialog.alert({ title: this.t("note_share.dialog_title"), message: String(e?.message ?? e) });
            }
        } finally {
            this.state.busy = false;
        }
    }

    /**
     * What the zip holds, texts first, for the notes with something
     * checked: per note its composed text as note.txt (note.md in
     * Markdown), its note.json (toShareJson) and its checked files that
     * exist under media/, named by shareFileNames within the note. One note
     * writes them at the zip's root; a sheet of several notes puts each
     * note in a folder of its own, named after its title (noteFolderNames).
     */
    private zipLayout(): { media: ShareMedia[]; names: string[]; texts: ZipText[] } {
        const selection = this.selection();
        const notes = this.notes.filter((share) => selection[share.note.id].size > 0);
        const folders = noteFolderNames(notes.map((share) => share.note.title));
        const textName = this.state.format === "markdown" ? "note.md" : "note.txt";
        const media: ShareMedia[] = [];
        const names: string[] = [];
        const texts: ZipText[] = [];
        notes.forEach((share, i) => {
            const prefix = this.several ? `${folders[i]}/` : "";
            const checked = selection[share.note.id];
            const own = share.media.filter((m) => m.size !== null && checked.has(m.entryId));
            const ownNames = shareFileNames(own);
            const zipNames = new Map(own.map((m, k) => [m.entryId, ownNames[k]]));
            const text = composeShareText(
                [share], selection, { ...this.state.options }, this.state.format, getCurrentLocale());
            texts.push(
                { name: `${prefix}${textName}`, text },
                { name: `${prefix}note.json`, text: toShareJson(share, checked, zipNames, { ...this.state.options }) },
            );
            media.push(...own);
            names.push(...ownNames.map((name) => `${prefix}media/${name}`));
        });
        return { media, names, texts };
    }

    /**
     * Writes the zip of zipLayout natively in cache/share, named after the
     * titles, the files read in place. The progress events of this zip's id
     * feed state.zip. The id is held from the first step, so cancelZip
     * during the preparation stops the zip before it starts; a zip that
     * ends after cancelZip is not shared; the cancel rejection reaches
     * share(), which shows nothing for it.
     */
    private async shareZip(): Promise<void> {
        const { media, names, texts } = this.zipLayout();
        const id = `note-share-${Date.now()}-${++zipSeq}`;
        this.zipId = id;
        this.state.zip = { done: 0, total: 0 };
        let listener: PluginListenerHandle | null = null;
        try {
            const { dir, sources } = await zipPaths(media);
            listener = await NoteShare.addListener("noteShareProgress", (ev: NoteShareProgress) => {
                if (ev.id === id && this.state.zip) this.state.zip = { done: ev.done, total: ev.total };
            });
            if (this.zipId !== id) return;
            const zip = await NoteShare.zip({
                id,
                out: `${dir}/${this.shareTitle}.zip`,
                files: media.map((_, i) => ({ path: sources[i], name: names[i] })),
                texts,
            });
            if (this.zipId !== id) return;
            this.zipId = null;
            this.state.zip = null;
            await Share.share({
                title: this.shareTitle,
                files: [fileUri(zip.path)],
                dialogTitle: this.t("note_share.dialog_title"),
            });
        } finally {
            if (this.zipId === id) this.zipId = null;
            this.state.zip = null;
            await listener?.remove();
        }
    }

    /** Stops the zip being written, if any; its partial file is deleted natively. */
    cancelZip(): void {
        if (this.zipId === null) return;
        const id = this.zipId;
        this.zipId = null;
        NoteShare.cancel({ id }).catch((e) => console.warn("note share: cancel failed", e));
    }

    /** The composed text to the clipboard; the write starts inside the tap, as the clipboard asks. */
    async copy(): Promise<void> {
        if (!this.canSend) return;
        try {
            await navigator.clipboard.writeText(this.composedText());
            this.showFlash(this.t("note_share.copied"));
        } catch (e) {
            console.warn("note share: copy refused", e);
            this.showFlash(this.t("note_share.copy_failed"));
        }
    }

    /** The checked elements as a document for Android's print dialog (print, or save as PDF). */
    async print(): Promise<void> {
        if (!this.canSend) return;
        this.state.busy = true;
        try {
            const selection = this.selection();
            const thumbs = await printThumbs(this.notes, selection);
            const html = composePrintHtml(this.notes, selection, { ...this.state.options }, getCurrentLocale(), thumbs);
            await NoteShare.print({ html, title: this.shareTitle });
        } catch (e: any) {
            console.warn("note share: print failed", e);
            await Dialog.alert({ title: this.t("note_share.dialog_title"), message: String(e?.message ?? e) });
        } finally {
            this.state.busy = false;
        }
    }

    /**
     * Hands qrNote to the QR generator: a note draft in the ERPLibre format,
     * bound to the note with no Odoo task, every part on. The sheet's own
     * history entry is gone back over first (BackEntry.leaveAll), so a back
     * from the QR screen lands on the screen under the sheet. A tap while
     * it leaves does nothing, so onClose and the navigation run once.
     */
    toQr(): void {
        const share = this.qrNote;
        if (!share || this.state.busy || this.leaving) return;
        this.leaving = true;
        const ctx: WriterContext = {
            settings: getNfcSettings(), apps: [], lastTag: null, locale: getCurrentLocale(), medium: "qr",
        };
        const draft = noteWriter.newDraft(ctx);
        fillNoteDraft(draft, share.note, { odooId: null, odooUrl: null });
        putHandoff("qr", { items: [{ writerId: noteWriter.id, draft }], masked: false });
        BackEntry.leaveAll(() => {
            this.props.onClose();
            this.navigate("/options/qr");
        });
    }

    private showFlash(text: string): void {
        if (this.flashTimer !== null) clearTimeout(this.flashTimer);
        this.state.flash = text;
        this.flashTimer = setTimeout(() => {
            this.flashTimer = null;
            this.state.flash = "";
        }, FLASH_MS);
    }

    onShadeDown(): void {
        this.shadeDown = true;
    }

    onShade(): void {
        if (this.shadeDown) this.close();
        this.shadeDown = false;
    }

    /** Closes the sheet; a zip being written is cancelled first. */
    close(): void {
        this.cancelZip();
        this.entry.close();
    }
}
