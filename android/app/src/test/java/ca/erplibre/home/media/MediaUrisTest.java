package ca.erplibre.home.media;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;

/**
 * MediaUris: the plugin opens a document of a held tree, or the held tree
 * itself for a scan; every other URI the WebView could send is refused.
 */
public class MediaUrisTest {

    private static final String OWN = "ca.example.app";
    private static final String DOCS = "content://com.android.externalstorage.documents";
    private static final String TREE = DOCS + "/tree/primary%3AMusic";
    private static final String TRACK = TREE + "/document/primary%3AMusic%2FDisc%202%2F01.mp3";

    private static MediaUris.Allowed trees(String... held) {
        return new MediaUris.Allowed(Arrays.asList(held), OWN);
    }

    @Test
    public void a_held_tree_is_scanned() {
        assertTrue(trees(TREE).tree(TREE));
    }

    @Test
    public void a_document_of_a_held_tree_is_opened() {
        assertTrue(trees(TREE).item(TRACK));
        assertTrue(trees(TREE).item(TREE + "/document/primary%3AMusic%2Fcover.jpg"));
    }

    @Test
    public void escapes_compare_decoded() {
        assertTrue(trees(TREE).item(DOCS + "/tree/primary%3aMusic/document/primary%3aMusic%2F01.mp3"));
        assertTrue(trees(DOCS + "/tree/primary%3aMusic").tree(TREE));
    }

    @Test
    public void an_opaque_document_id_of_a_held_tree_is_left_to_the_provider() {
        String mtp = "content://com.android.mtp.documents/tree/12";
        assertTrue(trees(mtp).item(mtp + "/document/345"));
    }

    @Test
    public void a_tree_not_held_is_refused() {
        MediaUris.Allowed a = trees(TREE);
        assertFalse(a.tree(DOCS + "/tree/primary%3AMovies"));
        assertFalse(a.item(DOCS + "/tree/primary%3AMovies/document/primary%3AMovies%2Fx.mp4"));
        assertFalse(a.item("content://com.example.docs/tree/primary%3AMusic/document/primary%3AMusic%2F01.mp3"));
        assertFalse(trees().item(TRACK));
    }

    @Test
    public void a_scan_takes_a_tree_not_a_document() {
        assertFalse(trees(TREE).tree(TRACK));
        assertFalse(trees(TREE).item(TREE));
    }

    @Test
    public void a_single_document_grant_is_no_tree() {
        String document = DOCS + "/document/primary%3AMusic%2F01.mp3";
        MediaUris.Allowed a = trees(document);
        assertFalse(a.item(document));
        assertFalse(a.item(DOCS + "/tree/primary%3AMusic%2F01.mp3/document/primary%3AMusic%2F01.mp3"));
    }

    @Test
    public void other_schemes_are_refused() {
        MediaUris.Allowed a = trees(TREE);
        assertFalse(a.item("file:///data/data/ca.example.app/files/private.jpg"));
        assertFalse(a.item("file:///sdcard/Music/01.mp3"));
        assertFalse(a.item("http://example.com/01.mp3"));
        assertFalse(a.item("https://example.com/01.mp3"));
        assertFalse(a.item("android.resource://ca.example.app/raw/sound"));
        assertFalse(a.item("CONTENT://com.android.externalstorage.documents/tree/primary%3AMusic/document/x"));
        assertFalse(a.item("/storage/emulated/0/Music/01.mp3"));
        assertFalse(a.item(""));
        assertFalse(a.item(null));
        assertFalse(a.tree(null));
    }

    @Test
    public void the_apps_own_authorities_are_refused_even_held() {
        String provider = "content://" + OWN + ".fileprovider/tree/files";
        MediaUris.Allowed a = trees(provider, "content://" + OWN + "/tree/files");
        assertFalse(a.tree(provider));
        assertFalse(a.item(provider + "/document/private.jpg"));
        assertFalse(a.item("content://" + OWN + "/tree/files/document/private.jpg"));
    }

    @Test
    public void a_query_a_fragment_or_another_shape_is_refused() {
        MediaUris.Allowed a = trees(TREE);
        assertFalse(a.item(TRACK + "?x=1"));
        assertFalse(a.item(TRACK + "#x"));
        assertFalse(a.item(TRACK + "/extra"));
        assertFalse(a.item(TREE + "/document/"));
        assertFalse(a.item(TREE + "/children/primary%3AMusic"));
        assertFalse(a.item(DOCS + "//tree/primary%3AMusic/document/x"));
        assertFalse(a.item("content://0@com.android.externalstorage.documents/tree/primary%3AMusic/document/x"));
        assertFalse(a.item("content://com.android.externalstorage.documents:80/tree/primary%3AMusic/document/x"));
        assertFalse(a.tree(TREE + "/"));
    }

    @Test
    public void a_malformed_escape_is_refused() {
        assertFalse(trees(TREE).item(TREE + "/document/primary%3AMusic%2"));
        assertFalse(trees(TREE).item(TREE + "/document/primary%zzMusic"));
        assertFalse(trees(TREE).item(TREE + "/document/%C3"));
    }
}
