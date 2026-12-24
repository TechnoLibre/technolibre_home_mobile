package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * Stop reaches the session from the app and from every trusted controller
 * of the system; the other commands, a media tag's and its cancel
 * included, come only from the app.
 */
public class PlayerCommandsTest {

    @Test
    public void stop_is_allowed_to_the_system_notification() {
        assertTrue(PlayerCommands.allowed(PlayerCommands.STOP, false, true));
        assertTrue(PlayerCommands.allowed(PlayerCommands.STOP, true, false));
        assertFalse(PlayerCommands.allowed(PlayerCommands.STOP, false, false));
    }

    @Test
    public void app_commands_only_from_the_app() {
        String[] app = {PlayerCommands.PLAY_ALBUM, PlayerCommands.RESUME_LAST, PlayerCommands.FORGET_ROOT,
            PlayerCommands.DISMISS};
        for (String a : app) {
            assertTrue(a, PlayerCommands.allowed(a, true, false));
            assertFalse(a, PlayerCommands.allowed(a, false, true));
        }
        assertFalse(PlayerCommands.allowed("x.UNKNOWN", true, true));
        assertFalse(PlayerCommands.allowed(null, true, true));
    }

    @Test
    public void tag_is_for_the_app_only() {
        assertTrue(PlayerCommands.allowed(PlayerCommands.TAG, true, false));
        assertTrue(PlayerCommands.allowed(PlayerCommands.TAG, true, true));
        assertFalse(PlayerCommands.allowed(PlayerCommands.TAG, false, true));
        assertFalse(PlayerCommands.allowed(PlayerCommands.TAG, false, false));
        assertEquals("ca.erplibre.home.media.TAG", PlayerCommands.TAG);
    }

    @Test
    public void tag_cancel_is_for_the_app_only() {
        assertTrue(PlayerCommands.allowed(PlayerCommands.TAG_CANCEL, true, false));
        assertTrue(PlayerCommands.allowed(PlayerCommands.TAG_CANCEL, true, true));
        assertFalse(PlayerCommands.allowed(PlayerCommands.TAG_CANCEL, false, true));
        assertFalse(PlayerCommands.allowed(PlayerCommands.TAG_CANCEL, false, false));
        assertEquals("ca.erplibre.home.media.TAG_CANCEL", PlayerCommands.TAG_CANCEL);
    }

    @Test
    public void actions_are_namespaced() {
        assertEquals("ca.erplibre.home.media.PLAY_ALBUM", PlayerCommands.PLAY_ALBUM);
        assertEquals("ca.erplibre.home.media.STOP", PlayerCommands.STOP);
        assertEquals("ca.erplibre.home.media.RESUME_LAST", PlayerCommands.RESUME_LAST);
        assertEquals("ca.erplibre.home.media.FORGET_ROOT", PlayerCommands.FORGET_ROOT);
        assertEquals("ca.erplibre.home.media.DISMISS", PlayerCommands.DISMISS);
        assertEquals("ca.erplibre.home.media.TRACK_SKIPPED", PlayerCommands.TRACK_SKIPPED);
        assertEquals("ca.erplibre.home.media.POSITION_SAVED", PlayerCommands.POSITION_SAVED);
        assertEquals("json", PlayerCommands.KEY_JSON);
        assertEquals("code", PlayerCommands.KEY_CODE);
    }

    @Test
    public void codes_of_failures() {
        assertEquals("denied", PlayerCommands.codeOf(new SecurityException()));
        assertEquals("not_found", PlayerCommands.codeOf(new java.io.FileNotFoundException()));
        assertEquals("not_found", PlayerCommands.codeOf(new IllegalArgumentException()));
        assertEquals("failed", PlayerCommands.codeOf(new java.io.IOException("loading")));
        assertEquals("failed", PlayerCommands.codeOf(new RuntimeException()));
        assertEquals("failed", PlayerCommands.codeOf(null));
        assertEquals("uri_not_allowed", PlayerCommands.codeOf(new PlayerCommands.NotAllowed()));
    }

    @Test
    public void codes_look_through_wrappers() {
        java.io.IOException wrapped = new java.io.IOException("open", new java.io.FileNotFoundException());
        assertEquals("not_found", PlayerCommands.codeOf(new RuntimeException(wrapped)));
        assertEquals("denied", PlayerCommands.codeOf(new java.io.IOException(new SecurityException())));
        assertEquals("failed", PlayerCommands.codeOf(new java.io.IOException(new java.io.IOException())));
    }
}
