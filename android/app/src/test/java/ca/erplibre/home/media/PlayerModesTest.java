package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;

import org.junit.Test;

/** Repeat names, media types and the player's « active » state as JavaScript reads them. */
public class PlayerModesTest {

    @Test
    public void repeat_names_map_to_media3_modes() {
        assertEquals(Player.REPEAT_MODE_OFF, PlayerModes.repeatOf("off"));
        assertEquals(Player.REPEAT_MODE_ONE, PlayerModes.repeatOf("one"));
        assertEquals(Player.REPEAT_MODE_ALL, PlayerModes.repeatOf("all"));
        assertEquals(0, PlayerModes.repeatOf("off"));
        assertEquals(1, PlayerModes.repeatOf("one"));
        assertEquals(2, PlayerModes.repeatOf("all"));
        try {
            PlayerModes.repeatOf("loop");
            fail("loop");
        } catch (IllegalArgumentException e) {
            assertEquals("invalid_arguments", e.getMessage());
        }
        assertEquals("all", PlayerModes.repeatName(2));
        assertEquals("one", PlayerModes.repeatName(1));
        assertEquals("off", PlayerModes.repeatName(0));
    }

    @Test
    public void media_types_follow_the_kind() {
        assertEquals(MediaMetadata.MEDIA_TYPE_VIDEO, PlayerModes.mediaTypeOf("video"));
        assertEquals(MediaMetadata.MEDIA_TYPE_MUSIC, PlayerModes.mediaTypeOf("audio"));
        assertEquals("video", PlayerModes.kindOf(MediaMetadata.MEDIA_TYPE_VIDEO));
        assertEquals("audio", PlayerModes.kindOf(MediaMetadata.MEDIA_TYPE_MUSIC));
        assertEquals("audio", PlayerModes.kindOf(null));
    }

    @Test
    public void a_stopped_or_ended_player_is_not_active() {
        assertTrue(PlayerModes.isActive(2, Player.STATE_READY));
        assertTrue(PlayerModes.isActive(2, Player.STATE_BUFFERING));
        assertFalse(PlayerModes.isActive(2, Player.STATE_IDLE));
        assertFalse(PlayerModes.isActive(2, Player.STATE_ENDED));
        assertFalse(PlayerModes.isActive(0, Player.STATE_READY));
    }
}
