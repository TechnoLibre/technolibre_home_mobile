// "Copy a card" writer: the records of a card read, written as they are by
// the serial copy. The draft holds the source card's wire records, or null
// until a card with records is read. Pure.

import type { WireRecord } from "../../nfc/ndef";
import { recordViews } from "../../nfc/tagSummary";
import type { CardContent } from "../content";
import type { WriterContext, WriterLogic } from "../writer";

/** `uid` is the source card's UID, kept for display. */
export interface CopyDraft {
  records: WireRecord[] | null;
  uid: string | null;
}

/** Copies of the last card's records and UID, or null when it holds none. */
export function sourceOf(ctx: WriterContext): CopyDraft | null {
  const tag = ctx.lastTag;
  if (!tag || tag.records.length === 0) return null;
  return { records: tag.records.map((r) => ({ ...r })), uid: tag.uid || null };
}

export const copyWriter: WriterLogic<CopyDraft> = {
  id: "copy",
  labelKey: "nfc.writer.copy.label",
  hintKey: "nfc.writer.copy.hint",
  icon: "M9 4h10v10M5 8h10v12H5z",
  tint: "#fdf0e3",
  ink: "#9a4a06",
  order: 70,
  mode: "copy",
  media: ["nfc"],
  available: (ctx) => ctx.settings.copy,
  newDraft: (ctx) => sourceOf(ctx) ?? { records: null, uid: null },
  compose(draft) {
    if (!draft.records || draft.records.length === 0) return { ok: false, error: "no_records" };
    return { ok: true, contents: draft.records.map((record): CardContent => ({ kind: "ndef", record })) };
  },
  // Every record of the source card goes on the copy: one fixed part each.
  parts: (draft, t) =>
    recordViews(draft.records ?? []).map((view, index) => ({
      key: String(index),
      label: t(`nfc.kind.${view.kind}`),
      on: true,
      fixed: true,
    })),
  setPart: () => undefined,
  title: (draft, t) => t("nfc.copy.records", { count: draft.records?.length ?? 0 }),
  offersOpenApp: () => false,
  // The copy holds every record of the source verbatim, the open-app
  // marker or an AAR included, and is read like the card it copies; no
  // line describes it.
  reach: () => null,
};
