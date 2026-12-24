package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.json.JSONArray;
import org.json.JSONException;
import org.junit.Test;

/**
 * How a media tag finds its album in the native mirror: by root and path
 * first, then by its name, the path telling apart albums of the same
 * name, and a code when none or several are left.
 */
public class TagAlbumResolverTest {

    private static final String MUSIC = "saf-0123456789abcdef";
    private static final String STORAGE = "saf-fedcba9876543210";
    private static final String GONE = "saf-1111111111111111";
    private static final String MUSIC_TREE = "content://com.example.documents/tree/music";
    private static final String STORAGE_TREE = "content://com.example.documents/tree/storage";

    private static final String KIDS_A = "0123456789abcdef01234567";
    private static final String OTHER_A = "89abcdef0123456789abcdef";
    private static final String DISC_X = "fedcba9876543210fedcba98";
    private static final String DISC_Y = "00112233445566778899aabb";
    private static final String LONG = "ffeeddccbbaa998877665544";
    private static final String ETE = "aabbccddeeff001122334455";

    private static final String LONG_NAME;

    static {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < 13; i++) b.append("Long names");
        LONG_NAME = b.toString();
    }

    /** The mirror of three roots and their albums. */
    private static LibraryMirror mirror() throws JSONException {
        LibraryMirror m = new LibraryMirror(new LibraryMirrorTest.Memory());
        m.write(
            new JSONArray()
                .put(LibraryMirrorTest.root(MUSIC, "saf", MUSIC_TREE, "Music"))
                .put(LibraryMirrorTest.root(STORAGE, "saf", STORAGE_TREE, "Storage"))
                .put(LibraryMirrorTest.root("phone", "mediastore", "mediastore:external", "Phone")),
            new JSONArray()
                .put(LibraryMirrorTest.album(KIDS_A, MUSIC, "Kids/Album A", "Album A"))
                .put(LibraryMirrorTest.album(OTHER_A, "phone", "Download/Album A", "Album A"))
                .put(LibraryMirrorTest.album(DISC_X, STORAGE, "Artist X/Disc 2", "Disc 2"))
                .put(LibraryMirrorTest.album(DISC_Y, STORAGE, "Artist Y/Disc 2", "Disc 2"))
                .put(LibraryMirrorTest.album(LONG, STORAGE, "Long", LONG_NAME))
                .put(LibraryMirrorTest.album(ETE, "phone", "\u00c9t\u00e9", "\u00c9t\u00e9")),
            1L);
        return m;
    }

    private static TagAlbumResolver.Result resolve(String rootId, String relPath, String name) throws JSONException {
        LibraryMirror m = mirror();
        return TagAlbumResolver.resolve(MediaTag.album(rootId, relPath, name, null, false), m.roots(), m.albums());
    }

    @Test
    public void the_exact_root_and_path_wins() throws JSONException {
        TagAlbumResolver.Result r = resolve(MUSIC, "Kids/Album A", "Album A");
        assertNull(r.code);
        assertEquals(KIDS_A, r.album.albumId);
        assertEquals("saf", r.album.rootKind);
        assertEquals(MUSIC_TREE, r.album.rootUri);
        assertEquals("Kids/Album A", r.album.relPath);
        assertEquals("Album A", r.album.albumName);
    }

    @Test
    public void a_changed_root_falls_back_to_the_unique_name() throws JSONException {
        LibraryMirror m = new LibraryMirror(new LibraryMirrorTest.Memory());
        m.write(
            new JSONArray().put(LibraryMirrorTest.root(STORAGE, "saf", STORAGE_TREE, "Storage")),
            new JSONArray().put(LibraryMirrorTest.album(KIDS_A, STORAGE, "Music/Kids/Album A", "Album A")),
            1L);
        TagAlbumResolver.Result r = TagAlbumResolver.resolve(
            MediaTag.album(GONE, "Kids/Album A", "album a ", null, false), m.roots(), m.albums());
        assertNull(r.code);
        assertEquals(KIDS_A, r.album.albumId);
        assertEquals(STORAGE, r.album.rootId);
        assertEquals(STORAGE_TREE, r.album.rootUri);
        assertEquals("Music/Kids/Album A", r.album.relPath);
    }

    @Test
    public void two_albums_of_that_name_are_ambiguous_unless_the_path_tells() throws JSONException {
        TagAlbumResolver.Result y = resolve(GONE, "Artist Y/Disc 2", "Disc 2");
        assertNull(y.code);
        assertEquals(DISC_Y, y.album.albumId);
        TagAlbumResolver.Result both = resolve(GONE, "Disc 2", "Disc 2");
        assertNull(both.album);
        assertEquals("ambiguous", both.code);
        assertEquals("ambiguous", resolve(GONE, "", "Disc 2").code);
    }

    @Test
    public void nothing_found_is_not_found() throws JSONException {
        TagAlbumResolver.Result r = resolve(GONE, "Kids/Album B", "Album B");
        assertNull(r.album);
        assertEquals("not_found", r.code);
        assertEquals("not_found", TagAlbumResolver.resolve(MediaTag.album(MUSIC, "Kids/Album A", "Album A", null, false),
            new LibraryMirror(new LibraryMirrorTest.Memory()).roots(),
            new LibraryMirror(new LibraryMirrorTest.Memory()).albums()).code);
    }

    @Test
    public void a_cut_name_still_falls_back() throws JSONException {
        assertEquals(130, LONG_NAME.length());
        TagAlbumResolver.Result r = resolve(GONE, "Elsewhere/Long", MediaTag.cutName(LONG_NAME));
        assertNull(r.code);
        assertEquals(LONG, r.album.albumId);
    }

    @Test
    public void names_compare_in_nfc() throws JSONException {
        TagAlbumResolver.Result r = resolve(GONE, "Elsewhere", "E\u0301te\u0301");
        assertNull(r.code);
        assertEquals(ETE, r.album.albumId);
        assertEquals(TagAlbumResolver.fold("\u00c9t\u00e9"), TagAlbumResolver.fold(" E\u0301TE\u0301 "));
    }

    @Test
    public void a_control_tag_names_no_album() throws JSONException {
        LibraryMirror m = mirror();
        TagAlbumResolver.Result r = TagAlbumResolver.resolve(MediaTag.control(MediaTag.Action.TOGGLE), m.roots(), m.albums());
        assertNull(r.album);
        assertEquals("invalid_arguments", r.code);
    }
}
