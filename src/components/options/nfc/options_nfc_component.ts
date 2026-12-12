import { onMounted, onWillDestroy, onWillUnmount, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import type { PluginListenerHandle } from "@capacitor/core";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { getCurrentLocale } from "../../../i18n";
import { NfcApproachComponent } from "./nfc_approach_component";
import { NfcHistoryComponent } from "./nfc_history_component";
import { NfcRecordsViewComponent } from "./nfc_records_view_component";
import { NfcWriteComponent } from "./nfc_write_component";
import { NfcPlugin } from "../../../plugins/nfcPlugin";
import type {
	NfcAction,
	NfcChip,
	NfcFailure,
	NfcReadFailure,
	NfcWireTag,
	NfcWritePhase,
} from "../../../plugins/nfcPlugin";
import {
	approachFailed,
	approachProgress,
	approachRearm,
	approachStart,
	approachStopped,
	approachWritten,
} from "../../../services/nfc/approach";
import type { ApproachState, ApproachSummary } from "../../../services/nfc/approach";
import { putHandoff, takeHandoff } from "../../../services/card/handoff";
import type { CardHandoff } from "../../../services/card/handoff";
import type { Medium } from "../../../services/card/content";
import { recordSecrets, secretNames } from "../../../services/nfc/composer";
import { LOCK_WORD, lockWordMatches } from "../../../services/nfc/lockConfirm";
import type { WireRecord } from "../../../services/nfc/ndef";
import { getNfcSettings } from "../../../services/nfc/nfcSettings";
import type { NfcSettings } from "../../../services/nfc/nfcSettings";
import { NfcStore } from "../../../services/nfc/nfcStore";
import { SerialCopy } from "../../../services/nfc/serialCopy";
import { takePendingShare, watchShare } from "../../../services/nfc/sharedContact";
import type { SharedContact } from "../../../services/nfc/sharedContact";
import { summarizeTag } from "../../../services/nfc/tagSummary";
import type { TagSummary } from "../../../services/nfc/tagSummary";

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

export type NfcMode = "idle" | "write" | "copy" | "erase" | "lock";
export type NfcPanel = "read" | "write" | "history";

export interface NfcToolState {
	native: boolean;
	/** False until the first getStatus() answers; nothing is shown before. */
	checked: boolean;
	status: { supported: boolean; enabled: boolean };
	settings: NfcSettings;
	lastTag: NfcWireTag | null;
	/** Read view or write editor. The editor stays mounted, hidden, while
	 *  the read view shows, so its drafts survive a switch. */
	panel: NfcPanel;
	mode: NfcMode;
	message: string | null;
	/** Distinct cards written by the running serial copy. */
	copyCount: number;
	/** Cards of the running serial copy whose last write was not read back. */
	copyUnverified: number;
	/** UID the armed lock accepts, for the armed message. */
	lockUid: string | null;
	/** Bumped after a read is stored, so the history reloads. */
	historyRevision: number;
	/** Bumped after the history saves a template, so the editor reloads. */
	templatesRevision: number;
	/** The approach overlay of a write or copy armed with a summary, or null. */
	approach: ApproachState | null;
	/** Records of the last write or copy armed, re-armed by Try again. */
	lastRecords: WireRecord[] | null;
	/** The last contact shared to the app, until the write editor applies it. */
	shared: SharedContact | null;
	/** Contents handed to the write editor (a history row), until it applies them. */
	handoff: CardHandoff | null;
}

/**
 * NFC tool screen: adapter status, then either the last card read with
 * its decoded records, or the write editor.
 *
 * Reader mode runs from mount to unmount once the adapter is on; the
 * status is read again each time the app comes back to the front, so
 * switching NFC on in the system settings starts the session. The screen
 * removes only the listeners it added: the app-wide launchTag listener
 * stays. A write, an erase or a lock arms the plugin once; the mode goes
 * back to idle on the plugin's written or writeError event, or on cancel.
 * A serial copy re-arms the same records after every card, success or
 * failure, until Stop. Only one action is armed at a time: copy, erase
 * and lock are offered only while the mode is idle.
 *
 * A contact shared to the app, pending when the screen is set up or
 * arriving while it is open, shows the write panel and goes to the write
 * editor as `shared`, which hands it back through onShareTaken.
 *
 * Contents handed to NFC (takeHandoff, a history row re-emitted from the
 * QR screen) are taken once the adapter is found on, when the write panel
 * can show; until then they stay pending. The history re-emits through
 * onReemit: to NFC, on the write panel here; to QR, through putHandoff and
 * the QR screen.
 *
 * A write or a copy armed with a summary (from the write wizard) opens the
 * approach overlay, which follows the plugin's writeProgress events and
 * stays on the outcome until closed or retried; one armed without a
 * summary (a history entry, the read panel) keeps the inline armed line.
 */
export class OptionsNfcComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-nfc-component">
      <HeadingComponent title="t('heading.nfc')" breadcrumbs="breadcrumbs" />

      <div class="nfc__toolbar">
        <button type="button" class="nfc__icon-btn" t-att-aria-label="t('nfc.settings_link')"
                t-on-click="onSettingsClick">⚙</button>
      </div>

      <p class="nfc__note" t-if="!state.native" t-esc="t('nfc.android_only')" />

      <t t-elif="!state.settings.tool">
        <p class="nfc__note" t-esc="t('nfc.tool_off')" />
        <div class="nfc__actions">
          <button type="button" class="nfc__btn" t-on-click="onSettingsClick"
                  t-esc="t('nfc.open_settings')" />
        </div>
      </t>

      <t t-elif="!state.checked" />

      <p class="nfc__note" t-elif="!state.status.supported" t-esc="t('nfc.unsupported')" />

      <t t-elif="!state.status.enabled">
        <p class="nfc__note" t-esc="t('nfc.disabled')" />
        <div class="nfc__actions">
          <button type="button" class="nfc__btn" t-on-click="onOpenSystemSettings"
                  t-esc="t('nfc.enable')" />
        </div>
      </t>

      <t t-else="">
        <div class="nfc-write__segments nfc__panels" role="tablist">
          <button type="button" role="tab" class="nfc-write__segment"
                  t-att-class="{ 'nfc-write__segment--on': state.panel === 'read' }"
                  t-att-aria-selected="state.panel === 'read' ? 'true' : 'false'"
                  t-on-click="() => this.state.panel = 'read'" t-esc="t('nfc.panel.read')" />
          <button type="button" role="tab" class="nfc-write__segment"
                  t-att-class="{ 'nfc-write__segment--on': state.panel === 'write' }"
                  t-att-aria-selected="state.panel === 'write' ? 'true' : 'false'"
                  t-on-click="() => this.state.panel = 'write'" t-esc="t('nfc.panel.write')" />
          <button type="button" role="tab" class="nfc-write__segment" t-if="state.settings.history"
                  t-att-class="{ 'nfc-write__segment--on': state.panel === 'history' }"
                  t-att-aria-selected="state.panel === 'history' ? 'true' : 'false'"
                  t-on-click="() => this.state.panel = 'history'" t-esc="t('nfc.panel.history')" />
        </div>

        <t t-if="state.mode !== 'idle' and !state.approach">
          <p class="nfc__ready" t-esc="armedText" />
          <p class="nfc__ready" t-if="state.mode === 'copy'"
             t-esc="t('nfc.copy.count', { count: state.copyCount })" />
          <p class="nfc__ready" t-if="state.mode === 'copy' and state.copyUnverified"
             t-esc="t('nfc.copy.unverified', { count: state.copyUnverified })" />
          <div class="nfc__actions">
            <button type="button" class="nfc__btn" t-on-click="cancelArm"
                    t-esc="state.mode === 'copy' ? t('nfc.copy.stop') : t('nfc.write.cancel')" />
          </div>
        </t>
        <p class="nfc__ready" t-elif="readyLine" t-esc="t('nfc.read.ready')" />
        <p class="nfc__message" t-if="state.message" t-esc="state.message" />

        <div t-att-class="{ 'nfc__hidden': state.panel !== 'write' }">
          <NfcWriteComponent lastTag="state.lastTag" settings="state.settings"
                             busy="state.mode !== 'idle'" onWrite.bind="armWrite"
                             onCopy.bind="startCopy"
                             templatesRevision="state.templatesRevision"
                             shared="state.shared" onShareTaken.bind="onShareTaken"
                             handoff="state.handoff" onHandoffTaken.bind="onHandoffTaken" />
        </div>

        <div class="nfc__actions" t-if="state.panel === 'read'">
          <button type="button" class="nfc__btn" t-if="state.settings.copy and state.lastTag"
                  t-att-disabled="!canCopy" t-on-click="copyLastTag" t-esc="t('nfc.copy.start')" />
          <button type="button" class="nfc__btn" t-att-disabled="state.mode !== 'idle'"
                  t-on-click="erase" t-esc="t('nfc.erase.action')" />
          <button type="button" class="nfc__btn" t-if="canLock"
                  t-on-click="lock" t-esc="t('nfc.lock.action')" />
        </div>

        <section class="nfc__card" t-if="state.panel === 'read' and summary"
                 t-att-aria-label="t('nfc.read.title')">
          <h2 class="nfc__card-title" t-esc="summary.title" />
          <p class="nfc__card-line" t-if="state.lastTag.ndef"
             t-esc="summary.capacity + ' ' + t('nfc.read.bytes')" />
          <p class="nfc__card-line" t-else="" t-esc="t('nfc.read.not_ndef')" />
          <p class="nfc__card-line">
            <span class="nfc__flag" t-esc="summary.flags.writable ? t('nfc.read.writable') : t('nfc.read.read_only')" />
            <span class="nfc__flag" t-if="summary.flags.lockable" t-esc="t('nfc.read.lockable')" />
          </p>
          <NfcRecordsViewComponent records="state.lastTag.records" medium="'nfc'" onReemit.bind="onReemit" />
        </section>

        <NfcHistoryComponent t-if="state.panel === 'history'" settings="state.settings"
                             busy="state.mode !== 'idle'" revision="state.historyRevision"
                             screen="'nfc'" onCopy.bind="startCopy" onReemit.bind="onReemit"
                             onTemplateSaved.bind="onTemplateSaved" />

        <NfcApproachComponent t-if="state.approach" approach="state.approach"
                              onCancel.bind="cancelArm" onClose.bind="closeApproach"
                              onRetry.bind="retryApproach" />
      </t>
    </div>
  `;

	static components = {
		HeadingComponent,
		NfcApproachComponent,
		NfcHistoryComponent,
		NfcRecordsViewComponent,
		NfcWriteComponent,
	};

	/** The running serial copy, or null; kept out of the reactive state. */
	copy: SerialCopy | null = null;
	private handles: PluginListenerHandle[] = [];
	private sessionOn = false;
	private disposed = false;
	/** Ends the watch on later shares; called when the screen is destroyed. */
	stopWatchingShares: () => void = () => {};

	get breadcrumbs() {
		return BREADCRUMBS;
	}

	get summary(): TagSummary | null {
		return this.state.lastTag ? summarizeTag(this.state.lastTag) : null;
	}

	/** Serial copy of the last card read: setting on, records to copy, idle. */
	get canCopy(): boolean {
		const tag: NfcWireTag | null = this.state.lastTag;
		return this.state.settings.copy && !!tag && tag.records.length > 0 && this.state.mode === "idle";
	}

	/** Lock of the last card read: setting on, a lockable card whose UID is
	 *  known, idle. Without a UID the plugin has nothing to check the card
	 *  against, so the action is not offered. */
	get canLock(): boolean {
		const tag: NfcWireTag | null = this.state.lastTag;
		return (
			this.state.settings.lock &&
			!!tag &&
			tag.canMakeReadOnly &&
			!!tag.uid &&
			this.state.mode === "idle"
		);
	}

	/**
	 * Whether the "ready to read" line shows: only on the read panel while
	 * nothing is armed. The write editor and the history read no card, so
	 * the line would there ask for one nothing waits for.
	 */
	get readyLine(): boolean {
		return this.state.mode === "idle" && this.state.panel === "read";
	}

	get armedText(): string {
		switch (this.state.mode as NfcMode) {
			case "copy":
				return this.t("nfc.copy.armed");
			case "erase":
				return this.t("nfc.erase.armed");
			case "lock":
				return this.t("nfc.lock.armed", { uid: this.state.lockUid ?? "" });
			default:
				return this.t("nfc.write.armed");
		}
	}

	setup() {
		this.state = useState<NfcToolState>({
			native: Capacitor.isNativePlatform(),
			checked: false,
			status: { supported: false, enabled: false },
			settings: getNfcSettings(),
			lastTag: null,
			panel: "read",
			mode: "idle",
			message: null,
			copyCount: 0,
			copyUnverified: 0,
			lockUid: null,
			historyRevision: 0,
			templatesRevision: 0,
			approach: null,
			lastRecords: null,
			shared: null,
			handoff: null,
		});

		const pending = takePendingShare();
		if (pending) this.onShared(pending);
		this.stopWatchingShares = watchShare((share) => this.onShared(share));
		onWillDestroy(() => this.stopWatchingShares());
		onMounted(() => void this.start());
		onWillUnmount(() => void this.stop());
	}

	/** Shows the write panel and hands the share to the write editor. */
	onShared(share: SharedContact): void {
		this.state.shared = share;
		this.state.panel = "write";
	}

	/** The write editor applied the share: it is not handed over again. */
	onShareTaken(): void {
		this.state.shared = null;
	}

	/** A history row re-emitted: on the write panel for NFC, on the QR screen for QR. */
	onReemit(h: CardHandoff, target: Medium): void {
		if (target === "nfc") {
			this.state.handoff = h;
			this.state.panel = "write";
			return;
		}
		putHandoff(target, h);
		this.navigate("/options/qr");
	}

	/** The write editor applied the handoff: it is not handed over again. */
	onHandoffTaken(): void {
		this.state.handoff = null;
	}

	/** Listens for cards and app resumes, then checks the adapter. Native
	 *  only, and only while the tool switch is on. */
	async start(): Promise<void> {
		if (!this.state.native || !this.state.settings.tool) return;
		await this.keep(
			App.addListener("appStateChange", ({ isActive }) => {
				if (isActive) void this.refresh();
			}),
		);
		await this.keep(NfcPlugin.addListener("tag", (tag) => void this.onTag(tag)));
		await this.keep(NfcPlugin.addListener("readError", (ev) => this.onReadError(ev)));
		await this.keep(NfcPlugin.addListener("writeProgress", (ev) => this.onWriteProgress(ev)));
		await this.keep(NfcPlugin.addListener("written", (ev) => this.onWritten(ev)));
		await this.keep(NfcPlugin.addListener("writeError", (ev) => this.onWriteError(ev)));
		await this.refresh();
	}

	/** Reads the adapter status; with NFC on, takes the contents handed to
	 *  NFC, if any, and starts reader mode the first time. A session started
	 *  after unmount is stopped at once. */
	async refresh(): Promise<void> {
		try {
			this.state.status = await NfcPlugin.getStatus();
		} catch {
			this.state.status = { supported: false, enabled: false };
		}
		this.state.checked = true;
		const { supported, enabled } = this.state.status;
		if (!this.disposed && supported && enabled) {
			const handoff = takeHandoff("nfc");
			if (handoff) this.onReemit(handoff, "nfc");
		}
		if (this.disposed || this.sessionOn || !supported || !enabled) return;
		try {
			await NfcPlugin.startSession();
		} catch {
			this.state.message = this.t("nfc.session_failed");
			return;
		}
		if (this.disposed) {
			await NfcPlugin.stopSession().catch(() => undefined);
		} else {
			this.sessionOn = true;
		}
	}

	/** Stops reader mode and removes the listeners this screen added. */
	async stop(): Promise<void> {
		this.disposed = true;
		const handles = this.handles.splice(0);
		if (this.sessionOn) {
			this.sessionOn = false;
			await NfcPlugin.stopSession().catch(() => undefined);
		}
		for (const h of handles) await h.remove();
	}

	/** Keeps a listener handle, or removes it at once when the screen is
	 *  already gone. */
	private async keep(pending: Promise<PluginListenerHandle>): Promise<void> {
		const handle = await pending;
		if (this.disposed) await handle.remove();
		else this.handles.push(handle);
	}

	/** A card read while nothing is armed: shown, and stored in the history
	 *  when it is on (a missing UID is stored as ""). A card's content is
	 *  untrusted, so nothing in it opens another app: a geographic point
	 *  opens the map app only on a tap of its button in the read view. */
	async onTag(tag: NfcWireTag): Promise<void> {
		this.state.lastTag = tag;
		this.state.message = null;
		if (!this.state.settings.history) return;
		try {
			await new NfcStore(this.databaseService).addRead({
				uid: tag.uid ?? "",
				chip: tag.chip,
				records: tag.records,
			});
			this.state.historyRevision++;
		} catch {
			this.state.message = this.t("nfc.history_failed");
		}
	}

	/** A card touched while nothing is armed could not be read: the last
	 *  card read stays shown, and the message nfc.read.error.<reason> says
	 *  whether to try again. */
	onReadError(ev: { reason: NfcReadFailure }): void {
		this.state.message = this.t(`nfc.read.error.${ev.reason}`);
	}

	/** Sets the mode, then arms the plugin through `call`; a refused call
	 *  ends the mode (and any serial copy) with nfc.result.io, shown on the
	 *  approach overlay too when it is open. */
	private async arm(mode: NfcMode, call: () => Promise<void>): Promise<void> {
		this.state.mode = mode;
		this.state.message = null;
		try {
			await call();
		} catch {
			this.failArm();
		}
	}

	/** Ends the armed action after the plugin refused to arm; the overlay,
	 *  when open, shows nfc.result.io and ends, a copy run included. */
	private failArm(): void {
		this.copy = null;
		this.state.mode = "idle";
		this.state.message = this.t("nfc.result.io");
		if (this.state.approach) {
			this.state.approach = approachStopped(approachFailed(this.state.approach, "io"));
		}
	}

	/** Arms the plugin: the next card touched is written with `records`.
	 *  A summary opens the approach overlay; without one, the inline armed
	 *  line shows. */
	async armWrite(records: WireRecord[], summary?: ApproachSummary): Promise<void> {
		this.state.lastRecords = records;
		this.state.approach = summary ? approachStart("write", summary) : null;
		await this.arm("write", () => NfcPlugin.armWrite({ records }));
	}

	/** Starts a serial copy of `records`: every card touched is written
	 *  with them until Stop. Secret-looking JSON keys ask for the same
	 *  confirmation as a write first; nothing is armed if it is refused, or
	 *  if another action was armed while the dialog was open. A summary
	 *  opens the approach overlay. */
	async startCopy(records: WireRecord[], summary?: ApproachSummary): Promise<void> {
		if (this.state.mode !== "idle" || !this.state.settings.copy || records.length === 0) return;
		const secrets = recordSecrets(records);
		if (secrets.length > 0) {
			const { value } = await Dialog.confirm({
				title: this.t("nfc.secret_title"),
				message: this.t("nfc.secret_warning", { keys: secretNames(secrets, this.t("card.wifi.secret")) }),
			});
			if (!value || this.state.mode !== "idle") return;
		}
		await this.armCopy(records, summary);
	}

	/** Arms a new serial copy run of `records`, with no secret check. */
	private async armCopy(records: WireRecord[], summary?: ApproachSummary): Promise<void> {
		this.copy = new SerialCopy(records);
		this.state.copyCount = 0;
		this.state.copyUnverified = 0;
		this.state.lastRecords = records;
		this.state.approach = summary ? approachStart("copy", summary) : null;
		await this.arm("copy", () => NfcPlugin.armWrite({ records }));
	}

	async copyLastTag(): Promise<void> {
		if (this.canCopy) await this.startCopy(this.state.lastTag.records);
	}

	/** Arms the copy's records again for the next card, keeping the message. */
	private async rearmCopy(): Promise<void> {
		const copy = this.copy;
		if (!copy) return;
		try {
			await NfcPlugin.armWrite({ records: copy.records });
		} catch {
			this.failArm();
		}
	}

	/** After a confirmation, the next card touched is emptied. */
	async erase(): Promise<void> {
		if (this.state.mode !== "idle") return;
		const { value } = await Dialog.confirm({
			title: this.t("nfc.erase.action"),
			message: this.t("nfc.erase.confirm"),
		});
		if (!value) return;
		await this.arm("erase", () => NfcPlugin.armErase());
	}

	/**
	 * Locks the last card read, behind two steps: a warning naming its UID,
	 * then the lock word of the interface language typed in a prompt. The
	 * UID is taken before the dialogs, so a card read meanwhile changes
	 * nothing; the plugin then refuses any card whose UID differs.
	 */
	async lock(): Promise<void> {
		if (!this.canLock) return;
		const uid: string = this.state.lastTag.uid;
		const warned = await Dialog.confirm({
			title: this.t("nfc.lock.action"),
			message: this.t("nfc.lock.warning", { uid }),
		});
		if (!warned.value) return;
		const lang = getCurrentLocale();
		const { value, cancelled } = await Dialog.prompt({
			title: this.t("nfc.lock.action"),
			message: this.t("nfc.lock.type_word", { word: LOCK_WORD[lang], uid }),
			inputText: "",
		});
		if (cancelled) return;
		if (!lockWordMatches(value ?? "", lang)) {
			this.state.message = this.t("nfc.lock.word_mismatch");
			return;
		}
		if (this.state.mode !== "idle") return;
		this.state.lockUid = uid;
		await this.arm("lock", () => NfcPlugin.armLock({ expectedUid: uid }));
	}

	/** A phase of the armed write reached on the card moves the approach
	 *  overlay; ignored while the overlay is closed. */
	onWriteProgress(ev: {
		action: NfcAction;
		phase: NfcWritePhase;
		uid: string | null;
		chip: NfcChip;
		maxSize: number;
	}): void {
		if (!this.state.approach) return;
		this.state.approach = approachProgress(this.state.approach, {
			phase: ev.phase,
			chip: ev.chip,
			maxSize: ev.maxSize,
		});
	}

	/**
	 * The armed action succeeded; the plugin has disarmed itself. A serial
	 * copy counts the card by UID and re-arms, its overlay keeping the
	 * outcome for one line; a write ends its overlay on written, checked or
	 * not (`verified` false: formatted, not read back). nfc.result.written,
	 * which says checked, is shown only for a card read back; any other
	 * write shows nfc.approach.unverified and, in a serial copy, counts in
	 * copyUnverified. The read back runs on the connection that wrote, so it
	 * shows what the card returns, not that a card which echoes what it
	 * received keeps it. A locked card that is the last one read is shown
	 * read-only from then on.
	 */
	async onWritten(ev: { action: NfcAction; uid: string; verified?: boolean }): Promise<void> {
		const verified = ev.verified !== false;
		const written = this.t(verified ? "nfc.result.written" : "nfc.approach.unverified");
		if (this.state.mode === "copy" && this.copy) {
			const result = this.copy.record(ev.uid, verified);
			this.state.copyCount = this.copy.count;
			this.state.copyUnverified = this.copy.unverified;
			this.state.message = result === "already" ? this.t("nfc.copy.already") : written;
			if (this.state.approach) {
				this.state.approach = approachRearm(approachWritten(this.state.approach, verified), result);
			}
			await this.rearmCopy();
			return;
		}
		if (this.state.approach) this.state.approach = approachWritten(this.state.approach, verified);
		this.state.mode = "idle";
		if (ev.action === "erase") {
			this.state.message = this.t("nfc.result.erased");
		} else if (ev.action === "lock") {
			this.state.message = this.t("nfc.result.locked");
			const tag: NfcWireTag | null = this.state.lastTag;
			if (tag && tag.uid === ev.uid) {
				this.state.lastTag = { ...tag, writable: false, canMakeReadOnly: false };
			}
		} else {
			this.state.message = written;
		}
	}

	/** The armed action failed; the message is nfc.result.<reason>, and
	 *  the overlay marks the phase in progress failed. A serial copy stays
	 *  on and waits for the next card, the overlay keeping the failure for
	 *  one line. */
	async onWriteError(ev: { action: NfcAction; reason: NfcFailure; uid: string | null }): Promise<void> {
		this.state.message = this.t(`nfc.result.${ev.reason}`);
		const approach: ApproachState | null = this.state.approach;
		if (this.state.mode === "copy" && this.copy) {
			if (approach) this.state.approach = approachRearm(approachFailed(approach, ev.reason), null);
			await this.rearmCopy();
			return;
		}
		if (approach) this.state.approach = approachFailed(approach, ev.reason);
		this.state.mode = "idle";
	}

	/** Disarms the plugin, ends the armed action or the serial copy and
	 *  closes the approach overlay. */
	async cancelArm(): Promise<void> {
		this.copy = null;
		this.state.approach = null;
		await NfcPlugin.disarm().catch(() => undefined);
		this.state.mode = "idle";
		this.state.lockUid = null;
	}

	/** Closes the approach overlay of an ended write. */
	closeApproach(): void {
		this.state.approach = null;
	}

	/** Arms the last records again in the overlay's mode, with its summary;
	 *  only while nothing is armed. */
	async retryApproach(): Promise<void> {
		const approach: ApproachState | null = this.state.approach;
		const records: WireRecord[] | null = this.state.lastRecords;
		if (!approach || !records || this.state.mode !== "idle") return;
		if (approach.mode === "copy") await this.armCopy(records, approach.summary);
		else await this.armWrite(records, approach.summary);
	}

	onTemplateSaved(): void {
		this.state.templatesRevision++;
	}

	async onOpenSystemSettings(): Promise<void> {
		await NfcPlugin.openSettings().catch(() => undefined);
	}

	onSettingsClick(): void {
		this.navigate("/options/nfc_settings");
	}
}
