import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { MediaKind, MediaRootKind } from "../services/media/mediaLibraryStore";

/**
 * Bridge of MediaPlayerPlugin.java (android/app/src/main/java/ca/erplibre/home/media/).
 *
 * The plugin drives MediaPlaybackService, the media library's player in a
 * foreground service with its media notification. It binds the service
 * only for a command, or on load and resume when the service already runs
 * (started by a headset or Android's media card); state() with no service
 * answers an inactive state without binding it, and nothing here plays
 * without a call to playAlbum(), play() or resumeLast(). positions() and
 * lastSession() read the phone's storage, never the service, and
 * mirrorLibrary() writes there; so do tagLock() and setTagLock(), the mode
 * of a media tag touched on a locked phone.
 *
 * Video: setVideoMode() places the current video in a native view above
 * the WebView, which reads files of any size in place: "inline" over the
 * player screen's box, "full" over the whole app, "floating" as a small
 * window the finger moves, "none" as sound only. The native window
 * changes the mode by itself only on a person's gesture, said by the
 * videoMode event.
 *
 * Rejection codes: "invalid_arguments" (a request or value that does not
 * parse), "not_found" (the album's folder or root is gone), "denied" (the
 * root's grant or the media permission is withdrawn), "uri_not_allowed" (a
 * file the library's guard refuses), "empty" (the folder holds no media
 * any more), "superseded" (a Stop, a pause or another album came while
 * this one was loading), "unavailable" (no connection to the service
 * within 5 s), "no_session" (resumeLast() with no last session),
 * "nothing_playing" (a media tag's play/pause, next or previous with
 * nothing to act on), "failed" (anything else).
 */

export type RepeatMode = "off" | "all" | "one";

/**
 * An album as the service lists it again natively: its root (id, kind,
 * URI) and the path of its folder under the root ("" for the root itself).
 */
export interface AlbumRef {
    albumId: string;
    albumName: string;
    rootId: string;
    rootKind: MediaRootKind;
    rootUri: string;
    relPath: string;
}

/**
 * Texts the native side shows without the WebView: the notification
 * channel's name, the Stop button, the notice of a resume Android refused,
 * the labels of the video window, of its buttons and of its TalkBack
 * actions, and the notices of a media tag (tag_*), where "{name}" stands
 * for the album name the tag carries and is replaced natively.
 */
export interface PlayerStringsMap {
    channel: string;
    stop: string;
    resume_failed: string;
    close_video: string;
    video_window: string;
    reduce_video: string;
    enlarge_video: string;
    full_screen: string;
    move_left: string;
    move_right: string;
    tag_not_found: string;
    tag_ambiguous: string;
    tag_unreadable: string;
    tag_denied: string;
    tag_failed: string;
    tag_nothing: string;
    tag_unlock_first: string;
}

/** A root of the library as mirrored natively: its id, kind, URI (tree or "mediastore:external") and name. */
export interface MirrorRoot {
    id: string;
    kind: MediaRootKind;
    uri: string;
    name: string;
}

/** An album of the library as mirrored natively: its id, root, folder path under the root and name. */
export interface MirrorAlbum {
    id: string;
    rootId: string;
    relPath: string;
    name: string;
}

/**
 * Where the video shows: nowhere (sound only), over the player screen's
 * box, over the whole app, or in the floating window.
 */
export type VideoMode = "none" | "inline" | "full" | "floating";

/** A box in CSS px from the WebView's top-left corner. */
export interface CssRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** A video placement; rect is the player screen's box, required with "inline". */
export interface VideoModeRequest {
    mode: VideoMode;
    rect?: CssRect;
}

/**
 * A mode the native window entered by itself: "tap" (a touch on the
 * floating window, or TalkBack's full-screen action), "close" (its close
 * button: sound only) or "exit_full" (Back or the full-screen button: the
 * mode before full screen).
 */
export interface VideoModeChange {
    mode: VideoMode;
    by: "tap" | "close" | "exit_full";
}

/**
 * startFile null (or a file no longer in the folder) plays from the first
 * file at 0; positionMs is where to start in startFile. tags maps a file
 * name to the index's title and artist, null where the file has none.
 */
export interface PlayAlbumRequest {
    album: AlbumRef;
    startFile: string | null;
    positionMs: number;
    tags: Record<string, { title: string | null; artist: string | null }>;
    strings: PlayerStringsMap;
}

/** The current file: title is its tag, else its name without extension; durationMs null while unknown. */
export interface NowPlaying {
    fileName: string;
    title: string;
    artist: string | null;
    kind: MediaKind;
    durationMs: number | null;
}

/**
 * The player as the service reads it. active: a queue playing or about to
 * (false after Stop, at the end of an album, with no service). index and
 * count: the current file in the queue. positionMs was read at at (Unix
 * ms), so a playing position moves on from there.
 */
export interface PlayerState {
    active: boolean;
    playing: boolean;
    buffering: boolean;
    album: AlbumRef | null;
    index: number;
    count: number;
    item: NowPlaying | null;
    positionMs: number;
    at: number;
    shuffle: boolean;
    repeat: RepeatMode;
}

/**
 * A file the service could not play and skipped, with its code; fileName
 * null and code "all_unreadable" when no file of the album plays.
 */
export interface TrackSkipped {
    fileName: string | null;
    code: string;
}

/**
 * Where an album resumes, as the service saved it: fileName null once the
 * album was played to its end (it starts over). updatedAt is the ISO time
 * of the save, comparable as a string with Date.toISOString().
 */
