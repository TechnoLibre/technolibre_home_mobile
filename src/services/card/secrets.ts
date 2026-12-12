// Secrets removed from the records a history row stores: a Wi-Fi password
// emptied or replaced by MASK, a value after a secret word or under a secret
// JSON key replaced by MASK. Pure: no DOM, no Capacitor.

import {
  MAX_JSON_DEPTH,
  SECRET_WORD_SOURCE,
  isSecretKey,
  jsonTooDeep,
  parseEnvelope,
} from "../nfc/erplibreJson";
import { decodeRecord, fromWire, mimeRecord, textRecord, toWire, uriRecord } from "../nfc/ndef";
import type { WireRecord } from "../nfc/ndef";
import { maskWifiLines } from "./wifi";

/** What stands in for a secret value removed. */
export const MASK = "•••";

/** A secret word anywhere in a string; no `g` flag, so no lastIndex state. */
const HAS_SECRET_WORD = new RegExp(SECRET_WORD_SOURCE, "i");

/** A JSON string, escapes included: two disjoint alternatives, so a scan stays linear. */
const QUOTED = String.raw`"(?:[^"\\]|\\.)*"`;

/**
 * Longest key, quotes excluded, the quoted-key pass reads. Every `"` starts
 * a key scan, so the bound keeps a text full of escaped quotes linear.
 */
const KEY_MAX = 128;

/** A scalar value: a run without whitespace, `,`, `"`, `{`, `}`, `[`, `]`. */
const SCALAR_CHAR = /[^\s,"{}[\]]/;

/**
 * End (exclusive) of the string literal opening at `start`, a backslash
 * escaping the character after it; -1 when it does not close.
 */
function stringEnd(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === '"') return i + 1;
  }
  return -1;
}

/**
 * End (exclusive) of the bracketed value opening at `start` (`{` or `[`):
 * every `{`/`[` counts one level deeper, every `}`/`]` one shallower, and
 * string literals are skipped. The end of the text when it never closes.
 */
function bracketEnd(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const end = stringEnd(text, i);
      if (end < 0) return text.length;
      i = end - 1;
    } else if (c === "{" || c === "[") {
      depth++;
    } else if ((c === "}" || c === "]") && --depth === 0) {
      return i + 1;
    }
  }
  return text.length;
}

/** True when the value starting at `start` is a secret's value worth writing over. */
function maskable(text: string, start: number, end: number): boolean {
  return end > start && text.slice(start, end) !== `"${MASK}"`;
}

/**
 * End (exclusive) of the value under a secret key starting at `start`: a
 * string literal, a `{…}` or `[…]` up to its match, or a scalar run
 * (SCALAR_CHAR); a string or bracket that never closes runs to the end.
 */
function secretValueEnd(text: string, start: number): number {
  const c = text[start];
  if (c === '"') {
    const close = stringEnd(text, start);
    return close < 0 ? text.length : close;
  }
  if (c === "{" || c === "[") return bracketEnd(text, start);
  let end = start;
  while (end < text.length && SCALAR_CHAR.test(text[end])) end++;
  return end;
}

