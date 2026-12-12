// Wi-Fi network <-> `WIFI:` string, the format phone cameras read from a QR
// code. Pure: no DOM, no Capacitor.

import type { WifiConfig } from "./content";

const PREFIX = /^WIFI:/i;

/** A value made only of hex digits, of even length, which readers may decode as hex. */
const EVEN_HEX = /^(?:[0-9a-f]{2})+$/i;

/** `\` `;` `,` `:` `"` each behind a backslash: one pass, so a backslash added is never escaped again. */
function escapeValue(value: string): string {
  if (EVEN_HEX.test(value)) return `"${value}"`;
  return value.replace(/[\\;,:"]/g, "\\$&");
}

const TYPE_OF: Record<WifiConfig["security"], string> = { wpa: "WPA", sae: "SAE", wep: "WEP", open: "nopass" };

/**
 * The `WIFI:` string of a network: `T`, `S`, `P`, `H`, then `;;`. An open
 * network is `T:nopass` and has no `P`. `S` and `P` are escaped, or quoted
 * unescaped when they are even-length hex.
 */
export function wifiString(w: WifiConfig): string {
  const fields = [`T:${TYPE_OF[w.security]}`, `S:${escapeValue(w.ssid)}`];
  if (w.security !== "open") fields.push(`P:${escapeValue(w.password)}`);
  fields.push(`H:${w.hidden ? "true" : "false"}`);
  return `WIFI:${fields.join(";")};;`;
}

interface Piece {
  /** Indexes of the piece in the whole text, end excluded (at its `;` or the text's end). */
  start: number;
  end: number;
  /** Index of its first unescaped `:`, -1 when it has none. */
  colon: number;
}

interface Field {
  /** The key, upper-cased. */
  key: string;
  /** Indexes of the raw value in the whole text, end excluded. */
  start: number;
  end: number;
}

/**
 * The pieces of a `WIFI:` text after its prefix, split on unescaped `;`, in
 * text order, the empty ones included; the last piece runs to the end of
 * the text. A backslash escapes the character after it, and a backslash
 * that ends the text stands for itself. Null without the prefix.
 */
function piecesOf(text: string): Piece[] | null {
  if (!PREFIX.test(text)) return null;
  const pieces: Piece[] = [];
  let start = 5;
  let colon = -1;
  for (let i = start; i <= text.length; i++) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length) {
      i++;
    } else if (c === ":" && colon < 0) {
      colon = i;
    } else if (c === ";" || i === text.length) {
      pieces.push({ start, end: i, colon });
      start = i + 1;
      colon = -1;
    }
  }
  return pieces;
}

/** Upper-cased key of a piece holding a `:`, null for a piece without one. */
function keyOf(text: string, p: Piece): string | null {
  return p.colon < 0 ? null : text.slice(p.start, p.colon).toUpperCase();
}

/**
 * The fields of a `WIFI:` text: its pieces holding a `:`, in text order; a
 * piece without `:` (such as the empty one `;;` ends with) is no field.
 * Null without the prefix.
 */
function fieldsOf(text: string): Field[] | null {
  const pieces = piecesOf(text);
  if (!pieces) return null;
  const fields: Field[] = [];
  for (const p of pieces) {
    const key = keyOf(text, p);
    if (key !== null) fields.push({ key, start: p.colon + 1, end: p.end });
  }
  return fields;
}

/** The keys the `WIFI:` format defines; maskWifi stops a password at the next one. */
const KNOWN_KEYS = new Set(["T", "S", "P", "H", "E", "A", "I", "PH2"]);

/**
 * A raw value read: surrounding quotes removed when neither is escaped,
 * then each backslash escape replaced by the character it escapes.
 */
function readValue(raw: string): string {
  const chars: { c: string; escaped: boolean }[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "\\" && i + 1 < raw.length) chars.push({ c: raw[++i], escaped: true });
    else chars.push({ c: raw[i], escaped: false });
  }
  const first = chars[0];
  const last = chars[chars.length - 1];
  if (chars.length >= 2 && first.c === '"' && !first.escaped && last.c === '"' && !last.escaped) {
    chars.shift();
    chars.pop();
  }
  return chars.map((x) => x.c).join("");
}

export interface ParsedWifi {
  config: WifiConfig;
  /** False for an enterprise network (`T:WPA2-EAP`, an `E` or `PH2` field) or an unknown `T`. */
  connectable: boolean;
}

const SECURITY_OF: Record<string, WifiConfig["security"]> = {
  WPA: "wpa",
  WPA2: "wpa",
  SAE: "sae",
  WPA3: "sae",
  WEP: "wep",
  NOPASS: "open",
};

