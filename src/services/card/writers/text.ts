// Plain text writer: one NDEF text record readable by any phone. Pure.

import { compose, draftsFromRecords } from "../../nfc/composer";
import type { WireRecord } from "../../nfc/ndef";
import type { WriterLogic } from "../writer";

export interface TextDraft {
  text: string;
  lang: string;
}

/** The first 40 characters of the text, shown as the part detail and title. */
function head(draft: TextDraft): string {
  return draft.text.slice(0, 40);
}

export const textWriter: WriterLogic<TextDraft> = {
  id: "text",
  labelKey: "nfc.writer.text.label",
  hintKey: "nfc.writer.text.hint",
  icon: "M5 6h14M12 6v13M9 19h6",
  tint: "#eef0f4",
  ink: "#3b4453",
  order: 30,
  available: () => true,
  newDraft: (ctx) => ({ text: "", lang: ctx.locale }),
  compose(draft) {
    const result = compose([{ kind: "text", text: draft.text, lang: draft.lang }], false);
    return result.ok ? { ok: true, records: result.records } : { ok: false, error: result.error };
  },
  parts: (draft, t) => [{ key: "text", label: t("nfc.part.text"), detail: head(draft), on: true, fixed: true }],
  setPart: () => undefined,
  title: (draft) => head(draft),
  offersOpenApp: () => true,
  reach: () => "nfc_app",
  recognize(record: WireRecord) {
    const { drafts } = draftsFromRecords([record]);
    const d = drafts[0];
    return d && d.kind === "text" ? { text: d.text, lang: d.lang } : null;
  },
};
