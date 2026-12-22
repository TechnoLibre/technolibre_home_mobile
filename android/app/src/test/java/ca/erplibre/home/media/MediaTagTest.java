package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * MediaTag reads the shared fixture exactly as mediaTag.ts does: each
 * valid text parses to the fixture's tag and encodes back to itself, each
 * invalid text is refused. A tag is external input, so both readers must
 * refuse the same texts.
 */
public class MediaTagTest {

    /** The fixture the TS tests read, from the module directory. */
    private static final File FIXTURE = new File("../../src/__tests__/fixtures/mediaTags.json");

    private static final String ROOT = "saf-0123456789abcdef";

    private static JSONObject fixture() throws IOException, JSONException {
        return new JSONObject(new String(Files.readAllBytes(FIXTURE.toPath()), StandardCharsets.UTF_8));
    }

    /** The invalid case of the fixture whose why is why. */
    private static String invalidText(String why) throws IOException, JSONException {
        JSONArray cases = fixture().getJSONArray("invalid");
        for (int i = 0; i < cases.length(); i++) {
            JSONObject c = cases.getJSONObject(i);
            if (why.equals(c.getString("why"))) return c.getString("text");
        }
        throw new AssertionError("no fixture case: " + why);
    }

    private static void refused(String text, String why) {
        try {
            MediaTag.parse(text);
            fail("accepted (" + why + "): " + text);
        } catch (IllegalArgumentException e) {
            assertEquals(why, "invalid_arguments", e.getMessage());
        }
    }

    private static void albumRefused(String rootId, String relPath, String name, String file) {
        try {
            MediaTag.album(rootId, relPath, name, file, false);
            fail("accepted: " + rootId + " " + relPath + " " + name + " " + file);
        } catch (IllegalArgumentException e) {
            assertEquals("invalid_arguments", e.getMessage());
        }
    }

    @Test
    public void every_fixture_case_parses_as_the_fixture_says() throws IOException, JSONException {
        JSONObject fixture = fixture();
        JSONArray valid = fixture.getJSONArray("valid");
        assertTrue(valid.length() >= 10);
        for (int i = 0; i < valid.length(); i++) {
            JSONObject c = valid.getJSONObject(i);
            String text = c.getString("text");
            JSONObject want = c.getJSONObject("tag");
            MediaTag tag = MediaTag.parse(text);
            assertEquals(text, want.getString("action"), tag.action.wire);
            assertEquals(text, AlbumRef.string(want, "rootId"), tag.rootId);
            assertEquals(text, AlbumRef.string(want, "relPath"), tag.relPath);
            assertEquals(text, AlbumRef.string(want, "name"), tag.name);
            assertEquals(text, AlbumRef.string(want, "file"), tag.file);
            assertEquals(text, "single".equals(AlbumRef.string(want, "mode")), tag.single);
            assertEquals(text, text, tag.encode());
        }
        JSONArray invalid = fixture.getJSONArray("invalid");
        assertTrue(invalid.length() >= 30);
        for (int i = 0; i < invalid.length(); i++) {
            JSONObject c = invalid.getJSONObject(i);
            refused(c.getString("text"), c.getString("why"));
        }
    }

    @Test
    public void refuses_uris_climbing_paths_and_unknown_actions() {
        albumRefused(ROOT, "../Music", "A", null);
        albumRefused(ROOT, "Kids/Album A", "http://example.com", null);
        albumRefused(ROOT, "Kids/Album A", "Album A", "content://com.example.docs/a.mp3");
        albumRefused("content://com.example.docs/tree/x", "", "A", null);
        albumRefused(null, "", "A", null);
        assertNull(MediaTag.Action.of("play"));
        assertNull(MediaTag.Action.of(null));
        assertEquals(MediaTag.Action.VOLUME_UP, MediaTag.Action.of("volume_up"));
        try {
            MediaTag.control(MediaTag.Action.ALBUM);
            fail("album as a control");
        } catch (IllegalArgumentException e) {
            assertEquals("invalid_arguments", e.getMessage());
        }
    }

    @Test
    public void duplicate_or_reordered_keys_are_refused() throws IOException, JSONException {
        refused(invalidText("duplicate root"), "duplicate root");
        refused(invalidText("keys reordered"), "keys reordered");
        refused(invalidText("file after mode"), "file after mode");
    }

    @Test
    public void encode_escapes_only_backslash_and_quote() {
        assertEquals("\"a\\\\b\\\"c/é\"", MediaTag.quote("a\\b\"c/é"));
    }

    @Test
    public void a_colon_is_not_a_uri() {
        MediaTag tag = MediaTag.album(ROOT, "Mozart:Requiem", "Mozart:Requiem", "Act2:Finale.mp3", true);
        assertEquals("Act2:Finale.mp3", tag.file);
        assertTrue(tag.single);
        assertEquals(tag.encode(), MediaTag.parse(tag.encode()).encode());
        albumRefused(ROOT, "", "content://x", null);
    }

    @Test
    public void control_tags_are_short() {
        String text = MediaTag.control(MediaTag.Action.TOGGLE).encode();
        assertEquals("{\"t\":\"erplibre.media\",\"v\":1,\"a\":\"toggle\"}", text);
        assertEquals(41, text.getBytes(StandardCharsets.UTF_8).length);
        assertFalse(MediaTag.parse(text).single);
    }

    @Test
    public void cut_name_keeps_surrogate_pairs() {
        StringBuilder emoji = new StringBuilder("a");
        for (int i = 0; i < 60; i++) emoji.append("😀");
        assertEquals(121, emoji.length());
        String cut = MediaTag.cutName(emoji.toString());
        assertEquals(119, cut.length());
        assertEquals(emoji.substring(0, 119), cut);
        String ascii120 = repeat('x', 120);
        assertEquals(ascii120, MediaTag.cutName(ascii120));
        assertEquals(ascii120, MediaTag.cutName(ascii120 + "x"));
    }

    @Test
    public void only_the_media_external_type_with_strict_utf8_is_read() {
        byte[] control = MediaTag.control(MediaTag.Action.NEXT).encode().getBytes(StandardCharsets.UTF_8);
        byte[] type = MediaTag.TYPE.getBytes(StandardCharsets.US_ASCII);
        assertEquals(MediaTag.Action.NEXT, MediaTag.ofRecord((short) 4, type, control).action);
        notMedia((short) 2, type, control);
        notMedia((short) 4, "erplibre.ca:open".getBytes(StandardCharsets.US_ASCII), control);
        notMedia((short) 4, "Erplibre.ca:media".getBytes(StandardCharsets.US_ASCII), control);
        notMedia((short) 4, null, control);
        try {
            MediaTag.ofRecord((short) 4, type, new byte[] {0x7b, (byte) 0xff});
            fail("malformed UTF-8 accepted");
        } catch (IllegalArgumentException e) {
            assertEquals("invalid_arguments", e.getMessage());
        }
        try {
            MediaTag.ofRecord((short) 4, type, null);
            fail("no payload accepted");
        } catch (IllegalArgumentException e) {
            assertEquals("invalid_arguments", e.getMessage());
        }
    }

    private static void notMedia(short tnf, byte[] type, byte[] payload) {
        try {
            MediaTag.ofRecord(tnf, type, payload);
            fail("read as media: tnf " + tnf);
        } catch (IllegalArgumentException e) {
            assertEquals("not_media", e.getMessage());
        }
    }

    private static String repeat(char c, int n) {
        StringBuilder b = new StringBuilder(n);
        for (int i = 0; i < n; i++) b.append(c);
        return b.toString();
    }
}
