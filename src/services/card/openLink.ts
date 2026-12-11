// A link read from a card or a QR code -> what its « Open… » sheet shows
// before anything opens it. Pure: no DOM, no Capacitor.

/** What the sheet warns about: no encryption, an « @ » before the domain, a long address. */
export type LinkWarning = "http" | "userinfo" | "long";

/** The only schemes a link read may open; CardActionsPlugin.java checks the same list. */
const SCHEMES = new Set(["http:", "https:", "mailto:", "tel:"]);

/** Characters of the parsed address above which the sheet warns. */
export const LINK_LONG = 200;

/**
 * The link `uri` as the sheet shows it, or null when the URL parser refuses
 * it or its scheme is not http, https, mailto or tel. `url` is the address
 * as the parser reads it (tabs and line breaks dropped, the host in its
 * ASCII form), the one shown whole and the one opened; `host` is that ASCII
 * (punycode) host, "" for mailto and tel. Warnings, in this order: `http`
 * for an unencrypted link, `userinfo` when a user or password comes before
 * the host, `long` when `url`, the address shown and opened (a non-ASCII
 * character there percent-encoded), is longer than LINK_LONG characters.
 */
export function linkCheck(uri: string): { url: string; host: string; warnings: LinkWarning[] } | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  if (!SCHEMES.has(url.protocol)) return null;
  const warnings: LinkWarning[] = [];
  if (url.protocol === "http:") warnings.push("http");
  if (url.username || url.password) warnings.push("userinfo");
  if (url.href.length > LINK_LONG) warnings.push("long");
  return { url: url.href, host: url.hostname, warnings };
}