/**
 * The network of a `WIFI:` text. Fields come in any order, keys and the `T`
 * value in any case; unknown fields are ignored, and the first of two
 * fields with the same key counts. Without `T`, a non-empty `P` means WPA
 * and none an open network. `password` is the `P` read, whatever `T` says.
 * A network not connectable has `security` `wpa`. Null without the prefix
 * or with an empty or absent `S`.
 */
export function parseWifi(text: string): ParsedWifi | null {
  const fields = fieldsOf(text);
  if (!fields) return null;
  const values = new Map<string, string>();
  for (const f of fields) if (!values.has(f.key)) values.set(f.key, readValue(text.slice(f.start, f.end)));
  const ssid = values.get("S") ?? "";
  if (!ssid) return null;
  const password = values.get("P") ?? "";
  const type = (values.get("T") ?? "").toUpperCase();
  let security: WifiConfig["security"] | undefined = type ? SECURITY_OF[type] : password ? "wpa" : "open";
  const connectable = security !== undefined && !values.has("E") && !values.has("PH2");
  if (!connectable) security = "wpa";
  const hidden = (values.get("H") ?? "").toLowerCase() === "true";
  return { config: { ssid, security: security as WifiConfig["security"], password, hidden }, connectable };
}

/**
 * `text` with the value of every non-empty `P` field replaced in place by
 * `filler`, emptied by default, every other character of a well-formed
 * string kept. A password holding an unescaped `;` is cut into several
 * pieces: the replaced span runs from the `P` value to the `;` before the
 * next piece that is empty or whose key the format defines (KNOWN_KEYS),
 * else to the end of the text, so the pieces in between go with it. An
 * empty `P` stays empty. A text without the `WIFI:` prefix comes back
 * unchanged.
 */
export function maskWifi(text: string, filler = ""): string {
  const pieces = piecesOf(text);
  if (!pieces) return text;
  let out = "";
  let from = 0;
  for (let i = 0; i < pieces.length; i++) {
    if (keyOf(text, pieces[i]) !== "P") continue;
    let next = i + 1;
    while (next < pieces.length) {
      const p = pieces[next];
      const key = keyOf(text, p);
      if (p.start === p.end || (key !== null && KNOWN_KEYS.has(key))) break;
      next++;
    }
    const end = next < pieces.length ? pieces[next].start - 1 : text.length;
    if (end > pieces[i].colon + 1) {
      out += text.slice(from, pieces[i].colon + 1) + filler;
      from = end;
    }
    i = next - 1;
  }
  return out + text.slice(from);
}

/** True when `text` is a `WIFI:` text with a non-empty password, the one maskWifi empties. */
export function hasWifiPassword(text: string): boolean {
  return maskWifi(text) !== text;
}

/** A line that is a `WIFI:` string, after optional leading whitespace. */
const WIFI_LINE = /^(\s*)(WIFI:[^\r\n]*)(\r?)$/i;

/**
 * `text` with its Wi-Fi passwords replaced by `filler`, emptied by default.
 * A text that starts with `WIFI:` is one `WIFI:` string, masked whole
 * (maskWifi). In any other text, maskWifi applies to each line (split on
 * `\n`) that starts, after optional whitespace, with `WIFI:`: the password
 * of a network written inside a text, such as a note, or a JSON string; a
 * line's closing `\r` and every other line are kept as they are. A vCard
 * line starts with its property name, so a `WIFI:` inside a property value
 * such as `NOTE:` is not read.
 */
export function maskWifiLines(text: string, filler = ""): string {
  if (PREFIX.test(text)) return maskWifi(text, filler);
  if (!/WIFI:/i.test(text)) return text;
  return text
    .split("\n")
    .map((line) => {
      const m = WIFI_LINE.exec(line);
      return m ? m[1] + maskWifi(m[2], filler) + m[3] : line;
    })
    .join("\n");
}

/**
 * True when a line of `text` is a `WIFI:` string with a non-empty password,
 * the lines maskWifiLines changes: the one predicate for flagging a Wi-Fi
 * password and for masking it.
 */
export function hasWifiPasswordIn(text: string): boolean {
  return maskWifiLines(text) !== text;
}

/**
 * True for a `WIFI:` text whose first `P` field is present and empty, the
 * shape maskWifi leaves; with `withoutType`, only when it has no `T` field
 * either: a network secured by its password alone, which parseWifi, reading
 * no password, takes as open.
 */
export function hasEmptyWifiPassword(text: string, withoutType = false): boolean {
  const fields = fieldsOf(text);
  if (!fields) return false;
  if (withoutType && fields.some((f) => f.key === "T")) return false;
  const p = fields.find((f) => f.key === "P");
  return !!p && p.start === p.end;
}
