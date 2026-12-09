// Size gauge of an NDEF message against common chips and the card read.
// Pure: no DOM, no Capacitor.

import type { NfcWireTag } from "../../plugins/nfcPlugin";
import { messageSize } from "./ndef";
import type { NdefRecord } from "./ndef";

/** NDEF bytes of the common NTAG chips, used as a reference only. */
export const CHIP_CAPACITY: { chip: "NTAG213" | "NTAG215" | "NTAG216"; capacity: number }[] = [
  { chip: "NTAG213", capacity: 144 },
  { chip: "NTAG215", capacity: 504 },
  { chip: "NTAG216", capacity: 888 },
];

/** Scale of the bar while no card capacity is known: the NTAG215. */
const REFERENCE_MAX_SIZE = 504;

export interface Gauge {
  size: number;
  maxSize: number;
  known: boolean;
  fits: boolean;
  chips: { chip: string; capacity: number; fits: boolean }[];
}

/**
 * `known` when the card read reports an NDEF capacity; that capacity is then
 * `maxSize` and alone decides `fits`. Without it, `maxSize` only scales the
 * bar and nothing is blocked. `chips` says which reference chips hold the
 * message either way.
 */
export function gaugeOf(records: NdefRecord[], lastTag: NfcWireTag | null): Gauge {
  const size = messageSize(records);
  const known = !!lastTag && lastTag.maxSize > 0;
  const maxSize = known && lastTag ? lastTag.maxSize : REFERENCE_MAX_SIZE;
  return {
    size,
    maxSize,
    known,
    fits: !known || size <= maxSize,
    chips: CHIP_CAPACITY.map(({ chip, capacity }) => ({ chip, capacity, fits: size <= capacity })),
  };
}
