import { onWillUnmount, useState, xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { ErrorMessages } from "../../constants/errorMessages";
import { getCurrentLocale, t } from "../../i18n";
import type { NoteEntryTrackParams } from "../../models/note";
import { TrackRecorder } from "../../plugins/trackRecorderPlugin";
import { loadDataMapInput, trackWhere } from "../../services/dataMap";
import type { TrackWhere } from "../../services/dataMap";
import { trackDetail } from "../../services/map/trackDetail";
import { deleteTrackEntry, moveTrackEntry, writeTrackParams } from "../../services/map/trackEntryEdit";
import { openTrackInMapApp, shareTrackFile, shareTrackText } from "../../services/map/trackExport";
import type { TrackFileFormat } from "../../services/map/trackExport";
import { formatDuration, formatKm } from "../../services/map/trackFormat";
import { trackCoordinatesText, trackShareText } from "../../services/map/trackFormats";
import { trackHold } from "../../services/map/trackOdoo";
import type { TrackHold } from "../../services/map/trackOdoo";
import type { TrackPoint } from "../../services/map/trackStats";
import { BiometryUtils } from "../../utils/biometryUtils";
import { ActionSheetComponent } from "../action_sheet/action_sheet_component";
import type { SheetGroup } from "../action_sheet/action_sheet_component";
import { exportGroups, holdGroups, trackActionGroups, trackOdooLine } from "./trackMenuModel";
import type { TrackActionId, TrackOdooLine } from "./trackMenuModel";
import { moveConfirmLines } from "./trackMoveModel";
import { TrackMovePickerComponent } from "./track_move_picker_component";

/** How long a flash under the ⋯ stays, in ms. */
const FLASH_MS = 1500;

/** Which sheet is open: the actions, the format choice, or the hold choice. */
type SheetKind = "actions" | "export" | "hold";

interface OpenSheet {
    /** Changes with each sheet, so a follow-up sheet mounts afresh over a history entry of its own. */
    key: number;
    kind: SheetKind;
    title: string;
    subtitle?: string;
    text?: string;
    groups: SheetGroup[];
}

/** The date and time of `ms` in the app's locale. */
function trackDate(ms: number): string {
    return new Date(ms).toLocaleString(getCurrentLocale(), { dateStyle: "medium", timeStyle: "short" });
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The ⋯ button of a track (in its note, in the Maps list) and the action
 * sheet it opens (ActionSheetComponent, rows from trackActionGroups).
 *
 * A tap on ⋯ first reads what the sheet needs: the track's points (the
 * coordinates text is ready before the sheet shows), the live servers
 * and, for a finished track with a server, where it lives (trackWhere
 * over loadDataMapInput, local tables only) and the stop of its note's
 * sync, read from the same snapshot, for the Odoo line. Without a server
 * there is no Odoo group; while the track records, only copy, then
 * « Dans la note « … » › » outside the note screen, stats and rename.
 *
 * « Copier les coordonnées » writes the clipboard inside the tap
 * (onChoose runs in it): a write after an await loses the tap's user
 * activation and the WebView refuses it silently. Every other choice is
 * kept and run in onClose, once the sheet's popstate has landed, so a
 * follow-up sheet (format choice, hold choice) or dialog never shares
 * the first sheet's history entry.
 *
 * One action at a time (state.busy, ⋯ disabled meanwhile): a second
 * share would clear cache/share while an open chooser reads it. A short
 * flash (role="status") under ⋯ says what came of an action, a failure
 * with its message. Odoo actions only write the note and queue: each
 * ends with Events.OUTBOX_QUEUED, which flushes the outbox. « Envoyer
 * maintenant » says it queued only when sendNow reports a row ready.
 *
 * Writes go through writeTrackParams, which tells an open note screen
 * (SET_TRACK_PARAMS). Deleting asks first, then uses the host's
 * `deleteEntry` (the note screen, which checks the biometry itself), else
 * checks the biometry and removes the entry from its stored note
 * (deleteTrackEntry). `onChanged` runs after any write, for a host that
 * lists tracks.
 *
 * Outside the note screen (`from` other than "note"), the Trace group
 * starts with « Dans la note « … » › », which opens the note. « Déplacer
 * vers une autre note… » (finished tracks) opens TrackMovePickerComponent
 * over a history entry of its own; its pick is kept, and runs in
 * onPickerClose once the picker's popstate has landed, so the
 * confirmation never shares the picker's entry. The confirmation lists
 * what the move changes in Odoo (moveConfirmLines over a fresh snapshot),
 * then moveTrackEntry moves the entry, a « Nouvelle note » being created
 * under the track's name. From the note screen the moved entry leaves
 * the screen (TRACK_ENTRY_MOVED), which unmounts this menu: done()
 * ignores a destroyed menu, so no flash shows there.
 */
export class TrackMenuComponent extends EnhancedComponent {
    static components = { ActionSheetComponent, TrackMovePickerComponent };

    static props = {
        noteId: String,
        entryId: String,
        params: Object,
        noteTitle: String,
        /** "note" or "map": which stats page « Statistiques détaillées » opens. */
        from: String,
        deleteEntry: { type: Function, optional: true },
        onChanged: { type: Function, optional: true },
    };

    static template = xml`
    <span class="track-menu">
      <button type="button" class="track-menu__btn" aria-haspopup="menu"
              t-att-aria-label="t('track.menu.open', { name: name() })"
              t-att-disabled="state.busy"
              t-on-click.stop.prevent="open">⋯</button>
      <span t-if="state.flash" class="track-menu__flash" role="status" t-esc="state.flash"/>
      <ActionSheetComponent t-if="state.sheet" t-key="state.sheet.key"
                            title="state.sheet.title" subtitle="state.sheet.subtitle" text="state.sheet.text"
                            groups="state.sheet.groups"
                            onChoose.bind="onChoose" onClose.bind="onClose"/>
      <TrackMovePickerComponent t-if="state.picker" fromNoteId="props.noteId"
                                onPick.bind="onPick" onClose.bind="onPickerClose"/>
    </span>`;

    state!: { busy: boolean; sheet: OpenSheet | null; flash: string; picker: boolean };
    private sheetCount = 0;
    /** The choice of the open sheet, run once it has closed. */
    private chosen: { kind: SheetKind; id: string } | null = null;
    /** The note picked in the move picker (null: a new note), undefined for none; run once it has closed. */
    private picked: string | null | undefined = undefined;
    private points: TrackPoint[] = [];
    private odoo: TrackOdooLine | null = null;
    /** The stop of the note's sync, read with the Odoo line; null while it syncs or unknown. */
    private noteStop: TrackHold | null = null;
    private flashTimer: ReturnType<typeof setTimeout> | null = null;
    private destroyed = false;

    setup() {
        this.state = useState({ busy: false, sheet: null, flash: "", picker: false });
        onWillUnmount(() => {
            this.destroyed = true;
            if (this.flashTimer !== null) clearTimeout(this.flashTimer);
        });
    }

    /** The track's name, else its note's title, else « Trace ». */
    name(): string {
        const p = this.props.params as NoteEntryTrackParams;
        return p.name?.trim() || this.props.noteTitle || t("track.label");
    }

    private get params(): NoteEntryTrackParams {
        return this.props.params;
    }

    private get recording(): boolean {
        return this.params.state !== "done";
    }

    private get hold(): TrackHold | null {
        return trackHold(this.params);
    }

    /** Reads the points and the Odoo line, then shows the actions. */
    async open(): Promise<void> {
        if (this.state.busy || this.state.sheet || this.state.picker) return;
        this.state.busy = true;
        try {
            this.points = await this.trackStore.listPoints(this.props.entryId);
            this.odoo = await this.odooLine();
        } catch (e) {
            this.done(errorText(e));
            return;
        }
        if (this.destroyed) return;
        this.state.busy = false;
        const p = this.params;
        this.showSheet("actions", {
            title: this.name(),
            subtitle: `${trackDate(p.startedAt)} · ${formatKm(p.distanceM)} km · ${formatDuration(p.elapsedS)}`,
            groups: trackActionGroups({
                recording: this.recording,
                odoo: this.odoo,
                hold: this.hold,
                noteTitle: this.props.from === "note" ? null : (this.props.noteTitle ?? ""),
            }),
        });
    }

    /**
     * The Odoo line, or null without a live server or while recording.
     * Sets noteStop from the snapshot, by the note that holds the entry.
     */
    private async odooLine(): Promise<TrackOdooLine | null> {
        this.noteStop = null;
        let live: Set<string>;
        try {
            live = await this.databaseService.getLiveSyncConfigIds();
        } catch {
            return null;
        }
        if (live.size === 0 || this.recording) return null;
        let where: TrackWhere | null = null;
        try {
            const input = await loadDataMapInput(this.databaseService);
            where = trackWhere(input, this.props.entryId);
            if (where) this.noteStop = input.syncStopped.get(where.noteId) ?? null;
        } catch (e) {
            console.warn("[track] where the track lives is unknown:", e);
        }
        return trackOdooLine(where, this.hold, this.noteStop);
    }

    private showSheet(kind: SheetKind, sheet: Omit<OpenSheet, "key" | "kind">): void {
        this.chosen = null;
        this.state.sheet = { key: ++this.sheetCount, kind, ...sheet };
    }

    /** Inside the tap: copy writes the clipboard now, any other choice waits for onClose. */
    onChoose(id: string): void {
        const kind = this.state.sheet?.kind ?? "actions";
        if (kind === "actions" && id === "copy") {
            this.copy();
            return;
        }
        this.chosen = { kind, id };
    }

    /** The sheet's popstate landed: the sheet goes, then its choice runs. */
    onClose(): void {
        const chosen = this.chosen;
        this.chosen = null;
        this.state.sheet = null;
        if (!chosen || this.destroyed) return;
        void this.run(chosen.kind, chosen.id);
    }

    /** Inside the tap of the picker: the note is kept, and moved to once the picker has closed. */
    onPick(noteId: string | null): void {
        this.picked = noteId;
    }

    /** The picker's popstate landed: the picker goes, then the move asks and runs. */
    onPickerClose(): void {
        const picked = this.picked;
        this.picked = undefined;
        this.state.picker = false;
        if (picked === undefined || this.destroyed) return;
        void this.runMove(picked);
    }

    /** Writes the coordinates text, synchronously within the tap. */
    private copy(): void {
        const text = trackCoordinatesText(this.points);
        if (text === null) {
            this.flash(t("track.no_points"));
            return;
        }
        let write: Promise<void>;
        try {
            write = navigator.clipboard.writeText(text);
        } catch {
            this.flash(t("track.menu.copy_failed"));
            return;
        }
        write.then(
            () => this.flash(t("track.menu.copied")),
            () => this.flash(t("track.menu.copy_failed")),
        );
    }

    private async run(kind: SheetKind, id: string): Promise<void> {
        if (this.state.busy) return;
        this.state.busy = true;
        let message = "";
        try {
            if (kind === "export") message = await this.exportAs(id as TrackFileFormat);
            else if (kind === "hold") message = await this.setHold(id as TrackHold);
            else message = await this.act(id as TrackActionId);
        } catch (e) {
            message = errorText(e);
        }
        this.done(message);
    }

    /** The busy and flash frame of run(), around moveTo. */
    private async runMove(toNoteId: string | null): Promise<void> {
        if (this.state.busy) return;
        this.state.busy = true;
        let message = "";
        try {
            message = await this.moveTo(toNoteId);
        } catch (e) {
            message = errorText(e);
        }
        this.done(message);
    }

    /** Ends an action: ⋯ is free again, and `message`, when any, flashes. */
    private done(message: string): void {
        if (this.destroyed) return;
        this.state.busy = false;
        if (message) this.flash(message);
    }

    private flash(message: string): void {
        if (this.destroyed) return;
        if (this.flashTimer !== null) clearTimeout(this.flashTimer);
        this.state.flash = message;
        this.flashTimer = setTimeout(() => {
            this.flashTimer = null;
            if (!this.destroyed) this.state.flash = "";
        }, FLASH_MS);
    }

    /** Runs an action of the ⋯ sheet; resolves to the message to flash, "" for none. */
    private async act(id: TrackActionId): Promise<string> {
        const entryId: string = this.props.entryId;
        switch (id) {
            case "export":
                this.openExport();
                return "";
            case "summary": {
                const name = this.name();
                await shareTrackText(name, trackShareText(name, trackDate(this.params.startedAt), trackDetail(this.points)));
                return "";
            }
            case "open_app":
                return this.openInApp();
            case "stats": {
                const url = this.props.from === "map" || !this.props.noteId
                    ? `/map/track/${encodeURIComponent(entryId)}/stats`
                    : `/note/${encodeURIComponent(this.props.noteId)}/track/${encodeURIComponent(entryId)}/stats`;
                this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url });
                return "";
            }
            case "rename":
                return this.rename();
            case "in_note":
                this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: `/note/${encodeURIComponent(this.props.noteId)}` });
                return "";
            case "move":
                this.picked = undefined;
                this.state.picker = true;
                return "";
            case "send_now": {
                const ready = await this.syncService.tracks.sendNow(entryId);
                if (ready === 0) return t("track.menu.odoo_nothing");
                this.queued();
                return t("track.menu.odoo_queued");
            }
            case "hold":
                if (this.odoo?.sent) {
                    this.showSheet("hold", {
                        title: t("track.menu.hold_title"),
                        text: t("track.menu.hold_text"),
                        groups: holdGroups(),
                    });
                    return "";
                }
                return this.setHold("keep");
            case "send_again":
                await this.write({ odooHold: undefined });
                return "";
            case "delete":
                return this.remove();
            default:
                return "";
        }
    }

    private openExport(): void {
        this.showSheet("export", { title: t("track.menu.export_title"), groups: exportGroups() });
    }

    private async exportAs(format: TrackFileFormat): Promise<string> {
        const outcome = await shareTrackFile(this.props.entryId, this.name(), format, this.trackStore);
        return outcome === "empty" ? t("track.no_points") : "";
    }

    /** Opens the GPX in a map app; with none, offers « Exporter… » instead. */
    private async openInApp(): Promise<string> {
        const outcome = await openTrackInMapApp(this.props.entryId, this.name(), this.trackStore);
        if (outcome === "empty") return t("track.no_points");
        if (outcome !== "no_app") return "";
        const { value } = await Dialog.confirm({
            message: t("track.menu.no_app"),
            okButtonTitle: t("track.menu.export"),
            cancelButtonTitle: t("button.cancel"),
        });
        if (value && !this.destroyed) this.openExport();
        return "";
    }

    private async rename(): Promise<string> {
        const { value, cancelled } = await Dialog.prompt({
            title: t("track.menu.rename"),
            message: "",
            inputText: this.name(),
            okButtonTitle: t("track.menu.rename"),
            cancelButtonTitle: t("button.cancel"),
        });
        if (cancelled) return "";
        const name = (value ?? "").trim();
        if (!name) {
            await Dialog.alert({ message: t("track.menu.rename_empty") });
            return "";
        }
        await this.write({ name });
        return "";
    }

    /**
     * Asks what the move to `toNoteId` (null: a new note named after the
     * track) changes, then moves; resolves to the flash.
     */
    private async moveTo(toNoteId: string | null): Promise<string> {
        const entryId: string = this.props.entryId;
        const input = await loadDataMapInput(this.databaseService);
        const title = toNoteId === null
            ? this.name()
            : (input.notes.find((n) => n.id === toNoteId)?.title.trim() || t("label.untitled"));
        const { value } = await Dialog.confirm({
            title: t("track.move.confirm_title", { title }),
            message: moveConfirmLines(input, entryId, { noteId: toNoteId, title }).join("\n\n"),
            okButtonTitle: t("track.move.confirm_ok"),
            cancelButtonTitle: t("button.cancel"),
        });
        if (!value) return "";
        const to = toNoteId ?? { id: this.noteService.getNewId(), title, date: new Date().toISOString() };
        const outcome = await moveTrackEntry(
            { notes: this.noteService, bus: this.eventBus, tracks: this.syncService.tracks },
            this.props.noteId, to, entryId,
        );
        if (outcome !== "moved") return t("track.move.refused");
        this.queued();
        this.props.onChanged?.();
        return t("track.move.done", { title });
    }

    private async setHold(hold: TrackHold): Promise<string> {
        await this.write({ odooHold: hold });
        return "";
    }

    /** Writes `patch` into the entry, then queues: the planner reads the new params at the flush. */
    private async write(patch: Partial<NoteEntryTrackParams>): Promise<void> {
        await writeTrackParams(
            { notes: this.noteService, bus: this.eventBus },
            this.props.noteId, this.props.entryId, patch,
        );
        this.queued();
        this.props.onChanged?.();
    }

    private async remove(): Promise<string> {
        const { value } = await Dialog.confirm({
            title: t("track.menu.delete_title"),
            message: t("data_map.action.delete_track.text"),
            okButtonTitle: t("track.menu.delete"),
            cancelButtonTitle: t("button.cancel"),
        });
        if (!value) return "";
        const entryId: string = this.props.entryId;
        if (this.props.deleteEntry) {
            await this.props.deleteEntry(entryId);
        } else {
            if (!await BiometryUtils.authenticateIfAvailable()) {
                await Dialog.alert({ message: ErrorMessages.BIOMETRIC_AUTH });
                return "";
            }
            await deleteTrackEntry(
                { notes: this.noteService, bus: this.eventBus, recorder: TrackRecorder, store: this.trackStore },
                this.props.noteId, entryId,
            );
            this.props.onChanged?.();
        }
        this.queued();
        return "";
    }

    /** Starts the flush of the outbox, which plans the track's uploads and deletions. */
    private queued(): void {
        this.eventBus.trigger(Events.OUTBOX_QUEUED, {});
    }
}
