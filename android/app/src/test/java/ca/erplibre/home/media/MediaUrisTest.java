package ca.erplibre.home.media;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * MediaUris: the plugin opens a document of a held tree, the held tree
 * itself for a scan, or a MediaStore item of a granted kind; every other
 * URI the WebView could send is refused.
 */
public class MediaUrisTest {

    private static final String OWN = "ca.example.app";
    private static final String DOCS = "content://com.android.externalstorage.documents";
    private static final String TREE = DOCS + "/tree/primary%3AMusic";
    private static final String TRACK = TREE + "/document/primary%3AMusic%2FDisc%202%2F01.mp3";
    private static final String AUDIO = "content://media/external/audio/media";
    private static final String VIDEO = "content://media/external/video/media";

    private static MediaUris.Allowed allowed(List<String> held, boolean audio, boolean video) {
        return new MediaUris.Allowed(held, OWN, AUDIO, audio, VIDEO, video);
    }

    private static MediaUris.Allowed trees(String... held) {
        return allowed(Arrays.asList(held), false, false);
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
        MediaUris.Allowed a = allowed(Collections.singletonList(TREE), true, true);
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

    @Test
    public void a_media_store_item_of_a_granted_kind_is_opened() {
        assertTrue(allowed(Collections.emptyList(), true, false).item(AUDIO + "/42"));
        assertTrue(allowed(Collections.emptyList(), false, true).item(VIDEO + "/7"));
    }

    @Test
    public void a_media_store_item_of_a_kind_not_granted_is_refused() {
        assertFalse(allowed(Collections.emptyList(), false, false).item(AUDIO + "/42"));
        assertFalse(allowed(Collections.emptyList(), true, false).item(VIDEO + "/7"));
        assertFalse(allowed(Collections.emptyList(), false, true).item(AUDIO + "/42"));
    }

    @Test
    public void only_the_exact_media_store_item_form_is_opened() {
        MediaUris.Allowed a = allowed(Collections.emptyList(), true, true);
        assertFalse(a.item(AUDIO));
        assertFalse(a.item(AUDIO + "/"));
        assertFalse(a.item(AUDIO + "/-1"));
        assertFalse(a.item(AUDIO + "/42/albumart"));
        assertFalse(a.item(AUDIO + "/42?limit=1"));
        assertFalse(a.item(AUDIO + "/4x2"));
        assertFalse(a.item("content://media/external/images/media/42"));
        assertFalse(a.item("content://media/external/file/42"));
        assertFalse(a.item("content://media/internal/audio/media/42"));
        assertFalse(a.tree(AUDIO + "/42"));
    }
}
