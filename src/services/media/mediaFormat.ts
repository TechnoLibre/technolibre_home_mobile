/**
 * Texts the media pages show for a length, a track and an album. Pure:
 * no store, no plugin, the same output for the same input (the language
 * aside, read by t()).
 */
import { t } from "../../i18n";
import type { MediaAlbum, MediaTrack } from "./mediaLibraryStore";

const pad2 = (n: number): string => (n < 10 ? "0" : "") + n;

/** A length in ms as m:ss under an hour, h:mm:ss from an hour on, seconds floored; null reads "—". */
export function durationText(ms: number | null): string {
    if (ms === null) return "—";
    const total = Math.floor(Math.max(0, ms) / 1000);
    const s = total % 60;
    const m = Math.floor(total / 60) % 60;
    const h = Math.floor(total / 3600);
    return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
}

/** The track's title tag, else its file name without the last extension (a name that starts with its only dot is kept whole). */
export function trackLabel(track: MediaTrack): string {
    if (track.title) return track.title;
    const dot = track.fileName.lastIndexOf(".");
    return dot > 0 ? track.fileName.slice(0, dot) : track.fileName;
}

/** The track count, then " · " and the album's length when the length is known (durationMs > 0). */
export function albumMeta(album: MediaAlbum): string {
    const count = album.trackCount;
    const tracks = count === 1
        ? t("media.albums.tracks_one", { count })
        : t("media.albums.tracks_other", { count });
    return album.durationMs > 0 ? `${tracks} · ${durationText(album.durationMs)}` : tracks;
}
