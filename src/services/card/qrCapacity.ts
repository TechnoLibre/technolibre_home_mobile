// Bytes a QR code holds, by version, and the size gauge of a QR text.
// Pure: no DOM, no Capacitor.

import type { Gauge } from "../nfc/gauge";

/** Bytes of the largest QR code made: version 25. */
export const QR_MAX_BYTES = 997;

/** Bytes a QR code holds in byte mode at error correction M, by version. */
export const QR_TIERS: { chip: "v10" | "v15" | "v20" | "v25"; capacity: number }[] = [
  { chip: "v10", capacity: 213 },
  { chip: "v15", capacity: 412 },
  { chip: "v20", capacity: 666 },
  { chip: "v25", capacity: QR_MAX_BYTES },
];

const encoder = new TextEncoder();

/** Bytes of `text` in UTF-8, the encoding the QR code carries. */
export function utf8Length(text: string): number {
  return encoder.encode(text).length;
}

/**
 * The gauge of a QR text: its UTF-8 size against QR_MAX_BYTES, always
 * `known`, and which versions of QR_TIERS hold it.
 */
export function qrGaugeOf(text: string): Gauge {
  const size = utf8Length(text);
  return {
    size,
    maxSize: QR_MAX_BYTES,
    known: true,
    fits: size <= QR_MAX_BYTES,
    chips: QR_TIERS.map(({ chip, capacity }) => ({ chip, capacity, fits: size <= capacity })),
  };
}
