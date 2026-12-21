import { onMounted, onPatched, onWillDestroy, useState, xml } from "@odoo/owl";

import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { Dialog } from "@capacitor/dialog";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Geolocation, PermissionStatus, Position } from "@capacitor/geolocation";
import { LocalNotifications } from "@capacitor/local-notifications";
import { BiometryUtils } from "../../utils/biometryUtils";
import { generateVideoThumbnail } from "../../utils/videoThumbnailUtils";
import { EnhancedComponent } from "../../js/enhancedComponent";
import { ErrorMessages } from "../../constants/errorMessages";
import { NoNoteEntryMatchError, NoNoteMatchError, NoteKeyNotFoundError, UndefinedNoteListError } from "../../js/errors";
import { Events } from "../../constants/events";
import { Note, NoteEntry, NoteFileRef, NoteEntryAudioParams, NoteEntryDateParams, NoteEntryPhotoParams, NoteEntryTextParams, NoteEntryTrackParams, NoteEntryVideoParams } from "../../models/note";
import type { NoteLink } from "../../services/databaseService";
import { TrackRecorder } from "../../plugins/trackRecorderPlugin";
import { discardTrack, ownTrack } from "../../services/map/trackReconcile";
import { requestTrackPermissions, trackTitle, TrackPermissionError } from "../map/map_component";
import {
	ACTIVITY_CREATE,
	AttachedKind,
	KINDS,
	localDay,
	MESSAGE_POST,
	PushOptions,
	RemoteRecordDeletedError,
	SyncConflictError,
	type SkippedFile,
	type DateProposal,
	SyncCredentials,
	TargetKind,
	TARGET_KINDS,
	USER_MODEL,
} from "../../services/syncService";
import { credentialsOf, isServerUnreachable } from "../../services/odoo/odooRpcClient";
import { getCurrentLocale, t } from "../../i18n";
import { mergeLocalEdit } from "../../services/note/noteEditMerge";
import { resolveParam } from "../../services/note/noteConflict";
import { isEmptyPulled, pulledSummary, PULLED_BANNER_MS, PULLED_GLOW_MS } from "../../services/note/pullChanges";
import type { PulledChanges } from "../../services/note/pullChanges";
import { attachFromPicker, probeFileEntries, relinkFromPicker, setAppFilePath, sheetKinds } from "../../services/note/noteFileEntry";
import type { AttachDeps } from "../../services/note/noteFileEntry";
import { NoteFile, noteFileAvailable } from "../../plugins/noteFilePlugin";
import type { FileInfo, PickKind } from "../../plugins/noteFilePlugin";

/** A deep copy of a note, apart from the reactive state it may come from. */
function snapshot(note: Note): Note {
	return JSON.parse(JSON.stringify(note));
}

/** The banner the open note shows after a pull (see NoteComponent.showPulled). */
interface PulledBanner {
	summary: string;
	ids: string[];
	title: boolean;
	/** The note before the pull, for « Annuler »; null once saved since, or for a note opened. */
	undo: Note | null;
}
import {
	ActivityRow,
	ActivitySection,
	planActivities,
	buildActivitySection,
	canAddActivity,
	canDeferRecord,
	isEditable,
	loadingSection,
	ModelOption,
	newDraftRow,
	rowModel,
	rowTypes,
	sectionHasWork,
	withModel,
	withRecords,
	withType,
	withUsers,
} from "../../services/activityPicker";
import type { ActivityTypeChoice } from "../../services/odoo/activityTypeService";
import {
	applyTaskTargets,
	buildTargetRows,
	filteredOptions,
	loadingRow,
	needsTaskTarget,
	PICKER_KINDS,
	ProjectOption,
	serverUsable,
	TargetRow,
	InvoiceDraft,
	newInvoiceLine,
	withPartners,
} from "../../services/targetPicker";
import type { FormField } from "../../services/odoo/invoiceForm";

/** Model of the products an invoice line can name. */
const INVOICE_PRODUCT_MODEL = "product.product";
import { OutboxBlockedError } from "../../services/outboxService";
import { networkService } from "../../services/networkService";
import { attachmentSettings } from "../../services/attachmentService";
import { openRecordInApp } from "../../utils/openRecordInApp";
import { buildShareNote, deviceShareSourceDeps } from "../../services/share/noteShareSource";
import type { ShareNote } from "../../services/share/noteShareTypes";
import { CALENDAR_HANDOFF_KEY } from "../../services/calendarView";
import type { SyncConfig } from "../../models/syncConfig";
import { loadSyncConfigs, syncConfigIdFor } from "../../models/syncConfig";

import { DatePickerComponent } from "./date_picker/date_picker_component";
import { NoteBottomControlsComponent } from "./bottom_controls/note_bottom_controls_component";
import { NoteContentComponent } from "./content/note_content_component";
import { NoteTopControlsComponent } from "./top_controls/note_top_controls_component";
import { NoteShareSheetComponent } from "./share_sheet/note_share_sheet_component";
import { NoteFileSheetComponent } from "./file_sheet/note_file_sheet_component";
import { NoteSyncSheetComponent } from "./sync_sheet/note_sync_sheet_component";
import { NoteConflictSheetComponent } from "./conflict_sheet/note_conflict_sheet_component";
import { DataWhereDialogComponent, DataWhereTarget } from "../options/sync_data/data_where_dialog_component";
import { NoteEntryInfoComponent } from "./entry_info/note_entry_info_component";
import { NoteFileCopyComponent } from "./file_copy/note_file_copy_component";
import { NoteInfoComponent } from "./note_info/note_info_component";
import { listOrphanVideos, orphanEntry, type OrphanIO, type OrphanVideo } from "../../services/note/orphanVideos";
import { copyEntryIntoApp, copyPickedIntoApp, withNote } from "../../services/note/noteFileCopy";
import { cleanupRemovedEntries, copiesFreed } from "../../services/note/noteFileCleanup";
import { formatBytes } from "../../utils/formatBytes";
import type { CopyIO } from "../../services/note/noteFileCopy";
import { TagManagerComponent } from "./tag_manager/tag_manager_component";
import { recordName, serverShortName } from "../../utils/syncLabels";

/** One remote record of the note, offered by "Ouvrir dans l'app". */
interface OpenInAppItem {
	label: string;
	appUrl: string;
	username: string;
	password: string;
	model: string;
	resId: number;
}

