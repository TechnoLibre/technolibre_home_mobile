package ca.erplibre.home.media;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/**
 * A request to play an album, as JavaScript sends it in the PLAY_ALBUM
 * command: {album, startFile, positionMs, tags: {<file>: {title, artist}},
 * strings: {<key>: <text>}}. No Android type.
 *
 * album follows AlbumRef.parse. startFile is null when missing (the album
 * starts at its first file); a negative or missing positionMs is 0. tags
 * gives, by file name, the title and artist the index read, each null when
 * absent, so the player shows the names the album page shows. strings are
 * the player's texts in the app's language (PlayerStrings); a value that
 * is not a string is left out. A text that does not parse as a JSON object,
 * or a missing or invalid album, throws
 * IllegalArgumentException("invalid_arguments").
 */
final class PlayRequest {

    final AlbumRef album;
    final String startFile;
    final long positionMs;
    final Map<String, String[]> tags;
    final Map<String, String> strings;

    PlayRequest(AlbumRef album, String startFile, long positionMs, Map<String, String[]> tags,
                Map<String, String> strings) {
        this.album = album;
        this.startFile = startFile;
        this.positionMs = positionMs;
        this.tags = tags;
        this.strings = strings;
    }

    static PlayRequest parse(String json) {
        if (json == null) throw AlbumRef.invalid();
        JSONObject o;
        try {
            o = new JSONObject(json);
        } catch (JSONException e) {
            throw AlbumRef.invalid();
        }
        AlbumRef album = AlbumRef.parse(o.optJSONObject("album"));
        long position = Math.max(0L, o.optLong("positionMs", 0L));
        return new PlayRequest(album, AlbumRef.string(o, "startFile"), position, tags(o.optJSONObject("tags")),
            Collections.unmodifiableMap(strings(o.optJSONObject("strings"))));
    }

    /**
     * {<file>: {title, artist}} as file name → {title, artist}, each null
     * when absent; an entry that is not an object is left out; empty for
     * null. Unmodifiable.
     */
    static Map<String, String[]> tags(JSONObject o) {
        Map<String, String[]> tags = new HashMap<>();
        if (o != null) {
            for (Iterator<String> it = o.keys(); it.hasNext(); ) {
                String file = it.next();
                JSONObject tag = o.optJSONObject(file);
                if (tag == null) continue;
                tags.put(file, new String[] {AlbumRef.string(tag, "title"), AlbumRef.string(tag, "artist")});
            }
        }
        return Collections.unmodifiableMap(tags);
    }

    /** tags as tags() reads them back; a null title or artist is left out. */
    static JSONObject tagsJson(Map<String, String[]> tags) {
        JSONObject o = new JSONObject();
        try {
            for (Map.Entry<String, String[]> e : tags.entrySet()) {
                JSONObject tag = new JSONObject();
                String[] v = e.getValue();
                if (v != null && v.length > 0 && v[0] != null) tag.put("title", v[0]);
                if (v != null && v.length > 1 && v[1] != null) tag.put("artist", v[1]);
                o.put(e.getKey(), tag);
            }
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        return o;
    }

    /** The string values of o by key; empty for null. */
    static Map<String, String> strings(JSONObject o) {
        Map<String, String> out = new HashMap<>();
        if (o == null) return out;
        for (Iterator<String> it = o.keys(); it.hasNext(); ) {
            String key = it.next();
            String value = AlbumRef.string(o, key);
            if (value != null) out.put(key, value);
        }
        return out;
    }
}
