import { xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../../js/enhancedComponent";
import { dataFromRows, rowsFromData } from "../../../../services/nfc/erplibreJson";
import type { JsonRow, JsonRowKind } from "../../../../services/nfc/erplibreJson";
import type { JsonDraft } from "../../../../services/card/writers/json";

const ROW_KINDS: JsonRowKind[] = ["string", "number", "boolean", "null"];

function parseJson(text: string): { ok: true; data: unknown } | { ok: false } {
	try {
		return { ok: true, data: JSON.parse(text) };
	} catch {
		return { ok: false };
	}
}

/**
 * Editor of the Données ERPLibre writer: the envelope type, then the data
 * as key/value rows (form mode) or as raw JSON (text mode). In form mode,
 * valid rows rewrite `dataText`; the first invalid row is stored as
 * `draft.rowError` and leaves `dataText` on the last valid data. It mutates
 * `props.draft` in place and holds no state of its own.
 */
export class JsonWriterEditor extends EnhancedComponent {
	static template = xml`
    <div class="nfc-card nfc-json-editor">
      <label class="nfc-write__label">
        <span t-esc="t('nfc.json.type')" />
        <input type="text" autocapitalize="off" spellcheck="false" t-att-value="props.draft.type"
               t-on-input="(ev) => this.setJsonType(ev.target.value)" />
      </label>
      <div class="nfc-write__segments" role="group">
        <button type="button" class="nfc-write__segment"
                t-att-class="{ 'nfc-write__segment--on': props.draft.mode === 'form' }"
                t-att-aria-pressed="props.draft.mode === 'form' ? 'true' : 'false'"
                t-att-disabled="jsonFormState() !== 'ok'"
                t-on-click="() => this.setJsonMode('form')"
                t-esc="t('nfc.json.form')" />
        <button type="button" class="nfc-write__segment"
                t-att-class="{ 'nfc-write__segment--on': props.draft.mode === 'text' }"
                t-att-aria-pressed="props.draft.mode === 'text' ? 'true' : 'false'"
                t-att-disabled="!!props.draft.rowError"
                t-on-click="() => this.setJsonMode('text')"
                t-esc="t('nfc.json.text')" />
      </div>
      <p class="nfc__note" t-if="props.draft.mode === 'text' and jsonFormState() === 'nested'"
         t-esc="t('nfc.json.nested')" />

      <t t-if="props.draft.mode === 'form'">
        <t t-foreach="props.draft.rows" t-as="row" t-key="row_index">
          <div class="nfc-write__row">
            <input type="text" t-att-value="row.key" t-att-placeholder="t('nfc.json.key')"
                   t-on-input="(ev) => this.setRow(row_index, 'key', ev.target.value)" />
            <select t-on-change="(ev) => this.setRow(row_index, 'kind', ev.target.value)">
              <t t-foreach="rowKinds" t-as="rowKind" t-key="rowKind">
                <option t-att-value="rowKind" t-att-selected="row.kind === rowKind"
                        t-esc="t('nfc.json.kind.' + rowKind)" />
              </t>
            </select>
            <input type="text" t-att-value="row.value" t-att-placeholder="t('nfc.json.value')"
                   t-att-disabled="row.kind === 'null'"
                   t-on-input="(ev) => this.setRow(row_index, 'value', ev.target.value)" />
            <button type="button" class="nfc__icon-btn" t-att-aria-label="t('nfc.json.remove_row')"
                    t-on-click="() => this.removeRow(row_index)">✕</button>
          </div>
        </t>
        <p class="nfc-records__error" t-if="rowErrorText" t-esc="rowErrorText" />
        <div class="nfc__actions">
          <button type="button" class="nfc__btn" t-on-click="addRow" t-esc="t('nfc.json.add_row')" />
        </div>
      </t>
      <textarea t-else="" class="nfc-write__code" rows="8" t-att-value="props.draft.dataText"
                t-on-input="(ev) => this.setJsonText(ev.target.value)" />
    </div>
  `;

	static props = {
		draft: Object,
		ctx: Object,
	};

	readonly rowKinds = ROW_KINDS;

	private get draft(): JsonDraft {
		return this.props.draft;
	}

	/** Message of the first invalid row, or "" while every row is valid. */
	get rowErrorText(): string {
		const rowError = this.draft.rowError;
		return rowError ? this.t(`nfc.json.row_error.${rowError.error}`, { key: rowError.key }) : "";
	}

	/** "ok" when the data text is a flat object of scalars, "nested" when it
	 *  parses but cannot become rows, "invalid" when it does not parse. */
	jsonFormState(): "ok" | "nested" | "invalid" {
		const parsed = parseJson(this.draft.dataText);
		if (!parsed.ok) return "invalid";
		return rowsFromData(parsed.data) ? "ok" : "nested";
	}

	setJsonType(value: string): void {
		this.draft.type = value;
	}

	setJsonText(value: string): void {
		this.draft.dataText = value;
	}

	/** Form mode needs a flat object; text mode needs valid rows. A refused
	 *  switch leaves the mode as it is. */
	setJsonMode(mode: JsonDraft["mode"]): void {
		const draft = this.draft;
		if (draft.mode === mode) return;
		if (mode === "text") {
			if (!draft.rowError) draft.mode = "text";
			return;
		}
		const parsed = parseJson(draft.dataText);
		const rows = parsed.ok ? rowsFromData(parsed.data) : null;
		if (!rows) return;
		draft.rows = rows;
		draft.rowError = null;
		draft.mode = "form";
	}

	addRow(): void {
		this.draft.rows.push({ key: "", value: "", kind: "string" });
		this.syncRows();
	}

	removeRow(row: number): void {
		this.draft.rows.splice(row, 1);
		this.syncRows();
	}

	setRow(row: number, prop: keyof JsonRow, value: string): void {
		const target = this.draft.rows[row];
		if (prop === "kind") target.kind = value as JsonRowKind;
		else target[prop] = value;
		this.syncRows();
	}

	/** Valid rows rewrite the data text (two-space JSON); the first invalid
	 *  row sets rowError and leaves the data text as it was. */
	private syncRows(): void {
		const result = dataFromRows(this.draft.rows);
		if (result.ok) {
			this.draft.dataText = JSON.stringify(result.data, null, 2);
			this.draft.rowError = null;
		} else {
			this.draft.rowError = { error: result.error, key: result.key };
		}
	}
}
