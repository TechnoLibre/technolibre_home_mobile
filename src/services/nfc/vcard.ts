// vCard build (3.0) and parse (2.1, 3.0, 4.0) for the NFC card tool.
// Pure: no DOM, no Capacitor.

import type { OdooPartner } from "../syncService";

export interface VCardFields {
  fn: string;
  org?: string;
  title?: string;
  tel?: string;
  cell?: string;
  email?: string;
  url?: string;
  street?: string;
  city?: string;
  region?: string;
  zip?: string;
  country?: string;
}

export type VCardFieldKey = keyof VCardFields;

export const VCARD_FIELD_ORDER: VCardFieldKey[] = [
  "fn",
  "org",
  "title",
  "tel",
  "cell",
  "email",
  "url",
  "street",
  "city",
  "region",
  "zip",
  "country",
];

const CRLF = "\r\n";

// RFC 2426 text escaping: backslash first so later escapes are not doubled.
function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

// Splits on semicolons not preceded by a backslash, keeping escapes intact.
function splitUnescaped(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === "\\" && i + 1 < value.length) {
      current += c + value[i + 1];
      i++;
    } else if (c === ";") {
      parts.push(current);
      current = "";
    } else {
      current += c;
    }
  }
  parts.push(current);
  return parts;
}

function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_m, c: string) =>
    c === "n" || c === "N" ? "\n" : c,
  );
}

// The last word of the formatted name is the family name.
function splitName(fn: string): { family: string; given: string } {
  const words = fn.trim().split(/\s+/);
  if (words.length < 2) return { family: words[0] || "", given: "" };
  return { family: words[words.length - 1], given: words.slice(0, -1).join(" ") };
}

export function buildVCard(
  fields: VCardFields,
  include?: ReadonlySet<VCardFieldKey>,
): string {
  const want = (key: VCardFieldKey): string => {
    const value = fields[key];
    if (!value || (include && !include.has(key))) return "";
    return value;
  };
  const lines = ["BEGIN:VCARD", "VERSION:3.0"];
  const { family, given } = splitName(fields.fn);
  lines.push(`N:${escapeText(family)};${escapeText(given)};;;`);
  lines.push(`FN:${escapeText(fields.fn)}`);
  const simple: [string, VCardFieldKey][] = [
    ["ORG", "org"],
    ["TITLE", "title"],
    ["TEL;TYPE=WORK,VOICE", "tel"],
    ["TEL;TYPE=CELL", "cell"],
    ["EMAIL", "email"],
    ["URL", "url"],
  ];
  for (const [name, key] of simple) {
    const value = want(key);
    if (value) lines.push(`${name}:${escapeText(value)}`);
  }
  const adr = (["street", "city", "region", "zip", "country"] as const).map(
    (k) => escapeText(want(k)),
  );
  if (adr.some((p) => p)) lines.push(`ADR:;;${adr.join(";")}`);
  lines.push("END:VCARD");
  return lines.join(CRLF) + CRLF;
}

// Decodes =XX sequences into bytes, then the bytes with the given charset.
function decodeQuotedPrintable(value: string, charset: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const hex = value.slice(i + 1, i + 3);
    if (value[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else {
      for (const b of new TextEncoder().encode(value[i])) bytes.push(b);
    }
  }
  try {
    return new TextDecoder(charset).decode(new Uint8Array(bytes));
  } catch {
    return new TextDecoder("utf-8").decode(new Uint8Array(bytes));
  }
}

// Joins quoted-printable soft breaks (trailing "=") and folded lines
// (continuation starting with space or tab).
function unfold(text: string): string[] {
  const raw = text.split(/\r\n|\r|\n/);
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    let line = raw[i];
    const isQp = (l: string) =>
      /^[^:]*;\s*ENCODING=QUOTED-PRINTABLE/i.test(l) ||
      /^[^:]*;\s*QUOTED-PRINTABLE/i.test(l);
    if (isQp(line)) {
      while (line.endsWith("=") && i + 1 < raw.length) {
        line = line.slice(0, -1) + raw[++i];
      }
    }
    if (/^[ \t]/.test(line) && out.length) {
      out[out.length - 1] += line.slice(1);
    } else {
      out.push(line);
    }
  }
  return out;
}

