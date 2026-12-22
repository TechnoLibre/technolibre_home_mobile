import { onWillDestroy, onWillUpdateProps, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { Device } from "@capacitor/device";
import { Dialog } from "@capacitor/dialog";
import { Share } from "@capacitor/share";
import { Events } from "../../../constants/events";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import type { Application } from "../../../models/application";
import type { Note } from "../../../models/note";
import { t } from "../../../i18n";
import { mediaPlayerAvailable } from "../../../plugins/mediaPlayerPlugin";
import type { PlayOutcome } from "../../../services/media/mediaPlayerService";
import { qrTextOf } from "../../../services/card/qrDecode";
import { renderQr } from "../../../services/card/qrImage";
import { QR_MAX_BYTES, utf8Length } from "../../../services/card/qrCapacity";
import { MASK } from "../../../services/card/secrets";
import { hasEmptyWifiPassword, hasWifiPasswordIn } from "../../../services/card/wifi";
import { handoffFromRecords, notRetypable } from "../../../services/card/handoff";
import type { CardHandoff } from "../../../services/card/handoff";
import { CardActions, cardActionsAvailable } from "../../../plugins/cardActionsPlugin";
import type { WifiOutcome } from "../../../plugins/cardActionsPlugin";
import { NfcPlugin } from "../../../plugins/nfcPlugin";
import { getWriter, itemsFromRecords } from "../../../services/card/writerRegistry";
import { linkCheck } from "../../../services/card/openLink";
import type { LinkWarning } from "../../../services/card/openLink";
import { networkService } from "../../../services/networkService";
import { recordSecrets, secretNames } from "../../../services/nfc/composer";
import { stageShareData } from "../../../services/share/noteShareFiles";
import { isShareCancelled } from "../../../services/share/shareCancel";
import { partnerQueries, partnerValues } from "../../../services/nfc/contactToPartner";
import type { PartnerValues } from "../../../services/nfc/contactToPartner";
import { formatCoord } from "../../../services/nfc/geo";
import type { WireRecord } from "../../../services/nfc/ndef";
import { cardNoteFrom, noteEntryFromCard, noteFromCard } from "../../../services/nfc/noteCard";
import type { CardNote, NoteFactories } from "../../../services/nfc/noteCard";
import {
	recordContact,
	recordCopyText,
	recordEntries,
	recordNote,
	withoutWifiPassword,
} from "../../../services/nfc/recordToNote";
import type { FieldLine } from "../../../services/nfc/recordToNote";
import { recordViews } from "../../../services/nfc/tagSummary";
import type { RecordView } from "../../../services/nfc/tagSummary";
import { partnerLabel } from "../../../services/nfc/vcard";
import type { VCardFieldKey } from "../../../services/nfc/vcard";
import { RequestNotSentError } from "../../../services/odoo/odooRpcClient";
import { OdooRpcError, SyncService } from "../../../services/syncService";
import type { SyncCredentials } from "../../../services/syncService";
import { openRecordInApp } from "../../../utils/openRecordInApp";
import { qrShareName } from "../qr/qr_output_component";
import { NfcNotePickerComponent } from "./nfc_note_picker_component";
import { registerBuiltinWriters } from "./writers/builtin";

/** How long « Copied », or the copy's refusal, shows under a record. */
const FLASH_MS = 1500;

/** What a Wi-Fi password shows while hidden. */
const SECRET_MASK = "••••••";

/** First Android API level whose addWifi shows the system's confirmation (Android 11). */
const WIFI_CONFIRM_SDK = 30;

/** Outcome of a write to the notes started from a record. */
type SaveOutcome = "stored" | "failed" | "stale";

/**
 * "Create the contact in Odoo" of one record:
 * - "apps": the configured Odoo applications show, to pick one;
 * - "confirm": the values to send to `app` show, waiting for the user to
 *   confirm them; nothing has reached Odoo yet;
 * - "busy": a search or the creation runs;
 * - "existing": a contact of the same email or phone is already there;
 * - "created": the contact was created.
 * `partner` is the contact found or created, opened by "Open in Odoo".
 */
interface PartnerFlow {
	step: "apps" | "confirm" | "busy" | "existing" | "created";
	apps: Application[];
	app: Application | null;
	partner: { id: number; name: string } | null;
}

interface NfcRecordsViewState {
	/** Outcome message under a record, by record index. */
	notes: Record<number, string>;
	/** Record indexes whose message reports a success. */
	ok: Record<number, boolean>;
	/** Id of the note a record went to, by record index: "Open the note". */
	imported: Record<number, string>;
	/** Record indexes whose "New note" is done. */
	created: Record<number, boolean>;
	/** Index of the record whose note picker shows, or null. */
	picking: number | null;
	/** « Copied », or the copy's refusal, under one record for FLASH_MS. */
	flash: { index: number; text: string } | null;
	/** "Create the contact in Odoo" in progress or done, by record index. */
	partners: Record<number, PartnerFlow>;
	/** Record indexes whose Wi-Fi password shows in clear. */
	shown: Record<number, boolean>;
	/** The « Open… » sheet of one link, as linkCheck read it, or null. */
	link: { index: number; url: string; host: string; warnings: LinkWarning[] } | null;
	/** The « Share… » sheet of one record, or null. */
	share: { index: number } | null;
	/** True while the Android API level is being read: "Connect" waits for it. */
	sdkPending: boolean;
	/** Record indexes whose media tag « Run » waits for the player. */
	mediaRunning: Record<number, boolean>;
	/** What the last « Run » of a media tag did, by record index. */
	mediaResults: Record<number, { text: string; ok: boolean }>;
}

/**
 * The text of a media tag's outcome (MediaPlayerService.tagAction):
 * media.tag.result.done when it played, else the text of the plugin's
 * code; a code without a text of its own (denied, uri_not_allowed, empty,
 * superseded…) reads as media.tag.result.failed. Shared by the records
 * view and the QR reader.
 */
export function tagOutcomeText(outcome: PlayOutcome): string {
	if (outcome.kind === "playing") return t("media.tag.result.done");
	switch (outcome.code) {
		case "nothing_playing":
			return t("media.tag.result.nothing_playing");
		case "not_found":
			return t("media.tag.result.not_found");
		case "ambiguous":
			return t("media.tag.result.ambiguous");
		case "invalid_arguments":
			return t("media.tag.result.invalid_arguments");
		default:
			return t("media.tag.result.failed");
	}
}

/** Why "Create the contact in Odoo" failed, the end of its message key (nfc.odoo.*). */
export type PartnerErrorKey = "offline" | "access" | "refused" | "failed";

/** One value "Create the contact in Odoo" sends, as its confirmation lists it. */
export interface PartnerLine {
	key: keyof PartnerValues;
	value: string;
}

/** The values of `values` in the order they are listed, blanks left out. */
export function partnerLines(values: PartnerValues): PartnerLine[] {
	return (Object.entries(values) as [keyof PartnerValues, string | undefined][])
		.filter(([, value]) => !!value)
		.map(([key, value]) => ({ key, value: value as string }));
}

/**
 * The message of an error of the Odoo search or creation:
 * - "offline": the request never left the phone (RequestNotSentError);
 * - "access": Odoo answered with an AccessError;
 * - "refused": Odoo answered with any other error (a constraint, a
 *   missing required field);
 * - "failed": anything else (login refused, unreadable answer).
 */
export function partnerErrorKey(e: unknown): PartnerErrorKey {
	if (e instanceof RequestNotSentError) return "offline";
	if (e instanceof OdooRpcError) return e.odooName === "odoo.exceptions.AccessError" ? "access" : "refused";
	return "failed";
}

export type GeoOpenOutcome = "opened" | "no_map_app" | "failed";

export type ContactsOpenOutcome = "opened" | "no_contacts_app" | "failed";

/**
 * Opens the Contacts app's editor prefilled with `fields` through the
 * plugin. A refusal whose message starts with "no_contacts_app" means no
 * app takes the intent; any other refusal is "failed".
 */
export async function openContactInsert(fields: Partial<Record<VCardFieldKey, string>>): Promise<ContactsOpenOutcome> {
	try {
		await NfcPlugin.addToContacts({ fields });
		return "opened";
	} catch (e) {
		const message = String((e as { message?: unknown } | null)?.message ?? e);
		return message.startsWith("no_contacts_app") ? "no_contacts_app" : "failed";
	}
}

/**
 * Opens a `geo:` URI in the phone's map app through the plugin. The URI is
 * the one geoUri writes, the only form the plugin accepts (NfcGeo). A
 * refusal whose message starts with "no_map_app" means no app handles the
 * URI; any other refusal is "failed".
 */
export async function openGeoUri(uri: string): Promise<GeoOpenOutcome> {
	try {
		await NfcPlugin.openGeo({ uri });
		return "opened";
	} catch (e) {
		const message = String((e as { message?: unknown } | null)?.message ?? e);
		return message.startsWith("no_map_app") ? "no_map_app" : "failed";
	}
}

/**
 * True for a view whose text carries a Wi-Fi password, the views a text
 * leaving the app asks about: a Wi-Fi network holding a password, or a text
 * with a `WIFI:` line whose `P` is not empty (hasWifiPasswordIn). A JSON
 * envelope is not asked about.
 */
const asksPassword = (view: RecordView): boolean =>
	view.kind === "wifi" ? view.password !== null : view.kind === "text" && hasWifiPasswordIn(view.text);

/**
 * Decoded records of one NDEF message, in card order. Shared by the read
 * view, the history and the "card received" screen; it renders what
 * recordViews() returns for `props.records`.
 *
 * A media tag shows its action and, for an album, its name, its track (the
 * first when it names none) and its mode; a media record that
 * parseMediaTag refuses shows as unreadable, with its text. Where the
 * player exists (mediaPlayerAvailable), a readable one offers « Run »,
 * which hands its text to MediaPlayerService.tagAction, the native path a
 * tag touched outside the app takes, and says the outcome under it
 * (tagOutcomeText). The NFC tool's reader mode keeps a tag in the app
 * instead of dispatching it to the player, and the history shows a card
 * already read: the person is reading a card there, not using it, so
 * nothing plays without that tap.
 *
 * A geographic point shows its coordinates and label, and opens in the map
 * app only when its button is tapped, which names the label when it is
 * sent (openText); the map app receives the view's `uri`, rebuilt from
 * those same values. A
 * refusal leaves a message under that record, kept in `state.notes` by
 * record index.
 *
 * A `note` envelope offers to import the card as a new local note. A text
 * or contact record offers "New note"; a text, link, point or contact
 * record offers "Add to a note", which lists the notes
 * (NfcNotePickerComponent) and appends the record to the one picked; a
 * text, link or point offers "Copy", and a contact "Add to the phone's
 * Contacts", which opens the Contacts app's editor prefilled
 * (recordToNote.ts says what each takes), and "Create the contact in
 * Odoo", which lists the values it sends and waits for a confirmation,
 * then searches the Odoo application picked for the same email or phone
 * and creates a res.partner (contactToPartner.ts), online only. A
 * contact becomes one text entry, one "Label: value" line per field
 * (fieldLine).
 *
 * A Wi-Fi network shows its name, security and hidden flag, its password
 * as SECRET_MASK until "Show"; "Copy the password" copies it, and
 * "Connect" hands the network to CardActions.addWifi (connectWifi). New
 * note, Add to a note and « As text » ask first whether the password goes
 * along, as they do for a text holding a `WIFI:` line with a password
 * (wifiForText); « Generate a QR » and « On an NFC card » keep it. A link whose
 * scheme is http, https, mailto or tel shows its domain in bold and
 * linkCheck's warnings under its address (linkInfo), on every platform, and
 * offers « Open… », a sheet that shows them again with the whole address,
 * and opens it through CardActions.openUrl only on « Open ». Connect and
 * « Open… » show where the plugin exists (cardActionsAvailable).
 *
 * A record that has a text to share (shareText) offers « Share… », a sheet
 * that shares it as a QR image, after the secret question for a record
 * holding a secret, or as text; the image is disabled, with its reason, for
 * a masked read whose secret is gone and for a text over one QR code's
 * capacity (imageBlocked). With `onReemit`, a record giving one item a QR
 * writer carries offers « Generate a QR », and outside the NFC screen, on a
 * native platform, a record giving any item offers « On an NFC card »: both
 * hand its contents (handoffFromRecords, password included, masked for a
 * masked read) to `onReemit` with the target; a masked record whose secret
 * cannot be retyped offers neither (lostSecret).
 *
 * The records come from outside the app: nothing is stored, copied or
 * handed to another app except on a tap, and a text is stored as a plain
 * text entry. The id of the note a record went to is kept in
 * `state.imported` by record index, which offers to open it; a done import
 * or "New note" disables its button. Every map is cleared when the records
 * change.
 */
export class NfcRecordsViewComponent extends EnhancedComponent {
	static template = xml`
    <ol class="nfc-records">
      <li class="nfc-records__empty" t-if="views.length === 0" t-esc="t('nfc.read.no_records')" />
      <t t-foreach="views" t-as="view" t-key="view_index">
        <li class="nfc-records__item">
          <span class="nfc-records__kind" t-esc="t('nfc.kind.' + view.kind)" />

          <dl class="nfc-records__facts" t-if="view.kind === 'vcard'">
            <t t-foreach="view.fields" t-as="field" t-key="field.key">
              <dt t-esc="t('nfc.field.' + field.key)" />
              <dd t-esc="field.value" />
            </t>
          </dl>

          <t t-elif="view.kind === 'json'">
            <t t-if="view.ok">
              <dl class="nfc-records__facts">
                <dt t-esc="t('nfc.json.type')" />
                <dd t-esc="view.type" />
                <dt t-esc="t('nfc.json.version')" />
                <dd t-esc="view.version" />
              </dl>
              <pre class="nfc-records__pre" t-esc="view.data" />
              <t t-if="view.type === 'note'">
                <div class="nfc__actions">
                  <button type="button" class="nfc__btn nfc__btn--primary"
                          t-att-disabled="!!state.imported[view_index]"
                          t-on-click="() => this.importNote(view_index, view)"
                          t-esc="t('nfc.note.import')" />
                  <button type="button" class="nfc__btn" t-if="state.imported[view_index]"
                          t-on-click="() => this.openNote(view_index)"
                          t-esc="t('nfc.note.open')" />
                </div>
              </t>
            </t>
            <t t-else="">
              <p class="nfc-records__error" t-esc="t('nfc.json_error.' + view.error)" />
              <pre class="nfc-records__pre" t-esc="view.text" />
            </t>
          </t>

          <p class="nfc-records__text" t-elif="view.kind === 'text'">
            <t t-esc="view.text" /><t t-if="view.lang"> <span class="nfc-records__lang" t-esc="'(' + view.lang + ')'" /></t>
          </p>
          <t t-elif="view.kind === 'uri'">
            <p class="nfc-records__text" t-esc="view.uri" />
            <t t-set="info" t-value="linkInfo(view)" />
            <div class="nfc-records__link-check" t-if="info and (info.host or info.warnings.length)">
              <p t-if="info.host"><strong t-esc="t('card.link.domain', { host: info.host })" /></p>
              <ul class="card-link__warnings" t-if="info.warnings.length">
                <t t-foreach="info.warnings" t-as="warning" t-key="warning">
                  <li t-esc="warningText(warning, info.host)" />
                </t>
              </ul>
            </div>
          </t>
          <t t-elif="view.kind === 'wifi'">
            <dl class="nfc-records__facts" t-att-aria-label="t('card.wifi.title')">
              <dt t-esc="t('card.wifi.ssid')" />
              <dd t-esc="view.ssid" />
              <t t-if="view.connectable">
                <dt t-esc="t('card.wifi.security')" />
                <dd t-esc="securityLabel(view.security)" />
              </t>
              <t t-if="view.security !== 'open'">
                <dt t-esc="t('card.wifi.password')" />
                <dd t-if="view.password">
                  <span class="nfc-records__secret" t-esc="state.shown[view_index] ? view.password : secretMask" />
                  <button type="button" class="nfc__btn nfc-records__reveal"
                          t-att-aria-pressed="state.shown[view_index] ? 'true' : 'false'"
                          t-on-click="() => this.toggleSecret(view_index)"
                          t-esc="state.shown[view_index] ? t('card.wifi.hide') : t('card.wifi.show')" />
                </dd>
                <dd class="nfc-records__muted" t-else="" t-esc="t('card.wifi.not_kept')" />
              </t>
            </dl>
            <p class="nfc-records__text" t-if="view.hidden" t-esc="t('card.wifi.hidden')" />
            <p class="nfc-records__text" t-if="!view.connectable" t-esc="t('card.wifi.enterprise')" />
          </t>
          <pre class="nfc-records__pre" t-elif="view.kind === 'unreadable' and view.text" t-esc="view.text" />

          <t t-elif="view.kind === 'geo'">
            <dl class="nfc-records__facts">
              <dt t-esc="t('nfc.geo.lat')" />
              <dd t-esc="coord(view.lat)" />
              <dt t-esc="t('nfc.geo.lon')" />
              <dd t-esc="coord(view.lon)" />
              <t t-if="view.label">
                <dt t-esc="t('nfc.geo.label')" />
                <dd t-esc="view.label" />
              </t>
            </dl>
          </t>
          <t t-elif="view.kind === 'media'">
            <t t-if="view.ok">
              <dl class="nfc-records__facts">
                <dt t-esc="t('media.tag.field.action')" />
                <dd t-esc="t('media.tag.action.' + view.tag.action)" />
                <t t-if="view.tag.action === 'album'">
                  <dt t-esc="t('media.tag.field.album')" />
                  <dd t-esc="view.tag.name" />
                  <dt t-esc="t('media.tag.field.track')" />
                  <dd t-esc="view.tag.file or t('media.tag.first_track')" />
                  <dt t-esc="t('media.tag.field.mode')" />
                  <dd t-esc="t('media.tag.mode.' + view.tag.mode)" />
                </t>
              </dl>
              <div class="nfc__actions" t-if="canRunMedia">
                <button type="button" class="nfc__btn nfc__btn--primary nfc-records__media-run"
                        t-att-data-index="view_index" t-att-disabled="!!state.mediaRunning[view_index]"
                        t-on-click="() => this.runMedia(view_index, view)" t-esc="t('media.tag.run')" />
              </div>
              <p t-if="state.mediaResults[view_index]" role="status" t-att-data-index="view_index"
                 t-att-class="'nfc-records__media-result ' + (state.mediaResults[view_index].ok ? 'nfc__message' : 'nfc-records__error')"
                 t-esc="state.mediaResults[view_index].text" />
            </t>
            <t t-else="">
              <p class="nfc-records__error" t-esc="t('media.tag.invalid')" />
              <pre class="nfc-records__pre" t-esc="view.text" />
            </t>
          </t>
          <p class="nfc-records__text" t-elif="view.kind === 'aar'" t-esc="view.pkg" />
          <p class="nfc-records__text" t-elif="view.kind === 'open_app'" t-esc="t('nfc.record.open_app')" />

          <t t-elif="view.kind === 'other'">
            <dl class="nfc-records__facts">
              <dt t-esc="t('nfc.record.type')" />
              <dd t-esc="'TNF ' + view.tnf + ' · ' + view.type" />
            </dl>
            <pre class="nfc-records__pre" t-esc="view.hex" />
            <p class="nfc-records__text" t-if="view.text" t-esc="view.text" />
          </t>

          <t t-if="canAppend(view) or canToQr(view_index) or canToNfc(view_index) or canShare(view_index)">
            <div class="nfc__actions">
              <button type="button" class="nfc__btn" t-if="canAppend(view) and view.kind === 'geo'"
                      t-on-click="() => this.openGeo(view_index, view)" t-esc="openText(view)" />
              <button type="button" class="nfc__btn" t-if="canAppend(view) and canOpenLink(view)" aria-haspopup="dialog"
                      t-on-click="() => this.openLinkSheet(view_index, view)" t-esc="t('card.link.open')" />
              <button type="button" class="nfc__btn" t-if="canAppend(view) and canConnect(view)" t-att-disabled="state.sdkPending"
                      t-on-click="() => this.connectWifi(view_index, view)" t-esc="t('card.wifi.connect')" />
              <button type="button" class="nfc__btn nfc__btn--primary" t-if="canAppend(view) and canCreate(view)"
                      t-att-disabled="!!state.created[view_index]"
                      t-on-click="() => this.newNote(view_index, view)" t-esc="t('nfc.record.new_note')" />
              <button type="button" class="nfc__btn" t-if="canAppend(view)" t-att-aria-expanded="state.picking === view_index ? 'true' : 'false'"
                      t-on-click="() => this.pickNote(view_index)" t-esc="t('nfc.record.append')" />
              <button type="button" class="nfc__btn" t-if="canAppend(view) and canCopy(view)"
                      t-on-click="() => this.copyRecord(view_index, view)" t-esc="copyLabel(view)" />
              <button type="button" class="nfc__btn" t-if="canAppend(view) and canAddContact(view)"
                      t-on-click="() => this.addToContacts(view_index, view)" t-esc="t('nfc.record.contacts')" />
              <button type="button" class="nfc__btn" t-if="canAppend(view) and canCreatePartner(view)"
                      t-att-disabled="partnerLocked(view_index)"
                      t-on-click="() => this.startPartner(view_index, view)" t-esc="t('nfc.odoo.create')" />
              <button type="button" class="nfc__btn" t-if="canShare(view_index)" aria-haspopup="dialog"
                      t-on-click="() => this.openShare(view_index)" t-esc="t('card.read.share')" />
              <button type="button" class="nfc__btn" t-if="canToQr(view_index)"
                      t-on-click="() => this.toQr(view_index)" t-esc="t('card.read.to_qr')" />
              <button type="button" class="nfc__btn" t-if="canToNfc(view_index)"
                      t-on-click="() => this.toNfc(view_index)" t-esc="t('card.history.to_nfc')" />
              <button type="button" class="nfc__btn" t-if="canAppend(view) and state.imported[view_index]"
                      t-on-click="() => this.openNote(view_index)" t-esc="t('nfc.note.open')" />
            </div>
            <NfcNotePickerComponent t-if="state.picking === view_index"
                                    onPick="(note) => this.appendToNote(view_index, view, note)"
                                    onCancel="() => this.cancelPick()" />
            <div class="card-link" t-if="state.link and state.link.index === view_index"
                 role="dialog" aria-modal="true" t-att-aria-labelledby="'card-link-title-' + view_index">
              <div class="card-link__sheet">
                <h3 class="card-link__title" t-att-id="'card-link-title-' + view_index" t-esc="t('card.link.title')" />
                <p class="card-link__domain" t-if="state.link.host">
                  <strong t-esc="t('card.link.domain', { host: state.link.host })" />
                </p>
                <p class="card-link__url" t-esc="state.link.url" />
                <ul class="card-link__warnings" t-if="state.link.warnings.length">
                  <t t-foreach="state.link.warnings" t-as="warning" t-key="warning">
                    <li t-esc="warningText(warning, state.link.host)" />
                  </t>
                </ul>
                <div class="nfc__actions">
                  <button type="button" class="nfc__btn" t-on-click="closeLink" t-esc="t('card.link.cancel')" />
                  <button type="button" class="nfc__btn nfc__btn--primary" t-on-click="confirmLink"
                          t-esc="t('card.link.confirm')" />
                </div>
              </div>
            </div>
            <div class="card-link" t-if="state.share and state.share.index === view_index"
                 role="dialog" aria-modal="true" t-att-aria-labelledby="'card-share-title-' + view_index">
              <div class="card-link__sheet">
                <h3 class="card-link__title" t-att-id="'card-share-title-' + view_index" t-esc="t('card.share.title')" />
                <p class="nfc-records__error card-link__reason" t-if="imageBlocked(view_index)" t-esc="t(imageBlocked(view_index))" />
                <div class="nfc__actions">
                  <button type="button" class="nfc__btn" t-on-click="closeShare" t-esc="t('card.share.cancel')" />
                  <button type="button" class="nfc__btn" t-att-disabled="!!imageBlocked(view_index)"
                          t-on-click="() => this.shareImage(view_index)" t-esc="t('card.share.image')" />
                  <button type="button" class="nfc__btn nfc__btn--primary"
                          t-on-click="() => this.shareAsText(view_index)" t-esc="t('card.share.text')" />
                </div>
              </div>
            </div>
            <t t-set="flow" t-value="state.partners[view_index]" />
            <div class="nfc-records__odoo" t-if="flow and flow.step === 'apps'">
              <p class="nfc__message" t-esc="t('nfc.odoo.choose_app')" />
              <div class="nfc__actions">
                <t t-foreach="flow.apps" t-as="odooApp" t-key="odooApp_index">
                  <button type="button" class="nfc__btn"
                          t-on-click="() => this.chooseApp(view_index, odooApp_index)"
                          t-esc="appLabel(odooApp)" />
                </t>
                <button type="button" class="nfc__btn" t-on-click="() => this.cancelPartner(view_index)"
                        t-esc="t('button.cancel')" />
              </div>
            </div>
            <div class="nfc-records__odoo" t-if="flow and flow.step === 'confirm'">
              <p class="nfc__message" t-esc="t('nfc.odoo.confirm', { app: appLabel(flow.app) })" />
              <dl class="nfc-records__facts">
                <t t-foreach="confirmLines(view)" t-as="line" t-key="line.key">
                  <dt t-esc="t('nfc.odoo.field.' + line.key)" />
                  <dd t-esc="line.value" />
                </t>
              </dl>
              <div class="nfc__actions">
                <button type="button" class="nfc__btn nfc__btn--primary"
                        t-on-click="() => this.confirmPartner(view_index, view)"
                        t-esc="t('nfc.odoo.confirm_send')" />
                <button type="button" class="nfc__btn" t-on-click="() => this.cancelPartner(view_index)"
                        t-esc="t('button.cancel')" />
              </div>
            </div>
            <div class="nfc-records__odoo" t-if="flow and (flow.step === 'existing' or flow.step === 'created')">
              <p class="nfc__message" role="status" t-if="flow.step === 'existing'"
                 t-esc="t('nfc.odoo.existing', { name: flow.partner.name })" />
              <p class="nfc__message" role="status" t-else="" t-esc="t('nfc.odoo.created')" />
              <div class="nfc__actions">
                <button type="button" class="nfc__btn" t-on-click="() => this.openPartner(view_index)"
                        t-esc="t('nfc.odoo.open')" />
                <button type="button" class="nfc__btn" t-if="flow.step === 'existing'"
                        t-on-click="() => this.createAnyway(view_index, view)" t-esc="t('nfc.odoo.create_anyway')" />
              </div>
            </div>
            <p class="nfc__message" role="status" t-if="state.flash and state.flash.index === view_index"
               t-esc="state.flash.text" />
          </t>
          <p t-if="state.notes[view_index]"
             t-att-class="state.ok[view_index] ? 'nfc__message' : 'nfc-records__error'"
             t-esc="state.notes[view_index]" />
        </li>
      </t>
    </ol>
  `;

	static components = { NfcNotePickerComponent };

	static props = {
		records: { type: Array },
		/** The screen showing the read: "nfc" hides the NFC button, which would write where the card was read. */
		medium: { type: String, optional: true },
		/** Receives the record's contents and the target ("qr" or "nfc"); without it no handoff button shows. */
		onReemit: { type: Function, optional: true },
		/** True for a history row whose secrets are masked. */
		masked: { type: Boolean, optional: true },
	};

	/** Record indexes whose note is being stored. */
	private readonly saving = new Set<number>();
	/** Record indexes being handed to another app. */
	private readonly launching = new Set<number>();
	private flashTimer: ReturnType<typeof setTimeout> | null = null;
	/**
	 * Android API level, read once the records first show a "Connect"
	 * (readSdk); null until it is read, and when it cannot be. Unknown, it
	 * takes the path that copies the password first.
	 */
	private androidSdk: number | null = null;
	private sdkAsked = false;

	readonly secretMask = SECRET_MASK;

	/** Whether a readable media tag offers « Run » (mediaPlayerAvailable), fixed at setup. */
	canRunMedia = false;

	get views(): RecordView[] {
		return recordViews(this.props.records);
	}

	setup() {
		registerBuiltinWriters();
		this.state = useState<NfcRecordsViewState>({
			notes: {},
			ok: {},
			imported: {},
			created: {},
			picking: null,
			flash: null,
			partners: {},
			shown: {},
			link: null,
			share: null,
			sdkPending: false,
			mediaRunning: {},
			mediaResults: {},
		});
		this.canRunMedia = mediaPlayerAvailable();
		void this.readSdk(this.props.records);
		onWillUpdateProps((next) => {
			if (next.records !== this.props.records) {
				this.state.notes = {};
				this.state.ok = {};
				this.state.imported = {};
				this.state.created = {};
				this.state.picking = null;
				this.state.partners = {};
				this.state.shown = {};
				this.state.link = null;
				this.state.share = null;
				this.state.mediaRunning = {};
				this.state.mediaResults = {};
				this.clearFlash();
				void this.readSdk(next.records);
			}
		});
		onWillDestroy(() => this.clearFlash());
	}

	coord(n: number): string {
		return formatCoord(n);
	}

	/** One line of a contact's text: the field's label as the view shows
	 *  it (nfc.field.*), then its value. */
	readonly fieldLine: FieldLine = (key, value) =>
		this.t("nfc.record.field_line", { label: this.t("nfc.field." + key), value });

	/** True for a record that "New note" turns into a note (recordNote). */
	canCreate(view: RecordView): boolean {
		return recordNote(view, this.fieldLine) !== null;
	}

	/** True for a record that "Add to a note" appends (recordEntries): the
	 *  buttons of the actions row other than « Share… », « Generate a QR » and
	 *  « On an NFC card » show for these records only. */
	canAppend(view: RecordView): boolean {
		return recordEntries(view, this.fieldLine).length > 0;
	}

	/** The contents of record `index` (recordViews is 1:1 with the records), password included. */
	handoffOf(index: number): CardHandoff {
		return handoffFromRecords([this.props.records[index]], !!this.props.masked);
	}

	/**
	 * True when record `index` of a masked read bears a secret no editor can
	 * ask for (notRetypable): it is handed nowhere. A masked record that can
	 * be retyped is handed masked, and the wizard asks for its secret.
	 */
	lostSecret(index: number): boolean {
		return !!this.props.masked && notRetypable({ records: [this.props.records[index]], masked: true });
	}

	/** True when onReemit is given and the record gives exactly one item a QR writer carries, its secret not lost (lostSecret). */
	canToQr(index: number): boolean {
		if (!this.props.onReemit || this.lostSecret(index)) return false;
		const items = itemsFromRecords([this.props.records[index]]).items;
		return items.length === 1 && !!getWriter(items[0].writerId)?.media.includes("qr");
	}

	/** True when onReemit is given on a native platform outside the NFC screen, for a record with at least one item, its secret not lost (lostSecret). */
	canToNfc(index: number): boolean {
		if (!this.props.onReemit || this.props.medium === "nfc" || !Capacitor.isNativePlatform()) return false;
		if (this.lostSecret(index)) return false;
		return itemsFromRecords([this.props.records[index]]).items.length > 0;
	}

	/** Hands the record's contents to the QR generator through onReemit. */
	toQr(index: number): void {
		this.props.onReemit?.(this.handoffOf(index), "qr");
	}

	/** Hands the record's contents to the NFC write panel through onReemit. */
	toNfc(index: number): void {
		this.props.onReemit?.(this.handoffOf(index), "nfc");
	}

	/** The text a QR code of record `index` carries, or null when it carries none or the record cannot be decoded. */
	shareText(index: number): string | null {
		try {
			return qrTextOf([this.props.records[index]]);
		} catch {
			return null;
		}
	}

	/** True when record `index` has a text to share. */
	canShare(index: number): boolean {
		return this.shareText(index) !== null;
	}

	/**
	 * The message key saying why record `index` cannot be shared as a QR image,
	 * or null when it can: a masked read whose text still bears the mask or an
	 * emptied Wi-Fi password, or a text over one QR code's capacity.
	 */
	imageBlocked(index: number): string | null {
		const text = this.shareText(index);
		if (text === null) return null;
		if (this.props.masked && (text.includes(MASK) || hasEmptyWifiPassword(text))) return "card.share.masked";
		return utf8Length(text) > QR_MAX_BYTES ? "card.share.too_big" : null;
	}

	/** Shows the share sheet of record `index`. */
	openShare(index: number): void {
		this.state.share = { index };
	}

	/** Hides the share sheet. */
	closeShare(): void {
		this.state.share = null;
	}

	/**
	 * Shares record `index` as a QR image: after the secret question when the
	 * record holds a secret, the text is drawn as a PNG, staged in the share
	 * cache and handed to Android's chooser. The sheet closes first; a refusal
	 * other than the chooser being closed sets the record's message.
	 */
	async shareImage(index: number): Promise<void> {
		const text = this.shareText(index);
		if (text === null || this.imageBlocked(index)) return;
		this.closeShare();
		try {
			const secrets = recordSecrets([this.props.records[index]]);
			if (secrets.length > 0) {
				const { value } = await Dialog.confirm({
					title: this.t("qr.secret_title"),
					message: this.t("qr.secret_warning", { keys: secretNames(secrets, this.t("card.wifi.secret")) }),
				});
				if (!value) return;
			}
			const image = await renderQr(text);
			if (!image.ok) {
				this.say(index, this.t("card.share.too_big"), false);
				return;
			}
			const uri = await stageShareData(qrShareName(""), image.dataUrl.slice(image.dataUrl.indexOf(",") + 1));
			await Share.share({ files: [uri], title: this.t("card.share.title") });
		} catch (e) {
			this.shareFailed(index, e);
		}
	}

	/**
	 * Shares the text of record `index` through Android's chooser; the sheet
	 * closes first. A text carrying a Wi-Fi password asks first whether the
	 * password goes along (wifiForText).
	 */
	async shareAsText(index: number): Promise<void> {
		let text = this.shareText(index);
		if (text === null) return;
		this.closeShare();
		try {
			const view = this.views[index];
			if (view && asksPassword(view)) {
				const asked = await this.wifiForText(view);
				if (asked.kind === "wifi" || asked.kind === "text") text = asked.text;
			}
			await Share.share({ text, dialogTitle: this.t("card.share.title") });
		} catch (e) {
			this.shareFailed(index, e);
		}
	}

	/**
	 * The view a text leaves the app with: a view carrying a Wi-Fi password
	 * (asksPassword) asks whether to include it, naming the network of a Wi-Fi
	 * view; « Include » keeps the view, « Leave out » or a dismissed dialog
	 * gives it back without its passwords (withoutWifiPassword). Any other
	 * view comes back without a question.
	 */
	private async wifiForText(view: RecordView): Promise<RecordView> {
		if (!asksPassword(view)) return view;
		const { value } = await Dialog.confirm({
			title: this.t("card.wifi.include_title"),
			message:
				view.kind === "wifi"
					? this.t("card.wifi.include_message", { ssid: view.ssid })
					: this.t("card.wifi.include_message_text"),
			okButtonTitle: this.t("card.wifi.include_yes"),
			cancelButtonTitle: this.t("card.wifi.include_no"),
		});
		return value === true ? view : withoutWifiPassword(view);
	}

	/**
	 * wifiForText with the record marked as saving while the question is open,
	 * so a second tap does not ask again. null when the records changed
	 * meanwhile: the view no longer belongs to what is shown.
	 */
	private async askedView(index: number, view: RecordView): Promise<RecordView | null> {
		const records = this.props.records;
		this.saving.add(index);
		try {
			const asked = await this.wifiForText(view);
			return this.props.records === records ? asked : null;
		} finally {
			this.saving.delete(index);
		}
	}

	/** Says « Sharing failed » under record `index` unless the user closed the chooser. */
	private shareFailed(index: number, error: unknown): void {
		if (isShareCancelled(error)) return;
		console.warn("[card] share failed:", error);
		this.say(index, this.t("card.share.failed"), false);
	}

	/** True for a record that "Copy" copies (recordCopyText). */
	canCopy(view: RecordView): boolean {
		return recordCopyText(view) !== null;
	}

	/** Text of "Copy": a Wi-Fi network copies its password, a text its text. */
	copyLabel(view: RecordView): string {
		if (view.kind === "wifi") return this.t("card.wifi.copy_password");
		if (view.kind === "text") return this.t("nfc.record.copy_text");
		return this.t("nfc.record.copy");
	}

	/** True for a link that « Open… » offers: http, https, mailto or tel
	 *  (linkCheck), where the plugin exists. A point keeps its map button. */
	canOpenLink(view: RecordView): boolean {
		return view.kind === "uri" && cardActionsAvailable() && linkCheck(view.uri) !== null;
	}

	/**
	 * True for a Wi-Fi network that "Connect" can add, where the plugin
	 * exists: not an enterprise network, and open or with its password (a
	 * history row keeps none).
	 */
	canConnect(view: RecordView): boolean {
		return (
			view.kind === "wifi" &&
			view.connectable &&
			(view.security === "open" || !!view.password) &&
			cardActionsAvailable()
		);
	}

	/** Label of a network's security. */
	securityLabel(security: Extract<RecordView, { kind: "wifi" }>["security"]): string {
		switch (security) {
			case "sae":
				return this.t("card.wifi.sec.sae");
			case "wep":
				return this.t("card.wifi.sec.wep");
			case "open":
				return this.t("card.wifi.sec.open");
			default:
				return this.t("card.wifi.sec.wpa");
		}
	}

	/** Shows the Wi-Fi password of the record at `index` in clear, or hides it again. */
	toggleSecret(index: number): void {
		this.state.shown[index] = !this.state.shown[index];
	}

	/** Host and warnings of a link record, shown under it on every platform;
	 *  null for any other record and for a scheme the app does not open. */
	linkInfo(view: RecordView): { host: string; warnings: LinkWarning[] } | null {
		return view.kind === "uri" ? linkCheck(view.uri) : null;
	}

	/** Text of one warning of the « Open… » sheet; `host` is the one the link opens. */
	warningText(warning: LinkWarning, host: string): string {
		switch (warning) {
			case "http":
				return this.t("card.link.warn_http");
			case "userinfo":
				return this.t("card.link.warn_userinfo", { host });
			default:
				return this.t("card.link.warn_long");
		}
	}

	/** True for a contact that "Add to the phone's Contacts" hands to the
	 *  Contacts app (recordContact). */
	canAddContact(view: RecordView): boolean {
		return recordContact(view) !== null;
	}

	/** The res.partner values "Create the contact in Odoo" writes for a
	 *  contact (partnerValues), or null when it has nothing to name it. */
	partnerOf(view: RecordView): PartnerValues | null {
		const fields = recordContact(view);
		return fields ? partnerValues(fields) : null;
	}

	/** The values the confirmation of the record's contact lists (partnerLines). */
	confirmLines(view: RecordView): PartnerLine[] {
		const values = this.partnerOf(view);
		return values ? partnerLines(values) : [];
	}

	/** True for a contact that "Create the contact in Odoo" can create. */
	canCreatePartner(view: RecordView): boolean {
		return this.partnerOf(view) !== null;
	}

	/** True while the Odoo search or creation of the record at `index`
	 *  runs, and once its contact is created. */
	partnerLocked(index: number): boolean {
		const step = this.state.partners[index]?.step;
		return step === "busy" || step === "created";
	}

	/** Button text of an Odoo application: its url, database and user. */
	appLabel(app: Application): string {
		return [app.url, app.database, app.username].filter((s) => !!s).join(" · ");
	}

	/**
	 * "Create the contact in Odoo" of the record at `index`: with one Odoo
	 * application its confirmation shows at once; with several their list
	 * shows, to pick one; with none the record says so. Nothing reaches
	 * Odoo before confirmPartner. Ignored while that record's search or
	 * creation runs, and once it is created.
	 */
	async startPartner(index: number, view: RecordView): Promise<void> {
		if (this.partnerLocked(index) || !this.partnerOf(view)) return;
		const records = this.props.records;
		this.clearMessage(index);
		this.state.partners[index] = { step: "busy", apps: [], app: null, partner: null };
		let apps: Application[] = [];
		try {
			apps = await this.appService.getApps();
		} catch (e) {
			console.warn("[nfc] Odoo applications unreadable:", e);
		}
		if (this.props.records !== records) return;
		delete this.state.partners[index];
		if (apps.length === 0) this.say(index, this.t("nfc.odoo.no_app"), false);
		else if (apps.length === 1) this.state.partners[index] = { step: "confirm", apps: [], app: apps[0], partner: null };
		else this.state.partners[index] = { step: "apps", apps, app: null, partner: null };
	}

	/** Shows the confirmation for the application at `appIndex` of the
	 *  list shown under the record at `index`. */
	chooseApp(index: number, appIndex: number): void {
		const flow = this.state.partners[index];
		const app = flow?.step === "apps" ? flow.apps[appIndex] : undefined;
		if (app) this.state.partners[index] = { step: "confirm", apps: [], app, partner: null };
	}

	/** The user confirmed the values listed: searches the application they
	 *  are for, then creates the contact (findPartner). */
	async confirmPartner(index: number, view: RecordView): Promise<void> {
		const flow = this.state.partners[index];
		if (flow?.step === "confirm" && flow.app) await this.findPartner(index, view, flow.app);
	}

	/** Closes the list of applications or the confirmation; nothing is sent. */
	cancelPartner(index: number): void {
		const step = this.state.partners[index]?.step;
		if (step === "apps" || step === "confirm") delete this.state.partners[index];
	}

	/**
	 * Looks in `app` for a contact of the same email, then the same phone or
	 * mobile (partnerQueries, through searchPartners); the first found shows
	 * as an existing contact, with "Create anyway". When none is found, the
	 * contact is created (createPartner).
	 */
	async findPartner(index: number, view: RecordView, app: Application): Promise<void> {
		const values = this.partnerOf(view);
		if (!values) return;
		await this.runPartner(index, app, async (creds) => {
			for (const q of partnerQueries(values)) {
				const found = await this.syncService.searchPartners(creds, q.value, 1, q.by);
				if (found.length > 0) return { step: "existing", partner: { id: found[0].id, name: partnerLabel(found[0]) } };
			}
			return { step: "created", partner: { id: await this.syncService.createPartner(creds, values), name: values.name } };
		});
	}

	/** "Create anyway" under an existing contact: creates the record's
	 *  contact in the application searched. */
	async createAnyway(index: number, view: RecordView): Promise<void> {
		const flow = this.state.partners[index];
		const values = this.partnerOf(view);
		if (flow?.step !== "existing" || !flow.app || !values) return;
		await this.runPartner(index, flow.app, async (creds) => ({
			step: "created",
			partner: { id: await this.syncService.createPartner(creds, values), name: values.name },
		}));
	}

	/** Opens the contact found or created for the record at `index` in its
	 *  Odoo application; taps while it opens are ignored. */
	async openPartner(index: number): Promise<void> {
		const flow = this.state.partners[index];
		if (!flow?.app || !flow.partner || this.launching.has(index)) return;
		this.launching.add(index);
		try {
			await openRecordInApp({
				label: flow.partner.name,
				appUrl: flow.app.url,
				username: flow.app.username,
				password: flow.app.password,
				model: "res.partner",
				resId: flow.partner.id,
			});
		} finally {
			this.launching.delete(index);
		}
	}

	/**
	 * Runs `work` on `app` for the record at `index`, marked busy meanwhile,
	 * and shows the step it ends on. Offline, nothing is sent. An error
	 * clears the record's flow and leaves its message (partnerErrorKey);
	 * nothing is tried again until the next tap. An outcome that arrives
	 * after the records changed is not shown.
	 */
	private async runPartner(
		index: number,
		app: Application,
		work: (creds: SyncCredentials) => Promise<Pick<PartnerFlow, "step" | "partner">>,
	): Promise<void> {
		const records = this.props.records;
		this.clearMessage(index);
		this.state.partners[index] = { step: "busy", apps: [], app, partner: null };
		let outcome: Pick<PartnerFlow, "step" | "partner"> | null = null;
		let error: PartnerErrorKey | null = null;
		if (!(await networkService.isOnline().catch(() => true))) error = "offline";
		else {
			try {
				outcome = await work(SyncService.credentialsFrom(app, app.database));
			} catch (e) {
				console.warn("[nfc] Odoo contact failed:", e);
				error = partnerErrorKey(e);
			}
		}
		if (this.props.records !== records) return;
		if (!outcome) {
			delete this.state.partners[index];
			this.say(index, this.t("nfc.odoo." + (error ?? "failed")), false);
			return;
		}
		this.state.partners[index] = { step: outcome.step, apps: [], app, partner: outcome.partner };
	}

	/** Text of a point's open button: it names the label when the URI
	 *  carries it, the label being the only text the map app receives. */
	openText(view: Extract<RecordView, { kind: "geo" }>): string {
		return view.label && view.labelSent
			? this.t("nfc.geo.open_named", { name: view.label })
			: this.t("nfc.geo.open");
	}

	/** Opens the point of the record at `index` in the map app; a refusal
	 *  sets that record's message, a success clears it. */
	async openGeo(index: number, view: Extract<RecordView, { kind: "geo" }>): Promise<void> {
		this.clearMessage(index);
		const outcome = await openGeoUri(view.uri);
		if (outcome === "no_map_app") this.say(index, this.t("nfc.geo.no_map_app"), false);
		else if (outcome === "failed") this.say(index, this.t("nfc.geo.open_failed"), false);
	}

	/**
	 * Reads the Android API level once, the first time `records` show a
	 * "Connect" (canConnect), which stays disabled until the read settles; a
	 * failure leaves the level unknown.
	 */
	private async readSdk(records: WireRecord[]): Promise<void> {
		if (this.sdkAsked || !recordViews(records).some((v) => this.canConnect(v))) return;
		this.sdkAsked = true;
		this.state.sdkPending = true;
		try {
			this.androidSdk = (await Device.getInfo()).androidSDKVersion ?? null;
		} catch (e) {
			console.warn("[card] Android version unreadable:", e);
			this.androidSdk = null;
		} finally {
			this.state.sdkPending = false;
		}
	}

	/**
	 * "Connect" of the Wi-Fi network at `index`: CardActions.addWifi shows
	 * the system's confirmation from WIFI_CONFIRM_SDK on, for wpa, sae and
	 * open. Below it, with the level unknown, or for wep, addWifi opens the
	 * Wi-Fi settings instead, so a password is first copied, inside the tap
	 * as the clipboard asks, to be pasted there. The outcome sets the
	 * record's message: saved, exists, failed (a refusal of the plugin
	 * included), or settings, which says whether the password was copied; a
	 * dismissal says nothing. Taps while it runs, or while the level is
	 * read, are ignored, and an outcome that arrives after the records
	 * changed is not shown.
	 */
	async connectWifi(index: number, view: RecordView): Promise<void> {
		if (view.kind !== "wifi" || !this.canConnect(view) || this.state.sdkPending || this.launching.has(index)) return;
		const records = this.props.records;
		const password = view.password ?? "";
		const viaSettings = view.security === "wep" || this.androidSdk === null || this.androidSdk < WIFI_CONFIRM_SDK;
		this.clearMessage(index);
		this.launching.add(index);
		let copied = false;
		let outcome: WifiOutcome;
		try {
			if (viaSettings && password) {
				try {
					await navigator.clipboard.writeText(password);
					copied = true;
				} catch (e) {
					console.warn("[card] password copy refused:", e);
				}
			}
			try {
				({ outcome } = await CardActions.addWifi({ ssid: view.ssid, security: view.security, password, hidden: view.hidden }));
			} catch (e) {
				console.warn("[card] addWifi failed:", e);
				outcome = "failed";
			}
		} finally {
			this.launching.delete(index);
		}
		if (this.props.records !== records) return;
		switch (outcome) {
			case "saved":
				this.say(index, this.t("card.wifi.saved"), true);
				break;
			case "exists":
				this.say(index, this.t("card.wifi.exists"), true);
				break;
			case "settings":
				this.say(index, copied ? this.t("card.wifi.settings_copied") : this.t("card.wifi.settings_open"), true);
				break;
			case "failed":
				this.say(index, this.t("card.wifi.failed"), false);
				break;
			default:
				break;
		}
	}

	/** Shows the « Open… » sheet of the link at `index`, as linkCheck reads it. */
	openLinkSheet(index: number, view: RecordView): void {
		if (view.kind !== "uri") return;
		const checked = linkCheck(view.uri);
		if (!checked) return;
		this.clearMessage(index);
		this.state.link = { index, ...checked };
	}

	/** Closes the « Open… » sheet; nothing opens. */
	closeLink(): void {
		this.state.link = null;
	}

	/**
	 * « Open » of the sheet: closes it and hands the address it showed to
	 * CardActions.openUrl. A refusal sets the record's message, "no_app"
	 * saying that no app opens the link; an outcome that arrives after the
	 * records changed is not shown.
	 */
	async confirmLink(): Promise<void> {
		const link = this.state.link;
		if (!link || this.launching.has(link.index)) return;
		const records = this.props.records;
		this.state.link = null;
		this.launching.add(link.index);
		let error: unknown = null;
		try {
			await CardActions.openUrl({ url: link.url });
		} catch (e) {
			error = e;
		} finally {
			this.launching.delete(link.index);
		}
		if (error === null || this.props.records !== records) return;
		if ((error as { code?: unknown } | null)?.code === "no_app") {
			this.say(link.index, this.t("card.link.no_app"), false);
		} else {
			console.warn("[card] link not opened:", error);
			this.say(link.index, this.t("card.link.failed"), false);
		}
	}

	/**
	 * Adds the note card of the record at `index` to the local notes as a new
	 * note, at most once per record shown: an import in progress or done
	 * ignores further taps. Data that holds no title and no readable entry
	 * stores nothing; a storage refusal leaves the record importable. An
	 * outcome that arrives after the records changed is not shown.
	 */
	async importNote(index: number, view: Extract<RecordView, { kind: "json"; ok: true }>): Promise<void> {
		if (this.state.imported[index] || this.saving.has(index)) return;
		let card: CardNote | null = null;
		try {
			card = cardNoteFrom(JSON.parse(view.data));
		} catch {
			// Data that is not JSON reads as no note.
		}
		if (!card) {
			this.say(index, this.t("nfc.note.import_invalid"), false);
			return;
		}
		const note = noteFromCard(card, this.factories(), new Date().toISOString());
		const outcome = await this.save(index, () => this.noteService.crud.add(note));
		if (outcome === "stale") return;
		if (outcome === "failed") {
			this.say(index, this.t("nfc.note.import_failed"), false);
			return;
		}
		this.state.imported[index] = note.id;
		this.say(index, this.t("nfc.note.imported", { title: this.titleOf(note) }), true);
	}

	/**
	 * Adds the record at `index` to the local notes as a new note
	 * (recordNote), at most once per record shown, as importNote does; a
	 * storage refusal leaves "New note" available.
	 */
	async newNote(index: number, view: RecordView): Promise<void> {
		if (this.state.created[index] || this.saving.has(index)) return;
		if (recordNote(view, this.fieldLine) === null) return;
		const asked = asksPassword(view) ? await this.askedView(index, view) : view;
		if (!asked) return;
		const card = recordNote(asked, this.fieldLine);
		if (!card) return;
		this.clearMessage(index);
		const note = noteFromCard(card, this.factories(), new Date().toISOString());
		const outcome = await this.save(index, () => this.noteService.crud.add(note));
		if (outcome === "stale") return;
		if (outcome === "failed") {
			this.say(index, this.t("nfc.note.import_failed"), false);
			return;
		}
		this.state.created[index] = true;
		this.state.imported[index] = note.id;
		this.say(index, this.t("nfc.note.imported", { title: this.titleOf(note) }), true);
	}

	/** Shows the note picker under the record at `index`, or hides it when
	 *  it already shows there. */
	pickNote(index: number): void {
		this.state.picking = this.state.picking === index ? null : index;
	}

	cancelPick(): void {
		this.state.picking = null;
	}

	/**
	 * Appends the record at `index` (recordEntries) to the note `picked`, read
	 * again from the notes, then saved through the note service's editSince,
	 * which merges what a pull wrote between that read and the write and
	 * marks the note pending on its servers. A note gone meanwhile or a
	 * storage refusal says the note could not be changed. Taps while a write
	 * runs for the record are ignored.
	 */
	async appendToNote(index: number, view: RecordView, picked: Note): Promise<void> {
		this.state.picking = null;
		if (this.saving.has(index)) return;
		if (recordEntries(view, this.fieldLine).length === 0) return;
		const asked = asksPassword(view) ? await this.askedView(index, view) : view;
		if (!asked) return;
		const entries = recordEntries(asked, this.fieldLine);
		this.clearMessage(index);
		const ns = this.noteService;
		const make = this.factories();
		const now = new Date().toISOString();
		let title = picked.title ?? "";
		const outcome = await this.save(index, async () => {
			const since = await ns.getMatch(picked.id);
			const mine: Note = { ...since, entries: [...since.entries] };
			for (const e of entries) mine.entries.push(noteEntryFromCard(e, make, now));
			const { saved } = await ns.crud.editSince(since.id, mine, since);
			title = saved.title ?? "";
		});
		if (outcome === "stale") return;
		if (outcome === "failed") {
			this.say(index, this.t("nfc.record.append_failed"), false);
			return;
		}
		this.state.imported[index] = picked.id;
		this.say(index, this.t("nfc.record.appended", { title: title.trim() ? title : this.t("nfc.note.untitled") }), true);
	}

	/**
	 * Copies what the record at `index` holds (recordCopyText), then shows
	 * « Copied » (a Wi-Fi network: « Password copied ») under it for FLASH_MS; a clipboard missing or refusing shows
	 * that the copy failed. The write starts inside the tap, as the clipboard
	 * asks.
	 */
	async copyRecord(index: number, view: RecordView): Promise<void> {
		const text = recordCopyText(view);
		if (text === null) return;
		const records = this.props.records;
		let copied = true;
		try {
			await navigator.clipboard.writeText(text);
		} catch (e) {
			console.warn("[nfc] copy refused:", e);
			copied = false;
		}
		if (this.props.records !== records) return;
		if (!copied) this.showFlash(index, this.t("nfc.record.copy_failed"));
		else this.showFlash(index, view.kind === "wifi" ? this.t("card.wifi.copied") : this.t("nfc.record.copied"));
	}

	/**
	 * Hands the contact at `index` (recordContact) to the Contacts app's
	 * editor, which saves nothing until the user saves it there. A refusal
	 * sets that record's message, an opening clears it; an outcome that
	 * arrives after the records changed is not shown. Taps while the editor
	 * opens for the record are ignored, so one tap opens one editor.
	 */
	async addToContacts(index: number, view: RecordView): Promise<void> {
		const fields = recordContact(view);
		if (!fields || this.launching.has(index)) return;
		const records = this.props.records;
		this.clearMessage(index);
		this.launching.add(index);
		const outcome = await openContactInsert(fields);
		this.launching.delete(index);
		if (this.props.records !== records) return;
		if (outcome === "no_contacts_app") this.say(index, this.t("nfc.record.no_contacts_app"), false);
		else if (outcome === "failed") this.say(index, this.t("nfc.record.contacts_failed"), false);
	}

	/**
	 * « Run » of the media tag at `index`: hands its text to the player
	 * (MediaPlayerService.tagAction) and says the outcome under the record.
	 * Taps while it runs are ignored, and an outcome that arrives after the
	 * records changed is not shown.
	 */
	async runMedia(index: number, view: RecordView): Promise<void> {
		if (!this.canRunMedia || view.kind !== "media" || !view.ok || this.state.mediaRunning[index]) return;
		const records = this.props.records;
		this.state.mediaRunning[index] = true;
		delete this.state.mediaResults[index];
		let outcome: PlayOutcome;
		try {
			outcome = await this.mediaPlayer.tagAction(view.text);
		} catch (e) {
			console.warn("[media] tag action failed:", e instanceof Error ? e.name : typeof e);
			outcome = { kind: "failed", code: "failed" };
		}
		if (this.props.records !== records) return;
		delete this.state.mediaRunning[index];
		this.state.mediaResults[index] = { text: tagOutcomeText(outcome), ok: outcome.kind === "playing" };
	}

	/** Opens the note the record at `index` went to. */
	openNote(index: number): void {
		const id = this.state.imported[index];
		if (id) this.navigate(`/note/${encodeURIComponent(id)}`);
	}

	/** Factories of a new note and new entries, ids from the note service. */
	private factories(): NoteFactories {
		const ns = this.noteService;
		return {
			note: () => ns.getNewNote(ns.getNewId()),
			text: () => ns.entry.getNewTextEntry(),
			date: () => ns.entry.getNewDateEntry(),
			geolocation: () => ns.entry.getNewGeolocationEntry(),
		};
	}

	/**
	 * Runs `write` for the record at `index`, marked as saving meanwhile.
	 * A write that went through reloads the notes. "stale" when the records
	 * changed during the write, so its outcome belongs to records no longer
	 * shown; else "stored" or "failed".
	 */
	private async save(index: number, write: () => Promise<unknown>): Promise<SaveOutcome> {
		const records = this.props.records;
		this.saving.add(index);
		let stored = true;
		try {
			await write();
		} catch (e) {
			console.warn("[nfc] note write failed:", e);
			stored = false;
		} finally {
			this.saving.delete(index);
		}
		if (stored) this.noteService.eventBus.trigger(Events.RELOAD_NOTES);
		if (this.props.records !== records) return "stale";
		return stored ? "stored" : "failed";
	}

	private titleOf(note: Note): string {
		return note.title.trim() ? note.title : this.t("nfc.note.untitled");
	}

	private say(index: number, text: string, ok: boolean): void {
		this.state.notes[index] = text;
		if (ok) this.state.ok[index] = true;
		else delete this.state.ok[index];
	}

	private clearMessage(index: number): void {
		delete this.state.notes[index];
		delete this.state.ok[index];
	}

	private showFlash(index: number, text: string): void {
		this.clearFlash();
		this.state.flash = { index, text };
		this.flashTimer = setTimeout(() => {
			this.flashTimer = null;
			this.state.flash = null;
		}, FLASH_MS);
	}

	private clearFlash(): void {
		if (this.flashTimer !== null) clearTimeout(this.flashTimer);
		this.flashTimer = null;
		this.state.flash = null;
	}
}
