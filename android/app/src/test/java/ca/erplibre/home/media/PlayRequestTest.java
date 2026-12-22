package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

/** PlayRequest reads the album, the start, the tags and the strings JavaScript sends. */
public class PlayRequestTest {

    private static JSONObject album() throws JSONException {
        return new JSONObject()
            .put("albumId", "8edcf75868ca6a4a2b45d4ea")
            .put("albumName", "Disc 2")
            .put("rootId", "saf-4a60582223b3b711")
            .put("rootKind", "saf")
            .put("rootUri", "content://com.android.externalstorage.documents/tree/primary%3AMusic")
            .put("relPath", "Disc 2");
    }

    private static void invalid(String json) {
        try {
            PlayRequest.parse(json);
            fail("invalid: " + json);
        } catch (IllegalArgumentException e) {
            assertEquals("invalid_arguments", e.getMessage());
        }
    }

    @Test
    public void parses_start_file_position_tags_and_strings() throws JSONException {
        JSONObject tag = new JSONObject().put("title", "Deux").put("artist", JSONObject.NULL);
        String json = new JSONObject()
            .put("album", album())
            .put("startFile", "2 b.flac")
            .put("positionMs", 61000)
            .put("tags", new JSONObject().put("2 b.flac", tag))
            .put("strings", new JSONObject().put("stop", "Stop"))
            .toString();
        PlayRequest r = PlayRequest.parse(json);
        assertEquals("8edcf75868ca6a4a2b45d4ea", r.album.albumId);
        assertEquals("2 b.flac", r.startFile);
        assertEquals(61000L, r.positionMs);
        assertEquals("Deux", r.tags.get("2 b.flac")[0]);
        assertNull(r.tags.get("2 b.flac")[1]);
        assertEquals("Stop", r.strings.get("stop"));
    }

    @Test
    public void missing_start_and_negative_position_mean_the_beginning() throws JSONException {
        PlayRequest r = PlayRequest.parse(new JSONObject().put("album", album()).put("positionMs", -5).toString());
        assertNull(r.startFile);
        assertEquals(0L, r.positionMs);
        assertTrue(r.tags.isEmpty());
        assertTrue(r.strings.isEmpty());
    }

    @Test
    public void garbage_is_invalid_arguments() throws JSONException {
        invalid("{");
        invalid("[]");
        invalid(null);
        invalid(new JSONObject().put("startFile", "a.mp3").toString());
        invalid(new JSONObject().put("album", album().put("relPath", "../x")).toString());
    }
}
