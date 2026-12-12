// Which phones read each content of the write screen once it sits at its
// place on the card. Pure.

import type { WriterReach } from "../card/writer";

/** Wider first: a phone that reads a reach reads every narrower one. */
const BREADTH: Record<WriterReach, number> = { anywhere: 2, nfc_app: 1, erplibre: 0 };

function narrower(a: WriterReach, b: WriterReach): WriterReach {
  return BREADTH[a] <= BREADTH[b] ? a : b;
}

/**
 * The reach of each content on another phone, in card order, from each
 * writer's own reach (`own`, null when the writer has none).
 *
 * Android picks the app from the first record only, so the first content
 * keeps its own reach; a later one is seen only by an app that shows every
 * record, which caps it at `nfc_app`. With `openApp` the open-app marker
 * is the first record, which only ERPLibre claims: every content is a
 * later one, and caps at `nfc_app`.
 */
export function contentReaches(own: (WriterReach | null)[], openApp: boolean): (WriterReach | null)[] {
  const first = openApp ? -1 : 0;
  return own.map((reach, index) => (reach === null || index === first ? reach : narrower(reach, "nfc_app")));
}
