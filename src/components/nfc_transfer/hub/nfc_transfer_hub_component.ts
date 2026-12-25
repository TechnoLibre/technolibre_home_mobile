import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { Events } from "../../../constants/events";
import { getCurrentLocale } from "../../../i18n";
import {
	NfcTransferPlugin,
	failureOf,
	nfcTransferAvailable,
	type TransferStatus,
} from "../../../plugins/nfcTransferPlugin";
import { NoteFile } from "../../../plugins/noteFilePlugin";
import type { DatabaseService } from "../../../services/databaseService";
import type { MediaLibraryStore } from "../../../services/media/mediaLibraryStore";
import type { MediaPlayerService } from "../../../services/media/mediaPlayerService";
import { failureText } from "../../../services/nfcTransfer/failureText";
import { openReceived } from "../../../services/nfcTransfer/openReceived";
import { addReceivedToGallery } from "../../../services/nfcTransfer/receivedToGallery";
import { TransferHistoryStore, type TransferHistoryEntry } from "../../../services/nfcTransfer/transferHistory";
import { transferJournal } from "../../../services/nfcTransfer/transferJournal";
import { formatBytes } from "../../../utils/formatBytes";

/** A history row as the hub shows it: its file gone from the phone, its gallery note still there. */
export interface HistoryRow extends TransferHistoryEntry {
	deleted: boolean;
	inGallery: boolean;
}

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

/**
 * Entry of the NFC file transfer (/nfc_transfer): what this phone can do,
 * then the way to receive, to send and to the transfer settings.
 *
 * Off Android it only says so. On Android it reads getStatus on mount and
 * again on every app resume (the user may come back from the system NFC
 * settings); nothing but the settings button shows before the first answer.
 * Notes, in order: a build without the transfer, no NFC, NFC off (with a
 * button to the system settings). Receive and Send show once NFC is on;
 * Send is disabled when the phone cannot emulate a card, and stays enabled
 * with a note when another service may own the ERPLibre AID.
 *
 * Below, the transfer history (TransferHistoryStore), read again with the
 * status and after each row transferJournal writes, newest first: each row says received or sent, the name, size,
 * date, link and how it ended. A file received and saved offers « Ouvrir »
 * (openReceived) and, for a picture, « Ajouter à la galerie ERPLibre »
 * (addReceivedToGallery), then « Dans la galerie », which opens its note,
 * while that note exists; a saved file that NoteFile.probe no longer finds
 * says « Fichier supprimé » and offers neither. « Supprimer » removes one
 * row and « Tout effacer », once confirmed, every row; neither touches a
 * file. A screen whose env holds no database shows no history.
 */
