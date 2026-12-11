// ERPLibre JSON envelope carried by an NFC card: { type, version, data }.
// Pure functions only; no I/O, no platform dependency.

export interface ErplibreEnvelope {
  type: string;
  version: number;
  data: unknown;
}

export type JsonRowKind = "string" | "number" | "boolean" | "null";

export interface JsonRow {
  key: string;
  value: string;
  kind: JsonRowKind;
}

type Scalar = string | number | boolean | null;

const SECRET_KEY = /password|passwd|api_?key|apikey|token|secret/i;

/**
 * Source of the secret-word pattern, without flags: a caller builds its own
 * RegExp from it, so no `g` instance and its lastIndex are shared.
 */
export const SECRET_WORD_SOURCE = "password|passwd|api_?key|apikey|token|secret|mot de passe|mdp";
const SECRET_WORD = new RegExp(SECRET_WORD_SOURCE, "gi");

/** True when a JSON key's name looks like a secret, as findSecretKeys reports it. */
export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key);
}

/**
 * Containers ({} or []) a JSON text may nest, the outermost counted. A text
 * nested past it is refused before JSON.parse, so JSON.stringify and the
 * recursive walks below never run deeper than this many levels.
 */
export const MAX_JSON_DEPTH = 32;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * True when `text` opens more than `max` containers at once. A single loop
 * with a counter, no recursion, stopping at the first level past `max`;
 * brackets inside strings, escaped quotes included, are not counted. The
 * text need not be valid JSON: JSON.parse judges the rest.
 */
export function jsonTooDeep(text: string, max = MAX_JSON_DEPTH): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
    } else if (c === "{" || c === "[") {
      if (++depth > max) return true;
    } else if (c === "}" || c === "]") {
      depth--;
    }
  }
  return false;
}

export function wrapEnvelope(type: string, data: unknown, version = 1): ErplibreEnvelope {
  return { type, version, data };
}

// An envelope is an object with a non-empty string `type`, a finite number
// `version` and an own `data` key (whose value may be anything, even null).
// A text nested past MAX_JSON_DEPTH is invalid_json, refused before parsing.
export function parseEnvelope(
  text: string,
): { ok: true; envelope: ErplibreEnvelope } | { ok: false; error: "invalid_json" | "not_envelope" } {
  if (jsonTooDeep(text)) return { ok: false, error: "invalid_json" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "invalid_json" };
  }
  if (
    !isPlainObject(parsed) ||
    typeof parsed.type !== "string" ||
    parsed.type === "" ||
    typeof parsed.version !== "number" ||
    !Number.isFinite(parsed.version) ||
    !Object.prototype.hasOwnProperty.call(parsed, "data")
  ) {
    return { ok: false, error: "not_envelope" };
  }
  return { ok: true, envelope: { type: parsed.type, version: parsed.version, data: parsed.data } };
}

// Flat object of scalars -> editable rows; anything else (arrays, nesting)
// returns null so the caller stays in text mode.
export function rowsFromData(data: unknown): JsonRow[] | null {
  if (!isPlainObject(data)) return null;
  const rows: JsonRow[] = [];
  for (const [key, v] of Object.entries(data)) {
    if (v === null) rows.push({ key, value: "", kind: "null" });
    else if (typeof v === "string") rows.push({ key, value: v, kind: "string" });
    else if (typeof v === "number") rows.push({ key, value: String(v), kind: "number" });
    else if (typeof v === "boolean") rows.push({ key, value: String(v), kind: "boolean" });
    else return null;
  }
  return rows;
}

// Rows -> data object. Booleans accept only "true"/"false"; numbers must be
// non-blank and finite. The first offending row is reported with its key.
export function dataFromRows(
  rows: JsonRow[],
):
  | { ok: true; data: Record<string, Scalar> }
  | { ok: false; error: "empty_key" | "duplicate_key" | "bad_number" | "bad_boolean"; key: string } {
  const data: Record<string, Scalar> = {};
  for (const row of rows) {
    const { key, value, kind } = row;
    if (key === "") return { ok: false, error: "empty_key", key };
    if (Object.prototype.hasOwnProperty.call(data, key)) return { ok: false, error: "duplicate_key", key };
    if (kind === "string") data[key] = value;
    else if (kind === "null") data[key] = null;
    else if (kind === "boolean") {
      if (value !== "true" && value !== "false") return { ok: false, error: "bad_boolean", key };
      data[key] = value === "true";
    } else {
      const n = Number(value);
      if (value.trim() === "" || !Number.isFinite(n)) return { ok: false, error: "bad_number", key };
      data[key] = n;
    }
  }
  return { ok: true, data };
}

// Dotted paths of every key whose name looks like a secret, down to
// MAX_JSON_DEPTH containers; deeper ones are not entered, which bounds the
// recursion. Array elements appear by index ("list.0.apiKey").
export function findSecretKeys(data: unknown): string[] {
  const found: string[] = [];
  const walk = (node: unknown, path: string, depth: number): void => {
    if (depth >= MAX_JSON_DEPTH) return;
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, path ? `${path}.${i}` : String(i), depth + 1));
    } else if (isPlainObject(node)) {
      for (const [key, child] of Object.entries(node)) {
        const p = path ? `${path}.${key}` : key;
        if (isSecretKey(key)) found.push(p);
        walk(child, p, depth + 1);
      }
    }
  };
  walk(data, "", 0);
  return found;
}

// Secret-looking words anywhere in free text, lower-cased, each once, in
// order of first appearance.
export function findSecretWords(text: string): string[] {
  const found: string[] = [];
  for (const match of text.match(SECRET_WORD) ?? []) {
    const word = match.toLowerCase();
    if (!found.includes(word)) found.push(word);
  }
  return found;
}

// Secret-looking words in every string value of `data` held within
// MAX_JSON_DEPTH containers, as findSecretWords gives them: each once, in
// order of first appearance. Deeper containers are not entered, which bounds
// the recursion. Keys are not searched (findSecretKeys does), so a free text
// held under a fixed key, such as a note's `text`, is still seen.
export function findSecretValueWords(data: unknown): string[] {
  const found: string[] = [];
  const walk = (node: unknown, depth: number): void => {
    if (typeof node === "string") {
      for (const word of findSecretWords(node)) if (!found.includes(word)) found.push(word);
    } else if (depth >= MAX_JSON_DEPTH) {
      return;
    } else if (Array.isArray(node)) {
      node.forEach((item) => walk(item, depth + 1));
    } else if (isPlainObject(node)) {
      Object.values(node).forEach((child) => walk(child, depth + 1));
    }
  };
  walk(data, 0);
  return found;
}
