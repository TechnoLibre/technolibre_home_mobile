package ca.erplibre.home.media;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.HashSet;
import java.util.Set;

/**
 * The player's native storage, readable without the WebView: the
 * SharedPreferences file FILE, private to the app, written with apply().
 * It holds the mirrored texts (key "strings") and, from the resume, the
 * last session and the position of each album; tree URIs and file names
 * only, no token, server or note. Backing is the view the pure classes
 * read and write, a map in the tests.
 */
final class PlayerPrefs {

    static final String FILE = "erplibre_media_player";

    /** String values by key. */
    interface Backing {
        String get(String key);

        void put(String key, String value);

        void remove(String key);

        Set<String> keys();
    }

    private PlayerPrefs() {}

    static Backing of(Context c) {
        return of(c, FILE);
    }

    /** The private SharedPreferences file named file, as a Backing; LibraryMirror reads its own file this way. */
    static Backing of(Context c, String file) {
        final SharedPreferences prefs = c.getSharedPreferences(file, Context.MODE_PRIVATE);
        return new Backing() {
            @Override
            public String get(String key) {
                try {
                    return prefs.getString(key, null);
                } catch (ClassCastException e) {
                    return null;
                }
            }

            @Override
            public void put(String key, String value) {
                prefs.edit().putString(key, value).apply();
            }

            @Override
            public void remove(String key) {
                prefs.edit().remove(key).apply();
            }

            @Override
            public Set<String> keys() {
                return new HashSet<>(prefs.getAll().keySet());
            }
        };
    }
}