export class NoteComponent extends EnhancedComponent {
	static template = xml`
		<div id="note-component">
			<div
				class="sr-only"
				aria-live="polite"
				aria-atomic="true"
				t-esc="state.syncAnnouncement"
			/>
			<nav class="breadcrumb" t-att-aria-label="t('aria.note_breadcrumb')">
				<a href="#" role="button" t-att-aria-label="t('aria.back_to_notes')" t-on-click.stop.prevent="onBackToNotesClick"><t t-esc="t('nav.notes')"/></a>
				<span class="breadcrumb__sep">›</span>
				<span class="breadcrumb__current" t-esc="state.note.title or 'Nouvelle note'"/>
				<div class="breadcrumb__note-nav">
					<button
						type="button"
						class="breadcrumb__note-nav-btn"
						t-att-aria-label="t('aria.previous_note')"
						t-att-disabled="!hasPrevious"
						t-on-click.stop.prevent="navigatePrevious"
					>‹</button>
					<button
						type="button"
						class="breadcrumb__note-nav-btn"
						t-att-aria-label="t('aria.next_note')"
						t-att-disabled="!hasNext"
						t-on-click.stop.prevent="navigateNext"
					>›</button>
					<div t-if="showSyncButton" class="breadcrumb__sync-wrap">
						<button
							type="button"
							t-att-class="'breadcrumb__sync-btn breadcrumb__sync-btn--' + state.syncStatus + (state.isPressing ? ' breadcrumb__sync-btn--pressing' : '')"
							t-att-disabled="state.isSyncing or state.newNote"
							t-att-title="syncTitle"
							t-att-aria-label="syncTitle"
							aria-haspopup="dialog"
							t-att-aria-expanded="state.showConfigPicker ? 'true' : 'false'"
							t-on-pointerdown="onSyncPointerDown"
							t-on-pointerup="onSyncPointerUp"
							t-on-pointercancel="onSyncPointerCancel"
							t-esc="syncIcon"
						/>
						<button
							type="button"
							class="breadcrumb__sync-more"
							t-att-disabled="state.newNote"
							t-att-aria-label="t('note_sync.more')"
							t-att-title="t('note_sync.more')"
							aria-haspopup="dialog"
							t-att-aria-expanded="state.noteSyncSheet ? 'true' : 'false'"
							t-on-click.stop.prevent="openNoteSyncSheet"
						>⋯</button>
						<div
							t-if="state.showConfigPicker"
							class="breadcrumb__config-picker"
							role="dialog"
							aria-modal="true"
							aria-labelledby="config-picker-title"
						>
							<p id="config-picker-title" class="breadcrumb__config-picker-label"><t t-esc="t('label.sync_with')"/></p>
							<t t-foreach="state.syncConfigs" t-as="cfg" t-key="cfg.id">
								<label t-att-class="'breadcrumb__config-option' + (isServerUsable(cfg.id) ? '' : ' breadcrumb__config-option--unusable')">
									<input
										type="checkbox"
										t-att-checked="state.selectedConfigIds.includes(cfg.id)"
										t-att-disabled="!isServerUsable(cfg.id)"
										t-on-change="(ev) => this.toggleConfigSelection(cfg.id, ev.target.checked)"
									/>
									<span t-esc="cfg.name or cfg.appUrl"/>
								</label>
								<div t-if="state.selectedConfigIds.includes(cfg.id) and state.companies[cfg.id] and state.companies[cfg.id].list.length > 1" class="breadcrumb__config-kind">
									<label class="breadcrumb__config-note" t-att-for="'sync-company-' + cfg_index"><t t-esc="t('label.sync_company')"/></label>
									<select
										class="breadcrumb__config-select"
										t-att-id="'sync-company-' + cfg_index"
										t-on-change="(ev) => this.setCompany(cfg.id, ev.target.value)"
									>
										<t t-foreach="state.companies[cfg.id].list" t-as="company" t-key="company.id">
											<option t-att-value="'' + company.id" t-att-selected="state.companies[cfg.id].selection === company.id" t-esc="company.name"/>
										</t>
									</select>
								</div>
								<t t-if="state.targets[cfg.id] and state.selectedConfigIds.includes(cfg.id)">
									<t t-foreach="kindRows(cfg.id)" t-as="row" t-key="row.kind">
										<div class="breadcrumb__config-kind">
											<label class="breadcrumb__config-kind-label">
												<input
													type="checkbox"
													t-att-checked="row.checked"
													t-att-disabled="row.loading or row.linkedResId or (row.queued and !row.droppable) or row.unusable or row.failed"
													t-on-change="(ev) => this.setKindChecked(cfg.id, row.kind, ev.target.checked)"
												/>
												<t t-esc="t('label.sync_kind_' + row.kind)"/>
											</label>
											<p t-if="row.loading" class="breadcrumb__config-note"><t t-esc="t('label.sync_target_loading')"/></p>
											<p t-elif="row.failed" class="breadcrumb__config-note breadcrumb__config-note--warn" t-esc="row.failed"/>
											<p t-elif="row.unusable" class="breadcrumb__config-note breadcrumb__config-note--warn" t-esc="t('label.sync_target_unusable_' + row.unusable)"/>
											<p t-elif="row.linkedResId" class="breadcrumb__config-note" t-esc="t('label.sync_target_linked', { id: row.linkedResId })"/>
											<p t-elif="row.droppable" class="breadcrumb__config-note breadcrumb__config-note--warn"><t t-esc="t('label.sync_target_stuck')"/></p>
											<p t-elif="row.queued" class="breadcrumb__config-note"><t t-esc="t('label.sync_target_queued')"/></p>
											<div t-elif="row.needsChoice and row.checked" class="breadcrumb__config-project">
												<p t-if="row.reason and row.reason !== 'incomplete'" class="breadcrumb__config-note breadcrumb__config-note--warn" t-esc="t('label.sync_target_reason_' + row.reason, { id: row.deletedResId or '' })"/>
												<t t-if="row.kind === 'task'">
													<label class="breadcrumb__config-note" t-att-for="'sync-project-' + cfg_index"><t t-esc="t('label.sync_target_project')"/></label>
													<input
														t-if="row.options.length > 10"
														type="search"
														class="breadcrumb__config-filter"
														t-att-placeholder="t('label.sync_target_filter')"
														t-att-aria-label="t('label.sync_target_filter')"
														t-att-value="row.filter"
														t-on-input="(ev) => this.setRowFilter(cfg.id, row.kind, ev.target.value)"
													/>
													<select
														class="breadcrumb__config-select"
														t-att-id="'sync-project-' + cfg_index"
														t-on-change="(ev) => this.setRowSelection(cfg.id, row.kind, ev.target.value)"
													>
														<option value="none" t-att-selected="row.selection === 'none'"><t t-esc="t('label.sync_target_no_project')"/></option>
														<option t-if="row.canDefer" value="later" t-att-selected="row.selection === 'later'"><t t-esc="t('label.sync_target_later')"/></option>
														<t t-foreach="projectOptions(row)" t-as="opt" t-key="opt.value">
															<option t-att-value="opt.value" t-att-selected="row.selection === opt.value" t-esc="opt.name"/>
														</t>
													</select>
												</t>
												<t t-else="">
													<label class="breadcrumb__config-note" t-att-for="'sync-partner-search-' + row.kind + '-' + cfg_index"><t t-esc="t(partnerLabel(row))"/></label>
													<input
														type="search"
														class="breadcrumb__config-filter"
														t-att-id="'sync-partner-search-' + row.kind + '-' + cfg_index"
														t-att-placeholder="t('label.sync_target_partner_search')"
														t-att-value="row.query"
														t-on-input="(ev) => this.searchPartners(cfg, ev.target.value, row.kind)"
													/>
													<select
														class="breadcrumb__config-select"
														t-att-aria-label="t(partnerLabel(row))"
														t-on-change="(ev) => this.setRowSelection(cfg.id, row.kind, ev.target.value)"
													>
														<option value="none" t-att-selected="row.selection === 'none'"><t t-esc="t('label.sync_target_no_partner')"/></option>
														<option t-if="row.canDefer" value="later" t-att-selected="row.selection === 'later'"><t t-esc="t('label.sync_target_later')"/></option>
														<t t-foreach="row.options" t-as="opt" t-key="opt.value">
															<option t-att-value="opt.value" t-att-selected="row.selection === opt.value" t-esc="opt.name"/>
														</t>
													</select>
													<t t-if="row.kind === 'lead'">
													<label class="breadcrumb__config-note" t-att-for="'sync-revenue-' + cfg_index"><t t-esc="t('label.sync_target_revenue')"/></label>
													<input
														type="text"
														inputmode="decimal"
														class="breadcrumb__config-filter"
														t-att-id="'sync-revenue-' + cfg_index"
														t-att-value="row.revenue"
														t-on-input="(ev) => this.setRevenue(cfg.id, ev.target.value)"
													/>
													</t>
													<t t-if="row.kind === 'invoice' and row.invoice">
														<t t-set="inv" t-value="row.invoice"/>
														<label class="breadcrumb__config-note" t-att-for="'sync-inv-type-' + cfg_index"><t t-esc="t('label.sync_invoice_type')"/></label>
														<select
															class="breadcrumb__config-select"
															t-att-id="'sync-inv-type-' + cfg_index"
															t-on-change="(ev) => this.setInvoiceMoveType(cfg, ev.target.value)"
														>
															<option value="out_invoice" t-att-selected="inv.moveType === 'out_invoice'"><t t-esc="t('label.sync_invoice_out')"/></option>
															<option value="in_invoice" t-att-selected="inv.moveType === 'in_invoice'"><t t-esc="t('label.sync_invoice_in')"/></option>
														</select>
														<label class="breadcrumb__config-note" t-att-for="'sync-inv-date-' + cfg_index"><t t-esc="t('label.sync_invoice_date')"/></label>
														<input
															type="date"
															class="breadcrumb__config-filter"
															t-att-id="'sync-inv-date-' + cfg_index"
															t-att-value="inv.invoiceDate"
															t-on-change="(ev) => this.setInvoiceField(cfg.id, 'invoiceDate', ev.target.value)"
														/>
														<label class="breadcrumb__config-note" t-att-for="'sync-inv-ref-' + cfg_index"><t t-esc="t('label.sync_invoice_ref')"/></label>
														<input
															type="text"
															class="breadcrumb__config-filter"
															t-att-id="'sync-inv-ref-' + cfg_index"
															t-att-value="inv.ref"
															t-on-input="(ev) => this.setInvoiceField(cfg.id, 'ref', ev.target.value)"
														/>
														<p class="breadcrumb__config-note"><t t-esc="t('label.sync_invoice_lines')"/></p>
														<t t-foreach="inv.lines" t-as="line" t-key="line.key">
															<div class="breadcrumb__config-project">
																<input
																	type="text"
																	class="breadcrumb__config-filter"
																	t-att-placeholder="t('label.sync_invoice_line_name')"
																	t-att-aria-label="t('label.sync_invoice_line_name')"
																	t-att-value="line.name"
																	t-on-input="(ev) => this.setInvoiceLine(cfg.id, line.key, 'name', ev.target.value)"
																/>
																<input
																	type="text"
																	inputmode="decimal"
																	class="breadcrumb__config-filter"
																	t-att-placeholder="t('label.sync_invoice_line_quantity')"
																	t-att-aria-label="t('label.sync_invoice_line_quantity')"
																	t-att-value="line.quantity"
																	t-on-input="(ev) => this.setInvoiceLine(cfg.id, line.key, 'quantity', ev.target.value)"
																/>
																<input
																	type="text"
																	inputmode="decimal"
																	class="breadcrumb__config-filter"
																	t-att-placeholder="t('label.sync_invoice_line_price')"
																	t-att-aria-label="t('label.sync_invoice_line_price')"
																	t-att-value="line.price"
																	t-on-input="(ev) => this.setInvoiceLine(cfg.id, line.key, 'price', ev.target.value)"
																/>
																<input
																	type="search"
																	class="breadcrumb__config-filter"
																	t-att-placeholder="t('label.sync_invoice_product_search')"
																	t-att-aria-label="t('label.sync_invoice_product_search')"
																	t-att-value="line.productQuery"
																	t-on-input="(ev) => this.searchInvoiceProducts(cfg, line.key, ev.target.value)"
																/>
																<select
																	class="breadcrumb__config-select"
																	t-att-aria-label="t('label.sync_invoice_product')"
																	t-on-change="(ev) => this.setInvoiceLine(cfg.id, line.key, 'productSelection', ev.target.value)"
																>
																	<option value="" t-att-selected="line.productSelection === ''"><t t-esc="t('label.sync_invoice_no_product')"/></option>
																	<t t-foreach="line.products" t-as="opt" t-key="opt.value">
																		<option t-att-value="opt.value" t-att-selected="line.productSelection === opt.value" t-esc="opt.name"/>
																	</t>
																</select>
																<button
																	type="button"
																	class="breadcrumb__config-cancel"
																	t-on-click="() => this.removeInvoiceLine(cfg.id, line.key)"
																><t t-esc="t('label.sync_invoice_line_remove')"/></button>
															</div>
														</t>
														<button
															type="button"
															class="breadcrumb__config-cancel"
															t-on-click="() => this.addInvoiceLine(cfg.id)"
														><t t-esc="t('label.sync_invoice_line_add')"/></button>
														<p t-if="!inv.form" class="breadcrumb__config-note"><t t-esc="t('label.sync_target_loading')"/></p>
														<t t-else="">
															<t t-foreach="inv.form.fields" t-as="field" t-key="field.name">
																<label class="breadcrumb__config-note" t-att-for="'sync-inv-x-' + cfg_index + '-' + field.name" t-esc="field.label"/>
																<t t-if="field.type === 'many2one'">
																	<input
																		type="search"
																		class="breadcrumb__config-filter"
																		t-att-placeholder="t('label.sync_activity_record_search')"
																		t-att-aria-label="field.label"
																		t-att-value="inv.extraQueries[field.name] or ''"
																		t-on-input="(ev) => this.searchInvoiceExtra(cfg, field, ev.target.value)"
																	/>
																	<select
																		class="breadcrumb__config-select"
																		t-att-id="'sync-inv-x-' + cfg_index + '-' + field.name"
																		t-on-change="(ev) => this.setInvoiceExtra(cfg.id, field.name, ev.target.value)"
																	>
																		<option value="" t-att-selected="!inv.extraValues[field.name]"><t t-esc="t('label.sync_activity_record_choose')"/></option>
																		<t t-foreach="inv.extraOptions[field.name] or []" t-as="opt" t-key="opt.value">
																			<option t-att-value="opt.value" t-att-selected="inv.extraValues[field.name] === opt.value" t-esc="opt.name"/>
																		</t>
																	</select>
																</t>
																<select
																	t-elif="field.type === 'selection'"
																	class="breadcrumb__config-select"
																	t-att-id="'sync-inv-x-' + cfg_index + '-' + field.name"
																	t-on-change="(ev) => this.setInvoiceExtra(cfg.id, field.name, ev.target.value)"
																>
																	<option value="" t-att-selected="!inv.extraValues[field.name]"/>
																	<t t-foreach="field.selection or []" t-as="choice" t-key="choice[0]">
																		<option t-att-value="choice[0]" t-att-selected="inv.extraValues[field.name] === choice[0]" t-esc="choice[1]"/>
																	</t>
																</select>
																<input
																	t-elif="field.type === 'boolean'"
																	type="checkbox"
																	t-att-id="'sync-inv-x-' + cfg_index + '-' + field.name"
																	t-att-checked="inv.extraValues[field.name] === '1'"
																	t-on-change="(ev) => this.setInvoiceExtra(cfg.id, field.name, ev.target.checked ? '1' : '')"
																/>
																<input
																	t-else=""
																	t-att-type="field.type === 'date' ? 'date' : field.type === 'datetime' ? 'datetime-local' : 'text'"
																	class="breadcrumb__config-filter"
																	t-att-id="'sync-inv-x-' + cfg_index + '-' + field.name"
																	t-att-value="inv.extraValues[field.name] or ''"
																	t-on-input="(ev) => this.setInvoiceExtra(cfg.id, field.name, ev.target.value)"
																/>
															</t>
															<p t-if="inv.form.unsupported.length > 0" class="breadcrumb__config-note breadcrumb__config-note--warn" t-esc="t('label.sync_invoice_unsupported', { fields: inv.form.unsupported.join(', ') })"/>
															<p t-if="inv.form.fromCache and !row.offline and inv.form.error" class="breadcrumb__config-note breadcrumb__config-note--warn" t-esc="inv.form.error"/>
														</t>
														<label class="breadcrumb__config-note" t-att-for="'sync-inv-tie-' + cfg_index"><t t-esc="t('label.sync_invoice_tie')"/></label>
														<select
															class="breadcrumb__config-select"
															t-att-id="'sync-inv-tie-' + cfg_index"
															t-on-change="(ev) => this.setInvoiceField(cfg.id, 'tie', ev.target.value)"
														>
															<option value="none" t-att-selected="inv.tie === 'none'"><t t-esc="t('label.sync_invoice_tie_none')"/></option>
															<t t-foreach="invoiceTies(cfg.id)" t-as="tieKind" t-key="tieKind">
																<option t-att-value="tieKind" t-att-selected="inv.tie === tieKind" t-esc="t('label.sync_invoice_tie_' + tieKind)"/>
															</t>
														</select>
													</t>
												</t>
												<p t-if="row.offline and row.options.length === 0" class="breadcrumb__config-note"><t t-esc="t('label.sync_target_no_cache')"/></p>
												<p t-elif="row.fromCache and !row.offline" class="breadcrumb__config-note"><t t-esc="t('label.sync_target_from_cache')"/></p>
												<p t-elif="row.error" class="breadcrumb__config-note breadcrumb__config-note--warn" t-esc="row.error"/>
												<p t-if="row.truncated" class="breadcrumb__config-note"><t t-esc="t('label.sync_target_truncated')"/></p>
											</div>
										</div>
									</t>
								</t>
								<t t-set="act" t-value="state.activities[cfg.id]"/>
								<div t-if="act and state.selectedConfigIds.includes(cfg.id)" class="breadcrumb__config-kind breadcrumb__config-activities">
									<p class="breadcrumb__config-kind-label"><t t-esc="t('label.sync_kind_attached')"/></p>
									<p t-if="act.loading" class="breadcrumb__config-note"><t t-esc="t('label.sync_target_loading')"/></p>
									<p t-elif="act.failed" class="breadcrumb__config-note breadcrumb__config-note--warn" t-esc="act.failed"/>
									<t t-else="">
										<t t-foreach="act.rows" t-as="arow" t-key="arow.key">
											<div t-if="!(arow.removed and arow.status === 'draft')" t-att-class="'breadcrumb__config-activity' + (arow.removed ? ' breadcrumb__config-activity--removed' : '')">
												<p class="breadcrumb__config-note"><t t-esc="t('label.sync_attached_' + arow.kind)"/></p>
												<t t-if="isActivityEditable(arow)">
													<p t-if="arow.reason and arow.reason !== 'incomplete'" class="breadcrumb__config-note breadcrumb__config-note--warn" t-esc="t((arow.reason === 'model_unusable' ? 'label.sync_' + arow.kind + '_reason_' : 'label.sync_target_reason_') + arow.reason, { id: '' })"/>
													<label class="breadcrumb__config-note" t-att-for="'sync-act-model-' + cfg_index + '-' + arow_index"><t t-esc="t('label.sync_activity_model')"/></label>
													<select
														class="breadcrumb__config-select"
														t-att-id="'sync-act-model-' + cfg_index + '-' + arow_index"
														t-on-change="(ev) => this.setActivityModel(cfg, arow.key, ev.target.value)"
													>
														<t t-foreach="act.models" t-as="m" t-key="m.model">
															<option t-att-value="m.model" t-att-selected="arow.model === m.model" t-att-disabled="m.unusable[arow.kind]" t-esc="activityModelLabel(m, arow.kind)"/>
														</t>
														<option value="__advanced" t-att-selected="arow.model === '__advanced'"><t t-esc="t('label.sync_activity_model_advanced')"/></option>
													</select>
													<input
														t-if="arow.model === '__advanced'"
														type="text"
														class="breadcrumb__config-filter"
														autocapitalize="off"
														t-att-placeholder="t('label.sync_activity_model_technical')"
														t-att-aria-label="t('label.sync_activity_model_technical')"
														t-att-value="arow.advancedModel"
														t-on-input="(ev) => this.setActivityAdvancedModel(cfg, arow.key, ev.target.value)"
													/>
													<label class="breadcrumb__config-note" t-att-for="'sync-act-record-' + cfg_index + '-' + arow_index"><t t-esc="t('label.sync_activity_record')"/></label>
													<input
														type="search"
														class="breadcrumb__config-filter"
														t-att-placeholder="t('label.sync_activity_record_search')"
														t-att-aria-label="t('label.sync_activity_record_search')"
														t-att-value="arow.recordQuery"
														t-on-input="(ev) => this.searchActivityRecords(cfg, arow.key, ev.target.value)"
													/>
													<select
														class="breadcrumb__config-select"
														t-att-id="'sync-act-record-' + cfg_index + '-' + arow_index"
														t-on-change="(ev) => this.setActivityField(cfg.id, arow.key, 'recordSelection', ev.target.value)"
													>
														<option value="" t-att-selected="arow.recordSelection === ''"><t t-esc="t('label.sync_activity_record_choose')"/></option>
														<option t-if="canDeferActivityRecord(act, arow)" value="later" t-att-selected="arow.recordSelection === 'later'"><t t-esc="t('label.sync_target_later')"/></option>
														<t t-foreach="arow.records" t-as="opt" t-key="opt.value">
															<option t-att-value="opt.value" t-att-selected="arow.recordSelection === opt.value" t-esc="activityRecordLabel(act, arow, opt)"/>
														</t>
													</select>
													<p t-if="arow.recordsError" class="breadcrumb__config-note breadcrumb__config-note--warn" t-esc="arow.recordsError"/>
													<p t-elif="arow.recordsFromCache and !act.offline" class="breadcrumb__config-note"><t t-esc="t('label.sync_target_from_cache')"/></p>
													<t t-if="arow.kind === 'activity'">
													<label class="breadcrumb__config-note" t-att-for="'sync-act-type-' + cfg_index + '-' + arow_index"><t t-esc="t('label.sync_activity_type')"/></label>
													<select
														class="breadcrumb__config-select"
														t-att-id="'sync-act-type-' + cfg_index + '-' + arow_index"
														t-on-change="(ev) => this.setActivityType(cfg.id, arow.key, ev.target.value)"
													>
														<option value="" t-att-selected="arow.typeSelection === ''"><t t-esc="t('label.sync_activity_type_default')"/></option>
														<t t-foreach="activityTypeOptions(act, arow)" t-as="ty" t-key="ty.id">
															<option t-att-value="'' + ty.id" t-att-selected="arow.typeSelection === '' + ty.id" t-esc="ty.name"/>
														</t>
													</select>
													<label class="breadcrumb__config-note" t-att-for="'sync-act-deadline-' + cfg_index + '-' + arow_index"><t t-esc="t('label.sync_activity_deadline')"/></label>
													<input
														type="date"
														class="breadcrumb__config-filter"
														t-att-id="'sync-act-deadline-' + cfg_index + '-' + arow_index"
														t-att-value="arow.deadline"
														t-on-change="(ev) => this.setActivityDeadline(cfg.id, arow.key, ev.target.value)"
													/>
													<label class="breadcrumb__config-note" t-att-for="'sync-act-user-' + cfg_index + '-' + arow_index"><t t-esc="t('label.sync_activity_user')"/></label>
													<input
														type="search"
														class="breadcrumb__config-filter"
														t-att-placeholder="t('label.sync_activity_user_search')"
														t-att-aria-label="t('label.sync_activity_user_search')"
														t-att-value="arow.userQuery"
														t-on-input="(ev) => this.searchActivityUsers(cfg, arow.key, ev.target.value)"
													/>
													<select
														class="breadcrumb__config-select"
														t-att-id="'sync-act-user-' + cfg_index + '-' + arow_index"
														t-on-change="(ev) => this.setActivityField(cfg.id, arow.key, 'userSelection', ev.target.value)"
													>
														<option value="me" t-att-selected="arow.userSelection === 'me'"><t t-esc="t('label.sync_activity_user_me')"/></option>
														<t t-foreach="arow.users" t-as="opt" t-key="opt.value">
															<option t-att-value="opt.value" t-att-selected="arow.userSelection === opt.value" t-esc="opt.name"/>
														</t>
													</select>
													</t>
												</t>
												<t t-else="">
													<p class="breadcrumb__config-note" t-esc="activitySummary(act, arow)"/>
													<p t-if="arow.removed" class="breadcrumb__config-note"><t t-esc="t('label.sync_activity_status_removed')"/></p>
													<p t-elif="arow.status === 'stuck'" class="breadcrumb__config-note breadcrumb__config-note--warn"><t t-esc="t('label.sync_target_stuck')"/></p>
													<p t-else="" class="breadcrumb__config-note" t-esc="t('label.sync_' + arow.kind + '_status_' + arow.status)"/>
												</t>
												<button
													t-if="arow.status === 'draft' or arow.status === 'choose' or arow.status === 'stuck'"
													type="button"
													class="breadcrumb__config-cancel"
													t-on-click="() => this.toggleActivityRemoved(cfg.id, arow.key)"
												><t t-esc="t(arow.removed ? 'label.sync_activity_keep' : 'label.sync_activity_remove')"/></button>
											</div>
										</t>
										<button
											t-if="canAddAttached(act, 'activity')"
											type="button"
											class="breadcrumb__config-cancel"
											t-on-click="() => this.addActivity(cfg, 'activity')"
										><t t-esc="t('label.sync_activity_add')"/></button>
										<button
											t-if="canAddAttached(act, 'message')"
											type="button"
											class="breadcrumb__config-cancel"
											t-on-click="() => this.addActivity(cfg, 'message')"
										><t t-esc="t('label.sync_message_add')"/></button>
									</t>
								</div>
							</t>
							<button
								type="button"
								class="breadcrumb__config-confirm"
								t-att-disabled="state.selectedConfigIds.length === 0 or pickerLoading or state.confirming"
								t-on-click="() => this.confirmConfigSelection()"
							><t t-esc="t('button.synchronise')"/></button>
							<button
								type="button"
								class="breadcrumb__config-cancel"
								t-on-click="cancelConfigPick"
							><t t-esc="t('button.cancel')"/></button>
						</div>
					</div>
					<div class="breadcrumb__options-wrap">
						<button
							type="button"
							class="breadcrumb__options-btn"
							t-att-disabled="state.newNote"
							t-att-title="t('nav.options')"
							t-att-aria-label="t('aria.options')"
							aria-haspopup="menu"
							t-att-aria-expanded="state.showOptionsMenu ? 'true' : 'false'"
							t-on-click.stop.prevent="toggleOptionsMenu"
						>⋮</button>
						<div
							t-if="state.showOptionsMenu"
							class="breadcrumb__options-menu"
							role="menu"
						>
							<button
								type="button"
								class="breadcrumb__options-item"
								role="menuitem"
								t-att-disabled="state.isSyncing"
								t-on-click.stop.prevent="onSyncTargetsClick"
							>☁ <t t-esc="t('button.sync_targets')"/></button>
							<button
								type="button"
								class="breadcrumb__options-item"
								role="menuitem"
								t-on-click.stop.prevent="onMetadataClick"
							><t t-esc="t('button.sql_metadata')"/></button>
							<button
								type="button"
								class="breadcrumb__options-item"
								role="menuitem"
								t-on-click.stop.prevent="onDebugClick"
							><t t-esc="t('button.debug')"/></button>
						</div>
					</div>
				</div>
			</nav>
			<NoteTopControlsComponent
				note="state.note"
				toggleEditMode.bind="toggleEditMode"
				onTagsClick.bind="onTagsClick"
				onShareClick.bind="openShareSheet"
				onWhereClick.bind="openWhere"
				onArchiveClick.bind="onArchiveClick"
				onPinClick.bind="onPinClick"
				toggleDone.bind="toggleDone"
				toggleOptionMode.bind="toggleOptionMode"
				optionMode="state.optionMode"
				showSync="showSyncButton"
				syncStatus="state.syncStatus"
				syncLabel="syncLabel"
				isSyncing="state.isSyncing"
				newNote="state.newNote"
				onSyncClick.bind="pushToOdoo"
			onSyncLongPress.bind="openSyncPicker"
			onOpenInAppClick.bind="onOpenInAppClick"
			openRecordLabel="state.openRecordLabel"
			onPriorityClick.bind="onPriorityClick"
			editMode="state.editMode"
			onInfoClick.bind="openNoteInfo"
			/>
			<p t-if="state.skippedFiles.length" class="note__sync-warning" role="status" t-esc="skippedFilesText"/>
			<p t-if="state.waitingFiles.length" class="note__sync-warning" role="status" t-esc="waitingFilesText"/>
			<!-- Always in the page: a live region inserted with its text is often not read -->
			<div class="note__conflict-region" role="status" aria-live="polite">
				<div t-if="state.syncStatus === 'conflict' and !state.isSyncing" class="note__sync-warning note__conflict-banner">
					<p t-esc="t('label.conflict_banner')"/>
					<div class="note__date-proposal-actions">
						<button type="button" class="note__date-proposal-btn note__conflict-resolve" t-on-click="() => this.openConflictSheet()" t-esc="t('label.conflict_resolve')"/>
					</div>
				</div>
			</div>
			<div t-foreach="state.dateProposals" t-as="proposal" t-key="proposal.linkId" class="note__sync-warning note__date-proposal" role="status">
				<p t-esc="dateProposalText(proposal)"/>
				<div class="note__date-proposal-actions">
					<button type="button" class="note__date-proposal-btn" t-on-click="() => this.answerDateProposal(proposal, true)" t-esc="t('label.sync_date_take')"/>
					<button type="button" class="note__date-proposal-btn" t-on-click="() => this.answerDateProposal(proposal, false)" t-esc="t('label.sync_date_keep')"/>
				</div>
			</div>
			<div class="note-pulled-region" role="status" aria-live="polite">
				<div t-if="state.pulled" class="note-pulled-banner">
					<p class="note-pulled-banner__text" t-esc="state.pulled.summary"/>
					<div class="note-pulled-banner__actions">
						<button type="button" class="note-pulled-banner__btn" t-on-click="seePulled" t-esc="t('note_pulled.see')"/>
						<button t-if="state.pulled.undo" type="button" class="note-pulled-banner__btn" t-on-click="undoPull" t-esc="t('note_pulled.undo')"/>
						<button type="button" class="note-pulled-banner__close" t-att-aria-label="t('button.close')" t-on-click="dismissPulled">✕</button>
					</div>
				</div>
				<p t-if="state.pulledNotice" class="note-pulled-banner note-pulled-banner__text" t-esc="state.pulledNotice"/>
			</div>
			<NoteContentComponent
				note="state.note"
				files="state.files"
				editMode="state.editMode"
				pulledIds="state.pulledGlow"
				pulledTitle="state.pulledGlowTitle"
				saveNoteData.bind="saveNoteData"
				addText.bind="addText"
				deleteEntry.bind="deleteEntry"
				copyNotice.bind="copyNotice"
			/>
			<NoteBottomControlsComponent
				addAudio.bind="addAudio"
				addLocation.bind="addLocation"
				addTrack.bind="addTrack"
				addText.bind="addText"
				addDateEntry.bind="addDateEntry"
				addPhoto.bind="addPhoto"
				addVideo.bind="addVideo"
				addFile.bind="addFile"
			/>
		</div>
		<DatePickerComponent
			note="state.note"
			setEntryDate.bind="setEntryDate"
		/>
		<TagManagerComponent />
		<div
			t-if="state.openInApp.visible"
			class="error-dialog-overlay"
			role="presentation"
			t-on-click.stop.prevent="closeOpenInApp"
		>
			<div
				class="error-dialog"
				role="dialog"
				aria-modal="true"
				aria-labelledby="open-in-app-title"
				t-on-click.stop=""
			>
				<p id="open-in-app-title" class="open-in-app__title"><t t-esc="t('button.open_in_app')"/></p>
				<div class="error-dialog__actions">
					<t t-foreach="state.openInApp.apps" t-as="appItem" t-key="appItem.model + '#' + appItem.resId + '|' + appItem.appUrl + '|' + appItem.username">
						<button type="button" class="error-dialog__btn error-dialog__btn--note" t-on-click.stop.prevent="() => this.openInAppForConfig(appItem)">
							<t t-esc="appItem.label" />
						</button>
					</t>
					<button type="button" class="error-dialog__btn error-dialog__btn--close" t-on-click.stop.prevent="closeOpenInApp"><t t-esc="t('button.cancel')"/></button>
				</div>
			</div>
		</div>
		<div
			t-if="state.priorityPicker.visible"
			class="priority-picker-overlay"
			role="presentation"
			t-on-click.stop.prevent="closePriorityPicker"
		>
			<div
				class="priority-picker"
				role="dialog"
				aria-modal="true"
				aria-labelledby="priority-picker-title"
				t-on-click.stop=""
			>
				<p id="priority-picker-title" class="priority-picker__title"><t t-esc="t('section.eisenhower')"/></p>
				<div class="priority-picker__grid">
					<button type="button" class="priority-picker__btn priority-picker__btn--1" t-on-click.stop="() => this.setPriority(1)">
						<span class="priority-picker__label"><t t-esc="t('label.urgent_important')"/></span>
						<span class="priority-picker__desc"><t t-esc="t('label.do_now')"/></span>
					</button>
					<button type="button" class="priority-picker__btn priority-picker__btn--2" t-on-click.stop="() => this.setPriority(2)">
						<span class="priority-picker__label"><t t-esc="t('label.important_not_urgent')"/></span>
						<span class="priority-picker__desc"><t t-esc="t('label.schedule')"/></span>
					</button>
					<button type="button" class="priority-picker__btn priority-picker__btn--3" t-on-click.stop="() => this.setPriority(3)">
						<span class="priority-picker__label"><t t-esc="t('label.urgent_not_important')"/></span>
						<span class="priority-picker__desc"><t t-esc="t('label.delegate')"/></span>
					</button>
					<button type="button" class="priority-picker__btn priority-picker__btn--4" t-on-click.stop="() => this.setPriority(4)">
						<span class="priority-picker__label"><t t-esc="t('label.neither')"/></span>
						<span class="priority-picker__desc"><t t-esc="t('label.eliminate')"/></span>
					</button>
				</div>
				<button type="button" class="priority-picker__clear" t-on-click.stop="() => this.setPriority(undefined)"><t t-esc="t('button.clear_priority')"/></button>
				<button type="button" class="priority-picker__cancel" t-on-click.stop="closePriorityPicker"><t t-esc="t('button.cancel')"/></button>
			</div>
		</div>
		<div
			t-if="state.errorDialog.visible"
			class="error-dialog-overlay"
			role="presentation"
			t-on-click.stop.prevent="closeErrorDialog"
		>
			<div
				class="error-dialog"
				role="dialog"
				aria-modal="true"
				aria-labelledby="error-dialog-title"
				t-on-click.stop=""
			>
				<p id="error-dialog-title" class="sr-only"><t t-esc="t('section.error_detail')"/></p>
				<pre class="error-dialog__message" t-esc="state.errorDialog.message" />
				<div class="error-dialog__actions">
					<button type="button" class="error-dialog__btn error-dialog__btn--copy" t-on-click.stop.prevent="copyErrorMessage"><t t-esc="t('button.copy')"/></button>
					<button type="button" class="error-dialog__btn error-dialog__btn--note" t-on-click.stop.prevent="createErrorNote"><t t-esc="t('button.create_note')"/></button>
					<button type="button" class="error-dialog__btn error-dialog__btn--close" t-on-click.stop.prevent="closeErrorDialog"><t t-esc="t('button.close')"/></button>
				</div>
			</div>
		</div>
		<div
			t-if="state.debugDialog.visible"
			class="error-dialog-overlay"
			role="presentation"
			t-on-click.stop.prevent="closeDebugDialog"
		>
			<div class="error-dialog" role="dialog" aria-modal="true" t-on-click.stop="">
				<pre class="debug-dialog__message" t-esc="state.debugDialog.message"/>
				<div class="error-dialog__actions">
					<button type="button" class="error-dialog__btn error-dialog__btn--note" t-on-click.stop.prevent="createDebugNote">📝 <t t-esc="t('button.add_note')"/></button>
					<button type="button" class="error-dialog__btn error-dialog__btn--close" t-on-click.stop.prevent="closeDebugDialog"><t t-esc="t('button.close')"/></button>
				</div>
			</div>
		</div>
		<NoteShareSheetComponent t-if="state.shareNotes" notes="state.shareNotes" onClose.bind="closeShareSheet"/>
		<NoteFileSheetComponent t-if="state.fileSheet" kinds="fileSheetKinds" onChoose.bind="onFileKind" onClose.bind="closeFileSheet" loadOrphans.bind="loadOrphans" onAttachOrphan.bind="attachOrphan"/>
		<DataWhereDialogComponent t-if="state.whereTarget" target="state.whereTarget" onClose.bind="closeWhere"/>
		<NoteSyncSheetComponent t-if="state.noteSyncSheet" noteId="state.noteId" onClose.bind="closeNoteSyncSheet" onChanged.bind="refreshSyncStatusFromDb" onResolve.bind="resolveAfterSyncSheet"/>
		<NoteConflictSheetComponent t-if="state.conflictSheet" noteId="state.noteId" onClose.bind="closeConflictSheet" onResolved.bind="onConflictResolved"/>
		<NoteInfoComponent t-if="state.noteInfo" note="state.note" onClose.bind="closeNoteInfo"/>
		<NoteEntryInfoComponent t-if="entryInfoEntry" t-key="entryInfoEntry.id" note="state.note" entry="entryInfoEntry" links="state.entryInfoLinks" onClose.bind="closeEntryInfo" onCopy.bind="copyEntryInfo"/>
		<NoteFileCopyComponent t-if="state.fileCopy" name="state.fileCopy.name" size="state.fileCopy.size" run.bind="runCopy" onDone.bind="copyDone" onClose.bind="copyClosed"/>
	`;

