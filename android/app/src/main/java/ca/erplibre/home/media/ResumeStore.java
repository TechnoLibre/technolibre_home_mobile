package ca.erplibre.home.media;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * The positions of the albums and the last queue, in the player's prefs
 * (PlayerPrefs), so the service saves them and resumes from them without
 * the WebView. No Android type.
 *
 * Keys: "pos.<albumId>" holds {rootId, file, positionMs, updatedAt}, file
 * null once the album was played to its end (a tombstone, dated like a
 * position, so the app learns the album starts over); "last" holds a
 * LastSession. updatedAt is IsoTime of the time given, the form the app
 * compares as a string. A value that does not parse reads as absent; an
 * unparsable "last" is also removed. forgetRoot takes the positions of a
 * root and the last session when it is that root's.
 */
final class ResumeStore {

    static final String LAST = "last";
    static final String POSITION_PREFIX = "pos.";

    /** A saved position: fileName null for a finished album, whose positionMs is 0. */
    static final class Saved {
        final String albumId;
        final String rootId;
        final String fileName;
        final long positionMs;
        final String updatedAt;

        Saved(String albumId, String rootId, String fileName, long positionMs, String updatedAt) {
            this.albumId = albumId;
            this.rootId = rootId;
            this.fileName = fileName;
            this.positionMs = positionMs;
            this.updatedAt = updatedAt;
        }

        /** {albumId, rootId, fileName, positionMs, updatedAt}, fileName JSON null for a finished album. */
        JSONObject toJson() {
            JSONObject o = new JSONObject();
            try {
                o.put("albumId", albumId);
                o.put("rootId", rootId);
                o.put("fileName", fileName == null ? JSONObject.NULL : fileName);
                o.put("positionMs", positionMs);
                o.put("updatedAt", updatedAt);
            } catch (JSONException e) {
                throw new IllegalStateException(e);
            }
            return o;
        }
    }

    private final PlayerPrefs.Backing b;

    ResumeStore(PlayerPrefs.Backing b) {
        this.b = b;
    }

    /** Saves fileName at positionMs (negative as 0) for albumId, dated nowMs; returns what it saved. */
    Saved savePosition(String albumId, String rootId, String fileName, long positionMs, long nowMs) {
        return write(albumId, rootId, fileName, Math.max(0L, positionMs), nowMs);
    }

    /** Leaves the tombstone of an album played to its end, dated nowMs; returns it. */
    Saved finish(String albumId, String rootId, long nowMs) {
        return write(albumId, rootId, null, 0L, nowMs);
    }

    /** The position saved for albumId; null when none or it does not parse. */
    Saved position(String albumId) {
        return read(albumId, b.get(POSITION_PREFIX + albumId));
    }

    /** Every saved position that parses, by album id. */
    List<Saved> positions() {
        List<String> ids = new ArrayList<>();
        for (String key : b.keys()) {
            if (key.startsWith(POSITION_PREFIX)) ids.add(key.substring(POSITION_PREFIX.length()));
        }
        Collections.sort(ids);
        List<Saved> out = new ArrayList<>(ids.size());
        for (String id : ids) {
            Saved s = position(id);
            if (s != null) out.add(s);
        }
        return out;
    }

    /** Removes the positions of rootId's albums, and the last session when its album is under rootId. */
    void forgetRoot(String rootId) {
        for (String key : new ArrayList<>(b.keys())) {
            if (!key.startsWith(POSITION_PREFIX)) continue;
            Saved s = read(key.substring(POSITION_PREFIX.length()), b.get(key));
            if (s != null && rootId.equals(s.rootId)) b.remove(key);
        }
        LastSession last = last();
        if (last != null && rootId.equals(last.album.rootId)) clearLast();
    }

    void saveLast(LastSession s) {
        b.put(LAST, s.toJson().toString());
    }

    /** The last session; null when there is none, or when it does not parse (it is then removed). */
    LastSession last() {
        String raw = b.get(LAST);
        if (raw == null) return null;
        try {
            return LastSession.parse(raw);
        } catch (IllegalArgumentException e) {
            b.remove(LAST);
            return null;
        }
    }

    void clearLast() {
        b.remove(LAST);
    }

    private Saved write(String albumId, String rootId, String fileName, long positionMs, long nowMs) {
        String updatedAt = IsoTime.of(nowMs);
        JSONObject o = new JSONObject();
        try {
            o.put("rootId", rootId);
            o.put("file", fileName == null ? JSONObject.NULL : fileName);
            o.put("positionMs", positionMs);
            o.put("updatedAt", updatedAt);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        b.put(POSITION_PREFIX + albumId, o.toString());
        return new Saved(albumId, rootId, fileName, positionMs, updatedAt);
    }

    private static Saved read(String albumId, String raw) {
        if (raw == null) return null;
        try {
            JSONObject o = new JSONObject(raw);
            String rootId = AlbumRef.string(o, "rootId");
            String updatedAt = AlbumRef.string(o, "updatedAt");
            if (rootId == null || updatedAt == null) return null;
            String file = AlbumRef.string(o, "file");
            return new Saved(albumId, rootId, file, file == null ? 0L : Math.max(0L, o.optLong("positionMs", 0L)),
                updatedAt);
        } catch (JSONException e) {
            return null;
        }
    }
}
