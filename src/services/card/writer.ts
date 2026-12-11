// Contract of an NFC content writer: a pure logic object (draft factory,
// composition into NDEF records, parts shown in the preview, recognition of
// its own records) joined to an Owl editor component. Types only.

import type { Application } from "../../models/application";
import type { NfcWireTag } from "../../plugins/nfcPlugin";
import type { ComposeError } from "../nfc/composer";
import type { NdefRecord, WireRecord } from "../nfc/ndef";
import type { NfcSettings } from "../nfc/nfcSettings";

/** The i18n lookup handed to pure code that builds labels. */
export type Translate = (key: string, params?: Record<string, unknown>) => string;

/** What a writer may read about the app when it is listed or starts a draft. */
export interface WriterContext {
  settings: NfcSettings;
  apps: Application[];
  lastTag: NfcWireTag | null;
  locale: "fr" | "en";
}

/**
 * One line of the "what goes on the card" preview. `fixed`: always on,
 * shown without a checkbox. `disabledReason`: never on, checkbox disabled,
 * the reason shown as the detail. `editable`: `value` is edited inline.
 */
export interface WriterPart {
  key: string;
  label: string;
  detail?: string;
  on: boolean;
  fixed?: boolean;
  disabledReason?: string;
  value?: string;
  editable?: boolean;
}

/** Shown through the i18n key `nfc.write.error.<code>` with `{ n }`. */
export type WriterError =
  | ComposeError
  | "invalid_rows"
  | "bad_url"
  | "missing_point"
  | "out_of_range"
  | "no_note"
  | "not_synced"
  | "no_records";

/**
 * Which phones other than the writer's read a content alone on a card,
 * Android picking the app from its record: `anywhere` reaches a built-in
 * app (Contacts, the browser), `nfc_app` needs an app that shows any NFC
 * record, `erplibre` needs ERPLibre.
 */
export type WriterReach = "anywhere" | "nfc_app" | "erplibre";

export type WriterCompose = { ok: true; records: NdefRecord[] } | { ok: false; error: WriterError };

/**
 * The pure half of a writer. A draft `D` is plain JSON data (no class
 * instance, no function): the write screen clones it with JSON to measure
 * parts. `icon` is the `d` of a 24×24 stroke path; `tint` and `ink` colour
 * its tile. `mode "copy"` marks a writer that copies a whole card rather
 * than adding a content. `recognize` turns one of its own records back into
 * a draft, or returns null for any other record. `reach` is null when the
 * draft's records are not the writer's own kind and say nothing fixed.
 */
export interface WriterLogic<D> {
  id: string;
  labelKey: string;
  hintKey: string;
  icon: string;
  tint: string;
  ink: string;
  order: number;
  mode?: "write" | "copy";
  available(ctx: WriterContext): boolean;
  newDraft(ctx: WriterContext): D;
  compose(draft: D): WriterCompose;
  parts(draft: D, t: Translate): WriterPart[];
  setPart(draft: D, key: string, on: boolean): void;
  setPartValue?(draft: D, key: string, value: string): void;
  title(draft: D, t: Translate): string;
  offersOpenApp(draft: D): boolean;
  reach(draft: D): WriterReach | null;
  wantsFirst?(draft: D): boolean;
  recognize?(record: WireRecord): D | null;
}

/** A registered writer: its logic plus its editor (an Owl component class, or null). */
export interface NfcWriter<D = any> extends WriterLogic<D> {
  editor: unknown;
}
