// Plain text writer: one text content, an NDEF text record on a card. Pure.

import { compose } from "../../nfc/composer";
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
  media: ["nfc", "qr"],
  available: () => true,
  newDraft: (ctx) => ({ text: "", lang: ctx.locale }),
  compose(draft) {
    const result = compose([{ kind: "text", text: draft.text, lang: draft.lang }]);
    return result.ok ? { ok: true, contents: result.contents } : { ok: false, error: result.error };
  },
  parts: (draft, t) => [{ key: "text", label: t("nfc.part.text"), detail: head(draft), on: true, fixed: true }],
  setPart: () => undefined,
  title: (draft) => head(draft),
  offersOpenApp: () => true,
  // An NFC text record needs an app that shows it; any camera reads a QR code.
  reach: (_draft, medium) => (medium === "nfc" ? "nfc_app" : "anywhere"),
  recognize: (c) => (c.kind === "text" ? { text: c.text, lang: c.lang } : null),
};
