import { onMounted, onPatched, onWillUpdateProps, useState, xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import type { Application } from "../../../models/application";
import type { NfcWireTag } from "../../../plugins/nfcPlugin";
import { recordSecrets, secretNames } from "../../../services/nfc/composer";
import type { Gauge } from "../../../services/nfc/gauge";
import { decodeRecord, fromWire, messageSize, toWire } from "../../../services/nfc/ndef";
import type { NdefRecord, WireRecord } from "../../../services/nfc/ndef";
import { NfcStore } from "../../../services/nfc/nfcStore";
import { contentReaches } from "../../../services/nfc/reach";
import type { NfcTemplate } from "../../../services/nfc/nfcStore";
import type { NfcSettings } from "../../../services/nfc/nfcSettings";
import type { SharedContact } from "../../../services/nfc/sharedContact";
import { draftFromShare } from "../../../services/card/writers/contact";
import type { NfcWriter, WriterContext, WriterError, WriterPart } from "../../../services/card/writer";
import { getWriter, itemsFromRecords, listWriters, measurePart } from "../../../services/card/writerRegistry";
import type { CardContent, Medium } from "../../../services/card/content";
import { putHandoff, stillMasked } from "../../../services/card/handoff";
import type { CardHandoff } from "../../../services/card/handoff";
import { adapterFor, qrReachText } from "../../../services/card/medium";
import type { MediumAdapter } from "../../../services/card/medium";
import { contentOfRecord } from "../../../services/card/nfcEncode";
import { utf8Length } from "../../../services/card/qrCapacity";
import { toQrText } from "../../../services/card/qrEncode";
import { NfcGaugeComponent } from "./nfc_gauge_component";
import { NfcPartsPreviewComponent } from "./nfc_parts_preview_component";
import { registerBuiltinWriters } from "./writers/builtin";

/**
 * One content of the card: the id of its writer and the writer's draft.
 * `key` identifies the content in the list across moves and removals, so
 * each editor keeps its own state. `masked` marks a content handed from a
 * history row whose secrets were masked (stillMasked).
 */
export interface WizardItem {
	writerId: string;
	draft: any;
	key: number;
	masked?: boolean;
}

/** Whether an item still lacks a masked secret (handoff.ts), re-exported for the wizard's users. */
export { stillMasked };

/** The records of `records` other than the open-app marker and AARs. */
function contentRecords(records: WireRecord[]): WireRecord[] {
	return records.filter((record) => {
		const kind = decodeRecord(fromWire(record)).kind;
		return kind !== "open_app" && kind !== "aar";
	});
}

/**
 * Whether a template loads in QR: the marker and AARs left aside, its
 * records give exactly one item (itemsFromRecords), of a writer offered on
 * QR, with no record left unrecognized. Otherwise `count` is the number of
 * records left, which only NFC carries together.
 */
export function templateForQr(t: NfcTemplate): { ok: true } | { ok: false; count: number } {
	const records = contentRecords(t.records);
	const { items } = itemsFromRecords(records);
	const writer = items.length === 1 ? getWriter(items[0].writerId) : undefined;
	if (records.length === 1 && writer?.media.includes("qr")) return { ok: true };
	return { ok: false, count: records.length };
}

export interface NfcWriteState {
	step: "choose" | "verify" | "templates";
	/** Writer of the step-1 tile picked, or null. */
	picked: string | null;
	/** Step 2 shows the tiles to pick one more content. */
	adding: boolean;
	items: WizardItem[];
	openApp: boolean;
	apps: Application[];
	templates: NfcTemplate[];
	message: string | null;
}

export interface WizardRecent {
	kind: "template" | "last";
	template?: NfcTemplate;
	title: string;
	detail: string;
	/** Greyed and inert: a template QR cannot carry (templateForQr). */
	disabled?: boolean;
}

/**
 * What was written, for the screen that writes it. In QR, `text` is the QR
 * text and `items` copies of the contents' writers and drafts, which later
 * edits leave untouched.
 */
export interface WriteSummary {
	label: string;
	size: number;
	text?: string;
	items?: { writerId: string; draft: unknown }[];
}

/**
 * The contents composed and emitted: the records, and the QR text in QR. A
 * content that does not compose gives its error and index; contents the
 * medium refuses as a whole give the medium's error with a null index.
 */
export type WizardCompose =
	| { ok: true; records: NdefRecord[]; text: string | null }
	| { ok: false; error: WriterError; index: number }
	| { ok: false; error: "too_many" | "not_for_qr"; index: null };

/** Icon path and colours of the "Récents" rows. */
const RECENT_BADGE = {
	template: { icon: "M4 5h16v14H4zM8 10h8M8 14h5", tint: "#e8eefb", ink: "#1d4fc4" },
	last: { icon: "M9 4h10v10M5 8h10v12H5z", tint: "#fdf0e3", ink: "#9a4a06" },
};

let nextItemKey = 1;

function newItem(writerId: string, draft: unknown): WizardItem {
	return { writerId, draft, key: nextItemKey++ };
}

/** First letters of the first two words, upper-cased. */
function initialsOf(name: string): string {
	return name
		.split(/\s+/)
		.filter((word) => word.length > 0)
		.slice(0, 2)
		.map((word) => [...word][0].toUpperCase())
		.join("");
}

/**
 * Write wizard of the NFC tool. Step 1 lists one tile per writer of the
 * registry, the recent templates and the last card read; step 2 shows, per
 * content, the writer's own editor and the card preview, then the size
 * gauge, "Open ERPLibre on touch" when every content allows it, and the
 * Save and Write buttons; step 3 is the tool screen's armed state, shown
 * on the step bar while `busy`. With the multi-content setting, step 2
 * adds contents through the same tiles.
 *
 * A contact shared to the app (`props.shared`, at setup or when a new
 * one arrives) replaces the contents with one Contact draft and opens
 * step 2; a share that gave no contact opens step 1 with its message.
 * Either way `props.onShareTaken` is called once the editor is mounted or
 * patched (never while the tool screen renders), so the tool screen drops
 * the share and a later setup of this editor does not apply it again.
 *
 * Contents handed from a history row (`props.handoff`, at setup or when a
 * new one arrives) replace the contents in the same way, at step 2, then
 * `props.onHandoffTaken` is called. An item of a masked row stays blocked
 * while stillMasked: a line asks to retype the secret above its editor,
 * and Write, "Show the QR code" and Save are disabled.
 *
 * In NFC, step 2 offers « As QR »: the one content, copied, goes to the QR
 * generator (putHandoff "qr", still masked while stillMasked holds), and
 * /options/qr opens. Several contents, or a writer not offered on QR,
 * leave it off with the reason below it (toQrReason).
 *
 * The screen names no writer but the Contact one, for a share: it reads
 * the registry and calls each writer's compose, parts and title. Writing hands the wire records and a
 * summary to `props.onWrite` after the secret check; a copy-mode writer
 * hands them to `props.onCopy`, whose serial copy runs its own check.
 *
 * With `medium` "qr" the wizard makes one QR code: the writers offered on
 * QR (no copy), one content (no "add a content"), no open-app box, the QR
 * reach lines and versions, and "Show the QR code", which hands the records
 * and a summary holding the QR text and the items to `props.onWrite`
 * without a secret check: the screen checks where the image leaves the app.
 * Composition, size, gauge and the write gate go through the medium's
 * adapter (adapterFor).
 */
export class NfcWriteComponent extends EnhancedComponent {
	static template = xml`
    <section class="nfc-wizard">
      <t t-if="state.step === 'templates'">
        <header class="nfc-wizard__head">
          <button type="button" class="nfc-wizard__back" t-att-aria-label="t('nfc.wizard.back')"
                  t-on-click="back">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <h1 class="nfc-wizard__title" t-esc="t('nfc.template.title')" />
        </header>
        <p class="nfc__note" t-if="state.templates.length === 0" t-esc="t('nfc.template.empty')" />
        <ul class="nfc-card nfc-write__template-list" t-else="">
          <t t-foreach="state.templates" t-as="tpl" t-key="tpl.id">
            <li class="nfc-write__template" t-att-class="{ 'nfc-write__template--off': !!templateNote(tpl) }">
              <span class="nfc-write__template-name" t-esc="tpl.name" />
              <span class="card-badge" t-esc="originLabel(tpl)" />
              <span class="nfc__hint nfc-write__template-note" t-if="templateNote(tpl)" t-esc="templateNote(tpl)" />
              <button type="button" class="nfc__btn" t-att-disabled="!!templateNote(tpl)"
                      t-on-click="() => this.loadTemplate(tpl)" t-esc="t('nfc.template.load')" />
              <button type="button" class="nfc__btn" t-on-click="() => this.renameTemplate(tpl)"
                      t-esc="t('nfc.template.rename')" />
              <button type="button" class="nfc__btn" t-on-click="() => this.deleteTemplate(tpl)"
                      t-esc="t('nfc.template.delete')" />
            </li>
          </t>
        </ul>
        <p class="nfc__message" t-if="state.message" t-esc="state.message" />
      </t>

      <t t-else="">
        <header class="nfc-wizard__head">
          <button type="button" class="nfc-wizard__back" t-if="state.step === 'verify'"
                  t-att-aria-label="t('nfc.wizard.back')" t-on-click="back">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <h1 class="nfc-wizard__title" t-esc="headTitle" />
          <button type="button" class="nfc-wizard__link"
                  t-if="state.step === 'choose' and props.settings.templates"
                  t-on-click="openTemplates" t-esc="t('nfc.template.title')" />
        </header>

        <ol class="nfc-steps" t-att-aria-label="t('nfc.wizard.steps')">
          <t t-foreach="[1, 2, 3]" t-as="n" t-key="n">
            <li t-att-class="{ 'nfc-steps__done': stepNumber > n }"
                t-att-aria-current="n === stepNumber ? 'step' : false"
                t-esc="stepLabel(n)" />
          </t>
        </ol>

        <t t-if="state.step === 'choose'">
          <section class="nfc-wizard__section">
            <h2 class="nfc-wizard__question" t-esc="t('nfc.wizard.question')" />
            <div class="nfc-tiles">
              <t t-foreach="writers" t-as="w" t-key="w.id">
                <button type="button" class="nfc-tile"
                        t-att-aria-pressed="state.picked === w.id ? 'true' : 'false'"
                        t-on-click="() => this.pick(w.id)">
                  <span class="nfc-tile__badge" t-att-style="badgeStyle(w)">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                         stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path t-att-d="w.icon" />
                    </svg>
                  </span>
                  <span class="nfc-tile__label" t-esc="t(w.labelKey)" />
                  <span class="nfc-tile__hint" t-esc="t(w.hintKey)" />
                </button>
              </t>
            </div>
          </section>

          <section class="nfc-wizard__section" t-if="recents.length">
            <h2 class="nfc-wizard__question" t-esc="t('nfc.wizard.recents')" />
            <div class="nfc-card nfc-recents">
              <t t-foreach="recents" t-as="recent" t-key="recent_index">
                <button type="button" class="nfc-recent" t-att-class="{ 'nfc-recent--off': recent.disabled }"
                        t-att-aria-disabled="recent.disabled ? 'true' : false"
                        t-on-click="() => this.useRecent(recent)">
                  <span class="nfc-recent__badge" t-att-style="badgeStyle(recentBadge(recent))">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                         stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path t-att-d="recentBadge(recent).icon" />
                    </svg>
                  </span>
                  <span class="nfc-recent__text">
                    <span class="nfc-recent__title" t-esc="recent.title" />
                    <span class="nfc-recent__detail" t-esc="recent.detail" />
                  </span>
                </button>
              </t>
            </div>
          </section>

          <p class="nfc__message" t-if="state.message" t-esc="state.message" />

          <footer class="nfc-footer nfc-footer--summary">
            <p class="nfc-footer__summary" t-esc="summaryLine" />
            <button type="button" class="nfc-footer__primary" t-att-disabled="!state.picked"
                    t-on-click="() => this.continue()" t-esc="t('nfc.wizard.continue')" />
          </footer>
        </t>

        <t t-else="">
          <t t-foreach="state.items" t-as="item" t-key="item.key">
            <section class="nfc-wizard__item">
              <div class="nfc-wizard__item-head">
                <h2 class="nfc-wizard__item-title" t-esc="labelOf(item)" />
                <t t-if="state.items.length > 1">
                  <button type="button" class="nfc__icon-btn" t-att-aria-label="t('nfc.write.up')"
                          t-att-disabled="item_index === 0"
                          t-on-click="() => this.moveItem(item_index, -1)">↑</button>
                  <button type="button" class="nfc__icon-btn" t-att-aria-label="t('nfc.write.down')"
                          t-att-disabled="item_index === state.items.length - 1"
                          t-on-click="() => this.moveItem(item_index, 1)">↓</button>
                  <button type="button" class="nfc__icon-btn" t-att-aria-label="t('nfc.write.remove')"
                          t-on-click="() => this.removeItem(item_index)">✕</button>
                </t>
              </div>
              <p class="nfc__note" role="alert" t-if="isStillMasked(item)" t-esc="t('card.masked.retype')" />
              <t t-if="writerOf(item).editor" t-component="writerOf(item).editor"
                 draft="item.draft" ctx="ctx" />
              <NfcPartsPreviewComponent t-if="partsOf(item_index).length"
                                        parts="partsOf(item_index)" sizes="sizesOf(item_index)"
                                        heading="headingOf(item_index)"
                                        onToggle="(key, on) => this.togglePart(item_index, key, on)"
                                        onValue="(key, value) => this.setPartValue(item_index, key, value)" />
              <p class="nfc__hint" t-if="reachLines[item_index]" t-esc="reachLines[item_index]" />
            </section>
          </t>

          <section class="nfc-wizard__section" t-if="state.adding">
            <h2 class="nfc-wizard__question" t-esc="t('nfc.wizard.question')" />
            <div class="nfc-tiles">
              <t t-foreach="writers" t-as="w" t-key="w.id">
                <button type="button" class="nfc-tile" aria-pressed="false"
                        t-on-click="() => this.pickAdded(w.id)">
                  <span class="nfc-tile__badge" t-att-style="badgeStyle(w)">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                         stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path t-att-d="w.icon" />
                    </svg>
                  </span>
                  <span class="nfc-tile__label" t-esc="t(w.labelKey)" />
                  <span class="nfc-tile__hint" t-esc="t(w.hintKey)" />
                </button>
              </t>
            </div>
            <div class="nfc__actions">
              <button type="button" class="nfc__btn" t-on-click="cancelAdd"
                      t-esc="t('nfc.wizard.add_cancel')" />
            </div>
          </section>
          <div class="nfc__actions" t-elif="props.settings.multiContent and !isCopy and !isQr">
            <button type="button" class="nfc__btn" t-on-click="addContent" t-esc="t('nfc.write.add')" />
          </div>
          <p class="nfc__hint" t-if="state.items.length > 1 and !opensApp and !isQr" t-esc="t('nfc.write.reach.first_decides')" />
          <t t-foreach="notFirstHints" t-as="hint" t-key="hint">
            <p class="nfc__hint" t-esc="t(hint)" />
          </t>

          <NfcGaugeComponent t-if="gauge" gauge="gauge" largest="largestPart" medium="medium" />

          <t t-if="openAppOffered">
            <label class="options-check">
              <input type="checkbox" t-att-checked="state.openApp"
                     t-on-change="(ev) => this.state.openApp = ev.target.checked" />
              <span t-esc="t('nfc.write.open_app')" />
            </label>
            <p class="options-check__hint" t-if="opensApp" t-esc="t('nfc.write.open_app_hint')" />
          </t>
          <p class="nfc-records__error" role="alert" t-if="composeError" t-esc="composeError" />
          <p class="nfc__message" t-if="state.message" t-esc="state.message" />

          <div class="nfc__actions nfc-write__to-qr" t-if="!isQr">
            <button type="button" class="nfc__btn" t-att-disabled="!!toQrReason or props.busy"
                    t-on-click="toQr" t-esc="t('nfc.write.to_qr')" />
            <p class="nfc__hint nfc-write__to-qr-reason" t-if="toQrReason" t-esc="toQrReason" />
          </div>

          <footer class="nfc-footer">
            <button type="button" class="nfc-footer__secondary" t-if="props.settings.templates"
                    t-att-disabled="!canSave" t-on-click="saveTemplate"
                    t-esc="t('nfc.template.save')" />
            <button type="button" class="nfc-footer__primary" t-att-disabled="!canWrite"
                    t-on-click="write" t-esc="submitLabel" />
          </footer>
        </t>
      </t>
    </section>
  `;

	static components = { NfcGaugeComponent, NfcPartsPreviewComponent };

	/** A share was applied and onShareTaken is not called yet. */
	private shareApplied = false;
	/** A handoff was applied and onHandoffTaken is not called yet. */
	private handoffApplied = false;

	static props = {
		lastTag: [Object, { value: null }],
		settings: Object,
		busy: Boolean,
		onWrite: Function,
		/** Starts the serial copy of a copy-mode writer's records. */
		onCopy: { type: Function, optional: true },
		/** Bumped by the tool screen when a template is saved elsewhere. */
		templatesRevision: { type: Number, optional: true },
		/** A contact shared to the app, not applied yet, or null. */
		shared: { type: [Object, { value: null }], optional: true },
		/** Called once `shared` is applied. */
		onShareTaken: { type: Function, optional: true },
		/** What the contents are written to: "nfc" (default) or "qr". */
		medium: { type: String, optional: true },
		/** Contents handed from another screen, not applied yet, or null. */
		handoff: { type: [Object, { value: null }], optional: true },
		/** Called once `handoff` is applied. */
		onHandoffTaken: { type: Function, optional: true },
	};

	setup() {
		registerBuiltinWriters();
		this.state = useState<NfcWriteState>({
			step: "choose",
			picked: null,
			adding: false,
			items: [],
			openApp: false,
			apps: [],
			templates: [],
			message: null,
		});
		if (this.props.shared) this.applyShare(this.props.shared);
		if (this.props.handoff) this.applyHandoff(this.props.handoff);
		onMounted(() => {
			this.reportShareTaken();
			this.reportHandoffTaken();
			void this.load();
		});
		onPatched(() => {
			this.reportShareTaken();
			this.reportHandoffTaken();
			this.dropHiddenOpenApp();
		});
		onWillUpdateProps((next) => {
			if (next.shared && next.shared !== this.props.shared) this.applyShare(next.shared);
			if (next.handoff && next.handoff !== this.props.handoff) this.applyHandoff(next.handoff);
			return this.onTemplatesRevision(next);
		});
	}

	/** Handed contents replace the wizard's, copied, at step 2, each item
	 *  `masked` as the handoff; items of a writer not registered are left
	 *  out, and a handoff left with none changes nothing. Either way
	 *  onHandoffTaken is called once the editor is mounted or patched. */
	applyHandoff(h: CardHandoff): void {
		this.handoffApplied = true;
		const items = h.items
			.filter((item) => getWriter(item.writerId))
			.map((item) => ({ ...newItem(item.writerId, JSON.parse(JSON.stringify(item.draft))), masked: h.masked }));
		if (items.length === 0) return;
		this.state.items = items;
		this.state.openApp = false;
		this.state.picked = items[0].writerId;
		this.state.adding = false;
		this.state.message = null;
		this.state.step = "verify";
	}

	/** Once after a handoff was applied: calls onHandoffTaken. */
	reportHandoffTaken(): void {
		if (!this.handoffApplied) return;
		this.handoffApplied = false;
		this.props.onHandoffTaken?.();
	}

	/** A shared contact becomes the only content, at step 2, with its
	 *  fill banner; a failed share goes back to step 1 with
	 *  nfc.share.error.<error>. The previous contents are dropped; the
	 *  fields are copied, so edits never reach the share. */
	applyShare(share: SharedContact): void {
		this.state.adding = false;
		if (share.ok) {
			const draft = draftFromShare({ ...share.fields }, share.contacts, share.truncated);
			this.state.items = [newItem("contact", draft)];
			this.state.openApp = false;
			this.state.picked = "contact";
			this.state.message = null;
			this.state.step = "verify";
		} else {
			this.state.step = "choose";
			this.state.message = this.t(`nfc.share.error.${share.error}`);
		}
		this.shareApplied = true;
	}

	/** Once after a share was applied, with its editor mounted: removes the
	 *  draft's `shared` mark, which that editor read at setup, and calls
	 *  onShareTaken. */
	reportShareTaken(): void {
		if (!this.shareApplied) return;
		this.shareApplied = false;
		for (const item of this.state.items as WizardItem[]) {
			if (item.draft && "shared" in item.draft) delete item.draft.shared;
		}
		this.props.onShareTaken?.();
	}

	/** Reloads the templates when another screen part saved one. */
	async onTemplatesRevision(next: { templatesRevision?: number; settings: NfcSettings }): Promise<void> {
		if (next.templatesRevision !== this.props.templatesRevision && next.settings.templates) {
			await this.loadTemplates();
		}
	}

	/** Loads the Odoo applications and the templates their settings allow. */
	async load(): Promise<void> {
		const settings: NfcSettings = this.props.settings;
		if (settings.odooSource) {
			this.state.apps = await this.appService.getApps().catch(() => []);
		}
		if (settings.templates) await this.loadTemplates();
	}

	async loadTemplates(): Promise<void> {
		try {
			this.state.templates = await this.store().listTemplates();
		} catch {
			this.state.message = this.t("nfc.template.failed");
		}
	}

	private store(): NfcStore {
		return new NfcStore(this.databaseService);
	}

	// ── derived state ──────────────────────────────────────────────────

	get medium(): Medium {
		return this.props.medium === "qr" ? "qr" : "nfc";
	}

	get isQr(): boolean {
		return this.medium === "qr";
	}

	get adapter(): MediumAdapter {
		return adapterFor(this.medium);
	}

	get ctx(): WriterContext {
		return {
			settings: this.props.settings,
			apps: this.state.apps,
			lastTag: this.props.lastTag,
			locale: getCurrentLocale(),
			medium: this.medium,
		};
	}

	/** The available writers; copy-mode ones are left out while adding a content. */
	get writers(): NfcWriter[] {
		const all = listWriters(this.ctx);
		return this.state.adding ? all.filter((w) => w.mode !== "copy") : all;
	}

	/** The three most recently updated templates, when templates are on,
	 *  then the last card read, when copy is on and the card has records.
	 *  A template's line gives its size on the medium; in QR, a template QR
	 *  cannot carry is greyed with its templateNote instead. */
	get recents(): WizardRecent[] {
		const settings: NfcSettings = this.props.settings;
		const out: WizardRecent[] = [];
		if (settings.templates) {
			const templates: NfcTemplate[] = [...this.state.templates]
				.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
				.slice(0, 3);
			for (const template of templates) {
				const title = this.t("nfc.wizard.recent_template", { name: template.name });
				const note = this.templateNote(template);
				if (note) {
					out.push({ kind: "template", template, title, detail: note, disabled: true });
					continue;
				}
				const { items } = itemsFromRecords(template.records);
				out.push({
					kind: "template",
					template,
					title,
					detail: this.t("nfc.wizard.recent_detail", {
						writer: this.writersLabel(items),
						size: this.templateSize(template),
					}),
				});
			}
		}
		const tag: NfcWireTag | null = this.props.lastTag;
		if (settings.copy && tag && tag.records.length > 0) {
			out.push({
				kind: "last",
				title: this.t("nfc.wizard.last_card"),
				detail: this.t("nfc.wizard.last_card_hint"),
			});
		}
		return out;
	}

	/** Step-1 footer line: the tile picked, else in QR the capacity of a QR
	 *  code, in NFC the last card read and its capacity. */
	get summaryLine(): string {
		const picked = this.state.picked ? getWriter(this.state.picked) : undefined;
		if (picked) return this.t("nfc.wizard.summary_picked", { label: this.t(picked.labelKey) });
		if (this.isQr) return this.t("qr.wizard.summary_none");
		const tag: NfcWireTag | null = this.props.lastTag;
		if (tag && tag.maxSize > 0) return this.t("nfc.wizard.summary_card", { chip: tag.chip, max: tag.maxSize });
		return this.t("nfc.wizard.summary_none");
	}

	/** Step shown on the step bar: 3 while a write is armed. */
	get stepNumber(): number {
		if (this.props.busy) return 3;
		return this.state.step === "verify" ? 2 : 1;
	}

	/** Step-2 heading: the writer of a single content, else the wizard title. */
	get headTitle(): string {
		const items: WizardItem[] = this.state.items;
		if (this.state.step === "verify" && items.length === 1) return this.labelOf(items[0]);
		return this.isQr ? this.t("qr.wizard.title") : this.t("nfc.wizard.title");
	}

	/** Label of step `n` on the step bar; step 3 shows the QR code in QR. */
	stepLabel(n: number): string {
		if (n === 1) return this.t("nfc.step.1");
		if (n === 2) return this.t("nfc.step.2");
		return this.isQr ? this.t("qr.step.3") : this.t("nfc.step.3");
	}

	get submitLabel(): string {
		if (this.isQr) return this.t("qr.write.show");
		return this.isCopy ? this.t("nfc.copy.start") : this.t("nfc.write.submit");
	}

	/** Every content composed in order, then emitted on the medium: in NFC
	 *  as NDEF records behind the open-app marker when it is checked and
	 *  offered, in QR as one text. The first content that does not compose
	 *  refuses the message with its index; no content at all is `empty` at
	 *  index -1; contents the medium refuses have a null index. */
	get composed(): WizardCompose {
		const items: WizardItem[] = this.state.items;
		if (items.length === 0) return { ok: false, error: "empty", index: -1 };
		const contents: CardContent[] = [];
		for (let index = 0; index < items.length; index++) {
			const result = this.writerOf(items[index]).compose(items[index].draft);
			if (!result.ok) return { ok: false, error: result.error, index };
			contents.push(...result.contents);
		}
		const emitted = this.adapter.emit(contents, this.opensApp);
		return emitted.ok ? emitted : { ok: false, error: emitted.error, index: null };
	}

	/** Size of the composed contents on the medium: against the last card
	 *  read in NFC, against the QR versions in QR; null while the contents
	 *  do not compose. */
	get gauge(): Gauge | null {
		const composed = this.composed;
		return composed.ok ? this.adapter.gauge(composed, this.props.lastTag) : null;
	}

	get composeError(): string | null {
		const composed = this.composed;
		if (composed.ok) return null;
		if (composed.index === null) {
			return composed.error === "too_many" ? this.t("qr.error.too_many") : this.t("qr.error.not_for_qr");
		}
		return this.t(`nfc.write.error.${composed.error}`, { n: composed.index + 1 });
	}

	/** The contents compose and none still lacks a masked secret. */
	get canSave(): boolean {
		return this.composed.ok && !(this.state.items as WizardItem[]).some(stillMasked);
	}

	isStillMasked(item: WizardItem): boolean {
		return stillMasked(item);
	}

	/** In QR, the line greying a template QR cannot carry; null when it loads. */
	templateNote(tpl: NfcTemplate): string | null {
		if (!this.isQr) return null;
		const fit = templateForQr(tpl);
		if (fit.ok) return null;
		return fit.count === 1 ? this.t("card.template.nfc_only_one") : this.t("card.template.nfc_only", { count: fit.count });
	}

	/** The badge naming the medium a template was made in. */
	originLabel(tpl: { medium?: Medium }): string {
		return tpl.medium === "qr" ? this.t("card.template.origin_qr") : this.t("card.template.origin_nfc");
	}

	/** Bytes of a template on the medium: its NDEF message in NFC, the UTF-8
	 *  QR text of its one content in QR (templateForQr holds). */
	private templateSize(tpl: NfcTemplate): number {
		if (!this.isQr) return messageSize(tpl.records.map(fromWire));
		const qr = toQrText(contentRecords(tpl.records).map(contentOfRecord));
		return qr.ok ? utf8Length(qr.text) : 0;
	}

	/** The contents can be saved (canSave), nothing is armed, and the
	 *  medium's gauge lets them out: in NFC no card read is known to be too
	 *  small, in QR the text fits the largest version. */
	get canWrite(): boolean {
		if (this.props.busy || !this.canSave) return false;
		const gauge = this.gauge;
		return !gauge || this.adapter.canEmit(gauge);
	}

	/** "Open ERPLibre on touch" applies only on NFC, and only when every
	 *  content allows it. */
	get openAppOffered(): boolean {
		const items: WizardItem[] = this.state.items;
		if (this.isQr) return false;
		return items.length > 0 && items.every((item) => this.writerOf(item).offersOpenApp(item.draft));
	}

	/** Unchecks "Open ERPLibre on touch" once it is no longer offered, as
	 *  when a content switches to a format the app does not claim, so it
	 *  does not come back checked with the contents that offer it. */
	dropHiddenOpenApp(): void {
		if (this.state.openApp && !this.openAppOffered) this.state.openApp = false;
	}

	/** The i18n keys of the hints for the contents that want to come first
	 *  and are not, each key once, in the order of the contents: the writer's
	 *  firstHintKey, else `nfc.write.json_first`. None in QR, or while an
	 *  open-app marker opens ERPLibre in their place. */
	get notFirstHints(): string[] {
		if (this.isQr || this.opensApp) return [];
		const keys = new Set<string>();
		(this.state.items as WizardItem[]).forEach((item, index) => {
			const writer = this.writerOf(item);
			if (index > 0 && writer.wantsFirst?.(item.draft)) keys.add(writer.firstHintKey ?? "nfc.write.json_first");
		});
		return [...keys];
	}

	/** The open-app marker goes on the card: checked and offered. */
	get opensApp(): boolean {
		return this.state.openApp && this.openAppOffered;
	}

	/** Per content, the line naming the phones that read it, or null for no
	 *  line. In QR, the writer's QR reach (qrReachText). In NFC, see
	 *  contentReaches; while the open-app marker goes on the card, every
	 *  content comes after it. */
	get reachLines(): (string | null)[] {
		const items: WizardItem[] = this.state.items;
		if (this.isQr) return items.map((item) => qrReachText(this.writerOf(item).reach(item.draft, "qr"), this.t));
		const own = items.map((item) => this.writerOf(item).reach(item.draft, "nfc"));
		return contentReaches(own, this.opensApp).map((reach) => (reach ? this.t(`nfc.write.reach.${reach}`) : null));
	}

	/** Why « As QR » is off: several contents, or a writer not offered on
	 *  QR; null when the one content can go to a QR code. */
	get toQrReason(): string | null {
		const items: WizardItem[] = this.state.items;
		if (items.length !== 1) return this.t("qr.handoff.one_content");
		if (!this.writerOf(items[0]).media.includes("qr")) return this.t("qr.handoff.nfc_only");
		return null;
	}

	/** A single content whose writer copies a whole card. */
	get isCopy(): boolean {
		const items: WizardItem[] = this.state.items;
		return items.length === 1 && this.writerOf(items[0]).mode === "copy";
	}

	writerOf(item: WizardItem): NfcWriter {
		return getWriter(item.writerId) as NfcWriter;
	}

	labelOf(item: WizardItem): string {
		return this.t(this.writerOf(item).labelKey);
	}

	partsOf(index: number): WriterPart[] {
		const item: WizardItem = this.state.items[index];
		return this.writerOf(item).parts(item.draft, this.t);
	}

	/** Bytes each part with a checkbox adds on the medium (null when
	 *  unknown), by part key; a fixed part and a disabled one, never
	 *  written, have none. */
	sizesOf(index: number): Record<string, number | null> {
		const item: WizardItem = this.state.items[index];
		const writer = this.writerOf(item);
		const sizes: Record<string, number | null> = {};
		for (const part of writer.parts(item.draft, this.t)) {
			if (!part.fixed && !part.disabledReason) sizes[part.key] = measurePart(writer, item.draft, part.key, this.medium);
		}
		return sizes;
	}

	/** Label of the part that is on and adds the most bytes, over every content. */
	get largestPart(): string | undefined {
		let label: string | undefined;
		let largest = 0;
		for (let index = 0; index < this.state.items.length; index++) {
			const sizes = this.sizesOf(index);
			for (const part of this.partsOf(index)) {
				const size = sizes[part.key];
				if (part.on && typeof size === "number" && size > largest) {
					label = part.label;
					largest = size;
				}
			}
		}
		return label;
	}

	/** Preview heading of a contact: its initials, its name and the untick hint. */
	headingOf(index: number): { initials: string; name: string; hint: string } | undefined {
		const item: WizardItem = this.state.items[index];
		if (item.writerId !== "contact") return undefined;
		const name = this.writerOf(item).title(item.draft, this.t);
		return { initials: initialsOf(name), name: name || this.labelOf(item), hint: this.t("nfc.preview.hint") };
	}

	badgeStyle(badge: { tint: string; ink: string }): string {
		return `background: ${badge.tint}; color: ${badge.ink}`;
	}

	recentBadge(recent: WizardRecent): { icon: string; tint: string; ink: string } {
		return RECENT_BADGE[recent.kind];
	}

	/** "<writer label> · <title>" of the first content, " + n" for the others. */
	private summaryLabel(): string {
		const items: WizardItem[] = this.state.items;
		const first = items[0];
		const writer = this.writerOf(first);
		const title = writer.title(first.draft, this.t);
		const label = title ? `${this.t(writer.labelKey)} · ${title}` : this.t(writer.labelKey);
		return items.length > 1 ? this.t("nfc.write.more", { label, n: items.length - 1 }) : label;
	}

	/** Writer label of the first content, " + n" for the others. */
	private writersLabel(items: { writerId: string }[]): string {
		const writer = items.length > 0 ? getWriter(items[0].writerId) : undefined;
		if (!writer) return this.t("nfc.kind.other");
		const label = this.t(writer.labelKey);
		return items.length > 1 ? this.t("nfc.write.more", { label, n: items.length - 1 }) : label;
	}

	// ── steps ──────────────────────────────────────────────────────────

	pick(id: string): void {
		this.state.picked = id;
	}

	/** Step 2 with the picked writer. Contents whose first one belongs to
	 *  that writer are kept as they are, however many there are, so Back
	 *  then Continue loses nothing; anything else is replaced by a new
	 *  draft. */
	continue(): void {
		const writer = this.state.picked ? getWriter(this.state.picked) : undefined;
		if (!writer) return;
		const items: WizardItem[] = this.state.items;
		if (items[0]?.writerId !== writer.id) {
			this.state.items = [newItem(writer.id, writer.newDraft(this.ctx))];
		}
		this.state.adding = false;
		this.state.step = "verify";
	}

	/** Back to step 1; the contents are kept, and the tile picked becomes
	 *  the writer of the first one, which a reorder may have changed. */
	back(): void {
		const first: WizardItem | undefined = this.state.items[0];
		if (first) this.state.picked = first.writerId;
		this.state.adding = false;
		this.state.step = "choose";
	}

	openTemplates(): void {
		this.state.step = "templates";
	}

	addContent(): void {
		this.state.adding = true;
	}

	/** Appends a new draft of the writer picked among the tiles. */
	pickAdded(id: string): void {
		const writer = getWriter(id);
		if (!writer) return;
		this.state.items.push(newItem(id, writer.newDraft(this.ctx)));
		this.state.adding = false;
	}

	cancelAdd(): void {
		this.state.adding = false;
	}

	moveItem(index: number, delta: number): void {
		const to = index + delta;
		const items: WizardItem[] = this.state.items;
		if (to < 0 || to >= items.length) return;
		const [moved] = items.splice(index, 1);
		items.splice(to, 0, moved);
	}

	/** Removes a content; the last one stays. */
	removeItem(index: number): void {
		if (this.state.items.length > 1) this.state.items.splice(index, 1);
	}

	togglePart(index: number, key: string, on: boolean): void {
		const item: WizardItem = this.state.items[index];
		this.writerOf(item).setPart(item.draft, key, on);
	}

	/** Stores an inline edit. A value typed into a part that is off turns
	 *  the part on, unless the writer disables it. */
	setPartValue(index: number, key: string, value: string): void {
		const item: WizardItem = this.state.items[index];
		const writer = this.writerOf(item);
		if (!writer.setPartValue) return;
		writer.setPartValue(item.draft, key, value);
		if (!value.trim()) return;
		const part = writer.parts(item.draft, this.t).find((p) => p.key === key);
		if (part && !part.on && !part.fixed && !part.disabledReason) writer.setPart(item.draft, key, true);
	}

	/** A template loads into step 2, a greyed one does nothing; the last
	 *  card read opens the copy writer, or starts the serial copy when no
	 *  copy writer is available. */
	useRecent(recent: WizardRecent): void {
		if (recent.disabled) return;
		if (recent.kind === "template" && recent.template) {
			this.loadTemplate(recent.template);
			return;
		}
		const copy = listWriters(this.ctx).find((w) => w.mode === "copy");
		if (copy) {
			this.pick(copy.id);
			this.continue();
			return;
		}
		const tag: NfcWireTag | null = this.props.lastTag;
		if (!tag || tag.records.length === 0) return;
		this.props.onCopy?.(tag.records, {
			label: this.t("nfc.wizard.last_card"),
			size: messageSize(tag.records.map(fromWire)),
		});
	}

	/** « As QR »: a JSON copy of the one content to the QR generator, masked
	 *  while its secret is still to retype, then /options/qr. */
	toQr(): void {
		if (this.isQr || this.props.busy || this.toQrReason) return;
		const item: WizardItem = this.state.items[0];
		const draft = JSON.parse(JSON.stringify(item.draft));
		putHandoff("qr", { items: [{ writerId: item.writerId, draft }], masked: stillMasked(item) });
		this.navigate("/options/qr");
	}

	// ── write and templates ────────────────────────────────────────────

	/** True when there is nothing secret-looking, or the user accepts it;
	 *  the warning speaks of a QR code in QR and of a card in NFC. */
	private async confirmSecrets(secrets: string[]): Promise<boolean> {
		if (secrets.length === 0) return true;
		const keys = secretNames(secrets, this.t("card.wifi.secret"));
		const { value } = await Dialog.confirm(this.isQr
			? { title: this.t("qr.secret_title"), message: this.t("qr.secret_warning", { keys }) }
			: { title: this.t("nfc.secret_title"), message: this.t("nfc.secret_warning", { keys }) });
		return value;
	}

	/** NFC: the secret check, then the records and summary to onWrite (to
	 *  onCopy for a copy). QR: the records, and the summary with the QR
	 *  text and JSON copies of the items, to onWrite with no secret check. */
	async write(): Promise<void> {
		const composed = this.composed;
		if (!composed.ok || !this.canWrite) return;
		const wire = composed.records.map(toWire);
		const summary: WriteSummary = { label: this.summaryLabel(), size: this.adapter.size(composed) };
		if (this.isQr) {
			summary.text = composed.text ?? "";
			summary.items = (this.state.items as WizardItem[]).map((item) => ({
				writerId: item.writerId,
				draft: JSON.parse(JSON.stringify(item.draft)),
			}));
			this.props.onWrite(wire, summary);
			return;
		}
		if (this.isCopy) {
			this.props.onCopy?.(wire, summary);
			return;
		}
		if (!(await this.confirmSecrets(recordSecrets(wire)))) return;
		this.props.onWrite(wire, summary);
	}

	/** Secret check, then a name, then a new template with the composed records. */
	async saveTemplate(): Promise<void> {
		const composed = this.composed;
		if (!composed.ok || !this.canSave) return;
		const wire = composed.records.map(toWire);
		if (!(await this.confirmSecrets(recordSecrets(wire)))) return;
		const name = await this.askName("");
		if (!name) return;
		await this.storeTemplate(name, wire);
	}

	/** Replaces the contents with the template's, a blank contact when no
	 *  writer recognizes any of its records, and opens step 2. In QR a
	 *  template QR cannot carry (templateNote) loads nothing. */
	loadTemplate(tpl: NfcTemplate): void {
		if (this.templateNote(tpl)) return;
		const { items, openApp } = itemsFromRecords(tpl.records);
		const contact = getWriter("contact");
		const loaded = items.map((item) => newItem(item.writerId, item.draft));
		if (loaded.length === 0 && contact) loaded.push(newItem(contact.id, contact.newDraft(this.ctx)));
		this.state.items = loaded;
		this.state.openApp = openApp;
		this.dropHiddenOpenApp();
		this.state.picked = loaded[0]?.writerId ?? null;
		this.state.adding = false;
		this.state.step = "verify";
		this.state.message = this.t("nfc.template.loaded", { name: tpl.name });
	}

	/** Rewrites the template in place under a new name. */
	async renameTemplate(tpl: NfcTemplate): Promise<void> {
		const name = await this.askName(tpl.name);
		if (!name || name === tpl.name) return;
		await this.storeTemplate(name, tpl.records, tpl.id);
	}

	async deleteTemplate(tpl: NfcTemplate): Promise<void> {
		const { value } = await Dialog.confirm({
			title: this.t("nfc.template.delete"),
			message: this.t("nfc.template.delete_confirm", { name: tpl.name }),
		});
		if (!value) return;
		try {
			await this.store().deleteTemplate(tpl.id);
		} catch {
			this.state.message = this.t("nfc.template.failed");
			return;
		}
		await this.loadTemplates();
	}

	/** Trimmed name typed by the user, or "" when cancelled or blank. */
	private async askName(current: string): Promise<string> {
		const { value, cancelled } = await Dialog.prompt({
			title: this.t("nfc.template.title"),
			message: this.t("nfc.template.name"),
			inputText: current,
		});
		return cancelled ? "" : (value ?? "").trim();
	}

	/** Saves a new template in the wizard's medium, or rewrites the one of
	 *  `id`, which keeps its own medium. */
	private async storeTemplate(name: string, records: WireRecord[], id?: string): Promise<void> {
		try {
			await this.store().saveTemplate(name, records, id, this.medium);
		} catch {
			this.state.message = this.t("nfc.template.failed");
			return;
		}
		this.state.message = this.t("nfc.template.saved", { name });
		await this.loadTemplates();
	}
}