	static components = {
		DataWhereDialogComponent,
		DatePickerComponent,
		NoteBottomControlsComponent,
		NoteContentComponent,
		NoteShareSheetComponent,
		NoteFileSheetComponent,
		NoteConflictSheetComponent,
		NoteSyncSheetComponent,
		NoteEntryInfoComponent,
		NoteFileCopyComponent,
		NoteInfoComponent,
		NoteTopControlsComponent,
		TagManagerComponent
	};

	/** Tracks which element had focus before a dialog was opened, so we can restore it on close. */
	private _dialogTrigger: HTMLElement | null = null;
	/** Which dialog was open on the previous render cycle (for focus-in detection). */
	private _prevDialog: string | null = null;
	/** Bound escape key handler — kept for removal on destroy. */
	private _boundEscapeHandler: ((ev: KeyboardEvent) => void) | null = null;

	setup() {
		this.state = useState({
			noteId: undefined,
			note: this.noteService.getNewNote(),
			newNote: false,
			editMode: false,
			optionMode: false,
			allNoteIds: [] as string[],
			syncStatus: "local" as string,
			syncConfigId: null as string | null,
			isSyncing: false,
			isPressing: false,
			syncConfigs: [] as SyncConfig[],
			selectedConfigIds: [] as string[],
			showConfigPicker: false,
			/** The picker's choices are being recorded: Synchronise is off until done. */
			confirming: false,
			/** Per sync config id and kind: what the picker shows for the note's record there. */
			targets: {} as Record<string, Record<TargetKind, TargetRow>>,
			/** Per sync config id: the note's activities there, and those being added. */
			activities: {} as Record<string, ActivitySection>,
			/** Per sync config id: the user's companies there and the one new records go to. */
			companies: {} as Record<string, { list: Array<{ id: number; name: string }>; selection: number | null }>,
			showOptionsMenu: false,
			debugDialog: { visible: false, message: "" },
			errorDialog: { visible: false, message: "" },
			openInApp: { visible: false, apps: [] as OpenInAppItem[] },
			openRecordLabel: "",
			priorityPicker: { visible: false },
			/** The notes the share sheet is open on; null while it is closed. */
			shareNotes: null as ShareNote[] | null,
			syncAnnouncement: "",
			/** The note's files some servers did not get (too big, missing, refused). */
			skippedFiles: [] as SkippedFile[],
			/** The dates servers propose for the note, waiting for the user's answer. */
			dateProposals: [] as DateProposal[],
			/** The note's files a push holds back for Wi-Fi, while off Wi-Fi with Wi-Fi only set. */
			waitingFiles: [] as string[],
			/** Per entry id: the light probe of its file, when the native plugin gave one. */
			files: {} as Record<string, FileInfo>,
			/** The « File » sheet is open. */
			fileSheet: false,
			/** What the inspector of where the data lives is open on; null while it is closed. */
			whereTarget: null as DataWhereTarget | null,
			/** The « Synchro de cette note » sheet is open. */
			noteSyncSheet: false,
			/** The conflict sheet is open (see openConflictSheet). */
			conflictSheet: false,
			/**
			 * What the last pull changed in the note, while its banner shows:
			 * the summary, the entries and title changed, and the note as it
			 * was before the pull, kept for « Annuler » until the next save.
			 */
			pulled: null as PulledBanner | null,
			/** The entry ids lit up, for PULLED_GLOW_MS after a pull or « Voir ». */
			pulledGlow: [] as string[],
			/** The title is lit up with them. */
			pulledGlowTitle: false,
			/** Said once « Annuler » restored the note, for PULLED_BANNER_MS. */
			pulledNotice: "",
			/** The entry whose « i » panel is open; null while it is closed. */
			entryInfo: null as string | null,
			/** The note's links, read when the « i » panel opens, for its Odoo row. */
			entryInfoLinks: [] as NoteLink[],
			/** The file the copy dialog is open on; null while it is closed. */
			fileCopy: null as { name: string; size: number | null } | null,
			/** The note's « i » panel is open. */
			noteInfo: false,
		});
		this.setParams();
		const resolveAsked = this.takeResolveParam();
		const loaded = this.getNote();
		// Opened by « Résoudre » of the message after a pull: the sheet once the note is read
		if (resolveAsked) {
			loaded.then(() => this.openConflictSheet())
				.catch((e) => console.warn("[note] conflict sheet not opened:", e instanceof Error ? e.name : typeof e));
		}
		this.loadAllNoteIds();
		this.listenForEvents();
		onMounted(() => {
			this.loadSyncStatus();
			this.consumeCalendarHandoff();
			this._boundEscapeHandler = this._onKeydownEscape.bind(this);
			document.addEventListener("keydown", this._boundEscapeHandler);
		});
		onWillDestroy(() => {
			if (this._boundEscapeHandler) {
				document.removeEventListener("keydown", this._boundEscapeHandler);
			}
			this.stopPulledTimers();
		});
		onPatched(() => this._manageFocusAfterPatch());
	}

	/** Focus management: move focus into dialogs when they open; restore on close. */
	private _manageFocusAfterPatch() {
		const openDialog =
			this.state.whereTarget            ? "where" :
			this.state.priorityPicker.visible ? "priority" :
			this.state.errorDialog.visible    ? "error" :
			this.state.openInApp.visible      ? "openInApp" :
			this.state.showConfigPicker       ? "configPicker" :
			null;

		if (openDialog !== this._prevDialog) {
			if (openDialog) {
				// Dialog just opened — save trigger, focus first button inside dialog
				this._dialogTrigger = document.activeElement as HTMLElement | null;
				const dialogEl = document.querySelector(`[role="dialog"]`);
				if (dialogEl) {
					const first = dialogEl.querySelector<HTMLElement>("button, [href], input, [tabindex]");
					first?.focus();
				}
			} else if (this._dialogTrigger) {
				// Dialog just closed — restore focus to trigger
				this._dialogTrigger.focus();
				this._dialogTrigger = null;
			}
			this._prevDialog = openDialog;
		}
	}

	get syncIcon(): string {
		if (this.state.isSyncing) return "⟳";
		switch (this.state.syncStatus) {
			case "synced":  return "✓☁";
			case "error":   return "✗☁";
			case "pending": return "☁!";
			case "conflict": return "⇄☁";
			default:        return "☁";
		}
	}

	get syncTitle(): string {
		if (this.state.isSyncing) return "Sync en cours…";
		const cfg = this.state.syncConfigs.find((c: SyncConfig) => c.id === this.state.syncConfigId);
		const server = cfg ? ` — ${cfg.name || cfg.appUrl}` : "";
		switch (this.state.syncStatus) {
			case "synced":  return `Synchronisé${server}`;
			case "error":   return `Erreur de sync${server}`;
			case "pending": return "Modifications en attente";
			case "conflict": return this.t("label.sync_title_conflict");
			default:        return "Pousser vers Odoo";
		}
	}

	get syncLabel(): string {
		if (this.state.isSyncing) return "Sync…";
		const cfg = this.state.syncConfigs.find((c: SyncConfig) => c.id === this.state.syncConfigId);
		switch (this.state.syncStatus) {
			case "synced":  return serverShortName(cfg?.name || cfg?.appUrl || "") || "Synchronisé";
			case "error":   return "Erreur";
			case "pending": return "En attente";
			case "conflict": return this.t("label.sync_label_conflict");
			default:        return "Synchroniser";
		}
	}

	_pressTimer: ReturnType<typeof setTimeout> | null = null;
	_pressTriggered = false;

