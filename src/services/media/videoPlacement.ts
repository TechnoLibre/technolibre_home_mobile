/**
 * Where the media player's video shows, from what plays and where the
 * person is in the app.
 *
 * placementFor: an audio file shows nothing; full screen stays while a
 * video plays (only a person enters it, and only a person leaves it); on
 * the player screen the video sits in its box; a video the person closed
 * stays sound only until the next item; anywhere else a video opens the
 * floating window, never full screen. itemKeyOf names the item by album,
 * place in the queue and file, so the same file played again later in
 * the queue is a new item.
 */

import type { VideoMode } from "../../plugins/mediaPlayerPlugin";
import type { PlayerSnapshot } from "./mediaPlayerService";

export interface PlacementInput {
    isVideo: boolean;
    onPlayerScreen: boolean;
    /** The mode in effect now. */
    current: VideoMode;
    itemKey: string | null;
    /** The item whose window the person closed, null when none. */
    dismissedKey: string | null;
}

export function placementFor(i: PlacementInput): VideoMode {
    if (!i.isVideo) return "none";
    if (i.current === "full") return "full";
    if (i.onPlayerScreen) return "inline";
    if (i.dismissedKey !== null && i.dismissedKey === i.itemKey) return "none";
    return "floating";
}

/** `albumId/index/fileName` of the item that plays, null with no album or no item. */
export function itemKeyOf(s: PlayerSnapshot): string | null {
    if (s.album === null || s.item === null) return null;
    return `${s.album.albumId}/${s.index}/${s.item.fileName}`;
}