export class NfcTransferHubComponent extends EnhancedComponent {
	static template = xml`
    <div id="nfc-transfer-hub-component">
      <HeadingComponent title="t('heading.nfc_transfer')" breadcrumbs="breadcrumbs" />
      <section class="nfc-transfer-hub">
        <div class="nfc-transfer-hub__toolbar">
          <button type="button" id="nfc-transfer-settings" class="nfc-transfer-hub__icon-btn"
                  t-att-aria-label="t('heading.nfc_transfer_settings')" t-on-click="openSettings">⚙</button>
        </div>
        <p class="nfc-transfer-hub__note" t-if="!state.native" t-esc="t('nfc_transfer.android_only')" />
        <p class="nfc-transfer-hub__note" t-elif="state.error" t-esc="state.error" />
        <t t-elif="state.status">
          <p class="nfc-transfer-hub__note" t-if="state.status.removed" t-esc="t('nfc_transfer.removed')" />
          <p class="nfc-transfer-hub__note" t-elif="state.status.nfc === 'unsupported'"
             t-esc="t('nfc_transfer.nfc_unsupported')" />
          <t t-elif="state.status.nfc === 'off'">
            <p class="nfc-transfer-hub__note" t-esc="t('nfc_transfer.nfc_off')" />
            <div class="nfc-transfer-hub__actions">
              <button type="button" id="nfc-transfer-enable" class="nfc__btn nfc__btn--primary"
                      t-on-click="enableNfc" t-esc="t('nfc_transfer.enable')" />
            </div>
          </t>
          <t t-else="">
            <p class="nfc-transfer-hub__note" t-if="!state.status.hce" t-esc="t('nfc_transfer.no_hce')" />
            <p class="nfc-transfer-hub__note" t-elif="!state.status.hceRouted"
               t-esc="t('nfc_transfer.hce_not_routed')" />
            <div class="nfc-transfer-hub__actions nfc-transfer-hub__actions--main">
              <button type="button" id="nfc-transfer-receive" class="nfc__btn nfc__btn--primary nfc-transfer-hub__main"
                      t-on-click="openReceive" t-esc="t('nfc_transfer.receive')" />
              <button type="button" id="nfc-transfer-send" class="nfc__btn nfc-transfer-hub__main"
                      t-att-disabled="!state.status.hce" t-on-click="openSend" t-esc="t('nfc_transfer.send')" />
            </div>
          </t>
        </t>
        <p class="nfc-transfer-hub__note" t-if="state.historyNotice" role="alert" t-esc="state.historyNotice" />
        <section id="nfc-transfer-history" class="nfc-transfer-hub__history" t-if="state.history.length"
                 aria-labelledby="nfc-transfer-history-title">
          <div class="nfc-transfer-hub__history-head">
            <h2 id="nfc-transfer-history-title" class="nfc-transfer-hub__history-title"
                t-esc="t('nfc_transfer.history.title')" />
            <button type="button" id="nfc-transfer-history-clear" class="nfc__btn"
                    t-on-click="clearHistory" t-esc="t('nfc_transfer.history.clear')" />
          </div>
          <ul class="nfc-transfer-hub__rows">
            <li t-foreach="state.history" t-as="row" t-key="row.id" class="nfc-transfer-hub__row"
                t-att-data-id="row.id" t-att-data-direction="row.direction" t-att-data-outcome="row.outcome">
              <p class="nfc-transfer-hub__row-name">
                <span class="nfc-transfer-hub__row-direction" t-esc="directionLabel(row)" />
                <span t-esc="row.name" />
              </p>
              <p class="nfc-transfer-hub__row-meta" t-esc="metaLine(row)" />
              <p class="nfc-transfer-hub__row-deleted" t-if="row.deleted" t-esc="t('nfc_transfer.history.deleted')" />
              <div class="nfc-transfer-hub__row-actions">
                <button type="button" class="nfc__btn nfc-transfer-history-open" t-if="canOpen(row)"
                        t-on-click="() => this.openRow(row)" t-esc="t('nfc_transfer.open')" />
                <t t-if="canGallery(row)">
                  <button type="button" class="nfc__btn nfc-transfer-history-in-gallery" t-if="row.inGallery"
                          t-on-click="() => this.openNote(row)" t-esc="t('nfc_transfer.history.in_gallery')" />
                  <button type="button" class="nfc__btn nfc-transfer-history-gallery" t-else=""
                          t-on-click="() => this.addToGallery(row)" t-esc="t('nfc_transfer.history.add_gallery')" />
                </t>
                <button type="button" class="nfc__btn nfc-transfer-history-delete"
                        t-att-aria-label="t('nfc_transfer.history.delete_named', { name: row.name })"
                        t-on-click="() => this.deleteRow(row)" t-esc="t('nfc_transfer.history.delete')" />
              </div>
            </li>
          </ul>
        </section>
      </section>
    </div>
  `;

	static components = { HeadingComponent };

	readonly breadcrumbs = BREADCRUMBS;

	private resumeHandle: Promise<PluginListenerHandle> | null = null;
	/** Stops the reload after each row the journal writes. */
	private unwatch: (() => void) | null = null;
	private gone = false;