/** Index of the first character at or after `i` that is not whitespace. */
function skipSpace(text: string, i: number): number {
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

/**
 * First half of pass 1: every string literal is read in order, from the
 * start of the text. One followed by `:` is a key; when it holds a secret
 * word, its value (secretValueEnd) becomes `"•••"` and reading resumes
 * after it. Any other string is skipped whole, so an array element such
 * as `":"` is never taken for a key. Stops at a string that does not
 * close. Linear: every character is read once, a masked value included.
 */
function maskKeysInOrder(text: string): string {
  let out = "";
  let copied = 0;
  let i = text.indexOf('"');
  while (i >= 0) {
    const close = stringEnd(text, i);
    if (close < 0) break;
    const colon = skipSpace(text, close);
    if (text[colon] !== ":") {
      i = text.indexOf('"', close);
      continue;
    }
    const start = skipSpace(text, colon + 1);
    let next = start;
    if (HAS_SECRET_WORD.test(text.slice(i, close))) {
      const end = secretValueEnd(text, start);
      if (maskable(text, start, end)) {
        out += text.slice(copied, start) + `"${MASK}"`;
        copied = end;
      }
      next = end;
    }
    i = text.indexOf('"', next);
  }
  return out + text.slice(copied);
}

/**
 * Second half of pass 1, for a text whose quotes do not pair from its
 * start (a stray `"` in free text before a JSON part): each `"` starts a
 * key head `"key":` of at most KEY_MAX characters, and the value of a key
 * holding a secret word becomes `"•••"` (secretValueEnd). Any other key's
 * string or scalar is skipped, while its `{` or `[` is entered, so the keys
 * inside are read in turn. It only adds masks to maskKeysInOrder's result.
 *
 * Linear: a key head reads at most KEY_MAX characters, a value scanned is
 * never scanned again, and a string literal that does not close from one
 * `"` does not close from any later one, so one failed scan stands for all
 * those after it.
 */
function maskKeysAtEveryQuote(text: string): string {
  const keyHead = new RegExp(String.raw`"(?:[^"\\]|\\.){0,${KEY_MAX}}"\s*:\s*`, "g");
  let out = "";
  let copied = 0;
  let unclosedFrom = Infinity;
  let m: RegExpExecArray | null;
  while ((m = keyHead.exec(text)) !== null) {
    const secret = HAS_SECRET_WORD.test(m[0]);
    const start = m.index + m[0].length;
    const c = text[start];
    let end = start;
    if (c === '"') {
      const close = start > unclosedFrom ? -1 : stringEnd(text, start);
      if (close >= 0) {
        end = close;
      } else {
        unclosedFrom = Math.min(unclosedFrom, start);
        // Under a secret key it runs to the end; under another, reading resumes after its quote
        end = secret ? text.length : start + 1;
      }
    } else if (c === "{" || c === "[") {
      if (secret) end = bracketEnd(text, start);
    } else {
      while (end < text.length && SCALAR_CHAR.test(text[end])) end++;
    }
    if (secret && maskable(text, start, end)) {
      out += text.slice(copied, start) + `"${MASK}"`;
      copied = end;
    }
    keyHead.lastIndex = end;
  }
  return out + text.slice(copied);
}

/**
 * `text` with its secret values replaced, in two passes; `masked` is true
 * when the text changed.
 *
 * 1. Quoted key (maskKeysInOrder, then maskKeysAtEveryQuote): the value of
 *    a `"key":` whose key holds a secret word becomes `"•••"`. This reaches
 *    JSON held as text, invalid or nested too deep to parse. Known limits:
 *    a key longer than KEY_MAX characters is not read by the second half,
 *    and a value beside a `"name":"password"` member is not masked here
 *    (only the JSON walk, maskValue, does that).
 * 2. Secret word: after each secret word (findSecretWords' pattern, any
 *    case), a separator `\s*[:=]\s*`, or whitespace optionally followed by
 *    one connector (`is`, `est`) and then `:`/`=` or whitespace, is kept;
 *    the value after it, a JSON string or a run of characters other than
 *    whitespace, `&`, `;`, `,`, becomes `"•••"` or MASK.
 *
 * A fresh `g` RegExp per call: a shared `g` instance carries lastIndex
 * between calls.
 */
export function maskSecretText(text: string): { text: string; masked: boolean } {
  const wordValue = new RegExp(
    String.raw`(${SECRET_WORD_SOURCE})(\s*[:=]\s*|\s+(?:(?:is|est)(?:\s*[:=]\s*|\s+))?)(?:(${QUOTED})|[^\s&;,]+)`,
    "gi",
  );
  const out = maskKeysAtEveryQuote(maskKeysInOrder(text)).replace(
    wordValue,
    (_match: string, word: string, separator: string, quoted?: string) =>
      word + separator + (quoted === undefined ? MASK : `"${MASK}"`),
  );
  return { text: out, masked: out !== text };
}

/** Whether a JSON key holds a secret: isSecretKey for a JSON record, a secret word for JSON held as text. */
type KeyTest = (key: string) => boolean;

/** Members that name a field in a list of fields, such as `{"name":"password","value":…}`. */
const LABEL_KEYS = new Set(["name", "key", "field", "label", "id"]);

/** Members that hold the value of a field named by a LABEL_KEYS member. */
const VALUE_KEYS = new Set(["value", "val", "content", "data", "secret"]);

/** True when an object has a LABEL_KEYS member (any case) whose string holds a secret word. */
function namesSecret(node: Record<string, unknown>): boolean {
  return Object.entries(node).some(
    ([key, child]) => LABEL_KEYS.has(key.toLowerCase()) && typeof child === "string" && HAS_SECRET_WORD.test(child),
  );
}

/**
 * A parsed JSON value with every value under a key passing `secretKey`
 * replaced by MASK, and every string value passed through maskWifiLines,
 * each Wi-Fi password becoming MASK, then through maskSecretText;
 * in an object whose label member names a secret (namesSecret), its
 * VALUE_KEYS members (any case) are replaced by MASK too. `changed` is set
 * when anything differs. Containers at MAX_JSON_DEPTH and below are kept as
 * they are, which bounds the recursion. Objects are rebuilt with
 * Object.fromEntries, so a `__proto__` key stays an own key.
 */
function maskValue(node: unknown, depth: number, secretKey: KeyTest, state: { changed: boolean }): unknown {
  if (typeof node === "string") {
    const r = maskSecretText(maskWifiLines(node, MASK));
    if (r.text !== node) state.changed = true;
    return r.text;
  }
  if (depth >= MAX_JSON_DEPTH || typeof node !== "object" || node === null) return node;
  if (Array.isArray(node)) return node.map((item) => maskValue(item, depth + 1, secretKey, state));
  const labelled = namesSecret(node as Record<string, unknown>);
  return Object.fromEntries(
    Object.entries(node).map(([key, child]) => {
      if (!secretKey(key) && !(labelled && VALUE_KEYS.has(key.toLowerCase()))) {
        return [key, maskValue(child, depth + 1, secretKey, state)];
      }
      if (child !== MASK) state.changed = true;
      return [key, MASK];
    }),
  );
}

/**
 * The text of a JSON record (`asText` false) or of a text record that may
 * hold JSON (`asText` true) masked, or null when nothing changes. A JSON
 * record's envelope keeps its `type` and `version` as they are, first, and
 * has the rest (its `data`) masked, under the keys isSecretKey names. JSON
 * held as text, as recordSecrets reads it, is masked whole, under every key
 * holding a secret word. A changed JSON is written back compact. A text
 * nested past MAX_JSON_DEPTH, or one whose parse, walk or stringify
 * throws (any text that is not JSON), goes through maskSecretText.
 */
function maskJsonText(text: string, asText: boolean): string | null {
  let out: string;
  if (jsonTooDeep(text, MAX_JSON_DEPTH)) {
    out = maskSecretText(text).text;
  } else {
    try {
      const state = { changed: false };
      const parsed: unknown = JSON.parse(text);
      const secretKey: KeyTest = asText ? (key) => HAS_SECRET_WORD.test(key) : isSecretKey;
      let masked: unknown;
      if (!asText && parseEnvelope(text).ok) {
        // Spread copies own keys as data properties: a `__proto__` key stays an own key
        const { type, version, ...rest } = parsed as Record<string, unknown>;
        masked = { type, version, ...(maskValue(rest, 0, secretKey, state) as Record<string, unknown>) };
      } else {
        masked = maskValue(parsed, 0, secretKey, state);
      }
      out = state.changed ? JSON.stringify(masked) : text;
    } catch {
      out = maskSecretText(text).text;
    }
  }
  return out === text ? null : out;
}

/** Base64 payload of `text` as UTF-8. */
function payloadOf(text: string): string {
  return toWire(mimeRecord("", text)).payload;
}

/** A text that is a `WIFI:` string, the Wi-Fi writer's. */
const WIFI_TEXT = /^WIFI:/i;

/**
 * One wire record with its secrets removed, or null when nothing changes.
 * Wi-Fi passwords go through maskWifiLines, the predicate recordSecrets
 * uses. A text that is a `WIFI:` string (WIFI_TEXT) with a password has it
 * emptied, the shape the Wi-Fi writer reads back as a network to retype,
 * and nothing else changes; in any other text, a `WIFI:` line's password
 * becomes MASK, which the text editor asks to retype, and the text then
 * goes through maskJsonText as text (walked when it parses, else
 * maskSecretText). A vCard and a URI go
 * through maskWifiLines with MASK, then maskSecretText; a JSON record
 * through maskJsonText, whose string values get the same Wi-Fi masking.
 * Records of kind "other" (and AAR, open-app, empty) are not masked, as
 * recordSecrets does not look into them. A changed record keeps its TNF,
 * id, MIME type and language; a text is re-encoded as UTF-8.
 */
function maskRecord(wire: WireRecord): WireRecord | null {
  const decoded = decodeRecord(fromWire(wire));
  if (decoded.kind === "text") {
    const whole = WIFI_TEXT.test(decoded.text);
    const lines = maskWifiLines(decoded.text, whole ? "" : MASK);
    const text = whole && lines !== decoded.text ? lines : (maskJsonText(lines, true) ?? lines);
    return text === decoded.text ? null : { ...toWire(textRecord(text, decoded.lang)), id: wire.id };
  }
  if (decoded.kind === "uri") {
    const text = maskSecretText(maskWifiLines(decoded.uri, MASK)).text;
    return text === decoded.uri ? null : { ...toWire(uriRecord(text)), id: wire.id };
  }
  if (decoded.kind === "vcard") {
    const text = maskSecretText(maskWifiLines(decoded.text, MASK)).text;
    return text === decoded.text ? null : { ...wire, payload: payloadOf(text) };
  }
  if (decoded.kind === "json") {
    const text = maskJsonText(decoded.text, false);
    return text === null ? null : { ...wire, payload: payloadOf(text) };
  }
  return null;
}

/**
 * The records a history row stores: each with its secrets removed, a record
 * that does not change kept as the same wire object. `masked` is true when
 * any record changed. Never throws: a record that cannot be decoded or
 * masked is kept as it is.
 */
export function maskRecords(records: WireRecord[]): { records: WireRecord[]; masked: boolean } {
  let masked = false;
  const out = records.map((wire) => {
    let changed: WireRecord | null = null;
    try {
      changed = maskRecord(wire);
    } catch {
      changed = null;
    }
    if (changed === null) return wire;
    masked = true;
    return changed;
  });
  return { records: out, masked };
}
