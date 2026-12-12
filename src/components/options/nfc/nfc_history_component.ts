import { onMounted, onWillUpdateProps, useState, xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import { NfcRecordsViewComponent } from "./nfc_records_view_component";
import { recordSecrets, secretNames } from "../../../services/nfc/composer";
import type { WireRecord } from "../../../services/nfc/ndef";
import { NfcStore } from "../../../services/nfc/nfcStore";
import type { NfcRead } from "../../../services/nfc/nfcStore";
import { recordViews, shortUid } from "../../../services/nfc/tagSummary";

interface NfcHistoryState {
	reads: NfcRead[];
	/** Id of the entry shown in full, or null for the list. */
	openId: string | null;
	message: string | null;
}

/**
 * Read history of the NFC tool: the stored reads, newest first, each
 * opening on its decoded records. An entry is copied to cards through
 * `onCopy`, saved as a template after the secret-key warning, or deleted;
 * an entry whose secrets were masked offers neither copy nor template and
 * says the secret is to be retyped;
 * the whole history is cleared after a confirmation. The list reloads on
 * mount and whenever `revision` changes, which the tool screen bumps after
 * storing a read.
 */
export class NfcHistoryComponent extends EnhancedComponent {
	static template = xml`
    <section class="nfc-history" t-att-aria-label="t('nfc.panel.history')">
      <p class="nfc__message" t-if="state.message" t-esc="state.message" />

      <t t-if="open">
        <section class="nfc__card">
          <h2 class="nfc__card-title" t-esc="entryTitle(open)" />
          <p class="nfc__card-line" t-esc="formatDate(open.readAt)" />
          <NfcRecordsViewComponent records="open.records" />
        </section>
        <p class="nfc__note" t-if="open.masked" t-esc="t('card.history.masked')" />
        <div class="nfc__actions">
          <button type="button" class="nfc__btn"
                  t-if="props.settings.copy and open.records.length and !open.masked"
                  t-att-disabled="props.busy" t-on-click="() => this.copyEntry(open)"
                  t-esc="t('nfc.copy.start')" />
          <button type="button" class="nfc__btn"
                  t-if="props.settings.templates and open.records.length and !open.masked"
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
                <span class="nfc-history__tag" t-esc="entryTitle(read)" />
                <span class="nfc-history__first" t-esc="firstRecord(read.records)" />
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
		onCopy: Function,
		onTemplateSaved: Function,
	};

	setup() {
		this.state = useState<NfcHistoryState>({ reads: [], openId: null, message: null });
		onMounted(() => void this.load());
		onWillUpdateProps((next) => this.onRevision(next));
	}

	/** The entry shown in full, or null when it is gone or none is open. */
	get open(): NfcRead | null {
		return this.state.reads.find((r: NfcRead) => r.id === this.state.openId) ?? null;
	}

	async load(): Promise<void> {
		try {
			this.state.reads = await this.store().listReads();
		} catch {
			this.state.message = this.t("nfc.history.failed");
		}
	}

	/** Reloads when the tool screen reports a new read. */
	async onRevision(next: { revision: number }): Promise<void> {
		if (next.revision !== this.props.revision) await this.load();
	}

	/** "NTAG215 · 04:A2:…:80", NO_UID standing in for an empty UID. */
	entryTitle(read: NfcRead): string {
		return `${read.chip} · ${shortUid(read.uid)}`;
	}

	/** Kind of the first record and its most telling value: a vCard name,
	 *  a JSON type, a text, a link, a package or a record type. A leading
	 *  open-app marker gives way to the record after it, when there is one. */
	firstRecord(records: WireRecord[]): string {
		const views = recordViews(records.slice(0, 2));
		const view = views[0]?.kind === "open_app" && views[1] ? views[1] : views[0];
		if (!view) return this.t("nfc.read.no_records");
		const kind = this.t(`nfc.kind.${view.kind}`);
		let detail = "";
		if (view.kind === "vcard") detail = view.fields.find((f) => f.key === "fn")?.value ?? "";
		else if (view.kind === "json") detail = view.ok ? view.type : "";
		else if (view.kind === "text") detail = view.text;
		else if (view.kind === "uri") detail = view.uri;
		else if (view.kind === "aar") detail = view.pkg;
		else if (view.kind === "other") detail = view.type;
		return detail ? `${kind} · ${detail}` : kind;
	}

	formatDate(iso: string): string {
		const locale = getCurrentLocale() === "en" ? "en-CA" : "fr-CA";
		return new Date(iso).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
	}

	openEntry(read: NfcRead): void {
		this.state.openId = read.id;
		this.state.message = null;
	}

	copyEntry(read: NfcRead): void {
		this.props.onCopy(read.records);
	}

	/** Secret check, then a name, then a template holding the records as read. */
	async saveTemplate(read: NfcRead): Promise<void> {
		const secrets = recordSecrets(read.records);
		if (secrets.length > 0) {
			const { value } = await Dialog.confirm({
				title: this.t("nfc.secret_title"),
				message: this.t("nfc.secret_warning", { keys: secretNames(secrets, this.t("card.wifi.secret")) }),
			});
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
			await this.store().saveTemplate(name, read.records);
		} catch {
			this.state.message = this.t("nfc.template.failed");
			return;
		}
		this.state.message = this.t("nfc.template.saved", { name });
		this.props.onTemplateSaved();
	}

	async deleteEntry(read: NfcRead): Promise<void> {
		try {
			await this.store().deleteRead(read.id);
		} catch {
			this.state.message = this.t("nfc.history.failed");
			return;
		}
		if (this.state.openId === read.id) this.state.openId = null;
		await this.load();
	}

	async clearAll(): Promise<void> {
		const { value } = await Dialog.confirm({
			title: this.t("nfc.history.clear"),
			message: this.t("nfc.history.clear_confirm", { count: this.state.reads.length }),
		});
		if (!value) return;
		try {
			await this.store().clearReads();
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