	setup() {
		this.state = useState({
			native: nfcTransferAvailable(),
			status: null as TransferStatus | null,
			error: null as string | null,
			history: [] as HistoryRow[],
			historyNotice: null as string | null,
		});
		onMounted(() => {
			if (!this.state.native) return;
			void this.refresh();
			void this.loadHistory();
			this.resumeHandle = App.addListener("resume", () => {
				void this.refresh();
				void this.loadHistory();
			});
			this.resumeHandle.catch((error) => console.warn("[nfc-transfer] resume listener failed:", error));
			// A transfer left on its screen may end while the hub is shown.
			this.unwatch = transferJournal.onRecorded(() => void this.loadHistory());
		});
		onWillUnmount(() => {
			this.gone = true;
			this.unwatch?.();
			this.unwatch = null;
			void this.resumeHandle?.then((h) => h.remove()).catch(() => undefined);
			this.resumeHandle = null;
		});
	}

	/** Reads the status; a rejected call shows its failure text instead of the buttons. */
	async refresh(): Promise<void> {
		try {
			const status = await NfcTransferPlugin.getStatus();
			if (this.gone) return;
			this.state.status = status;
			this.state.error = null;
		} catch (e) {
			if (this.gone) return;
			this.state.status = null;
			this.state.error = failureText(this.t, failureOf(e));
		}
	}

	async enableNfc(): Promise<void> {
		try {
			await NfcTransferPlugin.openNfcSettings();
		} catch (e) {
			this.state.error = failureText(this.t, failureOf(e));
		}
	}

	openReceive(): void {
		this.navigate("/nfc_transfer/receive");
	}

	openSend(): void {
		if (!this.state.status?.hce) return;
		this.navigate("/nfc_transfer/send");
	}

	openSettings(): void {
		this.navigate("/options/nfc_transfer_settings");
	}

	// ------------------------------------------------------------------
	// History

	/** The history store over this screen's database, or null without one. */
	private get history(): TransferHistoryStore | null {
		const db = this.env.databaseService as DatabaseService | undefined;
		return db ? new TransferHistoryStore(db) : null;
	}

	/**
	 * Reads the rows, then for each file received and saved whether it is
	 * still on the phone (a probe that fails counts as present) and whether
	 * its gallery note still exists. A read that fails shows no history.
	 */
	async loadHistory(): Promise<void> {
		const store = this.history;
		if (!store) return;
		let rows: TransferHistoryEntry[];
		try {
			rows = await store.list();
		} catch (e) {
			console.warn("[nfc-transfer] history read failed:", e instanceof Error ? e.name : typeof e);
			rows = [];
		}
		const shown = await Promise.all(rows.map((row) => this.withFileState(row)));
		if (!this.gone) this.state.history = shown;
	}

	private async withFileState(row: TransferHistoryEntry): Promise<HistoryRow> {
		let deleted = false;
		if (row.uri) {
			try {
				deleted = !(await NoteFile.probe({ path: row.uri, light: true })).exists;
			} catch {
				deleted = false;
			}
		}
		let inGallery = false;
		if (row.galleryNoteId) {
			const db = this.env.databaseService as DatabaseService;
			inGallery = !!(await db.getNoteById(row.galleryNoteId).catch(() => null));
		}
		return { ...row, deleted, inGallery };
	}

	directionLabel(row: HistoryRow): string {
		return row.direction === "received" ? this.t("nfc_transfer.history.received") : this.t("nfc_transfer.history.sent");
	}

	/** « 3 Mo · 25/12/2026 14:03 · Wi-Fi Direct · Terminé ». */
	metaLine(row: HistoryRow): string {
		const locale = getCurrentLocale();
		const at = new Date(row.at);
		const date = Number.isNaN(at.getTime()) ? "" : at.toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
		const link = row.link === "wifi" ? this.t("nfc_transfer.history.link_wifi") : this.t("nfc_transfer.history.link_nfc");
		return [formatBytes(row.size, locale), date, link, this.outcomeText(row)].filter((p) => p !== "").join(" · ");
	}

