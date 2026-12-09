// Contact read from a card -> Odoo res.partner: the values the records
// view's "Create the contact in Odoo" writes, and the searches that look
// for the same contact first. Pure: no DOM, no Capacitor, no network.

import type { VCardFieldKey } from "./vcard";

/** A contact's fields by key, as recordContact gives them. */
export type ContactFields = Partial<Record<VCardFieldKey, string>>;

/**
 * res.partner values of a new contact. Every key is a char field of
 * res.partner on Odoo 12 to 18; a key is present only when its value is
 * not blank.
 */
export interface PartnerValues {
  name: string;
  email?: string;
  phone?: string;
  mobile?: string;
  function?: string;
  company_name?: string;
  street?: string;
  street2?: string;
  city?: string;
  zip?: string;
  website?: string;
}

/** One search for a contact already in Odoo: by email, or by phone. */
export interface PartnerQuery {
  by: "email" | "phone";
  value: string;
}

/** `value` trimmed, its line breaks folded into one space. */
function oneLine(value: string | undefined): string {
  return (value ?? "").replace(/\s*(?:\r\n|\r|\n)\s*/g, " ").trim();
}

/**
 * The res.partner values of a contact:
 * - name: the formatted name (parseVCard falls back on N), else the
 *   organisation, else the email, else the mobile, else the phone;
 * - email, phone (TEL), mobile (CELL), function (TITLE), website (URL),
 *   city, zip;
 * - company_name: the organisation, unless it already is the name;
 * - street: the first line of the ADR street, street2 its other lines
 *   joined by ", ".
 * Line breaks of the other fields fold into one space, and blanks are left
 * out. The region and the country are not written: res.partner holds them
 * as links to its own state and country records. null for a contact that
 * gives no name, since Odoo requires one.
 */
export function partnerValues(fields: ContactFields): PartnerValues | null {
  const v = (key: VCardFieldKey) => oneLine(fields[key]);
  const name = v("fn") || v("org") || v("email") || v("cell") || v("tel");
  if (!name) return null;
  const values: PartnerValues = { name };
  const put = (key: Exclude<keyof PartnerValues, "name">, value: string) => {
    if (value) values[key] = value;
  };
  put("email", v("email"));
  put("phone", v("tel"));
  put("mobile", v("cell"));
  put("function", v("title"));
  if (v("org") !== name) put("company_name", v("org"));
  const street = (fields.street ?? "")
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "");
  put("street", street[0] ?? "");
  put("street2", street.slice(1).join(", "));
  put("city", v("city"));
  put("zip", v("zip"));
  put("website", v("url"));
  return values;
}

/**
 * `values` cut to the fields the server defines (`defined`, from
 * fields_get), so a database lacking one still takes the contact. A mobile
 * on a server without `mobile` becomes the phone when there is none; name
 * is always kept, the server's refusal saying what is wrong.
 */
export function fitPartnerValues(values: PartnerValues, defined: Iterable<string>): Record<string, string> {
  const has = new Set(defined);
  const out: Record<string, string> = { name: values.name };
  for (const [key, value] of Object.entries(values)) {
    if (key !== "name" && value && has.has(key)) out[key] = value;
  }
  if (values.mobile && !has.has("mobile") && !out.phone && has.has("phone")) out.phone = values.mobile;
  return out;
}

/** Fewest digits a phone number needs to be searched or matched: a
 *  shorter one would find partners that merely share a few digits. */
export const PHONE_MIN_DIGITS = 7;

/** The digits of `value`, its spaces, dashes, dots, parentheses and `+`
 *  dropped. */
export function phoneDigits(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * True when `a` and `b` are one phone number written two ways: both hold
 * PHONE_MIN_DIGITS digits or more, and the digits of one end with those of
 * the other, so a country code or an area code written on one side only
 * still matches.
 */
export function samePhone(a: string, b: string): boolean {
  const x = phoneDigits(a);
  const y = phoneDigits(b);
  if (x.length < PHONE_MIN_DIGITS || y.length < PHONE_MIN_DIGITS) return false;
  return x.endsWith(y) || y.endsWith(x);
}

/**
 * The searches for the same contact in Odoo, in order: its email, then its
 * phone, then its mobile. A number is searched once, and only with
 * PHONE_MIN_DIGITS digits or more. Empty for a contact without any.
 */
export function partnerQueries(values: PartnerValues): PartnerQuery[] {
  const queries: PartnerQuery[] = [];
  if (values.email) queries.push({ by: "email", value: values.email });
  for (const number of [values.phone, values.mobile]) {
    const digits = phoneDigits(number ?? "");
    if (digits.length < PHONE_MIN_DIGITS) continue;
    if (!queries.some((q) => q.by === "phone" && phoneDigits(q.value) === digits)) {
      queries.push({ by: "phone", value: number! });
    }
  }
  return queries;
}