export interface SavedPosition {
    albumId: string;
    rootId: string;
    fileName: string | null;
    positionMs: number;
    updatedAt: string;
}

/**
 * The last queue the service kept: its album, the file and position to
 * resume at, its modes, the title of that file (tag, else file name
 * without extension), and whether that file alone was queued (single: a
 * song a media tag played alone, which resumes alone).
 */
export interface LastSession {
    album: AlbumRef;
    fileName: string;
    positionMs: number;
    shuffle: boolean;
    repeat: RepeatMode;
    title: string;
    single: boolean;
}

/** The music stream's volume, 0 to max steps. */
export interface VolumeLevel {
    level: number;
    max: number;
}

/**
 * What a media tag's action did: "volume" stepped the music stream (with
 * its new level and max), "session" went to the player's service.
 */
export interface TagActionDone {
    done: "volume" | "session";
    level?: number;
    max?: number;
}

/**
 * What a media tag touched on a locked phone does: "play" runs it over the
 * lock screen and the phone stays locked; "unlock" asks Android to unlock
 * first and runs it only once unlocked.
 */
export type TagLockMode = "play" | "unlock";

export interface MediaPlayerPluginApi {
    /** The player's state; inactive, without binding, when the service does not run. */
    state(): Promise<PlayerState>;
    /** Lists the album natively and plays it from startFile at positionMs; resolves once it is queued. */
    playAlbum(o: PlayAlbumRequest): Promise<void>;
    play(): Promise<void>;
    pause(): Promise<void>;
    /** The next file (the first one again with repeat "all"). */
    next(): Promise<void>;
    /** The start of the file after its first seconds, else the previous file. */
    previous(): Promise<void>;
    /** Rejects "invalid_arguments" for a missing or negative position. */
    seekTo(o: { positionMs: number }): Promise<void>;
    /** Shuffles the play order only; the queue keeps the album's order. */
    setShuffle(o: { on: boolean }): Promise<void>;
    /** Rejects "invalid_arguments" for any other mode name. */
    setRepeat(o: { mode: RepeatMode }): Promise<void>;
    /** Stops the sound and its notification; the queue stays in the service, inactive. */
    stop(): Promise<void>;
    /** The music stream's volume; needs no service. */
    volume(): Promise<VolumeLevel>;
    /** One step up or down on the music stream, Android's volume panel shown; resolves the new level. */
    adjustVolume(o: { direction: "up" | "down" }): Promise<VolumeLevel>;
    /** The positions the service saved, by album id; reads the phone's storage and starts nothing. */
    positions(): Promise<{ positions: SavedPosition[] }>;
    /** The last queue the service kept, or null; reads the phone's storage and starts nothing. */
    lastSession(): Promise<{ session: LastSession | null }>;
    /** Plays the last queue from its file and position, with its modes; rejects "no_session" without one. */
    resumeLast(o: { strings: PlayerStringsMap }): Promise<void>;
    /** Stops the album of a removed root, if it plays, and forgets the root's positions and last queue. */
    forgetRoot(o: { rootId: string }): Promise<void>;
    /** Stops and clears the queue and forgets the last queue; the positions stay. */
    dismiss(): Promise<void>;
    /**
     * Places the video; rejects "invalid_arguments" for another mode, or
     * "inline" without a rect of positive size. With no service it hides
     * the window and binds nothing.
     */
    setVideoMode(o: VideoModeRequest): Promise<void>;
    /**
     * Copies the library's roots and albums (at most 20 000) and the
     * player's texts into the phone's storage, where a media tag read with
     * the app closed finds its album; binds nothing and plays nothing.
     * Rejects "invalid_arguments" for a missing list or more albums.
     */
    mirrorLibrary(o: { roots: MirrorRoot[]; albums: MirrorAlbum[]; strings: PlayerStringsMap }): Promise<void>;
    /**
     * Runs the action of a media tag's text as a tag touched with the app
     * closed does: volume down or up steps the music stream without the
     * service; next and previous with no service reject "nothing_playing";
     * the other actions go to the service, which parses the text again.
     * Rejects "invalid_arguments" for a text that is not a media tag.
     */
    tagAction(o: { text: string }): Promise<TagActionDone>;
    /** The locked-phone mode of the media tags, "play" when none was chosen; reads the phone's storage. */
    tagLock(): Promise<{ mode: TagLockMode }>;
    /**
     * Stores the locked-phone mode, read natively by a tag touched with the
     * app closed; binds nothing. Rejects "invalid_arguments" for another mode.
     */
    setTagLock(o: { mode: TagLockMode }): Promise<void>;
    addListener(event: "state", fn: (s: PlayerState) => void): Promise<PluginListenerHandle>;
    addListener(event: "trackSkipped", fn: (s: TrackSkipped) => void): Promise<PluginListenerHandle>;
    /**
     * A position the service saves while the app's controller is connected;
     * positions() reads every saved one, those made with the app closed included.
     */
    addListener(event: "positionSaved", fn: (p: SavedPosition) => void): Promise<PluginListenerHandle>;
    addListener(event: "videoMode", fn: (e: VideoModeChange) => void): Promise<PluginListenerHandle>;
}

export const MediaPlayer = registerPlugin<MediaPlayerPluginApi>("MediaPlayer");

/** The player exists only in the Android app. */
export function mediaPlayerAvailable(): boolean {
    return Capacitor.getPlatform() === "android";
}
