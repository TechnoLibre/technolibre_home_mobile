package ca.erplibre.home.media;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The media library's roots and albums, copied natively so a media tag
 * read with the app closed finds its album without the SQLCipher base the
 * WebView opens. JavaScript stays master of the index and sends the copy
 * after each scan and each removal (MediaPlayerPlugin.mirrorLibrary).
 *
 * Storage: the SharedPreferences file FILE, private, written with apply().
 * Key "roots" holds a JSON array of {id, kind, uri, name}; key "albums" a
 * JSON array of [albumId, rootId, relPath, name], the shorter form for up
 * to MAX_ALBUMS entries; key "updatedAt" the IsoTime of the write. Tree
 * URIs and folder names only, as in PlayerPrefs.
 *
 * Reading guards the copy as a request is guarded: a root is kept only
 * when it passes AlbumRef.validRoot, an album only when its root is kept
 * and AlbumRef.parse accepts it with that root, so a relPath that climbs
 * or an album id that is not 24 hex never reaches the player. A value that
 * does not parse reads as an empty list. No Android type but Context in of.
 */
final class LibraryMirror {

    static final String FILE = "erplibre_media_library";
    static final int MAX_ALBUMS = 20_000;

    static final String KEY_ROOTS = "roots";
    static final String KEY_ALBUMS = "albums";
    static final String KEY_UPDATED = "updatedAt";

    /** A root as the library stores it: its id, kind ("saf", "mediastore" or "received"), URI and name. */
    static final class Root {
        final String id;
        final String kind;
        final String uri;
        final String name;

        Root(String id, String kind, String uri, String name) {
            this.id = id;
            this.kind = kind;
            this.uri = uri;
            this.name = name;
        }
    }

    /** An album of a listed root, with its reference as the player names it. */
    static final class Album {
        final String id;
        final String rootId;
        final String relPath;
        final String name;
        private final AlbumRef ref;

        private Album(AlbumRef ref) {
            this.id = ref.albumId;
            this.rootId = ref.rootId;
            this.relPath = ref.relPath;
            this.name = ref.albumName;
            this.ref = ref;
        }

        AlbumRef ref() {
            return ref;
        }
    }

    private final PlayerPrefs.Backing backing;

    LibraryMirror(PlayerPrefs.Backing backing) {
        this.backing = backing;
    }

    static LibraryMirror of(Context c) {
        return new LibraryMirror(PlayerPrefs.of(c, FILE));
    }

    /**
     * Replaces the copy with roots ({id, kind, uri, name} objects) and
     * albums ({id, rootId, relPath, name} objects), kept in their order; an
     * entry that is not an object is left out, the others are written as
     * they are and checked on reading. Throws
     * IllegalArgumentException("invalid_arguments"), writing nothing, for a
     * missing array or more than MAX_ALBUMS albums.
     */
    void write(JSONArray roots, JSONArray albums, long nowMs) {
        if (roots == null || albums == null || albums.length() > MAX_ALBUMS) throw AlbumRef.invalid();
        JSONArray rootsOut = new JSONArray();
        for (int i = 0; i < roots.length(); i++) {
            JSONObject r = roots.optJSONObject(i);
            if (r == null) continue;
            JSONObject o = new JSONObject();
            try {
                o.put("id", stringOrNull(r, "id"));
                o.put("kind", stringOrNull(r, "kind"));
                o.put("uri", stringOrNull(r, "uri"));
                o.put("name", stringOrNull(r, "name"));
            } catch (JSONException e) {
                throw new IllegalStateException(e);
            }
            rootsOut.put(o);
        }
        JSONArray albumsOut = new JSONArray();
        for (int i = 0; i < albums.length(); i++) {
            JSONObject a = albums.optJSONObject(i);
            if (a == null) continue;
            albumsOut.put(new JSONArray()
                .put(stringOrNull(a, "id"))
                .put(stringOrNull(a, "rootId"))
                .put(stringOrNull(a, "relPath"))
                .put(stringOrNull(a, "name")));
        }
        backing.put(KEY_ROOTS, rootsOut.toString());
        backing.put(KEY_ALBUMS, albumsOut.toString());
        backing.put(KEY_UPDATED, IsoTime.of(nowMs));
    }

    /** The roots of the copy that pass AlbumRef.validRoot, in their order. */
    List<Root> roots() {
        JSONArray raw = array(KEY_ROOTS);
        List<Root> out = new ArrayList<>();
        for (int i = 0; i < raw.length(); i++) {
            JSONObject r = raw.optJSONObject(i);
            if (r == null) continue;
            String id = AlbumRef.string(r, "id");
            String kind = AlbumRef.string(r, "kind");
            String uri = AlbumRef.string(r, "uri");
            String name = AlbumRef.string(r, "name");
            if (!AlbumRef.validRoot(id, kind, uri)) continue;
            out.add(new Root(id, kind, uri, name == null ? "" : name));
        }
        return Collections.unmodifiableList(out);
    }

    /** The albums of the copy whose root roots() lists and that AlbumRef.parse accepts, in their order. */
    List<Album> albums() {
        Map<String, Root> byId = new HashMap<>();
        for (Root r : roots()) byId.put(r.id, r);
        JSONArray raw = array(KEY_ALBUMS);
        List<Album> out = new ArrayList<>();
        for (int i = 0; i < raw.length(); i++) {
            JSONArray a = raw.optJSONArray(i);
            if (a == null || a.length() != 4) continue;
            String rootId = stringAt(a, 1);
            String name = stringAt(a, 3);
            Root root = rootId == null ? null : byId.get(rootId);
            if (root == null || name == null) continue;
            try {
                JSONObject ref = new JSONObject()
                    .put("albumId", stringAt(a, 0))
                    .put("albumName", name)
                    .put("rootId", root.id)
                    .put("rootKind", root.kind)
                    .put("rootUri", root.uri)
                    .put("relPath", stringAt(a, 2));
                out.add(new Album(AlbumRef.parse(ref)));
            } catch (JSONException | IllegalArgumentException e) {
                // An entry AlbumRef refuses is not in the library.
            }
        }
        return Collections.unmodifiableList(out);
    }

    /** The JSON array under key, empty when it is missing or does not parse as one. */
    private JSONArray array(String key) {
        String raw = backing.get(key);
        if (raw == null) return new JSONArray();
        try {
            return new JSONArray(raw);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    /** The string at index i of a, null when it is anything else. */
    private static String stringAt(JSONArray a, int i) {
        Object v = a.opt(i);
        return v instanceof String ? (String) v : null;
    }

    /** The string under key, else JSON null. */
    private static Object stringOrNull(JSONObject o, String key) {
        String s = AlbumRef.string(o, key);
        return s == null ? JSONObject.NULL : s;
    }
}
