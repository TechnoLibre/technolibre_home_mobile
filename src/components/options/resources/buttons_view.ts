import { BUTTON_KEYS } from "../../../plugins/hardwarePlugin";
import type { ButtonKey, ButtonsResult } from "../../../plugins/hardwarePlugin";

/**
 * Pure helpers of the Boutons cards of Options › Ressources › Boutons et
 * vibreur: which keys the phone has, the tiles of the live test and how a
 * press changes a tile.
 */

/**
 * Keys every test grid shows: the power key, which the test reads from
 * the screen going off and on, and Back, which every phone has as a key
 * or a gesture. Neither needs Android to declare it.
 */
export const ALWAYS_TESTED: readonly ButtonKey[] = ["power", "back"];

/** A tile of the test: a key of BUTTON_KEYS, or another key by its code. */
export type TileId = ButtonKey | `code_${number}`;

/** The keys Android says the phone has, in BUTTON_KEYS order. */
export function presentKeys(keys: ButtonsResult["keys"] | null): ButtonKey[] {
    return keys ? BUTTON_KEYS.filter((k) => keys[k] === true) : [];
}

/** The keys Android says the phone lacks; a key it does not answer for is in neither list. */
export function absentKeys(keys: ButtonsResult["keys"] | null): ButtonKey[] {
    return keys ? BUTTON_KEYS.filter((k) => keys[k] === false) : [];
}

/** The tile of a relayed key: its button key, else its code. */
export function tileOf(key: ButtonKey | null, keyCode: number): TileId {
    return key ?? `code_${keyCode}`;
}

/** The code of a tile of another key; null for a button key. */
export function tileCode(id: TileId): number | null {
    return id.startsWith("code_") ? Number(id.slice(5)) : null;
}

/** The tiles before any press: the keys present and ALWAYS_TESTED, in BUTTON_KEYS order. */
export function baseTiles(keys: ButtonsResult["keys"] | null): TileId[] {
    return BUTTON_KEYS.filter((k) => keys?.[k] === true || ALWAYS_TESTED.includes(k));
}

/** The test's tiles: the base ones, then each key pressed outside them, in the order first pressed. */
export function gridTiles(base: readonly TileId[], extra: readonly TileId[]): TileId[] {
    return [...base, ...extra.filter((id, i) => !base.includes(id) && extra.indexOf(id) === i)];
}

/** What the test knows of a tile: its presses, and whether the key is down, and held past its first repeat. */
export interface Press {
    count: number;
    down: boolean;
    held: boolean;
}

export const NO_PRESS: Readonly<Press> = { count: 0, down: false, held: false };

/**
 * A tile after a key event. A down counts a press, unless it repeats a
 * key already down: a held key repeats without counting. A down that
 * repeats a key the test never saw go down (held when the test started)
 * counts once; a down while the tile is already down without a repeat
 * means its up was missed, and counts as a new press. An up releases it.
 */
export function pressed(prev: Press | undefined, action: "down" | "up", repeat: number): Press {
    const p = prev ?? NO_PRESS;
    if (action === "up") return { count: p.count, down: false, held: false };
    const counts = repeat === 0 || !p.down;
    return { count: p.count + (counts ? 1 : 0), down: true, held: repeat > 0 };
}

/** A tile after a press with no down and up of its own: the power key (screen) and Back (navigation). */
export function tapped(prev: Press | undefined): Press {
    return { count: (prev ?? NO_PRESS).count + 1, down: false, held: false };
}

/** How many of `tiles` were pressed at least once. */
export function seenCount(tiles: readonly TileId[], presses: Readonly<Record<string, Press>>): number {
    return tiles.filter((id) => (presses[id]?.count ?? 0) > 0).length;
}

/** The presses with every key released: a stopped test hears no up any more. */
export function released(presses: Readonly<Record<string, Press>>): Record<string, Press> {
    return Object.fromEntries(Object.entries(presses).map(([id, p]) => [id, { ...p, down: false, held: false }]));
}
