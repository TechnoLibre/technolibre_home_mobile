import { xml } from "@odoo/owl";

import { Dialog } from "@capacitor/dialog";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { t } from "../../../i18n";
import { Events } from "../../../constants/events";
import type { NoteFileRef } from "../../../models/note";
import { NoteFile, noteFileAvailable } from "../../../plugins/noteFilePlugin";
import type { FileInfo } from "../../../plugins/noteFilePlugin";
import { fileState, isFileGone } from "../../../services/note/noteFileEntry";

/**
 * Hands an entry's file to Android's « open with » chooser, with the MIME
 * type remembered in params when there is one. A rejection shows a
 * translated alert; the plugin's own message goes to console.warn.
 */
export async function openWithOtherApp(params: NoteFileRef): Promise<void> {
    const options: { path: string; mimeType?: string } = { path: params.path };
    if (params.mimeType) options.mimeType = params.mimeType;
    try {
        await NoteFile.open(options);
    } catch (e: unknown) {
        console.warn("[NoteFile] open failed:", e instanceof Error ? e.message : String(e));
        await Dialog.alert({ message: t("note_file.open_failed") });
    }
}

/**
 * What a photo, video or file entry shows in place of a file it cannot
 * display. Props: id (the entry), params (its NoteFileRef), fileInfo (its
 * probe, if any) and kind ("image" or "video", for the fallback only).
 *
 * A probe that finds the file gone, or its access removed, gives the grey
 * `.note-entry__missing` block: the matching label, the name remembered in
 * params and « Link again… », which triggers RELINK_ENTRY {entryId} for
 * the note to pick a new file for the same entry.
 *
 * Otherwise, given a kind, it gives the fallback of a file that exists but
 * that the WebView cannot render: a line saying so and « Open with… »,
 * which hands the file to another app. Without a kind it renders nothing.
 *
 * Both buttons need the native plugin and are left out where it is absent.
 */
export class NoteEntryMissingComponent extends EnhancedComponent {
    static template = xml`
        <div
            t-if="isGone"
            class="note-entry__missing"
        >
            <span
                t-if="isDenied"
                class="note-entry__missing__label"
                t-esc="t('note_file.access_removed')"
            />
            <span
                t-else=""
                class="note-entry__missing__label"
                t-esc="t('note_file.missing')"
            />
            <span
                t-if="props.params.name"
                class="note-entry__missing__name"
                t-esc="props.params.name"
            />
            <button
                t-if="available"
                type="button"
                class="note-entry__missing__relink"
                t-on-click.stop.prevent="onClickRelink"
                t-esc="t('note_file.relink')"
            />
        </div>
        <div
            t-elif="props.kind"
            class="note-entry__fallback"
        >
            <span
                t-if="props.kind === 'image'"
                class="note-entry__fallback__label"
                t-esc="t('note_file.cannot_display')"
            />
            <span
                t-else=""
                class="note-entry__fallback__label"
                t-esc="t('note_file.cannot_play')"
            />
            <span
                t-if="props.params.name"
                class="note-entry__missing__name"
                t-esc="props.params.name"
            />
            <button
                t-if="available"
                type="button"
                class="note-entry__open-with"
                t-on-click.stop.prevent="onClickOpenWith"
                t-esc="t('note_file.open_with')"
            />
        </div>
    `;

    get isGone(): boolean {
        return isFileGone(this.props.fileInfo as FileInfo | undefined);
    }

    get isDenied(): boolean {
        return fileState(this.props.fileInfo as FileInfo | undefined) === "denied";
    }

    get available(): boolean {
        return noteFileAvailable();
    }

    onClickRelink() {
        this.eventBus.trigger(Events.RELINK_ENTRY, { entryId: this.props.id });
    }

    async onClickOpenWith() {
        await openWithOtherApp(this.props.params);
    }
}
