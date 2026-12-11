// Write-editor drafts -> card contents, NDEF records -> drafts. Pure: no
// DOM, no Capacitor.

import {
  MAX_JSON_DEPTH,
  findSecretKeys,
  findSecretValueWords,
  findSecretWords,
  jsonTooDeep,
  parseEnvelope,
  wrapEnvelope,
} from "./erplibreJson";
import type { CardContent } from "../card/content";
import { hasWifiPassword } from "../card/wifi";
import { decodeRecord, fromWire, opensApp } from "./ndef";
import type { WireRecord } from "./ndef";
import { VCARD_FIELD_ORDER, buildVCard, parseVCard } from "./vcard";
import type { VCardFieldKey, VCardFields } from "./vcard";

/** The secret recordSecrets names for a Wi-Fi password. */
export const WIFI_PASSWORD_MARKER = "WIFI:P";

export type ContentDraft =
  | { kind: "vcard"; fields: VCardFields; include: VCardFieldKey[] }
  | { kind: "text"; text: string; lang: string }
  | { kind: "json"; type: string; dataText: string };

export type ComposeError = "empty" | "invalid_json" | "missing_type" | "missing_fn";

export type ComposeResult =
  | { ok: true; contents: CardContent[]; secrets: string[] }
  | { ok: false; error: ComposeError; index: number };

/** Keys holding a non-empty value, `fn` excepted, in VCARD_FIELD_ORDER. */
export function presentKeys(fields: VCardFields): VCardFieldKey[] {
  return VCARD_FIELD_ORDER.filter((key) => key !== "fn" && !!fields[key]);
}

/**
 * Drafts -> contents, in draft order. The first invalid draft refuses the
 * whole message with its index: no drafts or a blank text is `empty`
 * (index -1 for no drafts). A vCard content holds the vCard text; JSON data
 * is wrapped in a compact envelope of version 1; `secrets` lists the
 * secret-looking keys of every JSON draft, each once.
 */
export function compose(drafts: ContentDraft[]): ComposeResult {
  if (drafts.length === 0) return { ok: false, error: "empty", index: -1 };
  const contents: CardContent[] = [];
  const secrets = new Set<string>();
  for (let index = 0; index < drafts.length; index++) {
    const draft = drafts[index];
    if (draft.kind === "vcard") {
      if (!(draft.fields.fn || "").trim()) return { ok: false, error: "missing_fn", index };
      contents.push({ kind: "vcard", text: buildVCard(draft.fields, new Set(draft.include)) });
    } else if (draft.kind === "text") {
      if (!draft.text.trim()) return { ok: false, error: "empty", index };
      contents.push({ kind: "text", text: draft.text, lang: draft.lang });
    } else {
      if (!draft.type.trim()) return { ok: false, error: "missing_type", index };
      // The envelope adds one level: data nested past MAX_JSON_DEPTH - 1
      // would make a card that parseEnvelope refuses.
      if (jsonTooDeep(draft.dataText, MAX_JSON_DEPTH - 1)) return { ok: false, error: "invalid_json", index };
      let data: unknown;
      try {
        data = JSON.parse(draft.dataText);
      } catch {
        return { ok: false, error: "invalid_json", index };
      }
      for (const key of findSecretKeys(data)) secrets.add(key);
      contents.push({ kind: "json", text: JSON.stringify(wrapEnvelope(draft.type, data)) });
    }
  }
  return { ok: true, contents, secrets: [...secrets] };
}

/**
 * The draft of an ERPLibre JSON text: the envelope's type and its data
 * pretty-printed with two spaces, or, for a text without an envelope, the
 * raw text with an empty type.
 */
export function jsonDraftOf(text: string): Extract<ContentDraft, { kind: "json" }> {
  const parsed = parseEnvelope(text);
  return parsed.ok
    ? { kind: "json", type: parsed.envelope.type, dataText: JSON.stringify(parsed.envelope.data, null, 2) }
    : { kind: "json", type: "", dataText: text };
}

/**
 * Records -> drafts, the inverse of compose() for templates and history.
 * A vCard includes its present keys; JSON data comes back pretty-printed
 * with two spaces, and a JSON record without an envelope comes back as its
 * raw text with an empty type. The open-app marker, or an older card's AAR
 * naming this app, sets `openApp`; any other record (URI, empty, foreign
 * AAR, unknown) is skipped.
 */
export function draftsFromRecords(records: WireRecord[]): {
  drafts: ContentDraft[];
  openApp: boolean;
} {
  const drafts: ContentDraft[] = [];
  let openApp = false;
  for (const wire of records) {
    const decoded = decodeRecord(fromWire(wire));
    if (decoded.kind === "vcard") {
      const fields = parseVCard(decoded.text);
      drafts.push({ kind: "vcard", fields, include: presentKeys(fields) });
    } else if (decoded.kind === "text") {
      drafts.push({ kind: "text", text: decoded.text, lang: decoded.lang });
    } else if (decoded.kind === "json") {
      drafts.push(jsonDraftOf(decoded.text));
    } else if (opensApp(decoded)) {
      openApp = true;
    }
  }
  return { drafts, openApp };
}

/**
 * Secrets the records seem to carry, each once, in record order: the
 * secret-looking keys and the secret-looking words of the string values of
 * ERPLibre JSON records, such as the free text of a note envelope, and the
 * secret-looking words of text records, vCards and URIs, and the marker
 * `WIFI:P` for a text record whose `WIFI:` text has a non-empty `P` field
 * (hasWifiPassword). The data of an
 * envelope is searched; a JSON record without an envelope is searched
 * whole, and invalid JSON contributes nothing. Used before any message is
 * written or saved.
 */
export function recordSecrets(records: WireRecord[]): string[] {
  const secrets = new Set<string>();
  for (const wire of records) {
    const decoded = decodeRecord(fromWire(wire));
    if (decoded.kind === "text" || decoded.kind === "vcard") {
      for (const word of findSecretWords(decoded.text)) secrets.add(word);
      if (decoded.kind === "text" && hasWifiPassword(decoded.text)) secrets.add(WIFI_PASSWORD_MARKER);
      continue;
    }
    if (decoded.kind === "uri") {
      for (const word of findSecretWords(decoded.uri)) secrets.add(word);
      continue;
    }
    if (decoded.kind !== "json") continue;
    const parsed = parseEnvelope(decoded.text);
    let data: unknown;
    if (parsed.ok) {
      data = parsed.envelope.data;
    } else {
      try {
        data = JSON.parse(decoded.text);
      } catch {
        continue;
      }
    }
    for (const key of findSecretKeys(data)) secrets.add(key);
    for (const word of findSecretValueWords(data)) secrets.add(word);
  }
  return [...secrets];
}
