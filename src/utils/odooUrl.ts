/**
 * Returns the URL trimmed, without trailing slashes, with `https://`
 * prepended when it carries no http(s) scheme. Two spellings of the same
 * server ("odoo.example.org/" and "https://odoo.example.org") normalize to
 * the same string.
 */
export function normalizeOdooUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}
