// The one list of card content writers. The write screen reads it and names
// no writer itself. Pure: a module-level map, no DOM, no Capacitor.

import { decodeRecord, fromWire, messageSize, opensApp } from "../nfc/ndef";
import type { WireRecord } from "../nfc/ndef";
import type { CardContent, Medium } from "./content";
import { contentOfRecord, toNdef } from "./nfcEncode";
import { utf8Length } from "./qrCapacity";
import { toQrText } from "./qrEncode";
import type { NfcWriter, WriterContext, WriterLogic } from "./writer";

const writers = new Map<string, NfcWriter>();

/** Adds a writer; a writer already registered under the same id is replaced. */
export function registerWriter(w: NfcWriter): void {
  writers.set(w.id, w);
}

export function unregisterWriter(id: string): void {
  writers.delete(id);
}

export function getWriter(id: string): NfcWriter | undefined {
  return writers.get(id);
}

/** Every registered writer by `order`, then by `id` when orders are equal. */
function byOrder(): NfcWriter[] {
  return [...writers.values()].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The writers available in `ctx` and offered on its medium, by `order` then `id`. */
export function listWriters(ctx: WriterContext): NfcWriter[] {
  return byOrder().filter((w) => w.media.includes(ctx.medium) && w.available(ctx));
}

/**
 * Records -> write items, for templates and the history. Each record, as its
 * card content (contentOfRecord), goes to the first registered writer, by
 * order, whose `recognize` returns a draft, whether or not that writer is
 * available or offered on any medium. The open-app marker and AAR
 * records stay here: the marker, or an older card's AAR naming this app,
 * sets `openApp`; a foreign AAR is skipped like any record no writer
 * recognizes.
 */
export function itemsFromRecords(records: WireRecord[]): {
  items: { writerId: string; draft: unknown }[];
  openApp: boolean;
} {
  const items: { writerId: string; draft: unknown }[] = [];
  let openApp = false;
  const ordered = byOrder();
  for (const record of records) {
    const decoded = decodeRecord(fromWire(record));
    if (decoded.kind === "open_app" || decoded.kind === "aar") {
      if (opensApp(decoded)) openApp = true;
      continue;
    }
    const content = contentOfRecord(record);
    for (const w of ordered) {
      const draft = w.recognize?.(content);
      if (draft !== null && draft !== undefined) {
        items.push({ writerId: w.id, draft });
        break;
      }
    }
  }
  return { items, openApp };
}

/** UTF-8 bytes of the QR text of `contents`, null when they make no QR text. */
function qrSize(contents: CardContent[]): number | null {
  const qr = toQrText(contents);
  return qr.ok ? utf8Length(qr.text) : null;
}

/**
 * Bytes a part adds on `medium`: the size composed with the part on minus
 * the size with it off, in NFC the NDEF message of the contents, in QR the
 * UTF-8 length of their QR text. Both are measured on JSON clones, so
 * `draft` is left untouched. Null when either version does not compose, or
 * in QR when either makes no QR text.
 */
export function measurePart(w: WriterLogic<any>, draft: unknown, key: string, medium: Medium): number | null {
  const withPart = JSON.parse(JSON.stringify(draft));
  const withoutPart = JSON.parse(JSON.stringify(draft));
  w.setPart(withPart, key, true);
  w.setPart(withoutPart, key, false);
  const on = w.compose(withPart);
  const off = w.compose(withoutPart);
  if (!on.ok || !off.ok) return null;
  if (medium === "nfc") return messageSize(on.contents.map(toNdef)) - messageSize(off.contents.map(toNdef));
  const sizeOn = qrSize(on.contents);
  const sizeOff = qrSize(off.contents);
  return sizeOn === null || sizeOff === null ? null : sizeOn - sizeOff;
}
