import { useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../../js/enhancedComponent";
import type { Application } from "../../../../models/application";
import { NfcPlugin } from "../../../../plugins/nfcPlugin";
import { SyncService } from "../../../../services/syncService";
import type { OdooPartner } from "../../../../services/syncService";
import { presentKeys } from "../../../../services/nfc/composer";
import {
	outsideName,
	partnerLabel,
	vCardFromOutside,
	vCardFromPartner,
	vCardFromPhonePick,
} from "../../../../services/nfc/vcard";
import type { VCardFields } from "../../../../services/nfc/vcard";
import type { WriterContext } from "../../../../services/card/writer";
import type { ContactDraft } from "../../../../services/card/writers/contact";
import { NfcFillBannerComponent } from "../nfc_fill_banner_component";

export type ContactSource = "phone" | "odoo" | "manual";

/**
 * READ_CONTACTS as the last tap of the phone button left it: granted,
 * refused (the system may ask again), blocked (refused for good, only the
 * app settings grant it now), or unknown when the plugin could not say.
 */
export type ContactsAccess = "granted" | "refused" | "blocked" | "unknown";

/** Outcome of the last phone pick, Odoo pick or share, shown as the fill banner. */
export interface ContactFill {
	source: "phone" | "odoo" | "share";
	name: string;
	/** Fields written on the card: the present optional fields, plus the name when set. */
	count: number;
	/** Filled from the number picker: the name and one number only. */
	numberOnly?: boolean;
}

export interface ContactEditorState {
	source: ContactSource;
	/** Odoo source: index into `ctx.apps`, query and last results. */
	odooApp: number;
	odooQuery: string;
	partners: OdooPartner[];
	odooMessage: string | null;
	fill: ContactFill | null;
	/** What to do after a failed phone pick, shown next to the picker. */
	sourceError: string | null;
	/** READ_CONTACTS after the last tap of the phone button, null before one. */
	contactsAccess: ContactsAccess | null;
	/** What the fill left out (a cut vCard, the other contacts of a share), or null. */
	fillNote: string | null;
	/** The app settings could not be opened: where to find them by hand. */
	settingsError: string | null;
}

const SOURCES: ContactSource[] = ["phone", "odoo", "manual"];

/**
 * Editor of the Contact writer: where the vCard comes from. The phone
 * source picks a contact of the phone (see pickContact), the Odoo source
 * searches res.partner of an application, the manual source shows nothing
 * more since the card preview edits every field inline.
 *
 * A pick replaces `props.draft.fields` and includes every present field,
 * then the fill banner names the source; its "Change" button starts over
 * from the same source. A draft that arrives with `shared` set (a vCard
 * shared to the app) opens on the phone source with the banner of the
 * share. The editor mutates `props.draft` in place, after setup only, and
 * owns only the state above.
 */
export class ContactWriterEditor extends EnhancedComponent {
	static template = xml`
    <div class="nfc-card nfc-contact-editor">
      <div class="nfc-write__segments" role="group" t-att-aria-label="t('nfc.contact.source')">
        <t t-foreach="sources" t-as="source" t-key="source">
          <button type="button" class="nfc-write__segment"
                  t-if="source !== 'odoo' or odooAvailable"
                  t-att-class="{ 'nfc-write__segment--on': state.source === source }"
                  t-att-aria-pressed="state.source === source ? 'true' : 'false'"
                  t-on-click="() => this.setSource(source)"
                  t-esc="t('nfc.contact.source.' + source)" />
        </t>
      </div>

      <NfcFillBannerComponent t-if="state.fill"
                              source="bannerSource" name="state.fill.name" detail="bannerDetail"
                              onChange.bind="changeSource" />

      <t t-if="state.source === 'phone'">
        <t t-if="state.fill">
          <p class="nfc__hint" t-if="state.fill.numberOnly and !permissionHint"
             t-esc="t('nfc.write.filled_phone_hint')" />
        </t>
        <div class="nfc__actions" t-else="">
          <button type="button" class="nfc__btn" t-on-click="pickContact"
                  t-esc="t('nfc.write.pick_contact')" />
        </div>
        <p class="nfc__hint" t-if="permissionHint" t-esc="permissionHint" />
        <div class="nfc__actions" t-if="state.contactsAccess === 'blocked'">
          <button type="button" class="nfc__btn" t-on-click="openAppSettings"
                  t-esc="t('nfc.contact.open_app_settings')" />
        </div>
        <p class="nfc__note" t-if="state.settingsError" t-esc="state.settingsError" />
        <p class="nfc__note" t-if="state.fillNote" t-esc="state.fillNote" />
        <p class="nfc__note" role="alert" t-if="state.sourceError" t-esc="state.sourceError" />
      </t>

      <div class="nfc-write__odoo" t-if="state.source === 'odoo' and odooAvailable and !state.fill">
        <label class="nfc-write__label">
          <span t-esc="t('nfc.write.odoo_app')" />
          <select t-on-change="(ev) => this.setOdooApp(ev.target.value)">
            <t t-foreach="props.ctx.apps" t-as="app" t-key="app_index">
              <option t-att-value="app_index" t-att-selected="state.odooApp === app_index"
                      t-esc="app.username + ' · ' + app.url" />
            </t>
          </select>
        </label>
        <div class="nfc-write__search">
          <input type="search" t-att-value="state.odooQuery"
                 t-att-placeholder="t('nfc.write.odoo_search')"
                 t-on-input="(ev) => this.setOdooQuery(ev.target.value)" />
          <button type="button" class="nfc__btn" t-on-click="searchOdoo"
                  t-esc="t('nfc.write.odoo_search_btn')" />
        </div>
        <p class="nfc__note" t-if="state.odooMessage" t-esc="state.odooMessage" />
        <ul class="nfc-write__partners" t-if="state.partners.length">
          <t t-foreach="state.partners" t-as="partner" t-key="partner.id">
            <li>
              <button type="button" class="nfc-write__partner"
                      t-on-click="() => this.usePartner(partner)"
                      t-esc="partnerLabel(partner)" />
            </li>
          </t>
        </ul>
      </div>
    </div>
  `;

	static components = { NfcFillBannerComponent };

	static props = {
		draft: Object,
		ctx: Object,
	};

	readonly sources = SOURCES;

	setup() {
		this.state = useState<ContactEditorState>({
			source: "phone",
			odooApp: 0,
			odooQuery: "",
			partners: [],
			odooMessage: null,
			fill: null,
			sourceError: null,
			contactsAccess: null,
			fillNote: null,
			settingsError: null,
		});
		this.takeShared();
	}

	/** Shows the fill of a shared vCard set on the draft; the wizard removes
	 *  the mark once this editor is mounted, never during its render. */
	private takeShared(): void {
		const shared = this.draft.shared;
		if (!shared) return;
		const fields = this.draft.fields;
		this.state.fill = this.fillOf("share", fields, outsideName(fields));
		this.state.fillNote = this.fillNoteOf(shared.truncated, shared.contacts);
	}

	private get draft(): ContactDraft {
		return this.props.draft;
	}

	private get ctx(): WriterContext {
		return this.props.ctx;
	}

	get odooAvailable(): boolean {
		return this.ctx.settings.odooSource && this.ctx.apps.length > 0;
	}

	/** Translated source of the fill banner, "" without a fill. */
	get bannerSource(): string {
		const fill: ContactFill | null = this.state.fill;
		return fill ? this.t(`nfc.fill.source.${fill.source}`) : "";
	}

	/** Why only the name and one number were taken, while READ_CONTACTS is refused; "" otherwise. */
	get permissionHint(): string {
		const access: ContactsAccess | null = this.state.contactsAccess;
		if (access === "refused") return this.t("nfc.contact.permission_refused");
		if (access === "blocked") return this.t("nfc.contact.permission_blocked");
		return "";
	}

	/** "<count> field(s)" of the fill banner, "" without a fill. */
	get bannerDetail(): string {
		const fill: ContactFill | null = this.state.fill;
		return fill ? this.t("nfc.fill.fields", { count: fill.count }) : "";
	}

	/** Switches the source; the previous source's banner, notes and error go with it. */
	setSource(source: ContactSource): void {
		if (this.state.source === source) return;
		this.state.source = source;
		this.state.fill = null;
		this.state.fillNote = null;
		this.state.sourceError = null;
	}

	/** The banner of these fields: the present optional fields, plus the name when set. */
	private fillOf(source: ContactFill["source"], fields: VCardFields, name: string): ContactFill {
		return { source, name, count: presentKeys(fields).length + (fields.fn ? 1 : 0) };
	}

	/** What a fill left out: bytes past 64 KiB, contacts after the first; null when nothing. */
	private fillNoteOf(truncated: boolean, contacts: number): string | null {
		const notes: string[] = [];
		if (contacts > 1) notes.push(this.t("nfc.share.first_only", { count: contacts }));
		if (truncated) notes.push(this.t("nfc.contact.truncated"));
		return notes.length ? notes.join(" ") : null;
	}

	/** Replaces the draft with these fields, every present field included. */
	private fill(source: ContactFill["source"], fields: VCardFields, name: string, numberOnly = false): void {
		this.draft.fields = fields;
		this.draft.include = presentKeys(fields);
		this.state.fill = { ...this.fillOf(source, fields, name), ...(numberOnly ? { numberOnly } : {}) };
	}

	/**
	 * Phone button. READ_CONTACTS granted, or granted on the request this
	 * tap makes while the system may still ask, opens the picker of a whole
	 * contact (pickFull). Refused, refused for good, or unknown (the plugin
	 * failed to say), it opens the picker of one phone number (pickNumber),
	 * which needs no permission; `contactsAccess` then shows why only the
	 * name and one number came, and the app-settings button when the
	 * system asks no more.
	 */
	async pickContact(): Promise<void> {
		this.state.sourceError = null;
		this.state.settingsError = null;
		this.state.fillNote = null;
		const access = await this.contactsAccess();
		this.state.contactsAccess = access;
		if (access === "granted") await this.pickFull();
		else await this.pickNumber();
	}

	/** READ_CONTACTS, asked for when it is not granted and the system may still ask. */
	private async contactsAccess(): Promise<ContactsAccess> {
		try {
			let { contacts } = await NfcPlugin.checkPermissions();
			if (contacts === "prompt" || contacts === "prompt-with-rationale") {
				({ contacts } = await NfcPlugin.requestPermissions({ permissions: ["contacts"] }));
			}
			if (contacts === "granted") return "granted";
			return contacts === "denied" ? "blocked" : "refused";
		} catch (error) {
			console.warn("[nfc] contacts permission unknown:", error);
			return "unknown";
		}
	}

	/** Picker of a whole contact: its vCard export fills the draft, parsed
	 *  like a share (first contact, bounded fields). A cancel leaves the
	 *  draft as it is; a failure or a vCard with no field is logged and
	 *  `sourceError` says to type the contact by hand. */
	private async pickFull(): Promise<void> {
		try {
			const picked = await NfcPlugin.pickFullContact();
			if (picked.cancelled) return;
			const read = vCardFromOutside(picked.vcard ?? "");
			if (!read || (!read.fields.fn && presentKeys(read.fields).length === 0)) {
				throw new Error("contact_empty");
			}
			this.fill("phone", read.fields, outsideName(read.fields));
			this.state.fillNote = this.fillNoteOf(picked.truncated === true, 1);
		} catch (error) {
			console.warn("[nfc] pickFullContact failed:", error);
			this.state.sourceError = this.t("nfc.write.contact_failed");
		}
	}

	/** Picker of a contact's phone number; the name and the number fill
	 *  the draft. A cancel leaves the draft and the banner as they are; a
	 *  failure is logged and `sourceError` says to type the contact by hand. */
	private async pickNumber(): Promise<void> {
		try {
			const picked = await NfcPlugin.pickContact();
			if (picked.cancelled) return;
			const fields = vCardFromPhonePick(picked);
			this.fill("phone", fields, fields.fn || fields.cell || fields.tel || "", true);
		} catch (error) {
			console.warn("[nfc] pickContact failed:", error);
			this.state.sourceError = this.t("nfc.write.contact_failed");
		}
	}

	/** Opens this app's system settings, where READ_CONTACTS refused for
	 *  good is granted; when they cannot open, `settingsError` says where
	 *  to find them. */
	async openAppSettings(): Promise<void> {
		this.state.settingsError = null;
		try {
			await NfcPlugin.openAppSettings();
		} catch {
			this.state.settingsError = this.t("nfc.contact.settings_failed");
		}
	}

	setOdooApp(value: string): void {
		this.state.odooApp = Number(value);
	}

	setOdooQuery(value: string): void {
		this.state.odooQuery = value;
	}

	/** Searches res.partner of the chosen application by name or email; a
	 *  search drops the previous fill and error. */
	async searchOdoo(): Promise<void> {
		const app: Application | undefined = this.ctx.apps[this.state.odooApp];
		if (!app) return;
		this.state.odooMessage = null;
		this.state.sourceError = null;
		this.state.fill = null;
		try {
			this.state.partners = await this.syncService.searchPartners(
				SyncService.credentialsFrom(app, app.database),
				this.state.odooQuery.trim(),
			);
			if (this.state.partners.length === 0) this.state.odooMessage = this.t("nfc.write.odoo_none");
		} catch {
			this.state.partners = [];
			this.state.odooMessage = this.t("nfc.write.odoo_failed");
		}
	}

	/** Button text of a search result; never blank (see partnerLabel). */
	partnerLabel(partner: OdooPartner): string {
		return partnerLabel(partner);
	}

	/** Fills the draft from a search result and closes the result list; the
	 *  banner names the result's label. */
	usePartner(partner: OdooPartner): void {
		this.fill("odoo", vCardFromPartner(partner), partnerLabel(partner));
		this.state.partners = [];
	}

	/** "Change" of the banner: the phone source reopens the picker, the Odoo
	 *  source shows the search again with an empty list and the same query. */
	async changeSource(): Promise<void> {
		this.state.fill = null;
		this.state.fillNote = null;
		if (this.state.source === "phone") await this.pickContact();
		else if (this.state.source === "odoo") this.state.partners = [];
	}
}
