package ca.erplibre.home.media;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * When the media player offers Android's picture-in-picture window: a
 * video that plays and shows somewhere in the app, never a sound alone, a
 * paused video or a video the person closed.
 */
public class PipControlTest {

    @Test
    public void a_playing_video_that_shows_wants_pip() {
        assertTrue(PipControl.wants(true, true, "floating"));
        assertTrue(PipControl.wants(true, true, "inline"));
        assertTrue(PipControl.wants(true, true, "full"));
    }

    @Test
    public void a_closed_paused_or_audio_item_does_not() {
        assertFalse(PipControl.wants(true, true, "none"));
        assertFalse(PipControl.wants(true, false, "floating"));
        assertFalse(PipControl.wants(false, true, "floating"));
        assertFalse(PipControl.wants(true, true, null));
    }
}
