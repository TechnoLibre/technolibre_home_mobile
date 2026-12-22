package ca.erplibre.home.media;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Whether a file is audio, video or neither. A hidden name (leading dot)
 * is neither; so is a playlist, by extension or MIME, since it lists files
 * rather than holding sound. Then an audio/* or video/* MIME decides, and
 * else the lower-cased extension, which covers providers that answer a
 * generic MIME such as application/octet-stream or application/ogg.
 */
final class MediaKinds {

    static final String AUDIO = "audio";
    static final String VIDEO = "video";

    private static final Set<String> PLAYLIST_EXTENSIONS = set("m3u", "m3u8", "pls", "cue");
    private static final Set<String> PLAYLIST_MIMES = set(
        "audio/x-mpegurl", "audio/mpegurl", "application/vnd.apple.mpegurl", "audio/x-scpls");
    private static final Set<String> AUDIO_EXTENSIONS = set(
        "mp3", "m4a", "m4b", "aac", "flac", "ogg", "oga", "opus", "wav", "amr", "mka");
    private static final Set<String> VIDEO_EXTENSIONS = set("mp4", "m4v", "mkv", "webm", "3gp", "mov", "ts");

    private MediaKinds() {}

    private static Set<String> set(String... values) {
        return new HashSet<>(Arrays.asList(values));
    }

    /** Whether name starts with a dot: such files and folders are never read. */
    static boolean hidden(String name) {
        return name != null && name.startsWith(".");
    }

    /** AUDIO, VIDEO, or null when name and mime name no playable media. */
    static String kindOf(String name, String mime) {
        if (name == null || hidden(name)) return null;
        int dot = name.lastIndexOf('.');
        String extension = dot > 0 ? name.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
        String type = mime == null ? "" : mime.trim().toLowerCase(Locale.ROOT);
        if (PLAYLIST_EXTENSIONS.contains(extension) || PLAYLIST_MIMES.contains(type)) return null;
        if (type.startsWith("audio/")) return AUDIO;
        if (type.startsWith("video/")) return VIDEO;
        if (AUDIO_EXTENSIONS.contains(extension)) return AUDIO;
        if (VIDEO_EXTENSIONS.contains(extension)) return VIDEO;
        return null;
    }
}
