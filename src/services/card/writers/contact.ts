// Contact writer: one vCard whose fields are the preview parts. Pure.

import { compose, draftsFromRecords, presentKeys } from "../../nfc/composer";
import type { WireRecord } from "../../nfc/ndef";
import { VCARD_FIELD_ORDER } from "../../nfc/vcard";
import type { VCardFieldKey, VCardFields } from "../../nfc/vcard";
import type { WriterLogic } from "../writer";

export interface ContactDraft {
  fields: VCardFields;
  include: VCardFieldKey[];
  /** Set on a draft filled from a shared vCard before its editor exists:
   *  how many contacts the share held and whether it was cut at 64 KiB.
   *  The editor shows it as its fill banner and removes it. */
  shared?: { contacts: number; truncated: boolean };
}

/** A draft of a shared contact: every present field included, `shared` set. */
export function draftFromShare(fields: VCardFields, contacts: number, truncated: boolean): ContactDraft {
  return { fields, include: presentKeys(fields), shared: { contacts, truncated } };
}

export const contactWriter: WriterLogic<ContactDraft> = {
  id: "contact",
  labelKey: "nfc.writer.contact.label",
  hintKey: "nfc.writer.contact.hint",
  icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5",
  tint: "#e8eefb",
  ink: "#1d4fc4",
  order: 10,
  available: () => true,
  newDraft: () => ({ fields: { fn: "" }, include: [] }),
  // Same result as the legacy composer: the vCard needs a non-blank name.
  compose(draft) {
    const result = compose([{ kind: "vcard", fields: draft.fields, include: draft.include }], false);
    return result.ok ? { ok: true, records: result.records } : { ok: false, error: result.error };
  },
  // One part per vCard field in VCARD_FIELD_ORDER; the name is always on.
  parts(draft, t) {
    return VCARD_FIELD_ORDER.map((key) => ({
      key,
      label: t(`nfc.field.${key}`),
      on: key === "fn" || draft.include.includes(key),
      fixed: key === "fn",
      editable: true,
      value: draft.fields[key] || "",
    }));
  },
  // `include` is rebuilt from VCARD_FIELD_ORDER so its order never drifts.
  setPart(draft, key, on) {
    if (key === "fn") return;
    const keys = new Set(draft.include);
    if (on) keys.add(key as VCardFieldKey);
    else keys.delete(key as VCardFieldKey);
    draft.include = VCARD_FIELD_ORDER.filter((k) => keys.has(k));
  },
  setPartValue(draft, key, value) {
    draft.fields[key as VCardFieldKey] = value;
  },
  title: (draft) => draft.fields.fn || "",
  offersOpenApp: () => true,
  reach: () => "anywhere",
  recognize(record: WireRecord) {
    const { drafts } = draftsFromRecords([record]);
    const d = drafts[0];
    return d && d.kind === "vcard" ? { fields: d.fields, include: presentKeys(d.fields) } : null;
  },
};
