package ca.erplibre.home.media;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.util.Collections;
import java.util.Map;

/**
 * The last queue the player kept: it reads back as written, titled like
 * the notification, and says whether it was one song played alone.
 */
public class LastSessionTest {

    private static final String TREE = "content://com.android.externalstorage.documents/tree/primary%3AMusic";

    private static AlbumRef album() throws JSONException {
        return AlbumRef.parse(new JSONObject()
            .put("albumId", "8edcf75868ca6a4a2b45d4ea")
            .put("albumName", "Disc 2")
            .put("rootId", "saf-4a60582223b3b711")
            .put("rootKind", "saf")
            .put("rootUri", TREE)
            .put("relPath", "Disc 2"));
    }

    private static LastSession session(Map<String, String[]> tags) throws JSONException {
        return new LastSession(album(), "10 a.flac", 61_000, true, "all", tags);
    }

    @Test
    public void round_trip() throws JSONException {
        LastSession s = session(Collections.singletonMap("10 a.flac", new String[] {"Dix", null}));
        LastSession back = LastSession.parse(s.toJson().toString());
        assertEquals(album().toJson().toString(), back.album.toJson().toString());
        assertEquals("10 a.flac", back.fileName);
        assertEquals(61_000, back.positionMs);
        assertTrue(back.shuffle);
        assertEquals("all", back.repeat);
        assertArrayEquals(new String[] {"Dix", null}, back.tags.get("10 a.flac"));
        assertEquals(s.toJson().toString(), back.toJson().toString());
    }

    @Test
    public void titled_by_the_tag_else_the_file_name() throws JSONException {
        assertEquals("Dix", session(Collections.singletonMap("10 a.flac", new String[] {"Dix", null})).title());
        assertEquals("10 a", session(Collections.<String, String[]>emptyMap()).title());
        assertEquals("10 a", session(Collections.singletonMap("10 a.flac", new String[] {" ", null})).title());
    }

    @Test
    public void refuses_what_it_cannot_resume() throws JSONException {
        JSONObject good = session(Collections.<String, String[]>emptyMap()).toJson();
        for (JSONObject bad : new JSONObject[] {
            new JSONObject(good.toString()).put("repeat", "loop"),
            new JSONObject(good.toString()).put("fileName", ""),
            new JSONObject(good.toString()).put("album", new JSONObject().put("albumId", "x")),
        }) {
            try {
                LastSession.parse(bad.toString());
                fail("refused: " + bad);
            } catch (IllegalArgumentException e) {
                assertEquals("invalid_arguments", e.getMessage());
            }
        }
        for (String bad : new String[] {null, "{", "[]"}) {
            try {
                LastSession.parse(bad);
                fail("refused: " + bad);
            } catch (IllegalArgumentException e) {
                assertEquals("invalid_arguments", e.getMessage());
            }
        }
    }

    @Test
    public void single_round_trips_and_defaults_to_false() throws JSONException {
        LastSession plain = session(Collections.<String, String[]>emptyMap());
        assertFalse(plain.single);
        assertFalse(plain.toJson().has("single"));
        assertFalse(LastSession.parse(plain.toJson().toString()).single);
        LastSession alone = new LastSession(album(), "10 a.flac", 5_000, false, "off",
            Collections.<String, String[]>emptyMap(), true);
        assertTrue(alone.toJson().getBoolean("single"));
        LastSession back = LastSession.parse(alone.toJson().toString());
        assertTrue(back.single);
        assertEquals("10 a.flac", back.fileName);
        assertEquals(5_000, back.positionMs);
    }

    @Test
    public void a_negative_position_reads_as_zero() throws JSONException {
        JSONObject o = session(Collections.<String, String[]>emptyMap()).toJson().put("positionMs", -4);
        assertEquals(0, LastSession.parse(o.toString()).positionMs);
    }
}
