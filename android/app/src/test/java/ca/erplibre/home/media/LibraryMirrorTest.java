package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The native copy of the library's roots and albums: written as JS sends
 * it, read back with only the entries that make a valid album reference
 * under a listed root, and bounded in size.
 */
public class LibraryMirrorTest {

    static final String MUSIC = "saf-0123456789abcdef";
    static final String TREE = "content://com.example.documents/tree/music";
    static final String A = "0123456789abcdef01234567";
    static final String B = "89abcdef0123456789abcdef";
    static final String C = "fedcba9876543210fedcba98";

    /** PlayerPrefs.Backing over a map. */
    static final class Memory implements PlayerPrefs.Backing {
        final Map<String, String> values = new HashMap<>();

        @Override
        public String get(String key) {
            return values.get(key);
        }

        @Override
        public void put(String key, String value) {
            values.put(key, value);
        }

        @Override
        public void remove(String key) {
            values.remove(key);
        }

        @Override
        public Set<String> keys() {
            return values.keySet();
        }
    }

    static JSONObject root(String id, String kind, String uri, String name) throws JSONException {
        return new JSONObject().put("id", id).put("kind", kind).put("uri", uri).put("name", name);
    }

    static JSONObject album(String id, String rootId, String relPath, String name) throws JSONException {
        return new JSONObject().put("id", id).put("rootId", rootId).put("relPath", relPath).put("name", name);
    }

    @Test
    public void write_then_read_round_trips() throws JSONException {
        Memory m = new Memory();
        LibraryMirror mirror = new LibraryMirror(m);
        mirror.write(
            new JSONArray().put(root(MUSIC, "saf", TREE, "Music")).put(root("phone", "mediastore", "mediastore:external", "Phone")),
            new JSONArray().put(album(A, MUSIC, "Kids/Album A", "Album A")).put(album(B, "phone", "Download", "Download")),
            1767225600000L);
        assertEquals("2026-01-01T00:00:00.000Z", m.get("updatedAt"));
        assertEquals("[\"" + A + "\",\"" + MUSIC + "\",\"Kids/Album A\",\"Album A\"]",
            new JSONArray(m.get("albums")).getJSONArray(0).toString());

        List<LibraryMirror.Root> roots = mirror.roots();
        assertEquals(2, roots.size());
        assertEquals(MUSIC, roots.get(0).id);
        assertEquals("saf", roots.get(0).kind);
        assertEquals(TREE, roots.get(0).uri);
        assertEquals("Music", roots.get(0).name);

        List<LibraryMirror.Album> albums = mirror.albums();
        assertEquals(2, albums.size());
        LibraryMirror.Album a = albums.get(0);
        assertEquals(A, a.id);
        assertEquals(MUSIC, a.rootId);
        assertEquals("Kids/Album A", a.relPath);
        assertEquals("Album A", a.name);
        AlbumRef ref = a.ref();
        assertEquals(A, ref.albumId);
        assertEquals("Album A", ref.albumName);
        assertEquals("saf", ref.rootKind);
        assertEquals(TREE, ref.rootUri);
        assertEquals("Kids/Album A", ref.relPath);
        assertEquals(AlbumRef.MEDIASTORE_URI, albums.get(1).ref().rootUri);
    }

    @Test
    public void invalid_entries_and_orphan_albums_are_skipped() throws JSONException {
        LibraryMirror mirror = new LibraryMirror(new Memory());
        mirror.write(
            new JSONArray()
                .put(root(MUSIC, "saf", TREE, "Music"))
                .put(root("saf-fedcba9876543210", "file", "file:///sdcard/Music", "Elsewhere"))
                .put("not an object"),
            new JSONArray()
                .put(album(A, MUSIC, "Kids/Album A", "Album A"))
                .put(album("XYZ", MUSIC, "Kids/X", "X"))
                .put(album(B, MUSIC, "../a", "a"))
                .put(album(C, "saf-fedcba9876543210", "Y", "Y"))
                .put(album(C, "saf-1111111111111111", "Z", "Z"))
                .put(42),
            1L);
        List<LibraryMirror.Root> roots = mirror.roots();
        assertEquals(1, roots.size());
        assertEquals(MUSIC, roots.get(0).id);
        List<LibraryMirror.Album> albums = mirror.albums();
        assertEquals(1, albums.size());
        assertEquals(A, albums.get(0).id);
    }

    @Test
    public void refuses_more_than_max_albums() throws JSONException {
        Memory m = new Memory();
        LibraryMirror mirror = new LibraryMirror(m);
        JSONArray albums = new JSONArray();
        for (int i = 0; i <= LibraryMirror.MAX_ALBUMS; i++) albums.put(album(A, MUSIC, "a" + i, "a"));
        try {
            mirror.write(new JSONArray().put(root(MUSIC, "saf", TREE, "Music")), albums, 1L);
            fail("more than MAX_ALBUMS is refused");
        } catch (IllegalArgumentException e) {
            assertEquals("invalid_arguments", e.getMessage());
        }
        try {
            mirror.write(null, new JSONArray(), 1L);
            fail("a missing array is refused");
        } catch (IllegalArgumentException e) {
            assertEquals("invalid_arguments", e.getMessage());
        }
        assertTrue("nothing is written", m.values.isEmpty());
    }

    @Test
    public void an_unparsable_value_reads_as_empty() {
        Memory m = new Memory();
        m.put("roots", "{");
        m.put("albums", "{\"a\":1}");
        LibraryMirror mirror = new LibraryMirror(m);
        assertTrue(mirror.roots().isEmpty());
        assertTrue(mirror.albums().isEmpty());
        assertTrue(new LibraryMirror(new Memory()).albums().isEmpty());
    }
}
