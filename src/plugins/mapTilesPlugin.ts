import { registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

import type { TileId } from "../services/map/tiles";

/** Counters of one tile download, sent with `progress` and `finished`. */
export interface MapTilesDownloadEvent {
    downloadId: string;
    /** Tiles on disk: fetched, already present, or empty (204/404). */
    done: number;
    failed: number;
    /** Bytes written by this download. */
    bytes: number;
}

/**
 * Native downloader (Android) of map tiles and style assets into
 * `filesDir/map_tiles`, with the app's own User-Agent. Every `dir` and
 * `path` is relative to that root; a path climbing out of it is rejected
 * with `invalid_arguments`, and so is a URL that is not `https://`.
 */
export interface MapTilesApi {
    /** Absolute path of the root, for `Capacitor.convertFileSrc`. */
    getRoot(): Promise<{ path: string }>;
    /**
     * Resolves at once; tiles go to `<root>/<dir>/<z>/<x>/<y>`, at most
     * `maxParallel` at a time (capped at 16). A tile already on disk is
     * skipped, so running the same download again resumes it. HTTP 204/404
     * writes an empty file; any other error counts as failed. `finished`
     * follows the last tile, or `cancel`. Rejects `already_running` for a
     * `downloadId` still in progress.
     */
    download(options: {
        downloadId: string;
        dir: string;
        urlTemplate: string;
        tiles: TileId[];
        userAgent: string;
        maxParallel: number;
    }): Promise<void>;
    /**
     * Fetches one asset (style, TileJSON, glyph range, sprite) to
     * `<root>/<path>`; written only for a 2xx status. Rejects
     * `network_error` when no HTTP answer arrives.
     */
    downloadFile(options: { url: string; path: string; userAgent: string }): Promise<{ status: number }>;
    cancel(options: { downloadId: string }): Promise<void>;
    deleteTiles(options: { dir: string; tiles: TileId[] }): Promise<void>;
    deleteDir(options: { dir: string }): Promise<void>;
    addListener(
        eventName: "progress" | "finished",
        listener: (event: MapTilesDownloadEvent) => void,
    ): Promise<PluginListenerHandle>;
}

export const MapTiles = registerPlugin<MapTilesApi>("MapTiles");
