import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import type { Note, NoteEntryType } from "../../../models/note";
import { NoteFile, noteFileAvailable } from "../../../plugins/noteFilePlugin";
import type { FileInfo } from "../../../plugins/noteFilePlugin";
import type { NoteDates, NoteLink } from "../../../services/databaseService";
import { formatDateTime, probeFileEntries } from "../../../services/note/noteFileEntry";
import { noteInfoSummary, type NoteInfoSummary } from "../../../services/note/noteInfo";
import { formatBytes } from "../../../utils/formatBytes";

/** One row of the panel: a label and one or more lines of value. */
interface InfoRow {
    key: string;
    label: string;
    lines: string[];
}

/** Entry types in the order the panel lists them. */
const TYPE_ORDER: NoteEntryType[] = ["text", "photo", "video", "audio", "file", "date", "geolocation", "track"];

/**
 * The « i » panel of a note, over the note (fixed overlay, role dialog),
 * opened by the top bar's « i » in edit mode. Props: note, onClose.
 *
 * On mount it reads the note's dates, links and sync info, and, where the
 * native plugin exists, a light probe of each file entry; a read that
 * fails leaves its rows at their empty value (dates unknown, no link,
 * never synced). The rows come from noteInfoSummary: creation date and
 * modification date (« unknown » for a note older than the date
 * columns), the entries by type, the files with their sizes linked and
 * in the app plus those not found and the links without a lasting
 * permission, the Odoo state with the files left out for their size,
 * tags, priority and pin. Close, Escape and a tap on the shade call
 * onClose.
 */
export class NoteInfoComponent extends EnhancedComponent {
    static props = {
        note: Object,
        onClose: Function,
    };

    static template = xml`
    <div class="note-info" t-on-click.self="() => this.props.onClose()">
      <div class="note-info__panel" role="dialog" aria-modal="true" tabindex="-1" t-ref="panel"
           aria-labelledby="note-info-title">
        <p id="note-info-title" class="note-info__title">
          <span class="note-info__icon" aria-hidden="true">ℹ</span>
          <span class="note-info__name" t-esc="t('aria.note_info')"/>
        </p>
        <dl class="note-info__rows">
          <div t-foreach="rows" t-as="row" t-key="row.key" t-att-class="'note-info__row note-info__' + row.key">
            <dt class="note-info__label" t-esc="row.label"/>
            <dd class="note-info__value">
              <span t-foreach="row.lines" t-as="line" t-key="line_index" class="note-info__line" t-esc="line"/>
            </dd>
          </div>
        </dl>
        <div class="note-info__actions">
          <button type="button" class="note-info__close"
                  t-on-click.stop.prevent="() => this.props.onClose()" t-esc="t('button.close')"/>
        </div>
      </div>
    </div>`;

    private panel = useRef("panel");
    private onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") this.props.onClose();
    };

    setup() {
        this.state = useState({
            dates: { createdAt: null, modifiedAt: null } as NoteDates,
            links: [] as NoteLink[],
            lastSyncedAt: null as string | null,
            files: {} as Record<string, FileInfo>,
        });
        onMounted(() => {
            document.addEventListener("keydown", this.onKey);
            this.panel.el?.focus();
            void this.load();
        });
        onWillUnmount(() => document.removeEventListener("keydown", this.onKey));
    }

    /** Reads the dates, links, sync info and light probes, each on its own: one failing leaves the others. */
    private async load(): Promise<void> {
        const note = this.props.note as Note;
        const db = this.databaseService;
        const [dates, links, sync, files] = await Promise.all([
            db.getNoteDates(note.id).catch(() => null),
            db.getNoteLinks(note.id).catch(() => null),
            db.getNoteSyncInfo(note.id).catch(() => null),
            noteFileAvailable()
                ? probeFileEntries(note.entries ?? [], (path) => NoteFile.probe({ path, light: true })).catch(() => null)
                : Promise.resolve(null),
        ]);
        if (dates) this.state.dates = dates;
        if (links) this.state.links = links;
        if (sync) this.state.lastSyncedAt = sync.lastSyncedAt ?? null;
        if (files) this.state.files = files;
    }

    get summary(): NoteInfoSummary {
        return noteInfoSummary(this.props.note, this.state.dates, this.state.files, this.state.links, this.state.lastSyncedAt);
    }

    get rows(): InfoRow[] {
        const s = this.summary;
        const lang = getCurrentLocale();
        const size = (n: number) => formatBytes(n, lang);
        const date = (iso: string | null) => (iso && formatDateTime(iso)) || this.t("note_info.unknown");
        const rows: InfoRow[] = [];
        const add = (key: string, label: string, lines: string[]) => {
            const kept = lines.filter((l) => l !== "");
            if (kept.length) rows.push({ key, label, lines: kept });
        };
        add("created", this.t("note_info.created"), [
            date(s.createdAt),
            this.t("note_info.modified") + " " + date(s.modifiedAt),
        ]);
        const types = TYPE_ORDER.filter((type) => s.entries.byType[type])
            .map((type) => this.typeLabel(type) + " " + s.entries.byType[type]);
        add("entries", this.t("note_info.entries"), [
            String(s.entries.total) + (types.length ? " — " + types.join(", ") : ""),
        ]);
        if (s.files.count > 0) {
            add("files", this.t("note_info.files"), [
                this.t("note_info.files_detail", {
                    count: s.files.count,
                    total: size(s.files.bytes),
                    linked: size(s.files.linkedBytes),
                    app: size(s.files.appBytes),
                }),
                s.files.missing ? this.t("note_info.missing", { count: s.files.missing }) : "",
                s.files.notPersisted ? this.t("note_info.not_persisted", { count: s.files.notPersisted }) : "",
            ]);
        }
        add("odoo", this.t("note_file.info_odoo"), [
            s.odoo.lastSyncedAt
                ? this.t("note_info.odoo_synced", { date: formatDateTime(s.odoo.lastSyncedAt), servers: s.odoo.servers })
                : this.t("note_info.odoo_never"),
            s.odoo.skippedTooBig ? this.t("note_info.odoo_skipped", { count: s.odoo.skippedTooBig }) : "",
        ]);
        add("tags", this.t("note_info.tags"), [String(s.tags)]);
        add("priority", this.t("note_info.priority"), [s.priority ? "P" + s.priority : ""]);
        add("pinned", this.t("note_info.pinned"), [s.pinned ? "✓" : ""]);
        return rows;
    }

    /** The name of an entry type, as the note's buttons give it. */
    private typeLabel(type: NoteEntryType): string {
        switch (type) {
            case "text":
                return this.t("label.text");
            case "photo":
                return this.t("label.photo");
            case "video":
                return this.t("label.video");
            case "audio":
                return this.t("label.audio");
            case "file":
                return this.t("label.file");
            case "date":
                return this.t("label.date");
            case "geolocation":
                return this.t("label.location");
            default:
                return this.t("track.label");
        }
    }
}
