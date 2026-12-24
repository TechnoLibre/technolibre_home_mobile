package ca.erplibre.home.media;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Map;

/**
 * The last queue the player held, kept natively so a headset's Play or
 * Android's media card resumes it with the app closed: its album, the file
 * and position to resume at, the shuffle and repeat modes, and the tags
 * the app sent with it, and whether it was one song played alone (single:
 * that file is the whole queue). No Android type.
 *
 * toJson writes {album, fileName, positionMs, shuffle, repeat, tags}, and
 * single only when it is true, which parse reads back; a missing single
 * reads as false. parse refuses (IllegalArgumentException
 * "invalid_arguments") a text that is not a JSON object, an album AlbumRef
 * refuses, a missing or empty fileName and a repeat other than "off",
 * "one" or "all"; a negative position reads as 0.
 */
final class LastSession {

    final AlbumRef album;
    final String fileName;
    final long positionMs;
    final boolean shuffle;
    final String repeat;
    /** File name → {title, artist}, each nullable. */
    final Map<String, String[]> tags;
    /** Whether fileName alone was queued, a song played alone. */
    final boolean single;

    /** The last session of a whole album. */
    LastSession(AlbumRef album, String fileName, long positionMs, boolean shuffle, String repeat,
                Map<String, String[]> tags) {
        this(album, fileName, positionMs, shuffle, repeat, tags, false);
    }

    LastSession(AlbumRef album, String fileName, long positionMs, boolean shuffle, String repeat,
                Map<String, String[]> tags, boolean single) {
        this.album = album;
        this.fileName = fileName;
        this.positionMs = Math.max(0L, positionMs);
        this.shuffle = shuffle;
        this.repeat = repeat;
        this.tags = tags;
        this.single = single;
    }

    JSONObject toJson() {
        JSONObject o = new JSONObject();
        try {
            o.put("album", album.toJson());
            o.put("fileName", fileName);
            o.put("positionMs", positionMs);
            o.put("shuffle", shuffle);
            o.put("repeat", repeat);
            o.put("tags", PlayRequest.tagsJson(tags));
            if (single) o.put("single", true);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        return o;
    }

    static LastSession parse(String json) {
        if (json == null) throw AlbumRef.invalid();
        JSONObject o;
        try {
            o = new JSONObject(json);
        } catch (JSONException e) {
            throw AlbumRef.invalid();
        }
        AlbumRef album = AlbumRef.parse(o.optJSONObject("album"));
        String fileName = AlbumRef.string(o, "fileName");
        if (fileName == null || fileName.isEmpty()) throw AlbumRef.invalid();
        String repeat = AlbumRef.string(o, "repeat");
        PlayerModes.repeatOf(repeat);
        return new LastSession(album, fileName, o.optLong("positionMs", 0L), o.optBoolean("shuffle", false),
            repeat, PlayRequest.tags(o.optJSONObject("tags")), o.optBoolean("single", false));
    }

    /** The tag title of fileName when it holds more than blanks, else fileName without its extension. */
    String title() {
        String[] tag = tags.get(fileName);
        return AlbumQueue.title(tag == null ? null : tag[0], AlbumQueue.stem(fileName)).toString();
    }
}
