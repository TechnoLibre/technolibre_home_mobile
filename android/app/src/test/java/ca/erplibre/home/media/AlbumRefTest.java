package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;

import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

/**
 * AlbumRef accepts the album of a scanned root, a SAF tree or the phone
 * source, and refuses any field that could name another folder or lie
 * about its source.
 */
public class AlbumRefTest {

    private static final String TREE = "content://com.android.externalstorage.documents/tree/primary%3AMusic";

    private static JSONObject saf() throws JSONException {
        return new JSONObject()
            .put("albumId", "8edcf75868ca6a4a2b45d4ea")
            .put("albumName", "Disc 2")
            .put("rootId", "saf-4a60582223b3b711")
            .put("rootKind", "saf")
            .put("rootUri", TREE)
            .put("relPath", "Disc 2");
    }

    private static void refused(JSONObject o) {
        try {
            AlbumRef.parse(o);
            fail("refused: " + o);
        } catch (IllegalArgumentException e) {
            assertEquals("invalid_arguments", e.getMessage());
        }
    }

    @Test
    public void parses_a_saf_album() throws JSONException {
        AlbumRef a = AlbumRef.parse(saf());
        assertEquals("8edcf75868ca6a4a2b45d4ea", a.albumId);
        assertEquals("Disc 2", a.albumName);
        assertEquals("saf-4a60582223b3b711", a.rootId);
        assertEquals("saf", a.rootKind);
        assertEquals(TREE, a.rootUri);
        assertEquals("Disc 2", a.relPath);
        AlbumRef back = AlbumRef.parse(a.toJson());
        assertEquals(a.toJson().toString(), back.toJson().toString());
        assertEquals("Disc 2", back.relPath);
    }

    @Test
    public void parses_the_phone_source() throws JSONException {
        AlbumRef a = AlbumRef.parse(saf()
            .put("rootKind", "mediastore")
            .put("rootUri", "mediastore:external")
            .put("rootId", "phone")
            .put("relPath", ""));
        assertEquals("mediastore", a.rootKind);
        assertEquals("", a.relPath);
    }

    @Test
    public void refuses_what_could_escape_or_lie() throws JSONException {
        refused(saf().put("albumId", "8EDCF75868CA6A4A2B45D4EA"));
        refused(saf().put("rootKind", "file"));
        refused(saf().put("rootUri", "file:///sdcard/Music"));
        refused(saf().put("rootKind", "mediastore").put("rootUri", "content://media/external"));
        refused(saf().put("relPath", "/Disc 2"));
        refused(saf().put("relPath", "Disc 2/"));
        refused(saf().put("relPath", "A//B"));
        refused(saf().put("relPath", "A/../B"));
        refused(saf().put("relPath", "."));
        JSONObject noPath = saf();
        noPath.remove("relPath");
        refused(noPath);
        refused(saf().put("rootId", ""));
        refused(null);
    }
}