export function parseVCard(text: string): VCardFields {
  const result: VCardFields = { fn: "" };
  let nameFromN = "";
  const set = (key: VCardFieldKey, value: string) => {
    if (value && !result[key]) result[key] = value;
  };
  for (const line of unfold(text)) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const head = line.slice(0, colon).split(";");
    const name = head[0].replace(/^.*\./, "").toUpperCase();
    const params = head
      .slice(1)
      .map((p) => p.trim().replace(/"/g, "").toUpperCase());
    let value = line.slice(colon + 1);
    if (params.some((p) => p === "ENCODING=QUOTED-PRINTABLE" || p === "QUOTED-PRINTABLE")) {
      const cs = params.find((p) => p.startsWith("CHARSET="));
      value = decodeQuotedPrintable(value, cs ? cs.slice(8).toLowerCase() : "utf-8");
    }
    const parts = splitUnescaped(value);
    const first = unescapeText(parts[0]);
    switch (name) {
      case "FN":
        set("fn", unescapeText(value));
        break;
      case "N":
        if (!nameFromN) {
          nameFromN = [parts[1], parts[0]]
            .map((p) => unescapeText(p || "").trim())
            .filter(Boolean)
            .join(" ");
        }
        break;
      case "ORG":
        set("org", first);
        break;
      case "TITLE":
        set("title", unescapeText(value));
        break;
      case "TEL": {
        const isCell = params.some((p) =>
          p.replace(/^TYPE=/, "").split(",").includes("CELL"),
        );
        set(
          isCell ? "cell" : "tel",
          unescapeText(value).replace(/^tel:/i, ""),
        );
        break;
      }
      case "EMAIL":
        set("email", unescapeText(value));
        break;
      case "URL":
        set("url", unescapeText(value));
        break;
      case "ADR":
        set("street", unescapeText(parts[2] || ""));
        set("city", unescapeText(parts[3] || ""));
        set("region", unescapeText(parts[4] || ""));
        set("zip", unescapeText(parts[5] || ""));
        set("country", unescapeText(parts[6] || ""));
        break;
    }
  }
  if (!result.fn) result.fn = nameFromN;
  return result;
}

/** Longest value kept of one field of a vCard read from outside the app, in code points. */
export const OUTSIDE_FIELD_MAX = 256;

/** Longest vCard text parsed from outside the app, in chars: the plugin reads at most 64 KiB. */
export const OUTSIDE_TEXT_MAX = 64 * 1024;

// The BEGIN:VCARD … END:VCARD blocks of `text`, in order, as text; lines
// before the first BEGIN are dropped and an unterminated last block runs
// to the end of the text.
export function splitVCards(text: string): string[] {
  const blocks: string[] = [];
  let current: string[] | null = null;
  for (const line of text.split(/\r\n|\r|\n/)) {
    const tag = line.trim().toUpperCase();
    if (tag === "BEGIN:VCARD") {
      if (current) blocks.push(current.join(CRLF));
      current = [line];
    } else if (current) {
      current.push(line);
      if (tag === "END:VCARD") {
        blocks.push(current.join(CRLF));
        current = null;
      }
    }
  }
  if (current) blocks.push(current.join(CRLF));
  return blocks;
}

// Control and line-separator characters become spaces, runs of white space
// one space, then the value is cut to `max` code points and trimmed.
function cleanOutside(value: string, max: number): string {
  const flat = value
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...flat];
  return chars.length > max ? chars.slice(0, max).join("").trim() : flat;
}

/** The first contact of a vCard text from outside the app, and how many it held. */
export interface OutsideVCard {
  fields: VCardFields;
  contacts: number;
}

// Parses the first vCard of a text the app did not write (a share, the
// contacts provider's export): only its first OUTSIDE_TEXT_MAX chars are
// read, only the first block is parsed, and every value is flattened to
// one line of at most OUTSIDE_FIELD_MAX code points; blank optional fields
// are left out. Null when the text holds no BEGIN:VCARD.
export function vCardFromOutside(text: string): OutsideVCard | null {
  const blocks = splitVCards(text.slice(0, OUTSIDE_TEXT_MAX));
  if (blocks.length === 0) return null;
  const parsed = parseVCard(blocks[0]);
  const fields: VCardFields = { fn: cleanOutside(parsed.fn, OUTSIDE_FIELD_MAX) };
  for (const key of VCARD_FIELD_ORDER) {
    const value = key === "fn" ? "" : parsed[key];
    if (!value) continue;
    const clean = cleanOutside(value, OUTSIDE_FIELD_MAX);
    if (clean) fields[key] = clean;
  }
  return { fields, contacts: blocks.length };
}

// Name shown for a contact read from outside: its name, else its
// organisation, email or number; "" when it has none of them.
export function outsideName(fields: VCardFields): string {
  return fields.fn || fields.org || fields.email || fields.cell || fields.tel || "";
}

// Odoo many2one pairs and empty values (`false`) map to absent vCard fields.
function odooText(v: string | false | undefined): string | undefined {
  return v ? v : undefined;
}

function odooPair(v: [number, string] | false | undefined): string | undefined {
  return v ? v[1] || undefined : undefined;
}

// Builds the vCard fields of a res.partner row; the organisation is the
// parent company, and the two street lines are joined with ", ". A partner
// without a name (`false`, an address of a company) gives an empty fn, which
// compose() refuses as missing_fn until the user types one.
export function vCardFromPartner(p: OdooPartner): VCardFields {
  const street = [odooText(p.street), odooText(p.street2)].filter(Boolean).join(", ");
  const candidate: Partial<VCardFields> = {
    org: odooPair(p.parent_id),
    title: odooText(p.function),
    tel: odooText(p.phone),
    cell: odooText(p.mobile),
    email: odooText(p.email),
    url: odooText(p.website),
    street: street || undefined,
    city: odooText(p.city),
    region: odooPair(p.state_id),
    zip: odooText(p.zip),
    country: odooPair(p.country_id),
  };
  const out: VCardFields = { fn: odooText(p.name) ?? "" };
  for (const key of VCARD_FIELD_ORDER) {
    const value = candidate[key];
    if (key !== "fn" && value) out[key] = value;
  }
  return out;
}

// Label of a res.partner row in a result list: its name, else its parent
// company's, else its email, else "#<id>", so a row is never blank.
export function partnerLabel(p: OdooPartner): string {
  return odooText(p.name) ?? odooPair(p.parent_id) ?? odooText(p.email) ?? `#${p.id}`;
}

/** Row the native contact picker resolves: one phone number of a contact. */
export interface PhonePick {
  name?: string;
  number?: string;
  /** The number is a mobile one (Android Phone.TYPE_MOBILE or TYPE_WORK_MOBILE). */
  mobile?: boolean;
}

// Builds the vCard fields of a picked phone number: the contact's display
// name, and the number as cellular or work phone. Blank values are left out;
// a blank name gives an empty fn, which compose() refuses as missing_fn.
export function vCardFromPhonePick(pick: PhonePick): VCardFields {
  const out: VCardFields = { fn: (pick.name ?? "").trim() };
  const number = (pick.number ?? "").trim();
  if (number) out[pick.mobile ? "cell" : "tel"] = number;
  return out;
}