	outcomeText(row: HistoryRow): string {
		switch (row.outcome) {
			case "done":
				return this.t("nfc_transfer.history.done");
			case "refused":
				return this.t("nfc_transfer.history.refused");
			case "cancelled":
				return row.reason === "peer" ? this.t("nfc_transfer.history.cancelled_peer") : this.t("nfc_transfer.history.cancelled");
			default:
				return this.t("nfc_transfer.history.failed", { reason: failureText(this.t, failureOf({ code: row.reason })) });
		}
	}

	/** A file received, saved with its URI and still on the phone. */
	canOpen(row: HistoryRow): boolean {
		return row.direction === "received" && row.outcome === "done" && !!row.uri && !row.deleted;
	}

	canGallery(row: HistoryRow): boolean {
		return this.canOpen(row) && row.mime.startsWith("image/");
	}

	async openRow(row: HistoryRow): Promise<void> {
		if (!row.uri) return;
		this.state.historyNotice = null;
		const store = this.env.mediaLibraryStore as MediaLibraryStore | undefined;
		const player = this.env.mediaPlayer as MediaPlayerService | undefined;
		try {
			await openReceived({ uri: row.uri, mime: row.mime, name: row.name }, {
				open: (o) => NoteFile.open(o),
				store,
				play: player ? (albumId, startFile) => player.playAlbum(albumId, { startFile }) : undefined,
				showPlayer: () => this.navigate("/media/player"),
			});
		} catch (e) {
			console.warn("[nfc-transfer] open failed:", e instanceof Error ? e.name : typeof e);
			if (!this.gone) this.state.historyNotice = this.t("nfc_transfer.open_failed");
		}
	}

	/** « Ajouter à la galerie ERPLibre »: the note made, the row then says « Dans la galerie ». */
	async addToGallery(row: HistoryRow): Promise<void> {
		const store = this.history;
		if (!store || !this.canGallery(row)) return;
		this.state.historyNotice = null;
		const notes = this.noteService;
		const db = this.env.databaseService as DatabaseService;
		try {
			await addReceivedToGallery(row, {
				newNote: (id) => notes.getNewNote(id),
				newId: () => notes.getNewId(),
				newPhotoEntry: () => notes.entry.getNewPhotoEntry("gallery"),
				copyIn: (o) => NoteFile.copyIn(o),
				addNote: (note) => db.addNote(note),
				reloaded: () => this.eventBus.trigger(Events.RELOAD_NOTES),
				title: (name) => this.t("nfc_transfer.history.gallery_note", { name }),
				history: store,
			});
		} catch (e) {
			console.warn("[nfc-transfer] gallery add failed:", e instanceof Error ? e.name : typeof e);
			if (!this.gone) this.state.historyNotice = this.t("nfc_transfer.history.gallery_failed");
		}
		await this.loadHistory();
	}

	/** « Dans la galerie »: opens the note made of the picture. */
	openNote(row: HistoryRow): void {
		if (row.galleryNoteId) this.navigate(`/note/${row.galleryNoteId}`);
	}

	/** Removes one row; the file stays. */
	async deleteRow(row: HistoryRow): Promise<void> {
		const store = this.history;
		if (!store) return;
		await store.remove(row.id).catch((e: unknown) => console.warn("[nfc-transfer] history delete failed:", e instanceof Error ? e.name : typeof e));
		await this.loadHistory();
	}

	/** « Tout effacer », once confirmed: every row goes, no file. */
	async clearHistory(): Promise<void> {
		const store = this.history;
		if (!store) return;
		const { value } = await Dialog.confirm({
			message: this.t("nfc_transfer.history.clear_confirm"),
			okButtonTitle: this.t("nfc_transfer.history.clear"),
			cancelButtonTitle: this.t("button.cancel"),
		});
		if (!value) return;
		await store.clear().catch((e: unknown) => console.warn("[nfc-transfer] history clear failed:", e instanceof Error ? e.name : typeof e));
		await this.loadHistory();
	}
}
