import { xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import type { NoteEntryFileParams } from "../../../models/note";
import { noteFileAvailable } from "../../../plugins/noteFilePlugin";
import type { FileInfo } from "../../../plugins/noteFilePlugin";
import { isFileGone, mimeFamily } from "../../../services/note/noteFileEntry";
import { formatBytes } from "../../../utils/formatBytes";

import { NoteEntryMissingComponent, openWithOtherApp } from "../missing/note_entry_missing_component";

/** The icon shown for each MIME family. */
const FAMILY_ICONS: Record<ReturnType<typeof mimeFamily>, string> = {
    image: "🖼️",
    video: "🎬",
    audio: "🎵",
    pdf: "📄",
    text: "📝",
    archive: "🗜️",
    other: "📎",
};

/**
 * An entry of type "file": any file, opened by another app. Props: id,
 * params (NoteEntryFileParams) and fileInfo (its light probe, if any). It
 * shows an icon of the MIME family, the name, the size (probed, else the
 * one remembered at pick time, left out when neither is known) and
 * « Open with… » where the native plugin exists. A probe that finds the
 * file gone or its access removed gives the shared missing block instead.
 */
export class NoteEntryFileComponent extends EnhancedComponent {
    static template = xml`
        <div class="note-entry__wrapper note-entry__file">
            <NoteEntryMissingComponent
                t-if="isGone"
                id="props.id"
                params="props.params"
                fileInfo="props.fileInfo"
            />
            <t t-else="">
                <span class="note-entry__file__icon" aria-hidden="true" t-esc="icon"/>
                <div class="note-entry__file__data">
                    <span class="note-entry__file__name" t-esc="props.params.name or t('label.file')"/>
                    <span t-if="size" class="note-entry__file__size" t-esc="size"/>
                </div>
                <button
                    t-if="available"
                    type="button"
                    class="note-entry__file__open"
                    t-on-click.stop.prevent="onClickOpen"
                    t-esc="t('note_file.open_with')"
                />
            </t>
        </div>
    `;

    static components = { NoteEntryMissingComponent };

    get params(): NoteEntryFileParams {
        return this.props.params as NoteEntryFileParams;
    }

    get isGone(): boolean {
        return isFileGone(this.props.fileInfo as FileInfo | undefined);
    }

    get icon(): string {
        return FAMILY_ICONS[mimeFamily(this.params.mimeType)];
    }

    get size(): string {
        const bytes = (this.props.fileInfo as FileInfo | undefined)?.size ?? this.params.size;
        return bytes === undefined ? "" : formatBytes(bytes, getCurrentLocale());
    }

    get available(): boolean {
        return noteFileAvailable();
    }

    async onClickOpen() {
        await openWithOtherApp(this.params);
    }
}
