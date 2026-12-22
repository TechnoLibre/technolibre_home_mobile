import { onMounted, onWillUpdateProps, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import { NfcRecordsViewComponent } from "./nfc_records_view_component";
import { registerBuiltinWriters } from "./writers/builtin";
import type { Medium } from "../../../services/card/content";
import { handoffFromRead, notRetypable } from "../../../services/card/handoff";
import type { CardHandoff } from "../../../services/card/handoff";
import { contentOfRecord } from "../../../services/card/nfcEncode";
import { qrTextOf } from "../../../services/card/qrDecode";
import { toQrText } from "../../../services/card/qrEncode";
import { recordSecrets, secretNames } from "../../../services/nfc/composer";
import type { WireRecord } from "../../../services/nfc/ndef";
import { NfcStore } from "../../../services/nfc/nfcStore";
import type { NfcRead } from "../../../services/nfc/nfcStore";
import { recordViews, shortUid } from "../../../services/nfc/tagSummary";

/** The history filter: both media, or one. */
export type HistoryFilter = "all" | Medium;

interface NfcHistoryState {
	reads: NfcRead[];
	filter: HistoryFilter;
	/** Id of the entry shown in full, or null for the list. */
	openId: string | null;
	message: string | null;
}

/**
 * The card history, shared by the NFC and QR screens (`screen` names the
 * one it is on): the stored rows of both media, newest first, filtered by
 * the chips All / NFC / QR. Each row carries a badge (NFC, QR read, QR
 * made) and a title: chip and UID for a card, the first content for a QR
 * code. A row opens on its decoded records.
 *
 * Actions of an NFC row: copy onto cards and save as a template; of a QR
 * row: show the QR, put it on an NFC card, save as a template. The records
 * view of an NFC row receives `onReemit` as the NFC screen's own read does,
 * so each of its contents offers « Generate a QR » toward the QR wizard,
 * masked for a masked row; a QR row's view receives none, its row buttons
 * covering both media. A row not
 * masked is copied through `onCopy` on the NFC screen, and saved as a
 * template of its own medium after the secret-key warning. Everything else
 * goes through `onReemit(handoff, target)`, which hands the row's contents
 * (handoffFromRead) to the write wizard of `target`: copy and « On an NFC
 * card » to NFC, « Show the QR » to QR, with the text to draw (`show`) when
 * the row is not masked. A masked row never emits directly: each of its
 * actions re-emits on an editor, the template one on this screen's, where
 * the secret is retyped. A masked row whose secret no editor can ask for
 * (notRetypable: an enterprise Wi-Fi, a masked record no writer
 * recognizes) has every re-emit action disabled. Copy from the QR screen
 * and « On an NFC card » are disabled for any row giving no item; « On an
 * NFC card » shows only on a native platform, where the NFC screen takes
 * a handoff. The secret warning of a template speaks of a QR code for a QR
 * row and of a card for an NFC row.
 *
 * Deleting a row asks first, naming its badge, title and date; clearing
 * removes the rows the filter shows after a confirmation. The list
 * reloads on mount, on a filter change and whenever `revision` changes,
 * which the screen bumps after storing a row.
 */
export class NfcHistoryComponent extends EnhancedComponent {
	static template = xml`
    <section class="nfc-history" t-att-aria-label="t('nfc.panel.history')">
      <div class="card-filter" role="group">
        <button type="button" class="card-filter__chip"
                t-att-aria-pressed="state.filter === 'all' ? 'true' : 'false'"
                t-on-click="() => this.setFilter('all')" t-esc="t('card.filter.all')" />
        <button type="button" class="card-filter__chip"
                t-att-aria-pressed="state.filter === 'nfc' ? 'true' : 'false'"
                t-on-click="() => this.setFilter('nfc')" t-esc="t('card.medium.nfc')" />
        <button type="button" class="card-filter__chip"
                t-att-aria-pressed="state.filter === 'qr' ? 'true' : 'false'"
                t-on-click="() => this.setFilter('qr')" t-esc="t('card.medium.qr')" />
      </div>
      <p class="nfc__message" t-if="state.message" t-esc="state.message" />

      <t t-if="open">
        <section class="nfc__card">
          <h2 class="nfc__card-title">
            <span class="card-badge" t-esc="badgeOf(open)" />
            <t t-esc="rowTitle(open)" />
          </h2>
          <p class="nfc__card-line" t-esc="formatDate(open.readAt)" />
          <NfcRecordsViewComponent records="open.records" masked="open.masked" medium="'nfc'"
                                   onReemit="open.medium === 'qr' ? undefined : props.onReemit" />
        </section>
        <p class="nfc__note" t-if="open.masked" t-esc="t('card.history.masked')" />
        <div class="nfc__actions">
          <t t-if="open.medium === 'qr'">
            <button type="button" class="nfc__btn" t-att-disabled="cannotReemit(open)"
                    t-on-click="() => this.showQr(open)" t-esc="t('card.history.show_qr')" />
            <button type="button" class="nfc__btn" t-if="nfcWritable"
                    t-att-disabled="cannotReemit(open) or noItems(open)"
                    t-on-click="() => this.toNfc(open)" t-esc="t('card.history.to_nfc')" />
          </t>
          <button type="button" class="nfc__btn"
                  t-elif="props.settings.copy and open.records.length"
                  t-att-disabled="props.busy or cannotReemit(open) or (props.screen === 'qr' and noItems(open))"
                  t-on-click="() => this.copyEntry(open)" t-esc="t('nfc.copy.start')" />
          <button type="button" class="nfc__btn"
                  t-if="props.settings.templates and open.records.length"
                  t-att-disabled="cannotReemit(open)"
                  t-on-click="() => this.saveTemplate(open)" t-esc="t('nfc.template.save')" />
          <button type="button" class="nfc__btn" t-on-click="() => this.deleteEntry(open)"
                  t-esc="t('nfc.history.delete')" />
          <button type="button" class="nfc__btn" t-on-click="() => this.state.openId = null"
                  t-esc="t('nfc.history.back')" />
        </div>
      </t>

      <p class="nfc__note" t-elif="state.reads.length === 0" t-esc="t('nfc.history.empty')" />

      <t t-else="">
        <ul class="nfc-history__list">
          <t t-foreach="state.reads" t-as="read" t-key="read.id">
            <li>
              <button type="button" class="nfc-history__entry" t-on-click="() => this.openEntry(read)">
                <span class="nfc-history__date" t-esc="formatDate(read.readAt)" />
                <span class="card-badge nfc-history__badge" t-esc="badgeOf(read)" />
                <span class="nfc-history__tag" t-esc="rowTitle(read)" />
                <span class="nfc-history__first" t-if="read.medium !== 'qr'" t-esc="firstRecord(read.records)" />
              </button>
            </li>
          </t>
        </ul>
        <div class="nfc__actions">
          <button type="button" class="nfc__btn" t-on-click="clearAll" t-esc="t('nfc.history.clear')" />
        </div>
      </t>
    </section>
  `;

	static components = { NfcRecordsViewComponent };

	static props = {
		settings: Object,
		busy: Boolean,
		revision: Number,
		/** The screen showing the history: "nfc" or "qr". */
		screen: String,
		/** Serial copy of a row's records, on the NFC screen. */
		onCopy: { type: Function, optional: true },
		/** (handoff, target): the row's contents for the write wizard of `target`. */
		onReemit: Function,
		onTemplateSaved: Function,
	};

	/** The NFC screen can write a row: it takes a handoff only on a native platform. */
	nfcWritable = Capacitor.isNativePlatform();

	setup() {
		registerBuiltinWriters();
		this.state = useState<NfcHistoryState>({ reads: [], filter: "all", openId: null, message: null });
		onMounted(() => void this.load());
		onWillUpdateProps((next) => this.onRevision(next));
	}

	/** The entry shown in full, or null when it is gone or none is open. */
	get open(): NfcRead | null {
		return this.state.reads.find((r: NfcRead) => r.id === this.state.openId) ?? null;
	}

	get screen(): Medium {
		return this.props.screen === "qr" ? "qr" : "nfc";
	}

	/** The rows of the filter's medium, of both under "all". */
	async load(): Promise<void> {
		try {
			const filter: HistoryFilter = this.state.filter;
			this.state.reads = await this.store().listReads(filter === "all" ? undefined : filter);
		} catch {
			this.state.message = this.t("nfc.history.failed");
		}
	}

	async setFilter(filter: HistoryFilter): Promise<void> {
		this.state.filter = filter;
		this.state.openId = null;
		await this.load();
	}

	/** Reloads when the screen reports a new row. */
	async onRevision(next: { revision: number }): Promise<void> {
		if (next.revision !== this.props.revision) await this.load();
	}

	/** "NTAG215 · 04:A2:…:80", NO_UID standing in for an empty UID. */
	entryTitle(read: NfcRead): string {
		return `${read.chip} · ${shortUid(read.uid)}`;
	}

	/** The title of a row: chip and UID for a card, the first content for a QR code. */
	rowTitle(read: NfcRead): string {
		return read.medium === "qr" ? this.firstRecord(read.records) : this.entryTitle(read);
	}

	badgeOf(read: NfcRead): string {
		if (read.medium !== "qr") return this.t("card.medium.nfc");
		return read.origin === "made" ? this.t("card.badge.qr_made") : this.t("card.badge.qr_read");
	}

	/** Kind of the first record and its most telling value: a vCard name,
	 *  a JSON type, a text, a network name (never its password), a link, a
	 *  media tag's action and album name, a package or a record type. A
	 *  leading open-app marker gives way to the record after it, when there
	 *  is one. */
	firstRecord(records: WireRecord[]): string {
		const views = recordViews(records.slice(0, 2));
		const view = views[0]?.kind === "open_app" && views[1] ? views[1] : views[0];
		if (!view) return this.t("nfc.read.no_records");
		const kind = this.t(`nfc.kind.${view.kind}`);
		let detail = "";
		if (view.kind === "vcard") detail = view.fields.find((f) => f.key === "fn")?.value ?? "";
		else if (view.kind === "json") detail = view.ok ? view.type : "";
		else if (view.kind === "text") detail = view.text;
		else if (view.kind === "wifi") detail = view.ssid;
		else if (view.kind === "uri") detail = view.uri;
		else if (view.kind === "aar") detail = view.pkg;
		else if (view.kind === "media" && view.ok) {
			detail = this.t(`media.tag.action.${view.tag.action}`);
			if (view.tag.action === "album") detail += ` · ${view.tag.name}`;
		} else if (view.kind === "other") detail = view.type;
		return detail ? `${kind} · ${detail}` : kind;
	}

	formatDate(iso: string): string {
		const locale = getCurrentLocale() === "en" ? "en-CA" : "fr-CA";
		return new Date(iso).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
	}

	/** True when no writer recognizes any of the row's records. */
	noItems(read: NfcRead): boolean {
		return handoffFromRead(read).items.length === 0;
	}

	/** A masked row whose secret no editor can ask for (notRetypable): every re-emit action is off. */
	cannotReemit(read: NfcRead): boolean {
		return notRetypable(read);
	}

	openEntry(read: NfcRead): void {
		this.state.openId = read.id;
		this.state.message = null;
	}

	/** On the NFC screen a row not masked starts the serial copy; any other
	 *  copy hands the row to the NFC wizard. */
	copyEntry(read: NfcRead): void {
		if (this.cannotReemit(read)) return;
		if (!read.masked && this.screen === "nfc" && this.props.onCopy) {
			this.props.onCopy(read.records);
			return;
		}
		this.props.onReemit(handoffFromRead(read), "nfc");
	}

	/**
	 * « Show the QR »: a row not masked goes to the QR screen with the text
	 * to draw, a masked one to the QR wizard. The text of a row read is the
	 * one scanned, which qrTextOf reads back byte for byte; the text of a row
	 * made is rebuilt from its records as the wizard drew it (toQrText of
	 * their contents), qrTextOf standing in when they make none.
	 */
	showQr(read: NfcRead): void {
		if (this.cannotReemit(read)) return;
		const h = handoffFromRead(read);
		const text = read.masked ? null : this.qrTextOfRow(read);
		const show: CardHandoff["show"] =
			text === null ? undefined : { text, label: this.firstRecord(read.records), records: read.records };
		this.props.onReemit(show ? { ...h, show } : h, "qr");
	}

	private qrTextOfRow(read: NfcRead): string | null {
		if (read.origin === "made") {
			const qr = toQrText(read.records.map(contentOfRecord));
			if (qr.ok) return qr.text;
		}
		return qrTextOf(read.records);
	}

	/** « On an NFC card »: the row's contents in the NFC wizard, only while
	 *  nfcWritable holds; a row that gives no item has nothing to put there. */
	toNfc(read: NfcRead): void {
		if (!this.nfcWritable || this.cannotReemit(read) || this.noItems(read)) return;
		this.props.onReemit(handoffFromRead(read), "nfc");
	}

	/** A masked row goes to this screen's wizard, where its secret is
	 *  retyped before saving. Otherwise: the secret check, then a name, then
	 *  a template of the row's medium holding the records as stored. */
	async saveTemplate(read: NfcRead): Promise<void> {
		if (this.cannotReemit(read)) return;
		if (read.masked) {
			this.props.onReemit(handoffFromRead(read), this.screen);
			return;
		}
		const secrets = recordSecrets(read.records);
		if (secrets.length > 0) {
			const keys = secretNames(secrets, this.t("card.wifi.secret"));
			const { value } = await Dialog.confirm(read.medium === "qr"
				? { title: this.t("qr.secret_title"), message: this.t("qr.secret_warning", { keys }) }
				: { title: this.t("nfc.secret_title"), message: this.t("nfc.secret_warning", { keys }) });
			if (!value) return;
		}
		const { value, cancelled } = await Dialog.prompt({
			title: this.t("nfc.template.title"),
			message: this.t("nfc.template.name"),
			inputText: "",
		});
		const name = cancelled ? "" : (value ?? "").trim();
		if (!name) return;
		try {
			await this.store().saveTemplate(name, read.records, undefined, read.medium);
		} catch {
			this.state.message = this.t("nfc.template.failed");
			return;
		}
		this.state.message = this.t("nfc.template.saved", { name });
		this.props.onTemplateSaved();
	}

	/** After a confirmation naming the row (badge, title, date), removes it;
	 *  a refusal leaves the row and its view as they were. */
	async deleteEntry(read: NfcRead): Promise<void> {
		const { value } = await Dialog.confirm({
			title: this.t("nfc.history.delete"),
			message: this.t("nfc.history.delete_confirm", {
				badge: this.badgeOf(read),
				title: this.rowTitle(read),
				date: this.formatDate(read.readAt),
			}),
		});
		if (!value) return;
		try {
			await this.store().deleteRead(read.id);
		} catch {
			this.state.message = this.t("nfc.history.failed");
			return;
		}
		if (this.state.openId === read.id) this.state.openId = null;
		await this.load();
	}

	/** After a confirmation, removes the rows of the filter's medium, every row under "all". */
	async clearAll(): Promise<void> {
		const { value } = await Dialog.confirm({
			title: this.t("nfc.history.clear"),
			message: this.t("nfc.history.clear_confirm", { count: this.state.reads.length }),
		});
		if (!value) return;
		try {
			const filter: HistoryFilter = this.state.filter;
			await this.store().clearReads(filter === "all" ? undefined : filter);
		} catch {
			this.state.message = this.t("nfc.history.failed");
			return;
		}
		this.state.openId = null;
		await this.load();
	}

	private store(): NfcStore {
		return new NfcStore(this.databaseService);
	}
}
