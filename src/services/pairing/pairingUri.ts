import type { PairingQr } from "./pairingTypes";

export type InvalidPairingQrReason = "scheme" | "version" | "url" | "db" | "code" | "exp";

/** Thrown when a scanned text is not a version 1 pairing URI. */
export class InvalidPairingQrError extends Error {
  constructor(readonly reason: InvalidPairingQrReason) {
    super(`invalid pairing QR: ${reason}`);
    this.name = "InvalidPairingQrError";
  }
}

const PREFIX = "erplibre://pair?";
const CODE_RE = /^[A-Za-z0-9_-]{32}$/;

/**
 * Parses `erplibre://pair?v=1&url=..&db=..&code=..&exp=..`, parameters in any
 * order. The URL must be http(s) without credentials, the database 1 to 128
 * characters, the code 32 characters of `[A-Za-z0-9_-]` and `exp` a run of
 * digits (Unix seconds). Nothing is requested here; the first violated rule,
 * checked in the order scheme, version, url, db, code, exp, names the reason.
 */
export function parsePairingUri(text: string): PairingQr {
  const trimmed = text.trim();
  if (!trimmed.startsWith(PREFIX)) throw new InvalidPairingQrError("scheme");
  const params = new URLSearchParams(trimmed.slice(PREFIX.length));

  if (params.get("v") !== "1") throw new InvalidPairingQrError("version");

  const rawUrl = params.get("url") ?? "";
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new InvalidPairingQrError("url");
  }
  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.hostname === ""
  ) {
    throw new InvalidPairingQrError("url");
  }
  const url = rawUrl.replace(/\/+$/, "");

  const db = params.get("db") ?? "";
  if (db.length < 1 || db.length > 128) throw new InvalidPairingQrError("db");

  const code = params.get("code") ?? "";
  if (!CODE_RE.test(code)) throw new InvalidPairingQrError("code");

  const rawExp = params.get("exp") ?? "";
  if (!/^[0-9]{1,15}$/.test(rawExp)) throw new InvalidPairingQrError("exp");

  return { url, db, code, exp: Number(rawExp) };
}
