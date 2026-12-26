package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;

import org.junit.Test;

/**
 * What a share from another app must be to reach the send screen: a
 * picture or a sound, a content: URI the sender's read grant covers, from
 * a provider that is not this app's own.
 */
public class ShareForwardTest {

    private static final String OWN = "ca.erplibre.home";
    private static final int GRANT = ShareForward.FLAG_GRANT_READ_URI_PERMISSION;
    private static final String STREAM = "content://com.example.gallery.provider/item/12";

    @Test
    public void action_is_the_apps_own() {
        assertEquals("ca.erplibre.home.nfctransfer.SEND", ShareForward.ACTION);
        assertEquals(0x00000001, ShareForward.FLAG_GRANT_READ_URI_PERMISSION);
    }

    @Test
    public void pictures_and_sounds_only() {
        assertTrue(ShareForward.sendableType("image/jpeg"));
        assertTrue(ShareForward.sendableType("image/*"));
        assertTrue(ShareForward.sendableType("Audio/MPEG"));
        assertFalse(ShareForward.sendableType("video/mp4"));
        assertFalse(ShareForward.sendableType("text/plain"));
        assertFalse(ShareForward.sendableType("image"));
        assertFalse(ShareForward.sendableType("*/*"));
        assertFalse(ShareForward.sendableType(""));
        assertFalse(ShareForward.sendableType(null));
    }

    @Test
    public void content_uri_under_the_senders_grant() {
        assertTrue(ShareForward.readable("content", "com.example.gallery.provider", GRANT, true, OWN));
        assertTrue(ShareForward.readable("CONTENT", "media", GRANT | 0x10000000, true, OWN));
    }

    @Test
    public void no_grant_is_refused() {
        assertFalse("no grant flag", ShareForward.readable("content", "com.example.gallery.provider", 0, true, OWN));
        assertFalse("grant not covering the stream",
            ShareForward.readable("content", "com.example.gallery.provider", GRANT, false, OWN));
    }

    @Test
    public void other_schemes_are_refused() {
        assertFalse(ShareForward.readable("file", "", GRANT, true, OWN));
        assertFalse(ShareForward.readable("https", "example.com", GRANT, true, OWN));
        assertFalse(ShareForward.readable(null, "com.example.gallery.provider", GRANT, true, OWN));
        assertFalse(ShareForward.readable("content", null, GRANT, true, OWN));
        assertFalse(ShareForward.readable("content", "", GRANT, true, OWN));
    }

    @Test
    public void own_providers_are_refused() {
        assertFalse(ShareForward.readable("content", OWN, GRANT, true, OWN));
        assertFalse(ShareForward.readable("content", OWN + ".fileprovider", GRANT, true, OWN));
        assertFalse("user prefix", ShareForward.readable("content", "10@" + OWN + ".fileprovider", GRANT, true, OWN));
        assertFalse("case", ShareForward.readable("content", "CA.ERPLIBRE.HOME.FileProvider", GRANT, true, OWN));
        assertTrue("a longer package is another app",
            ShareForward.readable("content", OWN + "x.provider", GRANT, true, OWN));
    }

    @Test
    public void foreign_needs_no_grant_and_refuses_the_own_providers() {
        assertTrue(ShareForward.foreign("content", "com.example.gallery.provider", OWN));
        assertFalse(ShareForward.foreign("content", OWN + ".fileprovider", OWN));
        assertFalse(ShareForward.foreign("content", "10@" + OWN + ".fileprovider", OWN));
        assertFalse(ShareForward.foreign("file", "", OWN));
        assertFalse(ShareForward.foreign("content", null, OWN));
    }

    @Test
    public void the_authority_parsed_from_the_string_decides() {
        // A Uri built from parts may report the first authority while its string,
        // content://ca.erplibre.home.fileprovider/x@other.app/p, parses to the second.
        String asBuilt = OWN + ".fileprovider/x@other.app";
        String parsed = OWN + ".fileprovider";
        assertTrue("the built part alone would pass", ShareForward.readable("content", asBuilt, GRANT, true, OWN));
        assertFalse("the parsed authority is refused", ShareForward.readable("content", parsed, GRANT, true, OWN));
        assertFalse(ShareForward.foreign("content", parsed, OWN));
    }

    @Test
    public void grant_covers_only_the_clip_uris() {
        assertTrue(ShareForward.covered(STREAM, Arrays.asList("content://other/1", STREAM)));
        assertFalse(ShareForward.covered(STREAM, Collections.singletonList("content://other/1")));
        assertFalse(ShareForward.covered(STREAM, Arrays.asList((String) null)));
        assertFalse(ShareForward.covered(STREAM, null));
        assertFalse(ShareForward.covered(null, Collections.singletonList(STREAM)));
    }
}
