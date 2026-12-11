// ERPLibre data writer: a typed JSON envelope that opens the app on touch.
// The draft carries both the text and the form rows; the editor keeps
// `dataText` in step with the rows and sets `rowError` when a row is invalid. Pure.

import { compose, draftsFromRecords } from "../../nfc/composer";
import { rowsFromData } from "../../nfc/erplibreJson";
import type { JsonRow } from "../../nfc/erplibreJson";
import type { WireRecord } from "../../nfc/ndef";
import type { WriterLogic } from "../writer";

export interface JsonDraft {
  type: string;
  dataText: string;
  mode: "form" | "text";
  rows: JsonRow[];
  rowError: { error: string; key: string } | null;
}

export const jsonWriter: WriterLogic<JsonDraft> = {
  id: "json",
  labelKey: "nfc.writer.json.label",
  hintKey: "nfc.writer.json.hint",
  icon: "M8 4c-2 0-2 2-2 4s-1 4-2 4c1 0 2 2 2 4s0 4 2 4M16 4c2 0 2 2 2 4s1 4 2 4c-1 0-2 2-2 4s0 4-2 4",
  tint: "#e5f3f6",
  ink: "#0d6476",
  order: 50,
  available: () => true,
  newDraft: () => ({ type: "", dataText: "{}", mode: "form", rows: [], rowError: null }),
  compose(draft) {
    if (draft.rowError) return { ok: false, error: "invalid_rows" };
    const result = compose([{ kind: "json", type: draft.type, dataText: draft.dataText }], false);
    return result.ok ? { ok: true, records: result.records } : { ok: false, error: result.error };
  },
  parts: (draft, t) => [{ key: "data", label: t("nfc.part.data"), detail: draft.type, on: true, fixed: true }],
  setPart: () => undefined,
  title: (draft) => draft.type,
  offersOpenApp: () => true,
  reach: () => "erplibre",
  wantsFirst: () => true,
  // A flat object opens in form mode; anything else stays in text mode.
  // Records whose envelope type is `note` belong to the note writer.
  recognize(record: WireRecord) {
    const { drafts } = draftsFromRecords([record]);
    const d = drafts[0];
    if (!d || d.kind !== "json" || d.type === "note") return null;
    let rows: JsonRow[] | null = null;
    try {
      rows = rowsFromData(JSON.parse(d.dataText));
    } catch {
      rows = null;
    }
    return {
      type: d.type,
      dataText: d.dataText,
      mode: rows ? "form" : "text",
      rows: rows ?? [],
      rowError: null,
    };
  },
};