	onSyncPointerDown(ev: PointerEvent) {
		if (this.state.isSyncing || this.state.newNote) return;
		ev.preventDefault();
		(ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
		this.state.isPressing = true;
		this._pressTriggered = false;
		this._pressTimer = setTimeout(async () => {
			this._pressTriggered = true;
			this.state.isPressing = false;
			await this.openSyncPicker();
		}, 1000);
	}

	onSyncPointerUp() {
		if (this._pressTimer) { clearTimeout(this._pressTimer); this._pressTimer = null; }
		if (!this.state.isPressing) return;
		this.state.isPressing = false;
		if (!this._pressTriggered) this.pushToOdoo();
	}

	onSyncPointerCancel() {
		if (this._pressTimer) { clearTimeout(this._pressTimer); this._pressTimer = null; }
		this.state.isPressing = false;
	}

	/**
	 * Both sync buttons, the breadcrumb one and the control bar one, show
	 * once some Odoo server is configured, or when the note already has a
	 * sync state (pushed, pending, in error) that the user must still see
	 * after the server was removed.
	 */
	get showSyncButton(): boolean {
		return this.state.syncConfigs.length > 0 || this.state.syncStatus !== "local";
	}

	/** Without any Odoo server: offers to add one, and opens the add screen on yes. */
	private async offerServer(): Promise<void> {
		const { value } = await Dialog.confirm({
			message: this.t("label.sync_no_server"),
			okButtonTitle: this.t("label.sync_add_server"),
			cancelButtonTitle: this.t("button.cancel"),
		});
		if (value) this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/applications/add" });
	}

	async openSyncPicker() {
		if (this.state.showConfigPicker) return;
		// A stopped note queues nothing: the picker's targets and activities
		// would sit in the outbox, never sent, so the long-press opens its sync sheet
		if (await this.databaseService.getNoteSyncStop(this.state.noteId)) {
			this.state.noteSyncSheet = true;
			return;
		}
		const configs = await loadSyncConfigs(this.appService);
		this.state.syncConfigs = configs;
		if (configs.length === 0) {
			await this.offerServer();
			return;
		}
		if (this.state.selectedConfigIds.length === 0) {
			this.state.selectedConfigIds = configs.map((c) => c.id);
		}
		await this.showPicker(configs);
	}

	/**
	 * Opens the picker and fills, per server and kind, the note's state and
	 * the choices, and per server its activities. The rows are reset to
	 * "loading" before the picker shows, so Synchronise stays disabled until
	 * every selected server is known.
	 */
	private async showPicker(configs: SyncConfig[]) {
		const targets: Record<string, Record<TargetKind, TargetRow>> = {};
		const activities: Record<string, ActivitySection> = {};
		for (const cfg of configs) {
			targets[cfg.id] = Object.fromEntries(PICKER_KINDS.map((k) => [k, loadingRow(k)])) as Record<TargetKind, TargetRow>;
			activities[cfg.id] = loadingSection();
		}
		this.state.targets = targets;
		this.state.activities = activities;
		this.state.showConfigPicker = true;
		await this.loadTaskTargets(configs);
	}

	/** Bumped by each loadTaskTargets: an older load's rows are dropped. */
	private _targetsLoad = 0;

	/** Whether the picker still waits for a selected server's states or choices. */
	get pickerLoading(): boolean {
		return this.state.selectedConfigIds.some((id: string) =>
			PICKER_KINDS.some((k) => this.state.targets[id]?.[k]?.loading) || this.state.activities[id]?.loading);
	}

	kindRows(configId: string): TargetRow[] {
		const rows = this.state.targets[configId];
		return rows ? PICKER_KINDS.map((k) => rows[k]) : [];
	}

	/** Whether a server can be selected: still loading, or it can receive something, an activity included. */
	isServerUsable(configId: string): boolean {
		const rows = this.state.targets[configId];
		const section = this.state.activities[configId];
		if (!rows || PICKER_KINDS.some((k) => rows[k].loading) || section?.loading) return true;
		return serverUsable(rows, sectionHasWork(section) || canAddActivity(section));
	}

	/** The i18n key naming a row's partner: an opportunity's client, an invoice's customer or vendor. */
	partnerLabel(row: TargetRow): string {
		return row.kind === "invoice" ? "label.sync_invoice_partner" : "label.sync_target_partner";
	}

	projectOptions(row: TargetRow): ProjectOption[] {
		return filteredOptions(row);
	}

	setKindChecked(configId: string, kind: TargetKind, checked: boolean) {
		const row = this.state.targets[configId]?.[kind];
		if (row && ((row.needsChoice && !row.unusable) || row.droppable)) row.checked = checked;
	}

	setRowSelection(configId: string, kind: TargetKind, value: string) {
		const row = this.state.targets[configId]?.[kind];
		if (row) row.selection = value;
	}

	setRowFilter(configId: string, kind: TargetKind, value: string) {
		const row = this.state.targets[configId]?.[kind];
		if (row) row.filter = value;
	}

	setRevenue(configId: string, value: string) {
		const row = this.state.targets[configId]?.lead;
		if (row) row.revenue = value;
	}

	setCompany(configId: string, value: string) {
		const company = this.state.companies[configId];
		if (company) company.selection = Number(value) || null;
	}

	/** Pending partner search per config id, run 300 ms after the last keystroke. */
	private _partnerSearch = new Map<string, ReturnType<typeof setTimeout>>();

	/**
	 * Searches the partners of a server for the lead row, online or in the
	 * cache; a result arriving after a newer keystroke, or after the picker
	 * was rebuilt, is dropped.
	 */
	searchPartners(cfg: SyncConfig, text: string, kind: "lead" | "invoice" = "lead") {
		const row = this.state.targets[cfg.id]?.[kind];
		if (!row) return;
		row.query = text;
		const timerKey = `${cfg.id}|${kind}`;
		const pending = this._partnerSearch.get(timerKey);
		if (pending) clearTimeout(pending);
		const load = this._targetsLoad;
		this._partnerSearch.set(timerKey, setTimeout(async () => {
			this._partnerSearch.delete(timerKey);
			try {
				const online = await networkService.isOnline();
				const found = await this.syncService.partners.search(await this.credsFor(cfg), text, { online });
				const current = this.state.targets[cfg.id]?.[kind];
				if (load !== this._targetsLoad || !current || current.query !== text) return;
				this.state.targets[cfg.id][kind] = withPartners(current, found);
			} catch (e: unknown) {
				const current = this.state.targets[cfg.id]?.[kind];
				if (current) current.error = e instanceof Error ? e.message : String(e);
			}
		}, 300));
	}

	// ── Draft invoice in the picker ─────────────────────────────────────────

	private invoiceDraft(configId: string): InvoiceDraft | null {
		return this.state.targets[configId]?.invoice?.invoice ?? null;
	}

	/** The note's records an invoice can be tied to here: its task and opportunity, linked or checked. */
	invoiceTies(configId: string): Array<"task" | "lead"> {
		const rows = this.state.targets[configId];
		if (!rows) return [];
		return (["task", "lead"] as const).filter((k) => rows[k] && (rows[k].linkedResId !== null || rows[k].checked));
	}

	/** Changes the invoice type, and loads the extra fields of that type (form null meanwhile). */
	async setInvoiceMoveType(cfg: SyncConfig, value: string) {
		const draft = this.invoiceDraft(cfg.id);
		if (!draft || (value !== "out_invoice" && value !== "in_invoice")) return;
		draft.moveType = value;
		draft.form = null;
		const load = this._targetsLoad;
		try {
			const online = await networkService.isOnline();
			const form = await this.syncService.invoiceForms.load(await this.credsFor(cfg), value, { online });
			const current = this.invoiceDraft(cfg.id);
			if (load === this._targetsLoad && current && current.moveType === value) current.form = form;
		} catch (e: unknown) {
			const current = this.invoiceDraft(cfg.id);
			if (load === this._targetsLoad && current && current.moveType === value) {
				current.form = { fields: [], unsupported: [], fromCache: true, error: e instanceof Error ? e.message : String(e) };
			}
		}
	}

	setInvoiceField(configId: string, field: "invoiceDate" | "ref" | "tie", value: string) {
		const draft = this.invoiceDraft(configId);
		if (draft) draft[field] = value;
	}

	setInvoiceExtra(configId: string, name: string, value: string) {
		const draft = this.invoiceDraft(configId);
		if (draft) draft.extraValues[name] = value;
	}

	setInvoiceLine(configId: string, key: string, field: "name" | "quantity" | "price" | "productSelection", value: string) {
		const line = this.invoiceDraft(configId)?.lines.find((l) => l.key === key);
		if (line) line[field] = value;
	}

	addInvoiceLine(configId: string) {
		this.invoiceDraft(configId)?.lines.push(newInvoiceLine());
	}

	removeInvoiceLine(configId: string, key: string) {
		const draft = this.invoiceDraft(configId);
		if (draft) draft.lines = draft.lines.filter((l) => l.key !== key);
	}

	/** Pending product or extra-field search per picker field, run 300 ms after the last keystroke. */
	private _invoiceSearch = new Map<string, ReturnType<typeof setTimeout>>();

	/**
	 * Searches model's records (online or in the cache) after the last
	 * keystroke and hands the options to apply; a result arriving after a
	 * newer keystroke (still(): false) or a rebuild of the picker is dropped.
	 */
	private searchInvoice(
		cfg: SyncConfig,
		timerKey: string,
		model: string,
		text: string,
		still: () => boolean,
		apply: (options: ProjectOption[]) => void
	) {
		const pending = this._invoiceSearch.get(timerKey);
		if (pending) clearTimeout(pending);
		const load = this._targetsLoad;
		this._invoiceSearch.set(timerKey, setTimeout(async () => {
			this._invoiceSearch.delete(timerKey);
			try {
				const online = await networkService.isOnline();
				const found = await this.syncService.recordSearch(model).search(await this.credsFor(cfg), text, { online });
				if (load !== this._targetsLoad || !still()) return;
				apply(found.records.map((r) => ({ value: String(r.id), name: r.name })));
			} catch {
				// The field keeps its options; the push validates on the server
			}
		}, 300));
	}

	searchInvoiceProducts(cfg: SyncConfig, key: string, text: string) {
		const line = () => this.invoiceDraft(cfg.id)?.lines.find((l) => l.key === key);
		const current = line();
		if (!current) return;
		current.productQuery = text;
		this.searchInvoice(cfg, `${cfg.id}|${key}`, INVOICE_PRODUCT_MODEL, text, () => line()?.productQuery === text, (options) => {
			const target = line()!;
			const kept = target.products.find((o) => o.value === target.productSelection);
			target.products = kept && !options.some((o) => o.value === kept.value) ? [kept, ...options] : options;
		});
	}

	searchInvoiceExtra(cfg: SyncConfig, field: FormField, text: string) {
		const draft = this.invoiceDraft(cfg.id);
		if (!draft || !field.relation) return;
		draft.extraQueries[field.name] = text;
		this.searchInvoice(cfg, `${cfg.id}|x|${field.name}`, field.relation, text,
			() => this.invoiceDraft(cfg.id)?.extraQueries[field.name] === text, (options) => {
				const target = this.invoiceDraft(cfg.id)!;
				const selected = target.extraValues[field.name];
				const kept = (target.extraOptions[field.name] ?? []).find((o) => o.value === selected);
				target.extraOptions[field.name] = kept && !options.some((o) => o.value === kept.value) ? [kept, ...options] : options;
			});
	}

	/**
	 * Fills state.targets for configs (see buildTargetRows). A server that
	 * can receive nothing (every kind unusable or failed) is unselected.
	 * Rows of a load superseded by a newer one, or of a note left
	 * meanwhile, are dropped.
	 */
	private async loadTaskTargets(configs: SyncConfig[]) {
		const load = ++this._targetsLoad;
		const noteId = this.state.noteId;
		const online = await networkService.isOnline();
		const firstDate = this.state.note.entries.find((e: NoteEntry) => e.type === "date");
		const noteDay = localDay(firstDate ? (firstDate.params as NoteEntryDateParams).date : null);
		const today = localDay(new Date().toISOString())!;
		await Promise.all(configs.map(async (cfg) => {
			const creds = () => this.credsFor(cfg);
			const [rows, section, companies] = await Promise.all([
				buildTargetRows(this.syncService, noteId, cfg.id, creds, online),
				buildActivitySection(this.syncService, noteId, cfg.id, creds, online, noteDay, today),
				creds().then((c) => this.syncService.serverCompanies(c, { online })).catch(() => ({ companies: [], last: null })),
			]);
			if (load !== this._targetsLoad || this.state.noteId !== noteId) return;
			this.state.companies[cfg.id] = {
				list: companies.companies,
				selection: companies.last ?? companies.companies[0]?.id ?? null,
			};
			this.state.targets[cfg.id] = rows;
			this.state.activities[cfg.id] = section;
			for (const row of section.rows) {
				if (row.status !== "choose") continue;
				this.searchActivityRecords(cfg, row.key, "", 0);
				if (row.kind === "activity") this.searchActivityUsers(cfg, row.key, "", 0);
			}
			if (!serverUsable(rows, sectionHasWork(section) || canAddActivity(section))) {
				this.state.selectedConfigIds = this.state.selectedConfigIds.filter((id: string) => id !== cfg.id);
			}
		}));
	}

	// ── Activities in the picker ────────────────────────────────────────────

	isActivityEditable(row: ActivityRow): boolean {
		return isEditable(row);
	}

	canDeferActivityRecord(section: ActivitySection, row: ActivityRow): boolean {
		return canDeferRecord(section, row);
	}

	activityTypeOptions(section: ActivitySection, row: ActivityRow): ActivityTypeChoice[] {
		return rowTypes(section, row);
	}

	canAddAttached(section: ActivitySection, kind: AttachedKind): boolean {
		return canAddActivity(section, kind);
	}

	/** A model's name, with why the server cannot take an activity (or a message, kind) on it. */
	activityModelLabel(option: ModelOption, kind: AttachedKind): string {
		const name = this.t(`label.sync_activity_model_${option.model.replace(/\./g, "_")}`);
		const unusable = option.unusable[kind];
		return unusable ? `${name} — ${this.t("label.sync_target_unusable_" + unusable)}` : name;
	}

	/** A record option's name; the note's own task or opportunity is named as such. */
	activityRecordLabel(section: ActivitySection, row: ActivityRow, option: ProjectOption): string {
		const own = section.shortcuts.find((s) => s.model === rowModel(row) && String(s.resId) === option.value);
		return own ? this.t(`label.sync_activity_this_${own.kind}`, { id: own.resId }) : option.name;
	}

	/** One line describing an activity the note has (type, record, deadline, user), or a message (record). */
	activitySummary(section: ActivitySection, row: ActivityRow): string {
		const t = row.target;
		const own = section.shortcuts.find((s) => s.model === t.resModel && s.resId === t.resId);
		const record = own ? this.t(`label.sync_activity_this_${own.kind}`, { id: own.resId })
			: t.resName || `${t.resModel} #${t.resId ?? "?"}`;
		if (row.kind === "message") return record;
		return [
			t.typeName || this.t("label.sync_activity_type_default"),
			record,
			t.deadline,
			t.userName || this.t("label.sync_activity_user_me"),
		].filter(Boolean).join(" · ");
	}

	private activityRow(configId: string, key: string): { section: ActivitySection; index: number } | null {
		const section = this.state.activities[configId];
		const index = section?.rows.findIndex((r: ActivityRow) => r.key === key) ?? -1;
		return index >= 0 ? { section, index } : null;
	}

	/** Bumped by each new draft, for its key. */
	private _activityDrafts = 0;

	/**
	 * A note the calendar just created for a day (see
	 * ActivityCalendarComponent.newNoteOn) opens the sync picker with an
	 * activity due that day, on the first selected server. Without any
	 * server the handoff is dropped and nothing opens: the note stays a
	 * local dated note.
	 */
	private async consumeCalendarHandoff() {
		let handoff: { noteId?: string; day?: string } | null = null;
		try {
			handoff = JSON.parse(sessionStorage.getItem(CALENDAR_HANDOFF_KEY) ?? "null");
		} catch {
			return;
		}
		if (!handoff || handoff.noteId !== this.state.noteId || !handoff.day) return;
		try { sessionStorage.removeItem(CALENDAR_HANDOFF_KEY); } catch { /* read once anyway */ }
		const configs = await loadSyncConfigs(this.appService);
		this.state.syncConfigs = configs;
		if (configs.length === 0) return;
		await this.openSyncPicker();
		const cfg = this.state.syncConfigs.find((c: SyncConfig) => this.state.selectedConfigIds.includes(c.id));
		if (!cfg || !this.state.showConfigPicker) return;
		// The note is for this activity: the kinds the picker checks by default
		// (those of the last note) and the other servers are left to the user
		for (const row of this.kindRows(cfg.id)) if (row.linkedResId === null) row.checked = false;
		this.state.selectedConfigIds = [cfg.id];
		this.addActivity(cfg, "activity");
		const rows = this.state.activities[cfg.id]?.rows ?? [];
		const draft = rows[rows.length - 1];
		if (draft?.status === "draft") {
			draft.deadline = handoff.day;
			draft.deadlineEdited = true;
		}
	}

	/** Adds a draft activity, or a draft message (kind), to a server's section. */
	addActivity(cfg: SyncConfig, kind: AttachedKind = "activity") {
		const section = this.state.activities[cfg.id];
		if (!section || section.loading || section.failed) return;
		const row = newDraftRow(section, `draft-${++this._activityDrafts}`, kind);
		section.rows.push(row);
		this.searchActivityRecords(cfg, row.key, "", 0);
		if (kind === "activity") this.searchActivityUsers(cfg, row.key, "", 0);
	}

	toggleActivityRemoved(configId: string, key: string) {
		const found = this.activityRow(configId, key);
		if (found) found.section.rows[found.index].removed = !found.section.rows[found.index].removed;
	}

	setActivityModel(cfg: SyncConfig, key: string, value: string) {
		const found = this.activityRow(cfg.id, key);
		if (!found) return;
		found.section.rows[found.index] = withModel(found.section, found.section.rows[found.index], value);
		this.searchActivityRecords(cfg, key, "", 0);
	}

	setActivityAdvancedModel(cfg: SyncConfig, key: string, value: string) {
		const found = this.activityRow(cfg.id, key);
		if (!found) return;
		const row = found.section.rows[found.index];
		found.section.rows[found.index] = withModel(found.section, { ...row, advancedModel: value }, row.model);
		this.searchActivityRecords(cfg, key, "");
	}

	setActivityType(configId: string, key: string, value: string) {
		const found = this.activityRow(configId, key);
		if (found) found.section.rows[found.index] = withType(found.section, found.section.rows[found.index], value);
	}

	setActivityDeadline(configId: string, key: string, value: string) {
		const found = this.activityRow(configId, key);
		if (!found) return;
		const row = found.section.rows[found.index];
		row.deadline = value;
		row.deadlineEdited = true;
	}

	setActivityField(configId: string, key: string, field: "recordSelection" | "userSelection", value: string) {
		const found = this.activityRow(configId, key);
		if (found) found.section.rows[found.index][field] = value;
	}

	/** Pending record or user search per picker row, run after the last keystroke. */
	private _activitySearch = new Map<string, ReturnType<typeof setTimeout>>();

	/**
	 * Searches, online or in the cache, the records of a row's model (what)
	 * or the server's users, after delayMs; a result arriving after a newer
	 * keystroke, a change of model, or a rebuild of the picker is dropped.
	 */
	private searchActivity(cfg: SyncConfig, key: string, what: "records" | "users", text: string, delayMs: number) {
		const found = this.activityRow(cfg.id, key);
		if (!found) return;
		const row = found.section.rows[found.index];
		if (what === "records") row.recordQuery = text;
		else row.userQuery = text;
		const model = what === "records" ? rowModel(row) : USER_MODEL;
		if (!model) return;
		const timerKey = `${cfg.id}|${key}|${what}`;
		const pending = this._activitySearch.get(timerKey);
		if (pending) clearTimeout(pending);
		const load = this._targetsLoad;
		this._activitySearch.set(timerKey, setTimeout(async () => {
			this._activitySearch.delete(timerKey);
			const current = () => {
				const again = this.activityRow(cfg.id, key);
				if (load !== this._targetsLoad || !again) return null;
				const r = again.section.rows[again.index];
				const sameQuery = what === "records" ? r.recordQuery === text && rowModel(r) === model : r.userQuery === text;
				return sameQuery ? again : null;
			};
			try {
				const online = await networkService.isOnline();
				const result = await this.syncService.recordSearch(model).search(await this.credsFor(cfg), text, { online });
				const again = current();
				if (!again) return;
				const r = again.section.rows[again.index];
				again.section.rows[again.index] = what === "records" ? withRecords(again.section, r, result) : withUsers(r, result);
			} catch (e: unknown) {
				const again = current();
				if (again && what === "records") again.section.rows[again.index].recordsError = e instanceof Error ? e.message : String(e);
			}
		}, delayMs));
	}

	searchActivityRecords(cfg: SyncConfig, key: string, text: string, delayMs = 300) {
		this.searchActivity(cfg, key, "records", text, delayMs);
	}

	searchActivityUsers(cfg: SyncConfig, key: string, text: string, delayMs = 300) {
		this.searchActivity(cfg, key, "users", text, delayMs);
	}

	/** Credentials of a sync target, from its application. */
	private async credsFor(cfg: SyncConfig): Promise<SyncCredentials> {
		const apps = await this.appService.getApps();
		const app = apps.find((a) => a.url === cfg.appUrl && a.username === cfg.appUsername);
		if (!app) throw new Error("Application Odoo introuvable.");
		return credentialsOf(app, cfg.database);
	}

	/** Close whichever overlay is open when the user presses Escape. */
	private _onKeydownEscape(ev: KeyboardEvent) {
		if (ev.key !== "Escape") return;
		if (this.state.whereTarget) { ev.preventDefault(); this.closeWhere(); }
		else if (this.state.priorityPicker.visible) { ev.preventDefault(); this.closePriorityPicker(); }
		else if (this.state.errorDialog.visible) { ev.preventDefault(); this.closeErrorDialog(); }
		else if (this.state.openInApp.visible) { ev.preventDefault(); this.closeOpenInApp(); }
		else if (this.state.showConfigPicker) { ev.preventDefault(); this.cancelConfigPick(); }
		else if (this.state.showOptionsMenu) { ev.preventDefault(); this.state.showOptionsMenu = false; }
		else if (this.state.debugDialog.visible) { ev.preventDefault(); this.closeDebugDialog(); }
	}

	/**
	 * Sets the screen reader announcement of a sync status; reason says why
	 * a "pending" note waits (no network, or a server that did not answer).
	 */
	private announceSyncStatus(status: string, reason: "offline" | "offline_manual" | "unreachable" | null = null) {
		const pending = reason === "offline" ? this.t("label.sync_announce_pending_offline")
			: reason === "offline_manual" ? this.t("label.sync_announce_pending_offline_manual")
			: reason === "unreachable" ? this.t("label.sync_announce_pending_unreachable")
			: this.t("label.sync_announce_pending");
		const messages: Record<string, string> = {
			synced:  this.t("label.sync_announce_synced"),
			error:   this.t("label.sync_announce_error"),
			pending,
		};
		this.state.syncAnnouncement = messages[status] ?? "";
		// Clear after screen reader has time to read it
		setTimeout(() => { this.state.syncAnnouncement = ""; }, 3000);
	}

	async pushToOdoo() {
		if (this.state.isSyncing || this.state.newNote || this.state.showConfigPicker) return;
		// A note whose sync is stopped sends nothing: ⟳ opens its sync sheet, where it resumes
		if (await this.databaseService.getNoteSyncStop(this.state.noteId)) {
			this.state.noteSyncSheet = true;
			return;
		}
		// A conflict is settled first: nothing is sent to its server before
		if (this.state.syncStatus === "conflict" && await this.openConflictSheet()) return;

		// Configs are local: the server choice is made, and kept, even offline
		const configs = await loadSyncConfigs(this.appService);
		this.state.syncConfigs = configs;

		if (configs.length === 0) {
			await this.offerServer();
			return;
		}

		// Use remembered selection if still valid, else the single config
		let selected = configs.filter((c) => this.state.selectedConfigIds.includes(c.id));
		if (selected.length === 0 && configs.length === 1) selected = [configs[0]];
		if (selected.length > 0) {
			this.state.selectedConfigIds = selected.map((c) => c.id);
			// A server where the note has no task yet: its project is chosen first
			if (await needsTaskTarget(this.syncService, this.state.noteId, selected.map((c) => c.id))) {
				await this.showPicker(configs);
				return;
			}
			await this.doPushSelected(selected);
			return;
		}

		// Multiple configs, no selection yet → show picker (pre-select all)
		this.state.selectedConfigIds = configs.map((c) => c.id);
		await this.showPicker(configs);
	}


	toggleConfigSelection(id: string, checked: boolean) {
		if (checked) {
			if (!this.state.selectedConfigIds.includes(id)) {
				this.state.selectedConfigIds = [...this.state.selectedConfigIds, id];
			}
		} else {
			this.state.selectedConfigIds = this.state.selectedConfigIds.filter((x: string) => x !== id);
		}
	}

	/**
	 * Records the picker's choices, then pushes. A second tap while they are
	 * being recorded does nothing: each draft activity would otherwise be
	 * queued twice, as two activities on the server.
	 */
	async confirmConfigSelection() {
		if (this.pickerLoading || this.state.confirming) return;
		const selected = this.state.syncConfigs.filter((c: SyncConfig) => this.state.selectedConfigIds.includes(c.id));
		if (selected.length === 0) return;
		const ids = selected.map((c: SyncConfig) => c.id);
		this.state.confirming = true;
		try {
			const work = (id: string) => sectionHasWork(this.state.activities[id]);
			const activities = planActivities(this.syncService, this.state.noteId, ids, this.state.activities);
			// The server's company choice first: a creation drained before the next step takes it
			for (const id of ids) {
				const company = this.state.companies[id];
				if (company && company.list.length > 1 && company.selection !== null) {
					await this.syncService.setCreationCompany(this.state.noteId, id, company.selection);
				}
			}
			await applyTaskTargets(this.syncService, this.state.noteId, ids, this.state.targets, work);
			for (const record of activities) await record();
			// The company chosen, where the user has several, goes to every new record of the note there
			for (const id of ids) {
				const company = this.state.companies[id];
				if (company && company.list.length > 1 && company.selection !== null) {
					await this.syncService.setCreationCompany(this.state.noteId, id, company.selection);
				}
			}
		} catch (e: unknown) {
			this.showErrorDialog(e instanceof Error ? e.message : String(e));
			return;
		} finally {
			this.state.confirming = false;
		}
		this.state.showConfigPicker = false;
		await this.saveSyncSelection(this.state.selectedConfigIds);
		await this.doPushSelected(selected);
	}

	cancelConfigPick() {
		this.state.showConfigPicker = false;
	}

	/**
	 * Set by doPushCore when the user agreed to recreate a task deleted on
	 * the server: the picker opens once the push is over, to choose the
	 * project it is recreated in.
	 */
	private _pickAfterSync = false;

	private async doPushSelected(configs: SyncConfig[]) {
		if (!(await networkService.isOnline())) {
			await this.queueForReconnect(configs);
			return;
		}
		await this.recheckServers(configs);
		if (configs.length === 1) {
			await this.doPush(configs[0]);
		} else {
			await this.doPushAll(configs);
		}
		if (this._pickAfterSync) {
			this._pickAfterSync = false;
			await this.showPicker(this.state.syncConfigs);
		}
	}

	/**
	 * A sync tapped by hand first probes again, on each server of configs,
	 * the models of the optional modules (SyncService.recheckOptionalModels):
	 * a module installed since a probe found it missing is used by this
	 * push. The screen shows the sync running meanwhile, which also keeps a
	 * second tap out. A failed recheck only warns: the push goes on with the
	 * cache.
	 */
	private async recheckServers(configs: SyncConfig[]) {
		this.state.isSyncing = true;
		try {
			for (const cfg of configs) {
				try {
					await this.syncService.recheckOptionalModels(await this.credsFor(cfg), { online: true });
				} catch (e: unknown) {
					console.warn("[sync] recheck failed:", e instanceof Error ? e.name : typeof e);
				}
			}
		} finally {
			this.state.isSyncing = false;
		}
	}

	/**
	 * Offline: the note waits, per server, for syncAll on reconnect. An app
	 * with automatic sync off has no sync on reconnect: the note waits there
	 * for the next tap on sync, and the announcement says so.
	 */
	private async queueForReconnect(configs: SyncConfig[]) {
		// A server whose task was deleted, and no recreation chosen in the
		// picker, needs the online recreate prompt, and one whose creation is
		// blocked (ambiguous) needs the user's choice online:
		// queued, either would only wait again on reconnect. A creation left
		// "incomplete" (project to choose later) is pending: the next online
		// tap opens the picker for it
		const queued: SyncConfig[] = [];
		const deleted: SyncConfig[] = [];
		const blocked: SyncConfig[] = [];
		for (const cfg of configs) {
			let pushable = false;
			for (const kind of await this.syncService.noteKinds(this.state.noteId, cfg.id)) {
				const link = await this.databaseService.findNoteLink(this.state.noteId, cfg.id, KINDS[kind].model, "create", true);
				const op = link?.remoteState === "ok"
					? null
					: await this.syncService.outbox.find(this.state.noteId, cfg.id, KINDS[kind].opKind);
				if (op?.status === "blocked") { if (!blocked.includes(cfg)) blocked.push(cfg); }
				else if (link?.remoteState === "deleted" && !op) { if (!deleted.includes(cfg)) deleted.push(cfg); }
				else pushable = true;
			}
			// An activity or message live or queued waits for the network; a blocked one for the user
			for (const activity of await this.syncService.attachedStates(this.state.noteId, cfg.id)) {
				if (activity.state === "linked" || activity.state === "choose") pushable = true;
				else if (activity.state === "queued") {
					if (activity.op.status === "blocked") { if (!blocked.includes(cfg)) blocked.push(cfg); }
					else pushable = true;
				}
			}
			if (pushable) queued.push(cfg);
		}
		if (deleted.length > 0) {
			await Dialog.alert({
				title: "Enregistrement supprimé sur le serveur",
				message: "Un enregistrement lié a été supprimé sur : "
					+ deleted.map((c) => c.name || c.appUrl).join(", ")
					+ ".\nSynchronisez en ligne pour la recréer.",
			});
		}
		if (blocked.length > 0) {
			await Dialog.alert({
				title: "Création en attente d'un choix",
				message: "Une création attend votre décision sur : "
					+ blocked.map((c) => c.name || c.appUrl).join(", ")
					+ ".\nSynchronisez en ligne pour la terminer.",
			});
		}
		if (queued.length === 0) return;
		await this.databaseService.markNotePendingForConfigs(this.state.noteId, queued.map((c) => c.id));
		this.state.syncStatus = "pending";
		this.announceSyncStatus("pending", queued.some((c) => !c.autoSync) ? "offline_manual" : "offline");
	}

	/** Reads which of the note's files some servers did not get, and the dates they propose. */
	private async loadSyncNotices() {
		this.state.skippedFiles = await this.syncService.skippedFiles(this.state.noteId).catch(() => []);
		this.state.dateProposals = await this.syncService.dateProposals(this.state.noteId).catch(() => []);
		const offWifi = attachmentSettings().wifiOnly && (await networkService.status()).connectionType !== "wifi";
		this.state.waitingFiles = offWifi ? await this.syncService.unsentFiles(this.state.noteId).catch(() => []) : [];
	}

	get waitingFilesText(): string {
		return this.t("label.sync_files_wait_wifi", { files: (this.state.waitingFiles as string[]).join(", ") });
	}

	/** A day ("YYYY-MM-DD" or an ISO date-time) as the user reads it. */
	private dayText(value: string): string {
		const date = new Date(value.length <= 10 ? `${value}T12:00:00` : value);
		return date.toLocaleDateString(getCurrentLocale(), { day: "numeric", month: "long", year: "numeric" });
	}

	/** One line telling which record's date changed on which server, and the note's own. */
	dateProposalText(proposal: DateProposal): string {
		const cfg = (this.state.syncConfigs as SyncConfig[]).find((c) => c.id === proposal.configId);
		const record = this.t(`label.sync_date_record_${proposal.model.replace(/\./g, "_")}`, { id: proposal.resId });
		const server = cfg?.name || cfg?.appUrl || proposal.configId;
		const changed = proposal.to
			? this.t("label.sync_date_changed", { record, server, to: this.dayText(proposal.to) })
			: this.t("label.sync_date_removed", { record, server });
		const own = (this.state.note.entries as NoteEntry[]).find((e) => e.type === "date");
		const note = own
			? this.t("label.sync_date_note_is", { from: this.dayText((own.params as NoteEntryDateParams).date) })
			: this.t("label.sync_date_note_none");
		return `${changed} ${note}`;
	}

	/** Takes a server's date into the note, or keeps the note's; the note is read again when taken. */
	answerDateProposal(proposal: DateProposal, accept: boolean): Promise<void> {
		// In the saves' queue: a save queued before writes first, and one queued
		// after holds the note as answered, never the old date over the new
		this._saving = this._saving.then(async () => {
			await this.syncService.answerDateProposal(this.state.noteId, proposal.linkId, accept);
			if (accept) await this.reloadPulledFields();
			else await this.loadSyncNotices();
			await this.refreshSyncStatusFromDb();
		}).catch((e: unknown) => this.showErrorDialog(e instanceof Error ? e.message : String(e)));
		return this._saving;
	}

	/** The note's files left out, each with why: one line for the note screen. */
	get skippedFilesText(): string {
		const megabytes = new Intl.NumberFormat(getCurrentLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
		const files = (this.state.skippedFiles as SkippedFile[]).map((f) => {
			const why = typeof f.reason === "number"
				? this.t("label.sync_file_too_big", { mb: megabytes.format(f.reason / (1024 * 1024)) })
				: this.t(`label.sync_file_${f.reason}`);
			return `${f.name} (${why})`;
		});
		const text = this.t("label.sync_files_skipped", { files: files.join(", ") });
		// Only a file over the limit is the user's to change in the options
		const tooBig = (this.state.skippedFiles as SkippedFile[]).some((f) => typeof f.reason === "number");
		return tooBig ? `${text} ${this.t("label.sync_files_limit_hint")}` : text;
	}

	/** Reflects the global status pushNote derived from every server. */
	private async refreshSyncStatusFromDb(): Promise<string> {
		const { syncStatus } = await this.databaseService.getNoteSyncInfo(this.state.noteId);
		this.state.syncStatus = syncStatus;
		await this.loadOpenRecordLabel();
		return syncStatus;
	}

	/**
	 * Names the open-in-app button after the record it opens ("Ouvrir la
	 * tâche #61") when the note created exactly one record on a server;
	 * "" keeps the generic label, whose tap lists the records to choose from.
	 */
	private async loadOpenRecordLabel(): Promise<void> {
		if (!this.state.noteId) { this.state.openRecordLabel = ""; return; }
		const links = (await this.databaseService.getNoteLinks(this.state.noteId).catch(() => []))
			.filter((l) => l.kind === "create" && l.remoteState === "ok");
		this.state.openRecordLabel = links.length === 1
			? this.t("button.open_record", { record: recordName(this.t, links[0].model, links[0].resId) })
			: "";
	}

	/**
	 * Pushes the note to one server on a tap and settles what needs the
	 * user: a kind left to choose later marks the server pending; an
	 * ambiguous creation asks which record to link, then pushes again with
	 * it, so the next failure is handled the same way (at most once per
	 * kind and activity); a record deleted on the server asks whether to recreate it,
	 * through the picker. Any other failure is raised. Returns whether the
	 * push ended normally (pushEach pushes only such a server again).
	 */
	private async doPushCore(cfg: SyncConfig): Promise<boolean> {
		const creds = await this.credsFor(cfg);
		let options: PushOptions = { userInitiated: true };
		const attached = (await this.syncService.attachedStates(this.state.noteId, cfg.id))
			.filter((a) => a.state === "queued" || a.state === "choose");
		for (let round = 0; round <= TARGET_KINDS.length + attached.length; round++) {
			try {
				// In the server's queue: a pull running there ends first, and never lands after this push
				await this.syncService.pushNoteQueued(creds, this.state.noteId, options);
				return true;
			} catch (e: unknown) {
				// Left to choose later: the creation waits, it has not failed;
				// pending, as the same choice made offline (queueForReconnect)
				if (e instanceof OutboxBlockedError && e.reason === "incomplete") {
					await this.databaseService.markNotePendingForConfigs(this.state.noteId, [cfg.id]);
					return false;
				}
				if (e instanceof OutboxBlockedError && e.reason === "ambiguous" && e.candidates.length > 0) {
					options = { userInitiated: true, adopt: await this.pickAmbiguousRecord(e, cfg, creds) };
					continue;
				}
				// Changed in the app and on the server: the user chooses before anything is sent
				if (e instanceof SyncConflictError) {
					await this.databaseService.refreshNoteSyncStatus(this.state.noteId);
					await this.refreshSyncStatusFromDb();
					await this.openConflictSheet();
					return false;
				}
				if (!(e instanceof RemoteRecordDeletedError)) throw e;
				// Deleted on the server: recreated only on the user's say-so, with
				// the choices the picker then asks for
				const { value } = await Dialog.confirm({
					title: "Enregistrement supprimé sur le serveur",
					message: `${e.message}\nLe recréer à partir de cette note ? Vous choisirez sa cible.`,
					okButtonTitle: this.t("button.recreate"),
					cancelButtonTitle: this.t("button.cancel"),
				});
				if (value) this._pickAfterSync = true;
				return false;
			}
		}
		throw new Error("Création toujours bloquée : plusieurs enregistrements correspondent encore.");
	}

	/**
	 * Several records carry this note's reference on the server: the user
	 * picks the one to link, by number; cancelling leaves the creation
	 * blocked and raises. The error's opKind says which kind of record (a
	 * task when unknown); for an activity or a message, its opId which
	 * creation.
	 */
	private async pickAmbiguousRecord(
		e: OutboxBlockedError,
		cfg: SyncConfig,
		creds: SyncCredentials
	): Promise<NonNullable<PushOptions["adopt"]>> {
		const ids = e.candidates;
		const kind = e.opKind === ACTIVITY_CREATE ? "activity"
			: e.opKind === MESSAGE_POST ? "message"
			: TARGET_KINDS.find((k) => KINDS[k].opKind === e.opKind) ?? "task";
		const model = kind === "activity" ? "mail.activity" : kind === "message" ? "mail.message" : KINDS[kind].model;
		// Each candidate by its name; unreadable, by its number alone
		const names = new Map<number, string>();
		try {
			const rows = await this.syncService.rpc.searchRead<{ id: number; display_name: string }>(
				creds, model, [["id", "in", ids]], ["display_name"]
			);
			for (const r of rows) names.set(r.id, r.display_name);
		} catch { /* numbers only */ }
		const { value, cancelled } = await Dialog.prompt({
			title: this.t("label.sync_ambiguous_title"),
			message: this.t("label.sync_ambiguous_message", {
				server: cfg.name || cfg.appUrl,
				list: ids.map((id) => names.has(id) ? `#${id} — ${names.get(id)}` : `#${id}`).join("\n"),
			}),
			inputText: String(ids[0]),
			okButtonTitle: this.t("button.link_record"),
			cancelButtonTitle: this.t("button.cancel"),
		});
		const picked = Number(String(value ?? "").replace(/^#/, "").trim());
		if (cancelled || !ids.includes(picked)) {
			throw new Error(`Création bloquée : aucun enregistrement choisi parmi ${ids.map((id) => `#${id}`).join(", ")}.`);
		}
		return { kind, resId: picked, ...(e.opId ? { opId: e.opId } : {}) };
	}

	private async doPush(cfg: SyncConfig) {
		this.state.isSyncing = true;
		try {
			await this.syncService.pushEach(this.state.noteId, [cfg.id], () => this.doPushCore(cfg));
			await this.databaseService.setNoteSyncInfo(this.state.noteId, { syncConfigId: cfg.id });
			this.state.syncConfigId = cfg.id;
			this.announceSyncStatus(await this.refreshSyncStatusFromDb());
			await this.loadSyncNotices();
		} catch (e: unknown) {
			// A server that did not answer: the note waits for it, without a dialog
			if (isServerUnreachable(e)) {
				await this.databaseService.markNotePendingForConfigs(this.state.noteId, [cfg.id]).catch(() => {});
				this.state.syncStatus = "pending";
				this.announceSyncStatus("pending", "unreachable");
				return;
			}
			await this.databaseService.setNotePerServerStatus(this.state.noteId, cfg.id, "error").catch(() => {});
			await this.databaseService.refreshNoteSyncStatus(this.state.noteId).catch(() => {});
			this.state.syncStatus = "error";
			this.announceSyncStatus("error");
			const msg = e instanceof Error ? e.message : String(e);
			this.showErrorDialog(`Erreur sync :\n${msg}`);
		} finally {
			this.state.isSyncing = false;
		}
	}

	/**
	 * Pushes the note to every server of configs. A server that did not
	 * answer (isServerUnreachable) leaves the note pending for it; the
	 * dialog lists the refusals only, and with none the note shows pending.
	 */
	private async doPushAll(configs: SyncConfig[]) {
		this.state.isSyncing = true;
		const errors: string[] = [];
		const unreachable: string[] = [];
		try {
			await this.syncService.pushEach(this.state.noteId, configs.map((c) => c.id), async (configId) => {
				const cfg = configs.find((c) => c.id === configId)!;
				try {
					return await this.doPushCore(cfg);
				} catch (e: unknown) {
					if (isServerUnreachable(e)) {
						await this.databaseService.markNotePendingForConfigs(this.state.noteId, [cfg.id]).catch(() => {});
						unreachable.push(cfg.id);
						return false;
					}
					await this.databaseService.setNotePerServerStatus(this.state.noteId, cfg.id, "error").catch(() => {});
					await this.databaseService.refreshNoteSyncStatus(this.state.noteId).catch(() => {});
					errors.push(`${cfg.name || cfg.appUrl}: ${e instanceof Error ? e.message : String(e)}`);
					return false;
				}
			});
		} catch (e: unknown) {
			errors.push(e instanceof Error ? e.message : String(e));
		} finally {
			this.state.isSyncing = false;
		}
		await this.loadSyncNotices();
		if (errors.length > 0) {
			this.state.syncStatus = "error";
			this.announceSyncStatus("error");
			const msg = errors.join("\n");
			this.showErrorDialog(`Erreurs sync :\n${msg}`);
		} else if (unreachable.length > 0) {
			this.state.syncStatus = "pending";
			this.announceSyncStatus("pending", "unreachable");
		} else {
			this.announceSyncStatus(await this.refreshSyncStatusFromDb());
		}
	}

	// ── Conflict sheet ──────────────────────────────────────────────────────

	/**
	 * Opens the conflict sheet when the note has conflicts, once the saves
	 * queued have run, so « Ma version » is what was typed; returns whether
	 * it opened.
	 */
	async openConflictSheet(): Promise<boolean> {
		if (this.state.conflictSheet) return true;
		const conflicts = await this.syncService.conflictsOf(this.state.noteId);
		if (conflicts.length === 0) return false;
		await this.saveNoteData();
		this.state.conflictSheet = true;
		return true;
	}

	closeConflictSheet() {
		this.state.conflictSheet = false;
	}

	/**
	 * Whether the URL asks to open the conflict sheet (resolveParam). The
	 * query is replaced by the bare path in the history, so going back to
	 * the note does not open the sheet again. False without a window.
	 */
	takeResolveParam(): boolean {
		if (typeof window === "undefined" || !resolveParam(window.location.search)) return false;
		window.history.replaceState(window.history.state, "", window.location.pathname);
		return true;
	}

	/**
	 * Every conflict is settled: reloads the note (the server's values
	 * chosen are in it now), then pushes it, so the values kept from the
	 * app reach the server.
	 */
	async onConflictResolved(): Promise<void> {
		try {
			await this.queuePulledReload();
			await this.refreshSyncStatusFromDb();
		} catch (e: unknown) {
			this.showErrorDialog(e instanceof Error ? e.message : String(e));
			return;
		}
		await this.pushToOdoo();
	}

	/**
	 * « Résoudre » in the « Synchro de cette note » sheet, which then
	 * closes: the conflict sheet opens once it has (closeNoteSyncSheet),
	 * over the note, as from ⟳.
	 */
	resolveAfterSyncSheet() {
		this._conflictAfterSyncSheet = true;
	}

	private _conflictAfterSyncSheet = false;

	// ── Error dialog ────────────────────────────────────────────────────────

	showErrorDialog(message: string) {
		this.state.errorDialog.visible = true;
		this.state.errorDialog.message = message;
	}

	closeErrorDialog() {
		this.state.errorDialog.visible = false;
		this.state.errorDialog.message = "";
	}

	async copyErrorMessage() {
		try { await navigator.clipboard.writeText(this.state.errorDialog.message); } catch { /* unavailable */ }
	}

	async createErrorNote() {
		const note = this.noteService.getNewNote(this.noteService.getNewId());
		note.title = "Erreur d'exécution";
		const entry = this.noteService.entry.getNewTextEntry();
		(entry.params as NoteEntryTextParams).text = this.state.errorDialog.message;
		note.entries = [entry];
		await this.noteService.crud.add(note);
		this.closeErrorDialog();
		this.navigate(`/note/${encodeURIComponent(note.id)}`);
	}

	toggleOptionsMenu() {
		this.state.showOptionsMenu = !this.state.showOptionsMenu;
	}

	/** Opens the sync picker from the menu, as a long press on the sync button does. */
	onSyncTargetsClick() {
		this.state.showOptionsMenu = false;
		if (!this.state.isSyncing) void this.openSyncPicker();
	}

	onDebugClick() {
		this.state.showOptionsMenu = false;
		const noteTitle = this.state.note?.title || "Nouvelle note";
		this.state.debugDialog = {
			visible: true,
			message: [
				`Vue       : Notes › ${noteTitle}`,
				`Composant : note_component.ts`,
				`Route     : /note/:id`,
			].join("\n"),
		};
	}

	closeDebugDialog() {
		this.state.debugDialog.visible = false;
	}

	async createDebugNote() {
		const message = this.state.debugDialog.message;
		this.state.debugDialog.visible = false;
		const note = this.noteService.getNewNote(this.noteService.getNewId());
		note.title = "Debug";
		const entry = this.noteService.entry.getNewTextEntry();
		(entry.params as NoteEntryTextParams).text = message;
		note.entries = [entry];
		await this.noteService.crud.add(note);
		this.navigate(`/note/${encodeURIComponent(note.id)}`);
	}

	async onMetadataClick() {
		this.state.showOptionsMenu = false;
		try {
			const row = await this.databaseService.getNoteRawData(this.state.noteId);
			if (!row) {
				await Dialog.alert({ title: "Métadonnées", message: "Note introuvable en base." });
				return;
			}
			const fmt = (v: any) => {
				if (v === null || v === undefined) return "(null)";
				if (typeof v === "string" && v.length > 80) return v.slice(0, 80) + "…";
				return String(v);
			};
			const lines = [
				"── Note ──",
				`id:                      ${fmt(row.id)}`,
				`title:                   ${fmt(row.title)}`,
				`date:                    ${fmt(row.date)}`,
				`done:                    ${fmt(row.done)}`,
				`archived:                ${fmt(row.archived)}`,
				`pinned:                  ${fmt(row.pinned)}`,
				`tags:                    ${fmt(row.tags)}`,
				`entries:                 ${fmt(row.entries)}`,
				"",
				"── Synchronisation ──",
				`odoo_id:                 ${fmt(row.odoo_id)}`,
				`odoo_url:                ${fmt(row.odoo_url)}`,
				`sync_status:             ${fmt(row.sync_status)}`,
				`last_synced_at:          ${fmt(row.last_synced_at)}`,
				`sync_config_id:          ${fmt(row.sync_config_id)}`,
				`selected_sync_config_ids:${fmt(row.selected_sync_config_ids)}`,
				`sync_per_server_status:  ${fmt(row.sync_per_server_status)}`,
				"",
				"── Liens distants (note_links) ──",
				...(await this.databaseService.getNoteLinks(this.state.noteId).catch(() => []))
					.map((l) => `${l.configId} → ${l.model} #${l.resId} (${l.kind}, ${l.lastSyncedAt ?? "jamais"})`),
			];
			const message = lines.join("\n");
			try { await navigator.clipboard.writeText(message); } catch { /* clipboard unavailable */ }
			await Dialog.alert({ title: "Métadonnées SQL", message });
		} catch (e: unknown) {
			await Dialog.alert({ title: "Métadonnées", message: String(e) });
		}
	}

	// ── Priority picker ──────────────────────────────────────────────────────

	onPriorityClick() {
		this.state.priorityPicker.visible = true;
	}

	closePriorityPicker() {
		this.state.priorityPicker.visible = false;
	}

	async setPriority(p: 1 | 2 | 3 | 4 | undefined) {
		this.state.note.priority = p;
		this.state.priorityPicker.visible = false;
		await this.saveNoteData();
	}

	// ── Open in app ─────────────────────────────────────────────────────────

	closeOpenInApp() {
		this.state.openInApp.visible = false;
	}

	async onOpenInAppClick() {
		const links = (await this.databaseService.getNoteLinks(this.state.noteId))
			.filter((l) => l.kind === "create" && l.remoteState === "ok");
		if (links.length === 0) {
			await Dialog.alert({ message: "Cette note n'a pas encore été synchronisée avec une application." });
			return;
		}

		const apps = await this.appService.getApps();
		const appItems = links.flatMap((link) => {
			const app = apps.find((a) => syncConfigIdFor(a.url, a.username, a.database) === link.configId);
			if (!app) return [];
			const kind = TARGET_KINDS.find((k) => KINDS[k].model === link.model);
			return [{
				label: `${kind ? this.t("label.sync_kind_" + kind) : link.model} #${link.resId} — ${app.url}`,
				appUrl: app.url, username: app.username, password: app.password,
				model: link.model, resId: link.resId,
			}];
		});

		if (appItems.length === 0) {
			await Dialog.alert({ message: "Applications introuvables dans la liste." });
			return;
		}

		if (appItems.length === 1) {
			await this.openInAppForConfig(appItems[0]);
			return;
		}

		this.state.openInApp.apps = appItems;
		this.state.openInApp.visible = true;
	}

	async openInAppForConfig(app: OpenInAppItem) {
		this.state.openInApp.visible = false;
		await openRecordInApp(app);
	}

	get currentIndex(): number {
		return this.state.allNoteIds.indexOf(this.state.noteId);
	}

	get hasPrevious(): boolean {
		return this.currentIndex > 0;
	}

	get hasNext(): boolean {
		const idx = this.currentIndex;
		return idx !== -1 && idx < this.state.allNoteIds.length - 1;
	}

	navigatePrevious() {
		if (!this.hasPrevious) return;
		const prevId = this.state.allNoteIds[this.currentIndex - 1];
		this.navigate(`/note/${encodeURIComponent(prevId)}`);
	}

	navigateNext() {
		if (!this.hasNext) return;
		const nextId = this.state.allNoteIds[this.currentIndex + 1];
		this.navigate(`/note/${encodeURIComponent(nextId)}`);
	}

	onBackToNotesClick() {
		this.navigate("/notes");
	}

	addAudio() {
		const newEntry = this.noteService.entry.getNewAudioEntry();
		this.state.note.entries.push(newEntry);
		this.saveNoteData();
		this.scrollToLastEntry();
	}

	addDateEntry() {
		const newEntry = this.noteService.entry.getNewDateEntry();

		const params = newEntry.params as NoteEntryDateParams;

		params.date = (new Date()).toISOString();

		const entries: Array<NoteEntry> = this.state.note.entries;

		entries.push(newEntry);
		this.saveNoteData();
		this.scrollToLastEntry();
	}

	async addLocation() {
		const permissions = await this.getGeolocationPermissions();

		if (!permissions || permissions.location === "denied") {
			return;
		}

		const currentPosition: Position = await Geolocation.getCurrentPosition();
		const newEntry = this.noteService.entry.getNewGeolocationEntry();

		newEntry.params = {
			text: "Données de géolocalisation",
			latitude: currentPosition.coords.latitude,
			longitude: currentPosition.coords.longitude,
			timestamp: currentPosition.timestamp
		};

		this.state.note.entries.push(newEntry);
		this.saveNoteData();
		this.scrollToLastEntry();
	}

	/**
	 * Asks for the track permissions, adds a track entry and starts the
	 * recorder on it. A refused permission adds nothing; a recorder that
	 * refuses to start (already recording, for one) removes the entry again.
	 * The entry is owned (`ownTrack`) until the start settles, so the
	 * reconciliation a permission dialog's resume triggers does not close it.
	 */
	async addTrack() {
		try {
			await requestTrackPermissions({ geolocation: Geolocation, notifications: LocalNotifications });
		} catch (e) {
			Dialog.alert({ message: e instanceof TrackPermissionError ? t("map.permission_denied") : String(e) });
			return;
		}

		const newEntry = this.noteService.entry.getNewTrackEntry(trackTitle(new Date()));
		// Owned until the recorder runs it: see `ownTrack`.
		const release = ownTrack(newEntry.id);
		try {
			this.state.note.entries.push(newEntry);
			await this.saveNoteData();
			await TrackRecorder.start({ entryId: newEntry.id });
		} catch (e) {
			const entries: Array<NoteEntry> = this.state.note.entries;
			const index = entries.findIndex(entry => entry.id === newEntry.id);
			if (index !== -1) entries.splice(index, 1);
			this.saveNoteData();
			Dialog.alert({ message: t("map.recorder_error", { error: e instanceof Error ? e.message : String(e) }) });
			return;
		} finally {
			release();
		}
		this.scrollToLastEntry();
	}

	async addPhoto() {
		const newEntry = this.noteService.entry.getNewPhotoEntry();
		this.state.note.entries.push(newEntry);
		this.saveNoteData();
		this.scrollToLastEntry();
		await this.takePhoto(newEntry.id);
	}

	/** The bottom bar's File button: opens the « File » sheet. */
	addFile() {
		this.state.fileSheet = true;
	}

	/** Opens the « Synchro de cette note » sheet of the ⋯ beside ⟳. */
	openNoteSyncSheet() {
		if (this.state.newNote) return;
		this.state.noteSyncSheet = true;
	}

	closeNoteSyncSheet() {
		this.state.noteSyncSheet = false;
		if (this._conflictAfterSyncSheet) {
			this._conflictAfterSyncSheet = false;
			void this.openConflictSheet();
		}
	}

	closeFileSheet() {
		this.state.fileSheet = false;
	}

	/** The kinds the « File » sheet offers on this device. */
	get fileSheetKinds(): PickKind[] {
		return sheetKinds(noteFileAvailable());
	}

	/**
	 * A kind chosen in the « File » sheet. With the native plugin, its
	 * picker links the file (attachPicked); elsewhere Image goes through
	 * the Camera plugin's photo picker (pickImage). Called within the
	 * tap, so the picker opens before anything is awaited.
	 */
	async onFileKind(kind: PickKind): Promise<void> {
		if (noteFileAvailable()) await this.attachPicked(kind);
		else if (kind === "image") await this.pickImage();
	}

	/**
	 * The app's recordings no note holds, for the « File » sheet's Video
	 * (listOrphanVideos): the root of the external files folder, the
	 * stored notes plus this one as the screen holds it, and the full
	 * probe. None off Android.
	 */
	async loadOrphans(): Promise<OrphanVideo[]> {
		if (!noteFileAvailable()) return [];
		const io: OrphanIO = {
			list: async () => (await Filesystem.readdir({ path: "", directory: Directory.External })).files
				.filter((f) => f.type === "file")
				.map((f) => ({ name: f.name, uri: f.uri })),
			notes: () => this.notesInUse(),
			probe: (path) => NoteFile.probe({ path }),
		};
		return listOrphanVideos(io);
	}

	/**
	 * Attaches the orphan the user tapped in the « File » sheet: a new
	 * camera video entry at the recording's path (orphanEntry), saved; then
	 * a native thumbnail of it (linkedThumbnail) is set on the entry the
	 * note still holds under that id, with thumbnailVersion now, and saved
	 * again. A video without a thumbnail stays as it is. Nothing is
	 * deleted.
	 */
	async attachOrphan(orphan: OrphanVideo): Promise<void> {
		const now = new Date();
		const entry = orphanEntry(this.noteService.entry.getNewVideoEntry("camera"), orphan, now);
		this.state.note.entries.push(entry);
		await this.saveNoteData();
		this.scrollToLastEntry();
		let thumb: string | undefined;
		try {
			thumb = await this.linkedThumbnail(entry.id, orphan.path);
		} catch {
			thumb = undefined;
		}
		const held = (this.state.note as Note).entries.find((e) => e.id === entry.id);
		if (thumb && held) {
			const params = held.params as NoteEntryVideoParams;
			params.thumbnailPath = thumb;
			params.thumbnailVersion = now.getTime();
			await this.saveNoteData();
		}
		await this.refreshFileInfo();
	}

	/** What attachFromPicker and relinkFromPicker use here: the native picker, this note's save. */
	private fileDeps(): AttachDeps {
		return {
			pick: async (kind) => (await NoteFile.pick({ kind })).file,
			newEntry: (kind, picked) => this.noteService.entry.getNewLinkedEntry(kind, picked),
			thumbnail: (entryId, path) => this.linkedThumbnail(entryId, path),
			alert: async (message) => { await Dialog.alert({ message }); },
			confirm: async (message) => (await Dialog.confirm({
				message,
				okButtonTitle: this.t("note_file.copy_into_app"),
				cancelButtonTitle: this.t("button.cancel"),
			})).value,
			copyNow: (entry) => this.copyNow(entry),
			save: () => this.saveNoteData(),
		};
	}

	/**
	 * A picker failure: a translated alert for the user, the plugin's own
	 * message in console.warn.
	 */
	private async pickFailed(e: unknown): Promise<void> {
		console.warn("[NoteFile] pick failed:", e instanceof Error ? e.message : String(e));
		await Dialog.alert({ message: this.t("note_file.pick_failed") });
	}

	/** Links a file of kind in a new entry once the picker gives one; a picker failure shows in an alert. */
	async attachPicked(kind: PickKind): Promise<void> {
		try {
			const entry = await attachFromPicker(() => this.state.note, kind, this.fileDeps());
			if (entry) this.scrollToLastEntry();
		} catch (e: unknown) {
			await this.pickFailed(e);
		}
	}

	/**
	 * Points the entry at a file picked again (RELINK_ENTRY), then probes
	 * the note's files again, so the entry drops the probe of the file it
	 * no longer uses, and frees what the former file held (dropFormerFile).
	 * A picker failure shows in an alert.
	 */
	async relinkEntry(entryId: string): Promise<void> {
		let relinked: { before: NoteEntry; after: NoteEntry } | null;
		try {
			relinked = await relinkFromPicker(() => this.state.note, entryId, this.fileDeps());
		} catch (e: unknown) {
			await this.pickFailed(e);
			return;
		}
		if (!relinked) return;
		await this.refreshFileInfo();
		await this.dropFormerFile(relinked.before);
	}

	/**
	 * What a relinked entry's former file held: its permission is released
	 * when no entry uses it; its app copy, when no entry uses it, is
	 * deleted only if the user says so (note_file.relink_drop_copy, with
	 * its size). Never rejects.
	 */
	private async dropFormerFile(before: NoteEntry): Promise<void> {
		try {
			const io = this.noteService.fileCleanup;
			const freed = await copiesFreed(io, [before], await this.notesInUse());
			let keepCopies = false;
			if (freed.count > 0) {
				const { value } = await Dialog.confirm({
					message: this.t("note_file.relink_drop_copy", { size: formatBytes(freed.bytes, getCurrentLocale()) }),
					okButtonTitle: this.t("button.confirm"),
					cancelButtonTitle: this.t("button.cancel"),
				});
				keepCopies = !value;
			}
			await this.cleanupEntries([before], { keepCopies });
		} catch (e: unknown) {
			console.warn("[note] former file not freed:", e);
		}
	}

	/**
	 * Opens the « i » panel of entryId (OPEN_ENTRY_INFO) once the note's
	 * links are read; a read that fails gives the panel no link.
	 */
	async openEntryInfo(entryId: string): Promise<void> {
		this.state.entryInfoLinks = await this.databaseService.getNoteLinks(this.state.noteId).catch(() => []);
		this.state.entryInfo = entryId;
	}

	closeEntryInfo(): void {
		this.state.entryInfo = null;
	}

	/** Opens the note's « i » panel (the top bar's « i », in edit mode). */
	openNoteInfo(): void {
		this.state.noteInfo = true;
	}

	closeNoteInfo(): void {
		this.state.noteInfo = false;
	}

	/** What the copy dialog runs and whom it answers; null while it is closed. */
	private _copyJob: { run(copyId: string): Promise<NoteFileRef>; done(params: NoteFileRef | null): void } | null = null;

	/** Opens the copy dialog on the file of params; done gets the copied params, or null once it closes. */
	private openCopy(
		entryId: string,
		params: NoteFileRef,
		run: (copyId: string) => Promise<NoteFileRef>,
		done: (params: NoteFileRef | null) => void,
	): void {
		this._copyJob?.done(null);
		this._copyJob = { run, done };
		this.state.fileCopy = {
			name: params.name || params.path.split("/").pop() || this.t("label.file"),
			size: this.state.files[entryId]?.size ?? params.size ?? null,
		};
	}

	runCopy(copyId: string): Promise<NoteFileRef> {
		if (!this._copyJob) return Promise.reject(new Error("no copy"));
		return this._copyJob.run(copyId);
	}

	/** Closes the copy dialog and answers its job. */
	private endCopy(params: NoteFileRef | null): void {
		const job = this._copyJob;
		this._copyJob = null;
		this.state.fileCopy = null;
		job?.done(params);
	}

	copyDone(params: NoteFileRef): void {
		this.endCopy(params);
	}

	copyClosed(): void {
		this.endCopy(null);
	}

	/**
	 * The panel's « Copy into the app »: the panel closes and the copy
	 * dialog runs copyEntryIntoApp on the entry; once copied, the note's
	 * files are probed again.
	 */
	copyEntryInfo(): void {
		const entry = this.entryInfoEntry;
		if (!entry) return;
		this.closeEntryInfo();
		this.openCopy(
			entry.id,
			entry.params as NoteFileRef,
			(copyId) => copyEntryIntoApp(this.deviceCopyIO(), this.state.note, entry, copyId),
			(params) => { if (params) void this.refreshFileInfo(); },
		);
	}

	/** A picked file without a lasting permission: the copy dialog copies it for the entry not yet added. */
	copyNow(entry: NoteEntry): Promise<NoteFileRef | null> {
		return new Promise((resolve) => this.openCopy(
			entry.id,
			entry.params as NoteFileRef,
			(copyId) => copyPickedIntoApp((o) => NoteFile.copyIn(o), this.state.note.id, entry, copyId),
			resolve,
		));
	}

	/**
	 * What copyEntryIntoApp uses here: saveEntry writes the copy's fields
	 * (path, linked, copiedAt, originalUri) on the entry this note holds
	 * under the id, if still there, and saves. The params it gets are a
	 * snapshot from the copy's start: a reload during the copy may hold a
	 * new params object carrying a transcription or a pulled change, which
	 * writing the whole snapshot would overwrite.
	 */
	private deviceCopyIO(): CopyIO {
		return {
			copyIn: (o) => NoteFile.copyIn(o),
			saveEntry: async (entryId, params) => {
				const held = this.state.note.entries.find((e: NoteEntry) => e.id === entryId);
				if (held) {
					held.params = {
						...held.params,
						path: params.path,
						linked: false,
						copiedAt: params.copiedAt,
						originalUri: params.originalUri,
					} as NoteEntry["params"];
				}
				await this.saveNoteData();
			},
			release: (uri) => NoteFile.release({ uri }),
			allNotes: () => this.noteService.getNotes(),
			noteLinks: (noteId) => this.databaseService.getNoteLinks(noteId),
			setNoteLinkParams: (linkId, params) => this.databaseService.setNoteLinkParams(linkId, params),
		};
	}

	/** The entry the « i » panel describes, while the note still holds it. */
	get entryInfoEntry(): NoteEntry | null {
		if (!this.state.entryInfo) return null;
		return this.state.note.entries.find((e: NoteEntry) => e.id === this.state.entryInfo) ?? null;
	}

	/** The thumbnail of a linked video, written natively as thumb_<entryId>.jpg; undefined when none can be made. */
	async linkedThumbnail(entryId: string, path: string): Promise<string | undefined> {
		return (await NoteFile.thumbnail({ path, out: "thumb_" + entryId + ".jpg", maxEdge: 640 })).uri ?? undefined;
	}

	/**
	 * Where the native plugin is absent: picks an image through the Camera
	 * plugin's photo picker (CameraSource.Photos, no permission of ours)
	 * and adds a gallery photo entry holding it, only once the picker
	 * gives a path. A closed picker adds nothing.
	 */
	async pickImage(): Promise<void> {
		let path: string | undefined;
		try {
			const photo = await Camera.getPhoto({
				quality: 90,
				allowEditing: false,
				resultType: CameraResultType.Uri,
				source: CameraSource.Photos,
			});
			path = photo.path;
		} catch {
			// The picker was closed without a choice
			return;
		}
		if (!path) return;
		const newEntry = this.noteService.entry.getNewPhotoEntry("gallery");
		(newEntry.params as NoteEntryPhotoParams).path = path;
		this.state.note.entries.push(newEntry);
		this.saveNoteData();
		this.scrollToLastEntry();
	}

	addText() {
		this.state.note.entries.push(this.noteService.entry.getNewTextEntry());
		this.saveNoteData();
		this.focusLastEntry();
	}

	addVideo() {
		const newEntry = this.noteService.entry.getNewVideoEntry();
		this.state.note.entries.push(newEntry);
		this.saveNoteData();
		this.scrollToLastEntry();
		this.eventBus.trigger(Events.OPEN_CAMERA, { entryId: newEntry.id });
	}

	async deleteEntry(entryId: string) {
		const isBiometricAuthSuccessful: boolean = await BiometryUtils.authenticateIfAvailable();

		if (!isBiometricAuthSuccessful) {
			Dialog.alert({ message: ErrorMessages.BIOMETRIC_AUTH });
			return;
		}

		const entries: Array<NoteEntry> = this.state.note.entries;
		const entryIndex = entries.findIndex(entry => entry.id === entryId);

		if (entryIndex === -1) {
			Dialog.alert({ message: ErrorMessages.NO_NOTE_ENTRY_MATCH });
			return;
		}

		const [removed] = entries.splice(entryIndex, 1);
		const saved = this.saveNoteData();
		if (removed.type === "track") {
			discardTrack(entryId, { recorder: TrackRecorder, store: this.trackStore })
				.catch((e) => console.warn("[note] track points not discarded:", e));
		}
		// Once the note no longer holds the entry: its copy and link are freed if nothing else uses them
		await saved;
		await this.cleanupEntries([removed]);
	}

	/**
	 * The notes whose entries keep a file: the stored notes AND this note's
	 * in-memory state. An entry the save did not remove from the stored
	 * note (a failed save) still keeps its file, and so does one added
	 * here and not saved yet.
	 */
	private async notesInUse(): Promise<Note[]> {
		return [...(await this.noteService.getNotes()), this.state.note];
	}

	/** Frees what removed held on the device that no note uses (cleanupRemovedEntries); never rejects. */
	private async cleanupEntries(removed: NoteEntry[], opts: { keepCopies?: boolean } = {}): Promise<void> {
		try {
			await cleanupRemovedEntries(this.noteService.fileCleanup, removed, await this.notesInUse(), opts);
		} catch (e: unknown) {
			console.warn("[note] file cleanup failed:", e);
		}
	}

	/**
	 * The app copies deleting entryId would delete, and their size, for the
	 * entry's delete confirmation: compared with the stored notes and this
	 * note without the entry.
	 */
	async copyNotice(entryId: string): Promise<{ count: number; bytes: number }> {
		const note = this.state.note as Note;
		const entry = note.entries.find((e) => e.id === entryId);
		if (!entry) return { count: 0, bytes: 0 };
		const without: Note = { ...note, entries: note.entries.filter((e) => e.id !== entryId) };
		return copiesFreed(this.noteService.fileCleanup, [entry], withNote(await this.noteService.getNotes(), without));
	}

	toggleEditMode() {
		this.state.editMode = !this.state.editMode;
	}

	toggleOptionMode() {
		this.state.optionMode = !this.state.optionMode;
	}

	onTagsClick() {
		this.eventBus.trigger(Events.TAG_MANAGER, { noteId: this.state.noteId });
	}

	/** Opens the share sheet on this note, its tags, Odoo links and media resolved first. */
	async openShareSheet() {
		try {
			const shareNote = await buildShareNote(this.state.note, deviceShareSourceDeps(this.env));
			this.state.shareNotes = [shareNote];
		} catch (e: any) {
			console.warn("note: share sheet not opened", e);
			await Dialog.alert({ title: this.t("note_share.dialog_title"), message: String(e?.message ?? e) });
		}
	}

	closeShareSheet() {
		this.state.shareNotes = null;
	}

	/** Opens the inspector of where this note lives, on this phone and on each server. */
	openWhere(): void {
		this.state.whereTarget = { kind: "note", noteId: this.state.noteId };
	}

	closeWhere(): void {
		this.state.whereTarget = null;
	}

	onArchiveClick() {
		this.state.note.archived = !this.state.note.archived;
		this.saveNoteData();
	}

	onPinClick() {
		this.state.note.pinned = !this.state.note.pinned;
		this.saveNoteData();
	}

	setEntryDate(entryId: string, date: string) {
		let entry: NoteEntry | undefined;

		try {
			entry = this.getEntry(entryId);
		} catch (error: unknown) {
			if (error instanceof Error) {
				Dialog.alert({ message: error.message });
				return;
			}
		}

		if (!entry) {
			Dialog.alert({ message: ErrorMessages.NO_NOTE_ENTRY_MATCH });
			return;
		}

		if (entry.type !== "date") {
			return;
		}

		const params = entry.params as NoteEntryDateParams;

		params.date = date;
		this.saveNoteData();
	}

	toggleDone() {
		this.state.note.done = !this.state.note.done;
		this.saveNoteData();
	}

	/** Tail of the note's saves: see saveNoteData. */
	private _saving: Promise<void> = Promise.resolve();

	/**
	 * Saves the note as it is when this save runs, after the previous one:
	 * a keystroke arriving while a new note is still being added would
	 * otherwise add it a second time, fail on its id, and its text would
	 * stay unsaved until the next keystroke. « Annuler » goes before the
	 * save is queued: the note is no longer the one the pull wrote, and a
	 * tap while an earlier save runs would put back the older copy over
	 * this edit.
	 */
	saveNoteData(): Promise<void> {
		if (this.state.pulled) this.state.pulled.undo = null;
		this._saving = this._saving.then(() => this.saveNow());
		return this._saving;
	}

	private async saveNow() {
		try {
			if (this.state.newNote) {
				await this.noteService.crud.add(this.state.note);
				this.state.newNote = false;
				this._since = snapshot(this.state.note);
			} else {
				// Merged with what a pull wrote since this screen last read or wrote the note
				const { mine, saved } = await this.noteService.crud.editSince(
					this.state.noteId, this.state.note, this._since ?? snapshot(this.state.note)
				);
				this._since = saved;
				// What the save took from a pull, where nothing was typed since it wrote
				this.takeMerged(mergeLocalEdit(mine, this.state.note, saved));
				// An edit marks the note pending on its servers: the indicator reads it back
				await this.refreshSyncStatusFromDb();
			}
		} catch (error: unknown) {
			if (error instanceof Error) {
				Dialog.alert({ message: error.message });
				return;
			}
		}
	}

	private async saveSyncSelection(ids: string[]): Promise<void> {
		await this.databaseService.setNoteSyncInfo(this.state.noteId, { selectedSyncConfigIds: ids });
	}

	private async loadSyncStatus() {
		if (!this.state.noteId) return;
		const info = await this.databaseService.getNoteSyncInfo(this.state.noteId);
		this.state.syncStatus = info.syncStatus;
		this.state.syncConfigId = info.syncConfigId;
		await this.loadOpenRecordLabel();
		await this.loadSyncNotices();
		this.state.syncConfigs = await loadSyncConfigs(this.appService);
		if (info.selectedSyncConfigIds && info.selectedSyncConfigIds.length > 0) {
			const validIds = info.selectedSyncConfigIds.filter((id) => this.state.syncConfigs.some((c: SyncConfig) => c.id === id));
			if (validIds.length > 0) this.state.selectedConfigIds = validIds;
		}
	}

	private async loadAllNoteIds() {
		const notes = await this.noteService.getNotes();
		this.state.allNoteIds = notes.map(n => n.id);
	}

	private setParams() {
		const params = this.router.getRouteParams(window.location.pathname);
		this.state.noteId = decodeURIComponent(params?.get("id") || "");
	}

	/**
	 * The note as this screen last read or wrote it: saves and pulled reloads
	 * merge against it, so a pull's values survive a save of the older copy
	 * held here, and keystrokes not saved yet survive a pulled reload.
	 */
	private _since: Note | null = null;

	/** Puts into state the fields of merged that differ from it, an entry being typed in left as it is. */
	private takeMerged(merged: Note) {
		const note = this.state.note as Note;
		for (const field of ["title", "done", "archived", "pinned", "priority", "tags"] as const) {
			if (JSON.stringify(note[field] ?? null) !== JSON.stringify(merged[field] ?? null)) (note as any)[field] = merged[field];
		}
		if (JSON.stringify(note.entries) !== JSON.stringify(merged.entries)) note.entries = merged.entries;
	}

	private async getNote() {
		try {
			this.state.note = await this.noteService.getMatch(this.state.noteId);
			this._since = snapshot(this.state.note);
			void this.refreshFileInfo();
			// What pulls changed while the note was closed: shown, with nothing to undo
			await this.loadPulledChanges(null);
		} catch (error: unknown) {
			if (error instanceof NoteKeyNotFoundError || error instanceof UndefinedNoteListError) {
				Dialog.alert({ message: error.message });
				return;
			} else if (error instanceof NoNoteMatchError && this.noteService.isValidId(this.state.noteId)) {
				this.state.newNote = true;
				this.state.note = this.noteService.getNewNote(this.state.noteId);
				this.state.note.date = (new Date()).toISOString();
			}
		}
	}

	/** Counts refreshFileInfo calls, so that only the latest one writes its result. */
	private _probeSeq = 0;

	/**
	 * Probes, lightly and in parallel, the file of every photo, video and
	 * file entry, into state.files. Where the native plugin is absent, or
	 * for an entry whose probe rejects, there is no probe and the entry
	 * displays as it always has. A result older than a later call is
	 * dropped.
	 */
	private async refreshFileInfo(): Promise<void> {
		if (!noteFileAvailable()) return;
		const seq = ++this._probeSeq;
		const files = await probeFileEntries(
			this.state.note.entries,
			(path) => NoteFile.probe({ path, light: true }),
		);
		if (seq === this._probeSeq) this.state.files = files;
	}

	/**
	 * reloadPulledFields in the saves' queue (_saving): both write _since, so
	 * a save running when a pull lands writes first, and the reload merges
	 * against what it saved; a reload beside it would take the older stored
	 * copy for Odoo's change and put the text typed back. A failure only
	 * warns, so the saves queued after it still run.
	 */
	private queuePulledReload(): Promise<void> {
		this._saving = this._saving.then(() => this.reloadPulledFields())
			.catch((e: unknown) => console.warn("[note] pulled reload failed:", e instanceof Error ? e.name : typeof e));
		return this._saving;
	}

	/**
	 * Takes into state what a pull wrote (see SyncService.applyPulled):
	 * merged against the note as this screen last knew it, so a keystroke
	 * not saved yet stays, and the next save keeps it over the stored note.
	 * Run in the saves' queue only (queuePulledReload, answerDateProposal).
	 */
	private async reloadPulledFields() {
		const stored = await this.databaseService.getNoteById(this.state.noteId);
		if (!stored) return;
		const before = snapshot(this.state.note);
		this.takeMerged(mergeLocalEdit(this._since ?? stored, this.state.note, stored));
		this._since = snapshot(stored);
		await this.loadPulledChanges(before);
		await this.loadSyncStatus();
	}

	private _pulledGlowTimer: ReturnType<typeof setTimeout> | null = null;
	private _pulledBannerTimer: ReturnType<typeof setTimeout> | null = null;

	/**
	 * Shows what pulls stored for the note (DatabaseService.getNotePulledChanges)
	 * and clears it, so the list's « Mis à jour » mark goes. undo is the note
	 * before the pull just taken, null for a note opened. A failure to read
	 * or clear is ignored: the note itself is already up to date.
	 */
	private async loadPulledChanges(undo: Note | null): Promise<void> {
		try {
			const noteId = this.state.noteId;
			const changes = await this.databaseService.getNotePulledChanges(noteId);
			if (!changes) return;
			await this.databaseService.setNotePulledChanges(noteId, null);
			if (!isEmptyPulled(changes)) this.showPulled(changes, undo);
		} catch { /* non-critical, like the sync notices */ }
	}

	/**
	 * Shows the banner for PULLED_BANNER_MS and lights up the changed
	 * entries still in the note, and the title when it changed, for
	 * PULLED_GLOW_MS. A new call restarts both.
	 */
	showPulled(changes: PulledChanges, undo: Note | null): void {
		const wanted = new Set(changes.entryIds);
		const ids = (this.state.note as Note).entries.filter((e) => wanted.has(e.id)).map((e) => e.id);
		const title = changes.fields.includes("title");
		this.state.pulled = { summary: t("note_pulled.banner", { summary: pulledSummary(changes) }), ids, title, undo };
		this.state.pulledNotice = "";
		this.lightPulled(ids, title);
		this.closePulledLater();
	}

	/**
	 * « Voir »: scrolls to the first changed entry in the note's order (the
	 * title when no entry is left), without smooth scrolling when the system
	 * asks for reduced motion, and lights the changes up again.
	 */
	seePulled(): void {
		const pulled = this.state.pulled as PulledBanner | null;
		if (!pulled) return;
		const wanted = new Set(pulled.ids);
		const ids = (this.state.note as Note).entries.filter((e) => wanted.has(e.id)).map((e) => e.id);
		const target = ids.length
			? [...document.querySelectorAll<HTMLElement>(".note-entry-component[data-id]")].find((el) => el.dataset.id === ids[0])
			: document.getElementById("note__title");
		const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
		target?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
		// Still lit: the class stays, so its fade is replayed from the start
		for (const el of document.querySelectorAll(".note-entry-component--pulled, .note__title--pulled")) {
			for (const animation of el.getAnimations?.() ?? []) { animation.cancel(); animation.play(); }
		}
		this.lightPulled(ids, pulled.title);
	}

	/**
	 * « Annuler »: puts the note back as it was before the pull and saves
	 * it as an edit, so the next sync sends that version back (the link's
	 * base stays the pulled one, the local values are restored).
	 */
	async undoPull(): Promise<void> {
		const undo = this.state.pulled?.undo as Note | null | undefined;
		if (!undo) return;
		this.takeMerged(snapshot(undo));
		this.state.pulled = null;
		this.lightPulled([], false);
		this.state.pulledNotice = t("note_pulled.undone");
		this.closePulledLater();
		await this.saveNoteData();
	}

	/**
	 * ✕: hides the banner and ends the glow now, as the end of
	 * PULLED_BANNER_MS does; the note keeps the pulled values and nothing
	 * is saved.
	 */
	dismissPulled(): void {
		this.closePulled();
		this.lightPulled([], false);
	}

	/** Hides the banner and the notice after « Annuler ». */
	closePulled(): void {
		if (this._pulledBannerTimer) { clearTimeout(this._pulledBannerTimer); this._pulledBannerTimer = null; }
		this.state.pulled = null;
		this.state.pulledNotice = "";
	}

	private closePulledLater(): void {
		if (this._pulledBannerTimer) clearTimeout(this._pulledBannerTimer);
		this._pulledBannerTimer = setTimeout(() => this.closePulled(), PULLED_BANNER_MS);
	}

	/** Lights ids and the title for PULLED_GLOW_MS; nothing to light ends the glow now. */
	private lightPulled(ids: string[], title: boolean): void {
		if (this._pulledGlowTimer) { clearTimeout(this._pulledGlowTimer); this._pulledGlowTimer = null; }
		this.state.pulledGlow = ids;
		this.state.pulledGlowTitle = title;
		if (!ids.length && !title) return;
		this._pulledGlowTimer = setTimeout(() => {
			this._pulledGlowTimer = null;
			this.state.pulledGlow = [];
			this.state.pulledGlowTitle = false;
		}, PULLED_GLOW_MS);
	}

	private stopPulledTimers(): void {
		if (this._pulledGlowTimer) { clearTimeout(this._pulledGlowTimer); this._pulledGlowTimer = null; }
		if (this._pulledBannerTimer) { clearTimeout(this._pulledBannerTimer); this._pulledBannerTimer = null; }
	}

	/**
	 * Takes the tags the tag manager saved for this note (detail of
	 * NOTE_TAGS_UPDATED); another note's are ignored. The manager writes
	 * the note itself, without saveNoteData, so « Annuler » is withdrawn
	 * here: it would put the older tags back and save them.
	 */
	takeTagsSaved(detail: { noteId?: string; tagIds?: string[] } | undefined): void {
		if (detail?.noteId !== this.state.noteId) return;
		this.state.note.tags = detail?.tagIds ?? [];
		if (this.state.pulled) this.state.pulled.undo = null;
		// The tag manager saved them, marking the note pending
		void this.refreshSyncStatusFromDb();
	}

	private listenForEvents() {
		const onAudio          = this.setAudioRecording.bind(this);
		const onVideo          = this.setVideoRecording.bind(this);
		const onPhoto          = this.setPhoto.bind(this);
		const onTranscription  = this.addTranscriptionText.bind(this);
		const onSetTranscript  = this.setEntryTranscription.bind(this);
		const onSetTranslation = this.setEntryTranslation.bind(this);
		const onTrackParams    = this.setTrackParams.bind(this);
		const onTagsUpdated    = (e: any) => this.takeTagsSaved(e?.detail);
		// Stream Deck remote-add: keys 1-3 fire while a note page is
		// mounted. Reuse the same handlers the bottom-controls bar
		// uses so the deck and the on-screen buttons stay equivalent.
		// A pull changed this note: take the server's fields, so the next
		// save does not write the older copy held here back over them
		const onNotePulled      = (e: any) => {
			if (e?.detail?.noteId === this.state.noteId) void this.queuePulledReload();
		};
		// A background sync may have sent or left out files, or proposed a date
		const onNotesReloaded   = () => { void this.loadSyncNotices(); void this.refreshSyncStatusFromDb(); };
		const onDeckAddVideo    = () => { void this.addVideo(); };
		const onDeckAddAudio    = () => { void this.addAudio(); };
		const onDeckAddLocation = () => { void this.addLocation(); };
		// A file entry's « Link again… », or the edit button of a picked photo or video
		const onRelink          = (e: any) => {
			if (e?.detail?.entryId) void this.relinkEntry(e.detail.entryId);
		};
		// A track entry of this note asks for the inspector on itself
		const onOpenWhere       = (e: any) => {
			const target = e?.detail as DataWhereTarget | undefined;
			if (target?.kind === "track"
				&& this.state.note.entries.some((entry: NoteEntry) => entry.id === target.entryId)) {
				this.state.whereTarget = target;
			}
		};
		// A track of this note moved to another note (track ⋯ sheet): the stored
		// note already lacks it; dropped here without a save, the next save keeps
		// it out, since mergeLocalEdit leaves an entry the editor dropped dropped
		const onTrackMoved      = (e: any) => {
			const d = e?.detail;
			if (!d?.entryId || d.fromNoteId !== this.state.noteId) return;
			this.state.note.entries = this.state.note.entries.filter((entry: NoteEntry) => entry.id !== d.entryId);
		};
		// The « i » button of a file entry in edit mode
		const onEntryInfo       = (e: any) => {
			if (e?.detail?.entryId) void this.openEntryInfo(e.detail.entryId);
		};

		this.eventBus.addEventListener(Events.SET_AUDIO_RECORDING,    onAudio);
		this.eventBus.addEventListener(Events.SET_VIDEO_RECORDING,    onVideo);
		this.eventBus.addEventListener(Events.SET_PHOTO,              onPhoto);
		this.eventBus.addEventListener(Events.ADD_TRANSCRIPTION_TEXT, onTranscription);
		this.eventBus.addEventListener(Events.SET_ENTRY_TRANSCRIPTION, onSetTranscript);
		// While this listener stores the note's transcriptions, the boot writer leaves the note alone
		const openNoteId = this.state.noteId;
		this.noteService.markOpen(openNoteId);
		this.eventBus.addEventListener(Events.SET_ENTRY_TRANSLATION,   onSetTranslation);
		this.eventBus.addEventListener(Events.NOTE_TAGS_UPDATED,       onTagsUpdated);
		this.eventBus.addEventListener(Events.NOTE_PULLED,             onNotePulled);
		this.eventBus.addEventListener(Events.RELOAD_NOTES,            onNotesReloaded);
		this.eventBus.addEventListener(Events.SET_TRACK_PARAMS,        onTrackParams);
		this.eventBus.addEventListener(Events.STREAMDECK_ADD_VIDEO,    onDeckAddVideo);
		this.eventBus.addEventListener(Events.STREAMDECK_ADD_AUDIO,    onDeckAddAudio);
		this.eventBus.addEventListener(Events.STREAMDECK_ADD_LOCATION, onDeckAddLocation);
		this.eventBus.addEventListener(Events.RELINK_ENTRY,            onRelink);
		this.eventBus.addEventListener(Events.OPEN_DATA_WHERE,         onOpenWhere);
		this.eventBus.addEventListener(Events.TRACK_ENTRY_MOVED,       onTrackMoved);
		this.eventBus.addEventListener(Events.OPEN_ENTRY_INFO,         onEntryInfo);

		// Tell the StreamDeckController this page is mounted so it
		// paints keys 1-3. The matching false fires on willDestroy.
		this.eventBus.trigger(Events.STREAMDECK_NOTE_PAGE_ACTIVE, { active: true });

		onWillDestroy(() => {
			this.eventBus.removeEventListener(Events.SET_AUDIO_RECORDING,    onAudio);
			this.eventBus.removeEventListener(Events.SET_VIDEO_RECORDING,    onVideo);
			this.eventBus.removeEventListener(Events.SET_PHOTO,              onPhoto);
			this.eventBus.removeEventListener(Events.ADD_TRANSCRIPTION_TEXT, onTranscription);
			this.eventBus.removeEventListener(Events.SET_ENTRY_TRANSCRIPTION, onSetTranscript);
			this.noteService.markClosed(openNoteId);
			this.eventBus.removeEventListener(Events.SET_ENTRY_TRANSLATION,   onSetTranslation);
			this.eventBus.removeEventListener(Events.NOTE_TAGS_UPDATED,       onTagsUpdated);
			this.eventBus.removeEventListener(Events.NOTE_PULLED,             onNotePulled);
			this.eventBus.removeEventListener(Events.RELOAD_NOTES,            onNotesReloaded);
			this.eventBus.removeEventListener(Events.SET_TRACK_PARAMS,        onTrackParams);
			this.eventBus.removeEventListener(Events.STREAMDECK_ADD_VIDEO,    onDeckAddVideo);
			this.eventBus.removeEventListener(Events.STREAMDECK_ADD_AUDIO,    onDeckAddAudio);
			this.eventBus.removeEventListener(Events.STREAMDECK_ADD_LOCATION, onDeckAddLocation);
			this.eventBus.removeEventListener(Events.RELINK_ENTRY,            onRelink);
			this.eventBus.removeEventListener(Events.OPEN_DATA_WHERE,         onOpenWhere);
			this.eventBus.removeEventListener(Events.TRACK_ENTRY_MOVED,       onTrackMoved);
			this.eventBus.removeEventListener(Events.OPEN_ENTRY_INFO,         onEntryInfo);
			this.eventBus.trigger(Events.STREAMDECK_NOTE_PAGE_ACTIVE, { active: false });
		});
	}

	/** Writes `{ entryId, params }` into the track entry of this note, if it holds it. */
	private setTrackParams(event: any) {
		const { entryId, params } = event?.detail ?? {};
		if (!entryId || !params) return;
		const entry = this.state.note.entries.find((e: NoteEntry) => e.id === entryId);
		if (!entry || entry.type !== "track") return;
		entry.params = params as NoteEntryTrackParams;
		this.saveNoteData();
	}

	private addTranscriptionText(event: any) {
		const { afterEntryId, text } = event?.detail ?? {};
		if (!text) return;

		const entries: NoteEntry[] = this.state.note.entries;
		const newTextEntry = this.noteService.entry.getNewTextEntry();
		(newTextEntry.params as NoteEntryTextParams).text = text;

		if (afterEntryId) {
			const idx = entries.findIndex(e => e.id === afterEntryId);
			if (idx !== -1) {
				entries.splice(idx + 1, 0, newTextEntry);
				this.saveNoteData();
				return;
			}
		}
		// fallback: append at end
		entries.push(newTextEntry);
		this.saveNoteData();
	}

	/**
	 * Sets a finished transcription on this note's entry and stores the
	 * note. A transcription of another note (its noteId given and not this
	 * one) is left to the boot listener that stores it there.
	 */
	private async setEntryTranscription(event: any) {
		const { entryId, text, noteId } = event?.detail ?? {};
		if (!entryId || text == null) return;
		if (noteId && noteId !== this.state.noteId) return;

		let entry: NoteEntry | undefined;
		try {
			entry = this.getEntry(entryId);
		} catch (error: unknown) {
			if (error instanceof Error) {
				Dialog.alert({ message: error.message });
			}
			return;
		}

		if (!entry || (entry.type !== "audio" && entry.type !== "video")) return;

		(entry.params as NoteEntryAudioParams | NoteEntryVideoParams).transcription = text;
		await this.saveNoteData();
		await this.getNote();
	}

	private async setEntryTranslation(event: any) {
		const { entryId, translation, targetLang, field } = event?.detail ?? {};
		if (!entryId || translation == null) return;

		let entry: NoteEntry | undefined;
		try {
			entry = this.getEntry(entryId);
		} catch (error: unknown) {
			if (error instanceof Error) {
				Dialog.alert({ message: error.message });
			}
			return;
		}
		if (!entry) return;

		if (field === "text" && entry.type === "text") {
			(entry.params as NoteEntryTextParams).translation     = translation;
			(entry.params as NoteEntryTextParams).translationLang = targetLang;
		} else if (field === "transcription" && (entry.type === "audio" || entry.type === "video")) {
			(entry.params as NoteEntryAudioParams | NoteEntryVideoParams).transcriptionTranslation     = translation;
			(entry.params as NoteEntryAudioParams | NoteEntryVideoParams).transcriptionTranslationLang = targetLang;
		} else {
			return;
		}

		await this.saveNoteData();
		await this.getNote();
	}

	private async setPhoto(event: any) {
		const details = event?.detail;

		if (!details?.entryId || !details?.path) {
			return;
		}

		let entry: NoteEntry | undefined;

		try {
			entry = this.getEntry(details.entryId);
		} catch (error: unknown) {
			if (error instanceof Error) {
				Dialog.alert({ message: error.message });
				return;
			}
		}

		if (!entry || entry.type !== "photo") {
			return;
		}

		setAppFilePath(entry.params as NoteEntryPhotoParams, details.path);

		await this.saveNoteData();
		await this.getNote();
	}

	private focusLastEntry() {
		this.eventBus.trigger(Events.FOCUS_LAST_ENTRY);
	}

	private scrollToLastEntry() {
		this.eventBus.trigger(Events.SCROLL_TO_LAST_ENTRY);
	}

	private getEntry(entryId: string): NoteEntry {
		const entryIndex = this.getEntryIndex(entryId);

		if (entryIndex === -1) {
			throw new NoNoteEntryMatchError();
		}

		const entries: Array<NoteEntry> = this.state.note.entries;

		const entry: NoteEntry | undefined = entries.at(entryIndex);

		if (!entry) {
			throw new NoNoteEntryMatchError();
		}

		return entry;
	}

	private getEntryIndex(entryId: string): number {
		const entries: Array<NoteEntry> = this.state.note.entries;
		return entries.findIndex(entry => entry.id === entryId);
	}

	private async getGeolocationPermissions(): Promise<PermissionStatus | undefined> {
		let permissions: PermissionStatus | undefined;

		try {
			permissions = await Geolocation.checkPermissions();
		} catch (error: unknown) {
			if (error instanceof Error) {
				return undefined;
			}
		}

		return permissions;
	}

	private async setAudioRecording(event: any) {
		const details = event?.detail;
		
		if (!details?.entryId || !details?.path) {
			return;
		}

		let entry: NoteEntry | undefined;

		try {
			entry = this.getEntry(details.entryId);
		} catch (error: unknown) {
			if (error instanceof Error) {
				Dialog.alert({ message: error.message });
				return;
			}
		}

		if (!entry) {
			Dialog.alert({ message: ErrorMessages.NO_NOTE_ENTRY_MATCH });
			return;
		}

		if (entry.type !== "audio") {
			return;
		}

		const params = entry.params as NoteEntryAudioParams;

		params.path = details.path;
		await this.saveNoteData();
		await this.getNote();
	}

	private async setVideoRecording(event: any) {
		const details = event?.detail;

		if (!details?.entryId || !details?.path) {
			return;
		}

		let entry: NoteEntry | undefined;

		try {
			entry = this.getEntry(details.entryId);
		} catch (error: unknown) {
			if (error instanceof Error) {
				Dialog.alert({ message: error.message });
				return;
			}
		}

		if (!entry) {
			Dialog.alert({ message: ErrorMessages.NO_NOTE_ENTRY_MATCH });
			return;
		}

		if (entry.type !== "video") {
			return;
		}

		const params = entry.params as NoteEntryVideoParams;

		setAppFilePath(params, details.path);
		params.thumbnailPath = await this.generateThumbnail(details.path);

		await this.saveNoteData();
		await this.getNote();
	}

	async takePhoto(entryId: string) {
		try {
			const { camera } = await Camera.requestPermissions({ permissions: ["camera"] });
			if (camera !== "granted") {
				Dialog.alert({ message: "Permission caméra refusée." });
				return;
			}

			const photo = await Camera.getPhoto({
				quality: 90,
				allowEditing: false,
				resultType: CameraResultType.Uri,
				source: CameraSource.Camera,
			});

			if (!photo.path) return;

			this.eventBus.trigger(Events.SET_PHOTO, { entryId, path: photo.path });
		} catch {
			// User cancelled — nothing to do
		}
	}

	private async generateThumbnail(videoPath: string): Promise<string | undefined> {
		try {
			const webUrl = Capacitor.convertFileSrc(videoPath);
			const base64 = await generateVideoThumbnail(webUrl);
			const filename = (videoPath.split("/").pop() ?? "video.mp4").replace(/\.[^.]+$/, ".jpg");
			const result = await Filesystem.writeFile({
				path: filename,
				data: base64,
				directory: Directory.External,
			});
			return result.uri;
		} catch {
			return undefined;
		}
	}
}
