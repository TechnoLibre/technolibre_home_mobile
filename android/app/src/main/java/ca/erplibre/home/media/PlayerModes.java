package ca.erplibre.home.media;

import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;

/**
 * The player's modes as JavaScript names them: repeat "off", "one", "all"
 * for Media3's REPEAT_MODE_OFF, ONE and ALL; a file's kind for its media
 * type; and whether the player is active, which the app's bar reads. Only
 * Media3 constants, no Android type.
 */
final class PlayerModes {

    private PlayerModes() {}

    /** The Media3 repeat mode named name; IllegalArgumentException("invalid_arguments") for any other name. */
    static int repeatOf(String name) {
        if ("off".equals(name)) return Player.REPEAT_MODE_OFF;
        if ("one".equals(name)) return Player.REPEAT_MODE_ONE;
        if ("all".equals(name)) return Player.REPEAT_MODE_ALL;
        throw AlbumRef.invalid();
    }

    /** The name of a Media3 repeat mode; "off" for an unknown one. */
    static String repeatName(int mode) {
        if (mode == Player.REPEAT_MODE_ONE) return "one";
        if (mode == Player.REPEAT_MODE_ALL) return "all";
        return "off";
    }

    /** MEDIA_TYPE_VIDEO for a video file, MEDIA_TYPE_MUSIC for anything else. */
    static int mediaTypeOf(String kind) {
        return MediaKinds.VIDEO.equals(kind) ? MediaMetadata.MEDIA_TYPE_VIDEO : MediaMetadata.MEDIA_TYPE_MUSIC;
    }

    /** "video" for MEDIA_TYPE_VIDEO, "audio" for any other type or none. */
    static String kindOf(Integer mediaType) {
        return mediaType != null && mediaType == MediaMetadata.MEDIA_TYPE_VIDEO ? MediaKinds.VIDEO : MediaKinds.AUDIO;
    }

    /**
     * Whether the player has a queue it is playing or about to play:
     * items, and buffering or ready. A stopped player (idle, its items
     * kept), an ended album and an empty queue are not active.
     */
    static boolean isActive(int mediaItemCount, int playbackState) {
        return mediaItemCount > 0
            && (playbackState == Player.STATE_BUFFERING || playbackState == Player.STATE_READY);
    }
}
