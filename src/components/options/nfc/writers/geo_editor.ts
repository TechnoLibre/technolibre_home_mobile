import { useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../../js/enhancedComponent";
import type { Note, NoteEntryGeolocationParams } from "../../../../models/note";
import { formatCoord, formatLatLon, parseCoordinate, parseGeoInput } from "../../../../services/nfc/geo";
import { getCurrentFix, POOR_ACCURACY_M } from "../../../../services/nfc/geoFix";
import { GEO_FORMATS, GEO_SOURCES } from "../../../../services/card/writers/geo";
import type { GeoDraft, GeoFormat, GeoSource } from "../../../../services/card/writers/geo";
import { NfcFillBannerComponent } from "../nfc_fill_banner_component";
import { NfcNotePickerComponent } from "../nfc_note_picker_component";

/** A geolocation entry of the picked note. */
export interface GeoNotePoint {
	text: string;
	latitude: number;
	longitude: number;
}

/** Outcome of the last GPS fix or note point, shown as the fill banner. */
export interface GeoFill {
	source: "gps" | "note";
	name: string;
	detail: string;
}

export interface GeoEditorState {
	locating: boolean;
	/** What to do after a failed GPS fix. */
	fixError: string | null;
	fill: GeoFill | null;
	/** Text of the paste field. */
	paste: string;
	pasteError: string | null;
	/** Geolocation entries of the picked note, offered when there are several. */
	notePoints: GeoNotePoint[];
	noteTitle: string;
	/** The note picker is shown. */
	picking: boolean;
	/** Texts of the latitude and longitude fields, kept as typed. */
	latText: string;
	lonText: string;
}

/** One choice of the format radio group. */
export interface GeoFormatChoice {
	id: GeoFormat;
	label: string;
	hint: string;
}

/** Numbers the editors, so two geo contents keep separate radio groups. */
let editorCount = 0;

function coordText(n: number | null): string {
	return n === null ? "" : formatCoord(n);
}

/**
 * Editor of the Point géographique writer: where the point comes from.
 * "current" takes a GPS fix and shows its accuracy, "note" picks a note
 * that holds a geolocation entry then one of its points, "manual" edits
 * latitude and longitude or reads a pasted geo:, Google Maps or
 * OpenStreetMap link. Only the sources of `GEO_SOURCES` marked available
 * are offered. The optional place name is edited below every source, then
 * the format the card takes (`GEO_FORMATS`); only `geo` writes the name,
 * and the parts preview marks it unwritten in the other formats.
 *
 * A point set from a source replaces lat/lon (accuracy only for a GPS
 * fix) and fills the label only while it is blank. The editor mutates
 * `props.draft` in place and owns only the state above; the field texts
 * live in the state so that an unparsable text ("45,") stays as typed
 * while the draft holds null.
 */
export class GeoWriterEditor extends EnhancedComponent {
	static template = xml`
    <div class="nfc-card nfc-geo-editor">
      <div class="nfc-write__segments" role="group" t-att-aria-label="t('nfc.writer.geo.label')">
        <t t-foreach="sources" t-as="source" t-key="source">
          <button type="button" class="nfc-write__segment"
                  t-att-class="{ 'nfc-write__segment--on': props.draft.source === source }"
                  t-att-aria-pressed="props.draft.source === source ? 'true' : 'false'"
                  t-on-click="() => this.setSource(source)"
                  t-esc="t('nfc.geo.source.' + source)" />
        </t>
      </div>

      <NfcFillBannerComponent t-if="state.fill and !state.picking"
                              source="bannerSource" name="state.fill.name" detail="state.fill.detail"
                              onChange.bind="changeSource" />

      <t t-if="props.draft.source === 'current'">
        <div class="nfc__actions" t-if="!state.fill">
          <button type="button" class="nfc__btn" t-att-disabled="state.locating" t-on-click="locate"
                  t-esc="state.locating ? t('nfc.geo.locating') : t('nfc.geo.locate')" />
        </div>
        <p class="nfc__note" role="status" t-if="state.locating and state.fill" t-esc="t('nfc.geo.locating')" />
        <p class="nfc__note" role="alert" t-if="state.fixError" t-esc="state.fixError" />
        <p class="nfc__message" role="status" t-if="poorAccuracy" t-esc="poorAccuracy" />
      </t>

      <t t-if="props.draft.source === 'note'">
        <NfcNotePickerComponent t-if="state.picking" filter="hasPoint"
                                onPick.bind="pickNote" onCancel.bind="cancelPick" />
        <t t-elif="!state.fill">
          <section class="nfc-wizard__section" t-if="state.notePoints.length">
            <h2 class="nfc-note-picker__title" t-esc="t('nfc.geo.note_points')" />
            <ul class="nfc-note-picker__list">
              <t t-foreach="state.notePoints" t-as="point" t-key="point_index">
                <li>
                  <button type="button" class="nfc-note-picker__note" t-on-click="() => this.usePoint(point)">
                    <span class="nfc-note-picker__name" t-esc="point.text or coordsOf(point)" />
                    <span class="nfc-note-picker__detail" t-esc="coordsOf(point)" />
                  </button>
                </li>
              </t>
            </ul>
          </section>
          <div class="nfc__actions">
            <button type="button" class="nfc__btn" t-on-click="changeSource" t-esc="t('nfc.note.pick')" />
          </div>
        </t>
      </t>

      <t t-if="props.draft.source === 'manual'">
        <div class="nfc-geo-editor__coords">
          <label class="nfc-write__label">
            <span t-esc="t('nfc.geo.lat')" />
            <input type="text" inputmode="decimal" autocomplete="off" t-att-value="state.latText"
                   t-on-input="(ev) => this.setLat(ev.target.value)" />
          </label>
          <label class="nfc-write__label">
            <span t-esc="t('nfc.geo.lon')" />
            <input type="text" inputmode="decimal" autocomplete="off" t-att-value="state.lonText"
                   t-on-input="(ev) => this.setLon(ev.target.value)" />
          </label>
        </div>
        <label class="nfc-write__label">
          <span t-esc="t('nfc.geo.paste')" />
          <input type="url" inputmode="url" autocapitalize="off" spellcheck="false"
                 t-att-value="state.paste" t-on-input="(ev) => this.setPaste(ev.target.value)" />
        </label>
        <div class="nfc__actions">
          <button type="button" class="nfc__btn" t-att-disabled="!state.paste.trim()" t-on-click="readPaste"
                  t-esc="t('nfc.geo.read_paste')" />
        </div>
        <p class="nfc__note" role="alert" t-if="state.pasteError" t-esc="state.pasteError" />
      </t>

      <t t-if="!state.picking">
        <label class="nfc-write__label">
          <span t-esc="t('nfc.geo.label')" />
          <input type="text" t-att-value="props.draft.label" t-on-input="(ev) => this.setLabel(ev.target.value)" />
        </label>

        <section class="nfc-wizard__section">
          <h2 class="nfc-wizard__question" t-esc="t('nfc.geo.format_title')" />
          <div class="nfc-formats" role="radiogroup" t-att-aria-label="t('nfc.geo.format_title')">
            <t t-foreach="formats" t-as="format" t-key="format.id">
              <label t-att-class="{ 'nfc-format': true, 'nfc-format--on': props.draft.format === format.id }">
                <input type="radio" t-att-name="radioName" t-att-value="format.id"
                       t-att-checked="props.draft.format === format.id"
                       t-on-change="() => this.setFormat(format.id)" />
                <span class="nfc-format__text">
                  <span class="nfc-format__label" t-esc="format.label" />
                  <span class="nfc-format__hint" t-esc="format.hint" />
                </span>
              </label>
            </t>
          </div>
        </section>
      </t>
    </div>
  `;

	static components = { NfcFillBannerComponent, NfcNotePickerComponent };

	static props = {
		draft: Object,
		ctx: Object,
	};

	/** The sources offered, in display order. */
	readonly sources: GeoSource[] = GEO_SOURCES.filter((s) => s.available).map((s) => s.id);

	/**
	 * Number of the GPS request whose answer is still wanted. `locate` and
	 * `setSource` bump it, so a fix that arrives after a newer request or
	 * a source change is dropped instead of replacing the point.
	 */
	private fixRequest = 0;

	/** `name` of this editor's radio buttons, unique per editor instance. */
	radioName = "";

	setup() {
		this.radioName = `nfc-geo-format-${++editorCount}`;
		this.state = useState<GeoEditorState>({
			locating: false,
			fixError: null,
			fill: null,
			paste: "",
			pasteError: null,
			notePoints: [],
			noteTitle: "",
			picking: this.props.draft.source === "note" && this.props.draft.lat === null,
			latText: coordText(this.props.draft.lat),
			lonText: coordText(this.props.draft.lon),
		});
	}

	private get draft(): GeoDraft {
		return this.props.draft;
	}

	/** The formats in display order, each with its label and hint. */
	get formats(): GeoFormatChoice[] {
		return GEO_FORMATS.map((id) => ({
			id,
			label: this.t(`nfc.geo.format.${id}`),
			hint: this.t(`nfc.geo.format.${id}_hint`),
		}));
	}

	/** Sets the format; an unknown id is refused. */
	setFormat(format: GeoFormat): void {
		if (GEO_FORMATS.includes(format)) this.draft.format = format;
	}

	/** Translated source of the fill banner, "" without a fill. */
	get bannerSource(): string {
		const fill: GeoFill | null = this.state.fill;
		if (!fill) return "";
		return fill.source === "gps" ? this.t("nfc.fill.source.gps") : this.t("nfc.fill.source.note");
	}

	/** The warning for a GPS fix wider than POOR_ACCURACY_M metres, else null. */
	get poorAccuracy(): string | null {
		const accuracy = this.draft.accuracy;
		if (accuracy === null || accuracy <= POOR_ACCURACY_M) return null;
		return this.t("nfc.geo.poor_accuracy", { m: Math.round(accuracy) });
	}

	/** Picker filter: the notes that hold at least one geolocation entry. */
	hasPoint(note: Note): boolean {
		return note.entries.some((e) => e.type === "geolocation");
	}

	coordsOf(point: GeoNotePoint): string {
		return formatLatLon(point.latitude, point.longitude);
	}

	/** Sets lat/lon and the field texts; `accuracy` is the fix radius, null otherwise. */
	private setPoint(lat: number, lon: number, accuracy: number | null): void {
		this.draft.lat = lat;
		this.draft.lon = lon;
		this.draft.accuracy = accuracy;
		this.state.latText = formatCoord(lat);
		this.state.lonText = formatCoord(lon);
	}

	/**
	 * Switches the source; an unavailable or unknown id is refused. The
	 * point is kept, so the manual source can adjust it; the banner, the
	 * errors and the note's points go. The note source opens the picker.
	 * A GPS fix still pending is abandoned: its answer is dropped.
	 */
	setSource(source: GeoSource): void {
		if (!this.sources.includes(source) || this.draft.source === source) return;
		this.draft.source = source;
		this.fixRequest++;
		this.state.locating = false;
		this.state.fill = null;
		this.state.fixError = null;
		this.state.pasteError = null;
		this.state.notePoints = [];
		this.state.picking = source === "note";
	}

	/**
	 * Takes one GPS fix. A fix fills the point with its accuracy; a failure
	 * sets `fixError` and leaves the draft and the banner as they were.
	 * An answer that is no longer wanted (see `fixRequest`) changes
	 * nothing, `locating` included.
	 */
	async locate(): Promise<void> {
		const request = ++this.fixRequest;
		this.state.locating = true;
		this.state.fixError = null;
		try {
			const fix = await getCurrentFix();
			if (request !== this.fixRequest) return;
			if (fix.ok) {
				this.setPoint(fix.lat, fix.lon, fix.accuracy);
				this.state.fill = {
					source: "gps",
					name: formatLatLon(fix.lat, fix.lon),
					detail: this.t("nfc.geo.accuracy", { m: Math.round(fix.accuracy) }),
				};
			} else {
				this.state.fixError = this.t(`nfc.geo.fix.${fix.error}`);
			}
		} finally {
			if (request === this.fixRequest) this.state.locating = false;
		}
	}

	/** Keeps the geolocation entries of `note`; with exactly one, uses it at once. */
	pickNote(note: Note): void {
		this.state.picking = false;
		this.state.fill = null;
		this.state.noteTitle = note.title?.trim() ?? "";
		this.state.notePoints = note.entries
			.filter((e) => e.type === "geolocation")
			.map((e) => {
				const p = e.params as NoteEntryGeolocationParams;
				return { text: p.text ?? "", latitude: p.latitude, longitude: p.longitude };
			});
		if (this.state.notePoints.length === 1) this.usePoint(this.state.notePoints[0]);
	}

	/** Fills the point from a note entry; a blank label takes the note's title. */
	usePoint(point: GeoNotePoint): void {
		this.setPoint(point.latitude, point.longitude, null);
		if (!this.draft.label.trim()) this.draft.label = this.state.noteTitle;
		this.state.fill = {
			source: "note",
			name: this.state.noteTitle,
			detail: formatLatLon(point.latitude, point.longitude),
		};
	}

	/** "Cancel" of the picker: back to the note source without a new note. */
	cancelPick(): void {
		this.state.picking = false;
	}

	/** Stores the typed latitude; text that is not a number leaves it null. */
	setLat(text: string): void {
		this.state.latText = text;
		this.draft.lat = parseCoordinate(text);
		this.draft.accuracy = null;
	}

	/** Stores the typed longitude; text that is not a number leaves it null. */
	setLon(text: string): void {
		this.state.lonText = text;
		this.draft.lon = parseCoordinate(text);
		this.draft.accuracy = null;
	}

	setPaste(text: string): void {
		this.state.paste = text;
	}

	/**
	 * Reads the paste field. A point fills lat/lon, and the label when the
	 * draft's is blank and the link names the place; an error sets
	 * `pasteError` and leaves the draft as it was.
	 */
	readPaste(): void {
		const result = parseGeoInput(this.state.paste);
		if (!result.ok) {
			this.state.pasteError = this.t(`nfc.geo.error.${result.error}`);
			return;
		}
		this.state.pasteError = null;
		this.setPoint(result.point.lat, result.point.lon, null);
		if (!this.draft.label.trim() && result.point.label) this.draft.label = result.point.label;
	}

	setLabel(value: string): void {
		this.draft.label = value;
	}

	/** "Change" of the banner: the current position is taken again, the note source reopens the picker. */
	async changeSource(): Promise<void> {
		if (this.draft.source === "current") await this.locate();
		else if (this.draft.source === "note") this.state.picking = true;
	}
}
